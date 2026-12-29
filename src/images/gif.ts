import { MAX_OUTPUT_IMAGE_BYTES, PREVIEW_MAX_EDGE } from "../constants.js";
import { ImagegenError } from "../errors.js";
import type { RgbaImage } from "./codec.js";
import { resizeToFit } from "./resize.js";

/** Limits apply to untrusted GIFs before decoding; the original bytes are never re-encoded. */
export const GIF_LIMITS = {
  bytes: MAX_OUTPUT_IMAGE_BYTES,
  frames: 16,
  edge: 16_384,
  canvasPixels: 24_000_000,
  totalCanvasPixels: 48_000_000,
  subBlocks: 1_000_000,
} as const;

export interface GifInspection {
  width: number;
  height: number;
  frameCount: number;
  /** Exact encoded delays in milliseconds, not playback/browser-normalized delays. */
  frameDurationsMs: number[];
  /** Present only when every frame encodes the same delay. */
  frameDurationMs?: number;
  durationMs: number;
  /** NETSCAPE/ANIMEXTS loop count as encoded (0 = infinitely); absent if unspecified. */
  loopCount?: number;
  /** At least one displayed frame has transparent pixels. */
  transparent: boolean;
  /** Composited first frame, downscaled to PREVIEW_MAX_EDGE. Never substitutes for the GIF. */
  previewFrame: RgbaImage;
}

function invalid(message: string): never {
  throw new ImagegenError("invalid_input", `Invalid GIF: ${message}`);
}
class Reader {
  pos = 0;
  blocks = 0;
  constructor(readonly bytes: Uint8Array) {}
  take(n: number): Uint8Array {
    if (n < 0 || n > this.bytes.length - this.pos) invalid("truncated stream");
    const part = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return part;
  }
  byte(): number { return this.take(1)[0]!; }
  u16(): number { const b = this.take(2); return b[0]! | (b[1]! << 8); }
  text(n: number): string { return String.fromCharCode(...this.take(n)); }
  block(): Uint8Array {
    if (++this.blocks > GIF_LIMITS.subBlocks) invalid("too many sub-blocks");
    return this.take(this.byte());
  }
  skipBlocks(): void { while (this.block().length) { /* until terminator */ } }
}

/** LZW data is read directly across GIF sub-blocks, without copying all compressed bytes. */
function decodeLzw(read: Reader, minSize: number, pixels: number, emit: (index: number, pos: number) => void): void {
  if (minSize < 2 || minSize > 8) invalid("invalid LZW minimum code size");
  const clear = 1 << minSize;
  const end = clear + 1;
  const prefix = new Uint16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4096);
  let next = end + 1, width = minSize + 1, prev = -1;
  let block: Uint8Array = new Uint8Array(0);
  let offset = 0, acc = 0, available = 0;
  let count = 0, codes = 0, initialized = false;
  const code = (): number => {
    while (available < width) {
      if (offset === block.length) {
        block = read.block(); offset = 0;
        if (!block.length) invalid("missing LZW end code");
      }
      acc |= block[offset++]! << available;
      available += 8;
    }
    const val = acc & ((1 << width) - 1);
    acc >>>= width; available -= width;
    return val;
  };
  const output = (index: number): void => {
    if (count >= pixels) invalid("LZW expands beyond the frame dimensions");
    emit(index, count++);
  };
  for (;;) {
    // Ordinary encoders use at most one image code and one clear per output pixel.
    if (++codes > pixels * 2 + 4096) invalid("excessive LZW codes");
    const val = code();
    if (val === clear) { next = end + 1; width = minSize + 1; prev = -1; initialized = true; continue; }
    if (!initialized) invalid("LZW stream does not begin with a clear code");
    if (val === end) {
      if (count !== pixels) invalid("LZW decoded pixel count does not match frame dimensions");
      // FFmpeg writes one final zero bit after GIF EOI before flushing. At an exact
      // byte boundary that becomes a single zero byte. Accept only that narrow encoder
      // padding case (in this or the next sub-block), not arbitrary bytes or more codes.
      // https://www.ffmpeg.org/doxygen/8.1/lzwenc_8c_source.html#l00269
      if (available >= 8) invalid("unexpected LZW data after end code");
      const remaining = block.length - offset;
      if (remaining) {
        if (available !== 0 || remaining !== 1 || block[offset] !== 0 || read.block().length !== 0) invalid("unexpected LZW data after end code");
      } else {
        const tail = read.block();
        if (tail.length && (available !== 0 || tail.length !== 1 || tail[0] !== 0 || read.block().length !== 0)) invalid("unexpected LZW data after end code");
      }
      return;
    }
    const special = val === next && prev >= 0 && next < 4096;
    if (val >= next && !special) invalid("undefined LZW code");
    if (prev < 0 && val >= clear) invalid("invalid first LZW code after clear");
    let cur = special ? prev : val;
    let depth = 0;
    while (cur >= clear) {
      if (cur <= end || cur >= next || depth >= stack.length - 1) invalid("invalid LZW dictionary chain");
      stack[depth++] = suffix[cur]!;
      const parent = prefix[cur]!;
      if (parent >= cur) invalid("cyclic LZW dictionary");
      cur = parent;
    }
    const first = cur;
    stack[depth++] = first;
    for (let i = depth - 1; i >= 0; i--) output(stack[i]!);
    if (special) output(first);
    if (prev >= 0 && next < 4096) {
      prefix[next] = prev; suffix[next++] = first;
      if (next === (1 << width) && width < 12) width++;
    }
    prev = val;
  }
}

