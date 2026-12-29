import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { ImagegenError } from "../errors.js";
import { imageDimensions, sniffImageMime } from "./codec.js";

export function inside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`));
}

/** Resolve lexical AND symlink containment. Explicit absolute paths retain legacy selection semantics. */
export async function verifyRelativePath(root: string, raw: string, target: string): Promise<void> {
  if (path.isAbsolute(raw) || /^~(?:[/\\]|$)/.test(raw)) return;
  const realRoot = await fs.realpath(root);
  if (!inside(path.resolve(root), target)) throw new ImagegenError("invalid_input", "Relative path escapes the workspace. Select an explicit absolute path if intended.");
  let existing = target;
  for (;;) {
    try {
      const resolved = await fs.realpath(existing);
      if (!inside(realRoot, resolved)) throw new ImagegenError("invalid_input", "Relative path resolves outside the workspace.");
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      const parent = path.dirname(existing);
      if (existing === parent) throw err;
      existing = parent;
    }
  }
}

export async function readFileBounded(file: string, max: number): Promise<Buffer> {
  const statBefore = await fs.stat(file);
  if (!statBefore.isFile() || statBefore.size > max) throw new ImagegenError("invalid_input", "Image is not a regular file or exceeds the byte limit.");
  // Nonblocking open is a second guard on Unix if a file is replaced by a pipe between checks.
  const handle = await fs.open(file, constants.O_RDONLY | (process.platform === "win32" ? 0 : constants.O_NONBLOCK));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > max) throw new ImagegenError("invalid_input", `Image must be a regular file of at most ${max} bytes.`);
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, max - total + 1));
      const { bytesRead } = await handle.read(chunk);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > max) throw new ImagegenError("invalid_input", "Image exceeds the byte limit.");
      chunks.push(chunk.subarray(0, bytesRead));
    }
    return Buffer.concat(chunks, total);
  } finally {
    await handle.close();
  }
}

/** Validate raster dimensions before allocating decoded pixels. */
export function checkRaster(bytes: Uint8Array): void {
  const mime = sniffImageMime(bytes);
  const dims = imageDimensions(bytes);
  if (!mime || !dims || dims.width < 1 || dims.height < 1 || dims.width * dims.height > 24_000_000 || Math.max(dims.width, dims.height) > 16_384) {
    throw new ImagegenError("invalid_input", "Unknown/invalid image dimensions or image exceeds the 24 megapixel decode limit.");
  }
}
