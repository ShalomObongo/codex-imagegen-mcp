import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ImagegenError } from "../errors.js";
import { sleep } from "./http.js";

export async function ensureDir(dir: string, mode = 0o700): Promise<void> {
  await fs.mkdir(dir, { recursive: true, mode });
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Write a file atomically: write a temp file in the same directory, fsync, then rename over the
 * target. Readers (including other processes) never observe a half-written credentials file.
 */
export async function writeFileAtomic(file: string, data: string | Uint8Array, mode = 0o600): Promise<void> {
  const dir = path.dirname(file);
  await ensureDir(dir);
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  const handle = await fs.open(tmp, "wx", mode);
  try {
    try {
      await handle.writeFile(data);
      await handle.chmod(mode).catch(() => undefined);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

/** Parse a JSON file; `undefined` if it does not exist. Throws on malformed JSON. */
export async function readJsonFile(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
  return JSON.parse(text) as unknown;
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface LockOptions {
  timeoutMs?: number;
  /** A lock older than this is considered abandoned. */
  staleMs?: number;
}

/**
 * Cross-process mutex based on an exclusively-created lock file. Used around token refresh so
 * several server processes (e.g. one per opencode project) never spend the same single-use
 * refresh token twice.
 */
export async function withFileLock<T>(lockPath: string, fn: () => Promise<T>, options: LockOptions = {}): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const staleMs = options.staleMs ?? 60_000;
  const deadline = Date.now() + timeoutMs;
  await ensureDir(path.dirname(lockPath));
  async function waitForLock(cause?: unknown): Promise<void> {
    if (Date.now() >= deadline) {
      throw new ImagegenError("internal", `Timed out waiting for the credentials lock (${lockPath}). Verify no other process is signing in before removing an abandoned lock or its .reclaim sidecar.`, cause instanceof Error ? { cause } : {});
    }
    await sleep(Math.min(40 + Math.floor(Math.random() * 80), Math.max(1, deadline - Date.now())));
  }
  for (;;) {
    let handle;
    try {
      handle = await fs.open(lockPath, "wx", 0o600);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      // Windows may surface a transient sharing/deletion race as EPERM or EBUSY
      // instead of EEXIST. Never interpret these as ownership or remove a lock.
      // Retrying is bounded, so an actual permission problem fails closed.
      if (code === "EPERM" || code === "EBUSY") {
        await waitForLock(err);
        continue;
      }
      if (code !== "EEXIST") throw err;
      const stat = await fs.stat(lockPath).catch(() => undefined);
      if (!stat) {
        await waitForLock(err);
        continue;
      }
      const owner = (await readJsonFile(lockPath).catch(() => undefined)) as { pid?: unknown } | undefined;
      // An old timestamp does not make an existing live owner stale.
      const stale = typeof owner?.pid === "number" ? !isPidAlive(owner.pid) : Date.now() - stat.mtimeMs > staleMs;
      if (stale) {
        // Serialize stale reapers separately. Two waiters must not both unlink a stale
        // observation and accidentally remove a newly acquired lock. A crash while reclaiming
        // can leave this sidecar; fail closed rather than removing it speculatively.
        const reclaimPath = `${lockPath}.reclaim`;
        let reclaim;
        try {
          reclaim = await fs.open(reclaimPath, "wx", 0o600);
        } catch (reclaimErr) {
          const code = (reclaimErr as NodeJS.ErrnoException).code;
          if (code !== "EEXIST" && code !== "EPERM" && code !== "EBUSY") throw reclaimErr;
          await waitForLock(reclaimErr);
          continue;
        }
        try {
          const current = await fs.stat(lockPath).catch(() => undefined);
          if (current && current.ino === stat.ino && current.mtimeMs === stat.mtimeMs) {
            await fs.rm(lockPath, { force: true }).catch((removeErr: unknown) => {
              const removeCode = (removeErr as NodeJS.ErrnoException).code;
              if (removeCode !== "EPERM" && removeCode !== "EBUSY") throw removeErr;
            });
          }
        } finally {
          try { await reclaim.close(); }
          finally { await fs.rm(reclaimPath, { force: true }).catch(() => undefined); }
        }
      }
      await waitForLock(err);
      continue;
    }
    try {
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }));
      await handle.close();
    } catch (err) {
      await handle.close().catch(() => undefined);
      await fs.rm(lockPath, { force: true }).catch(() => undefined);
      throw err;
    }
    break;
  }
  try {
    return await fn();
  } finally {
    await fs.rm(lockPath, { force: true }).catch(() => undefined);
  }
}