const EMPTY_CONTROL = { delay: 0, dispose: 0, transparentIndex: undefined as number | undefined };
function rowOrder(height: number, interlaced: boolean): number[] {
  const rows: number[] = [];
  if (!interlaced) { for (let i = 0; i < height; i++) rows.push(i); }
  else for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) {
    for (let i = start; i < height; i += step) rows.push(i);
  }
  return rows;
}

/**
 * Validate and actually decode the raster data for every frame. The decoder does not retain
 * every canvas: only the current canvas, optional restore-previous rectangle, and small first
 * frame preview. GIF plain-text rendering, reserved disposal values, and user-input-driven
 * timing are rejected rather than inventing visual/timing metadata. The caller decides whether
 * a valid static GIF or a specific animation delay/loop count is acceptable for its request.
 */
export function inspectGif(bytes: Uint8Array): GifInspection {
  if (bytes.length > GIF_LIMITS.bytes) invalid("encoded size exceeds limit");
  const read = new Reader(bytes);
  const header = read.text(6);
  if (header !== "GIF87a" && header !== "GIF89a") invalid("bad signature");
  const width = read.u16(), height = read.u16();
  const pixels = width * height;
  if (!width || !height || Math.max(width, height) > GIF_LIMITS.edge || pixels > GIF_LIMITS.canvasPixels) invalid("logical screen dimensions exceed limits");
  const packed = read.byte(), background = read.byte(); read.byte(); // pixel aspect ratio
  const globalPalette = packed & 0x80 ? read.take(3 * (2 << (packed & 7))) : undefined;
  if (globalPalette && background >= globalPalette.length / 3) invalid("background index outside global palette");
  let canvas: Uint8Array | undefined;
  let control: typeof EMPTY_CONTROL | undefined;
  let loopCount: number | undefined;
  let transparent = false;
  let previewFrame: RgbaImage | undefined;
  const frameDurationsMs: number[] = [];
  const fillRect = (left: number, top: number, w: number, h: number, clearAlpha: boolean): void => {
    const target = canvas!;
    // Align with common GIF presentation: a transparent first image/restore-background GCE
    // uses a transparent canvas; otherwise use the logical screen global background colour.
    const bg = !clearAlpha && globalPalette ? globalPalette.subarray(background * 3, background * 3 + 3) : undefined;
    for (let y = top; y < top + h; y++) {
      if (!bg) { target.fill(0, (y * width + left) * 4, (y * width + left + w) * 4); continue; }
      for (let x = left; x < left + w; x++) {
        const i = (y * width + x) * 4;
        target[i] = bg[0]!; target[i + 1] = bg[1]!; target[i + 2] = bg[2]!; target[i + 3] = 255;
      }
    }
  };
  for (;;) {
    const tag = read.byte();
    if (tag === 0x3b) {
      if (control) invalid("unconsumed graphic control extension");
      if (!previewFrame) invalid("no image frames");
      if (read.pos !== bytes.length) invalid("trailing data after GIF trailer");
      const uniform = frameDurationsMs.every(d => d === frameDurationsMs[0]);
      return { width, height, frameCount: frameDurationsMs.length, frameDurationsMs,
        ...(uniform ? { frameDurationMs: frameDurationsMs[0]! } : {}),
        durationMs: frameDurationsMs.reduce((sum, d) => sum + d, 0),
        ...(loopCount === undefined ? {} : { loopCount }), transparent, previewFrame };
    }
    if (tag === 0x21) {
      const label = read.byte();
      if (label === 0xf9) {
        if (control || read.byte() !== 4) invalid("invalid/duplicate graphic control extension");
        const p = read.byte(), delay = read.u16() * 10, index = read.byte();
        const dispose = (p >>> 2) & 7;
        if (p & 0xe2 || dispose > 3 || read.byte() !== 0) invalid("unsupported graphic control extension flags or disposal");
        control = { delay, dispose, transparentIndex: p & 1 ? index : undefined };
      } else if (label === 0xff) {
        if (read.byte() !== 11) invalid("invalid application extension header");
        const app = read.text(11);
        if (app === "NETSCAPE2.0" || app === "ANIMEXTS1.0") {
          const data = read.block();
          if (loopCount !== undefined || data.length !== 3 || data[0] !== 1 || read.block().length) invalid("invalid/duplicate looping extension");
          loopCount = data[1]! | (data[2]! << 8);
        } else read.skipBlocks();
      } else if (label === 0xfe) read.skipBlocks();
      else invalid("unsupported extension (including plain text rendering)");
      continue;
    }
    if (tag !== 0x2c) invalid("unknown block type");
    const frameCount = frameDurationsMs.length + 1;
    if (frameCount > GIF_LIMITS.frames || frameCount * pixels > GIF_LIMITS.totalCanvasPixels) invalid("frame count or aggregate decoded pixels exceed limits");
    const left = read.u16(), top = read.u16(), w = read.u16(), h = read.u16();
    if (!w || !h || left + w > width || top + h > height) invalid("frame rectangle outside logical screen");
    const descriptor = read.byte();
    if (descriptor & 0x18) invalid("reserved image descriptor bits");
    const palette = descriptor & 0x80 ? read.take(3 * (2 << (descriptor & 7))) : globalPalette;
    if (!palette) invalid("frame has no colour table");
    const gce = control ?? EMPTY_CONTROL;
    control = undefined;
    if (gce.transparentIndex !== undefined && gce.transparentIndex >= palette.length / 3) invalid("transparent index outside frame palette");
    if (!canvas) { canvas = new Uint8Array(pixels * 4); fillRect(0, 0, width, height, gce.transparentIndex !== undefined); }
    const screen = canvas;
    let restore: Uint8Array | undefined;
    if (gce.dispose === 3) {
      restore = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        const i = ((top + y) * width + left) * 4;
        restore.set(screen.subarray(i, i + w * 4), y * w * 4);
      }
    }
    const rows = rowOrder(h, Boolean(descriptor & 0x40));
    decodeLzw(read, read.byte(), w * h, (index, pos) => {
      if (index >= palette.length / 3) invalid("LZW pixel index outside colour table");
      if (index === gce.transparentIndex) return;
      const i = ((top + rows[Math.floor(pos / w)]!) * width + left + pos % w) * 4;
      screen[i] = palette[index * 3]!; screen[i + 1] = palette[index * 3 + 1]!;
      screen[i + 2] = palette[index * 3 + 2]!; screen[i + 3] = 255;
    });
    if (!transparent) for (let i = 3; i < screen.length; i += 4) if (screen[i] === 0) { transparent = true; break; }
    if (!previewFrame) {
      const preview = resizeToFit({ width, height, data: screen }, PREVIEW_MAX_EDGE);
      // A no-resize result aliases the mutable canvas. Copy only that bounded preview.
      previewFrame = { width: preview.width, height: preview.height, data: preview.data === screen ? screen.slice() : preview.data };
    }
    frameDurationsMs.push(gce.delay);
    if (gce.dispose === 2) fillRect(left, top, w, h, gce.transparentIndex !== undefined);
    if (restore) for (let y = 0; y < h; y++) screen.set(restore.subarray(y * w * 4, (y + 1) * w * 4), ((top + y) * width + left) * 4);
  }
}
