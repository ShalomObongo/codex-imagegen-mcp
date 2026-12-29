import { createHash } from "node:crypto";
import type { HistoryMode } from "./config.js";
import type { AnimationMetadata } from "./backend/provider.js";
import { MAX_OUTPUT_IMAGE_BYTES } from "./constants.js";
import { ImagegenError } from "./errors.js";
import { inside, readFileBounded } from "./images/bounds.js";
import { sniffImageMime } from "./images/codec.js";
import fs from "node:fs/promises";
import path from "node:path";
import { ensureDir } from "./util/fs.js";
import { isRecord, str } from "./util/http.js";

export type HistoryTool = "generate_image" | "edit_image" | "remove_background";

/** One saved image. Appended to `<home>/history.jsonl`. */
export interface HistoryEntry {
  id: string;
  created_at: string;
  tool: HistoryTool;
  path: string;
  mime_type: string;
  bytes: number;
  width?: number;
  height?: number;
  prompt?: string;
  inputs?: string[];
  background?: string;
  service_size?: string;
  service_quality?: string;
  request_id?: string;
  generation_id?: string;
  elapsed_ms?: number;
  credential_source?: string;
  workspace_id?: string;
  sha256?: string;
  transparent?: boolean;
  animation?: AnimationMetadata;
  provider?: string;
  image_metadata?: Record<string, string | number | boolean>;
}

const MAX_ENTRIES_READ = 2000;
const MAX_HISTORY_READ = 8 * 1024 * 1024;

export function digest(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function workspaceId(root: string): Promise<string> {
  return digest(await fs.realpath(root));
}

async function realWithin(file: string, root: string): Promise<boolean> {
  try { return inside(await fs.realpath(root), await fs.realpath(file)); }
  catch { return false; }
}

export class History {
  constructor(private readonly file: string, readonly mode: HistoryMode = "full") {}

  get path(): string {
    return this.file;
  }

  async append(entry: HistoryEntry): Promise<void> {
    if (this.mode === "off") return;
    await ensureDir(path.dirname(this.file));
    await fs.appendFile(this.file, `${JSON.stringify(this.redacted(entry))}\n`, { mode: 0o600 });
  }

  private redacted(entry: HistoryEntry): HistoryEntry {
    if (this.mode === "full") return entry;
    const { prompt: _prompt, inputs: _inputs, ...metadata } = entry;
    return metadata;
  }

  /** Newest first, bounded tail read. Malformed and incomplete lines are skipped. */
  async list(limit = 50): Promise<HistoryEntry[]> {
    if (this.mode === "off") return [];
    let text: string;
    try {
      const handle = await fs.open(this.file, "r");
      try {
        const stat = await handle.stat();
        const start = Math.max(0, stat.size - MAX_HISTORY_READ);
        const buf = Buffer.alloc(stat.size - start);
        const { bytesRead } = await handle.read(buf, 0, buf.length, start);
        text = buf.subarray(0, bytesRead).toString("utf8");
        if (start > 0) text = text.slice(text.indexOf("\n") + 1);
      } finally { await handle.close(); }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    const lines = text.split("\n").filter(Boolean).slice(-MAX_ENTRIES_READ);
    const entries: HistoryEntry[] = [];
    for (let i = lines.length - 1; i >= 0 && entries.length < limit; i--) {
      try {
        const v: unknown = JSON.parse(lines[i]!);
        if (isRecord(v) && str(v.id) && str(v.path)) entries.push(this.redacted(v as unknown as HistoryEntry));
      } catch {
        /* skip */
      }
    }
    return entries;
  }

  /** New entries are workspace-bound; older ones are visible only inside the selected root. */
  async listScoped(root: string, library: string, limit = 50): Promise<HistoryEntry[]> {
    const scope = await workspaceId(root);
    const out: HistoryEntry[] = [];
    for (const entry of await this.list(MAX_ENTRIES_READ)) {
      const inRoot = await realWithin(entry.path, root);
      const inLibrary = entry.workspace_id === scope && await realWithin(entry.path, library);
      if ((!entry.workspace_id || entry.workspace_id === scope) && (inRoot || inLibrary)) out.push(entry);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** IDs never guess recent images. Verify scope and original bytes, then return the exact artifact. */
  async resolveArtifact(id: string, root: string, library: string, maxBytes = MAX_OUTPUT_IMAGE_BYTES): Promise<{ entry: HistoryEntry; bytes: Buffer }> {
    if (!/^img_[0-9a-f]{12}$/.test(id)) throw new ImagegenError("invalid_input", "Invalid image artifact ID.");
    const entry = await this.get(id);
    const scope = await workspaceId(root);
    if (!entry || entry.workspace_id !== scope || !entry.sha256 ||
      !(await realWithin(entry.path, root) || await realWithin(entry.path, library))) {
      throw new ImagegenError("invalid_input", "Unknown or out-of-workspace image ID. Select the file explicitly if intended.");
    }
    const resolved = await fs.realpath(entry.path);
    const bytes = await readFileBounded(resolved, maxBytes);
    if (digest(bytes) !== entry.sha256 || sniffImageMime(bytes) !== entry.mime_type) {
      throw new ImagegenError("invalid_input", "The saved image has changed. Select the desired file explicitly.");
    }
    return { entry, bytes };
  }

  async get(id: string): Promise<HistoryEntry | undefined> {
    return (await this.list(MAX_ENTRIES_READ)).find((e) => e.id === id);
  }
}
