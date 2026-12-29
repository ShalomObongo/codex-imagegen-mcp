import test from "node:test";
import assert from "node:assert/strict";
import { GIF_LIMITS, inspectGif } from "../src/images/gif.js";

const palette = [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255];
const le = (n: number) => [n & 255, n >>> 8 & 255];
const ascii = (s: string) => Array.from(Buffer.from(s, "ascii"));
/** Fixture encoder only: clear before each literal means constant 3-bit codes. */
function packCodes(codes: readonly [number, number][]): number[] {
  const out: number[] = [];
  let bits = 0, n = 0;
  for (const [value, width] of codes) {
    bits |= value << n; n += width;
    while (n >= 8) { out.push(bits & 255); bits >>>= 8; n -= 8; }
  }
  if (n) out.push(bits & 255);
  return out;
}
function prefix(width: number, height: number, loop?: number, version = "GIF89a", global = true): number[] {
  return [...ascii(version), ...le(width), ...le(height), global ? 0x81 : 0, 0, 0, ...(global ? palette : []),
    ...(loop === undefined ? [] : [0x21, 0xff, 11, ...ascii("NETSCAPE2.0"), 3, 1, ...le(loop), 0])];
}
interface Frame {
  width: number; height: number; left?: number; top?: number; indices?: number[];
  delay?: number; dispose?: number; transparent?: number; interlace?: boolean; local?: boolean;
  packedCodes?: number[]; minSize?: number; noControl?: boolean; subBlockSize?: number;
}
function frame(o: Frame): number[] {
  const packed = (o.dispose ?? 0) << 2 | (o.transparent === undefined ? 0 : 1);
  const codes: [number, number][] = [];
  for (const p of o.indices ?? Array(o.width * o.height).fill(1)) codes.push([4, 3], [p, 3]);
  codes.push([5, 3]);
  const data = o.packedCodes ?? packCodes(codes);
  const blocks: number[] = [];
  // Deliberately split bytes into three-byte sub-blocks to exercise bit boundaries.
  const subBlockSize = o.subBlockSize ?? 3;
  for (let i = 0; i < data.length; i += subBlockSize) { const chunk = data.slice(i, i + subBlockSize); blocks.push(chunk.length, ...chunk); }
  return [...(o.noControl ? [] : [0x21, 0xf9, 4, packed, ...le(o.delay ?? 25), o.transparent ?? 0, 0]),
    0x2c, ...le(o.left ?? 0), ...le(o.top ?? 0), ...le(o.width), ...le(o.height),
    (o.interlace ? 0x40 : 0) | (o.local ? 0x81 : 0), ...(o.local ? palette : []), o.minSize ?? 2, ...blocks, 0];
}
const gif = (width: number, height: number, frames: Frame[], loop?: number): Buffer => Buffer.from([...prefix(width, height, loop), ...frames.flatMap(frame), 0x3b]);
const pixel = (result: ReturnType<typeof inspectGif>, x: number, y: number) => Array.from(result.previewFrame.data.subarray((y * result.previewFrame.width + x) * 4, (y * result.previewFrame.width + x + 1) * 4));

test("valid multi-frame GIF preserves actual delays, loop metadata and preview bytes", () => {
  const bytes = gif(2, 2, [{ width: 2, height: 2, indices: [1, 2, 3, 1] }, { width: 1, height: 1, left: 1, top: 1, indices: [2] }], 0);
  const result = inspectGif(bytes);
  assert.deepEqual([result.width, result.height, result.frameCount, result.frameDurationMs, result.durationMs, result.loopCount, result.transparent], [2, 2, 2, 250, 500, 0, false]);
  assert.deepEqual(result.frameDurationsMs, [250, 250]);
  assert.deepEqual(pixel(result, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(pixel(result, 1, 1), [255, 0, 0, 255], "first frame preview must not be mutated by subsequent frames");
});

test("valid mixed timing, specified finite loops, static GIF87a, and no loop extension", () => {
  const r = inspectGif(gif(1, 1, [{ width: 1, height: 1, delay: 2 }, { width: 1, height: 1, delay: 200 }], 3));
  assert.deepEqual(r.frameDurationsMs, [20, 2000]);
  assert.equal(r.durationMs, 2020); assert.equal(r.frameDurationMs, undefined); assert.equal(r.loopCount, 3);
  const s = inspectGif(Buffer.from([...prefix(1, 1, undefined, "GIF87a"), ...frame({ width: 1, height: 1, noControl: true }), 0x3b]));
  assert.equal(s.frameCount, 1); assert.equal(s.durationMs, 0); assert.equal(s.loopCount, undefined);
});

test("disposal 0/1 preserves canvas, 2 clears transparent background, and 3 restores prior canvas", () => {
  for (const dispose of [0, 1, 2, 3]) {
    const r = inspectGif(gif(2, 2, [
      { width: 2, height: 2, transparent: 0, dispose },
      { width: 1, height: 1, transparent: 0, indices: [2] },
    ]));
    assert.equal(r.transparent, dispose === 2 || dispose === 3, `disposal ${dispose}`);
    assert.deepEqual(pixel(r, 1, 1), [255, 0, 0, 255]);
  }
  const r = inspectGif(gif(2, 2, [
    { width: 2, height: 2 },
    { width: 1, height: 1, transparent: 0, dispose: 3, indices: [2] },
    { width: 1, height: 1, transparent: 0, indices: [0] },
  ]));
  assert.equal(r.transparent, false);
  const solid = inspectGif(gif(2, 2, [{ width: 1, height: 1, dispose: 2 }, { width: 1, height: 1, transparent: 0, indices: [0] }]));
  assert.equal(solid.transparent, false, "opaque logical background remains opaque");
});

test("transparent pixels and interlaced local color tables are decoded", () => {
  // Interlace row order 0,4,2,1,3 for height 5.
  const r = inspectGif(Buffer.from([...prefix(1, 5, undefined, "GIF89a", false), ...frame({ width: 1, height: 5, interlace: true, local: true, indices: [1, 3, 2, 0, 1], transparent: 0 }), 0x3b]));
  assert.equal(r.transparent, true);
  assert.deepEqual(pixel(r, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(pixel(r, 0, 1), [0, 0, 0, 0]);
  assert.deepEqual(pixel(r, 0, 2), [0, 255, 0, 255]);
  assert.deepEqual(pixel(r, 0, 3), [255, 0, 0, 255]);
  assert.deepEqual(pixel(r, 0, 4), [0, 0, 255, 255]);
});

test("LZW dictionary growth and code equal to next index (KwKwK)", () => {
  // clear, 1, 2 (adds #6), #7 special (2,2; increases width), #6 (1,2), end.
  const codes: [number, number][] = [[4, 3], [1, 3], [2, 3], [7, 3], [6, 4], [5, 4]];
  const r = inspectGif(gif(6, 1, [{ width: 6, height: 1, packedCodes: packCodes(codes) }]));
  for (const [x, index] of [1, 2, 2, 2, 1, 2].entries()) assert.deepEqual(pixel(r, x, 0), [...palette.slice(index * 3, index * 3 + 3), 255]);
});

test("bounded malformed GIF checks fail closed (truncation, trailing data, bad rectangle, header, palette, control, LZW)", () => {
  const valid = gif(1, 1, [{ width: 1, height: 1 }]);
  for (let i = 0; i < valid.length; i++) assert.throws(() => inspectGif(valid.subarray(0, i)), /Invalid GIF/);
  assert.throws(() => inspectGif(Buffer.concat([valid, Buffer.of(0)])), /trailing data/);
  assert.throws(() => inspectGif(Buffer.from([...prefix(1, 1), 0x3b])), /no image frames/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, left: 1 }])), /rectangle/);
  assert.throws(() => inspectGif(Buffer.from([...prefix(1, 1, undefined, "GIF89a", false), ...frame({ width: 1, height: 1 }), 0x3b])), /colour table/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, dispose: 4 }])), /disposal/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, transparent: 4 }])), /transparent index/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, minSize: 9 }])), /minimum code size/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, packedCodes: packCodes([[4, 3], [7, 3], [5, 3]]) }])), /undefined LZW code/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, packedCodes: packCodes([[1, 3], [5, 3]]) }])), /clear code/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, packedCodes: packCodes([[4, 3], [5, 3]]) }])), /pixel count/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, indices: [1, 1] }])), /beyond the frame/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, packedCodes: packCodes([[4, 3], [1, 3]]) }])), /missing LZW end/);
  assert.throws(() => inspectGif(gif(1, 1, [{ width: 1, height: 1, packedCodes: [...packCodes([[4, 3], [1, 3], [5, 3]]), 5] }])), /after end code/);
  const duplicateLoop = [...prefix(1, 1, 0), 0x21, 0xff, 11, ...ascii("NETSCAPE2.0"), 3, 1, ...le(3), 0];
  assert.throws(() => inspectGif(Buffer.from([...duplicateLoop, ...frame({ width: 1, height: 1 }), 0x3b])), /duplicate looping extension/);
});

test("rejects pixel, edge, encoded byte and max-frame limits before unbounded decoding", () => {
  assert.throws(() => inspectGif(Buffer.from(prefix(GIF_LIMITS.edge + 1, 1))), /dimensions exceed/);
  assert.throws(() => inspectGif(Buffer.from(prefix(6000, 6000))), /dimensions exceed/);
  assert.throws(() => inspectGif(new Uint8Array(GIF_LIMITS.bytes + 1)), /encoded size exceeds/);
  assert.throws(() => inspectGif(gif(1, 1, Array.from({ length: GIF_LIMITS.frames + 1 }, () => ({ width: 1, height: 1 })))), /frame count/);
});

// Independently generated via FFmpeg testsrc, 32x32, 4 fps, 3 frames and infinite loop.
// Embedded bytes keep the regression test independent of any FFmpeg installation.
test("decodes an independently encoded, dictionary-compressed animated GIF", () => {
  const bytes = Buffer.from(
    "R0lGODlhIAAgAPcfMQAAACQAAEgAAGwAAJAAALQAANgAAPwAAAAkACQkAEgkAGwkAJAkALQkANgkAPwkAABIACRIAEhIAGxIAJBI" +
    "ALRIANhIAPxIAABsACRsAEhsAGxsAJBsALRsANhsAPxsAACQACSQAEiQAGyQAJCQALSQANiQAPyQAAC0ACS0AEi0AGy0AJC0ALS0" +
    "ANi0APy0AADYACTYAEjYAGzYAJDYALTYANjYAPzYAAD8ACT8AEj8AGz8AJD8ALT8ANj8APz8AAAAVSQAVUgAVWwAVZAAVbQAVdgA" +
    "VfwAVQAkVSQkVUgkVWwkVZAkVbQkVdgkVfwkVQBIVSRIVUhIVWxIVZBIVbRIVdhIVfxIVQBsVSRsVUhsVWxsVZBsVbRsVdhsVfxs" +
    "VQCQVSSQVUiQVWyQVZCQVbSQVdiQVfyQVQC0VSS0VUi0VWy0VZC0VbS0Vdi0Vfy0VQDYVSTYVUjYVWzYVZDYVbTYVdjYVfzYVQD8" +
    "VST8VUj8VWz8VZD8VbT8Vdj8Vfz8VQAAqiQAqkgAqmwAqpAAqrQAqtgAqvwAqgAkqiQkqkgkqmwkqpAkqrQkqtgkqvwkqgBIqiRI" +
    "qkhIqmxIqpBIqrRIqthIqvxIqgBsqiRsqkhsqmxsqpBsqrRsqthsqvxsqgCQqiSQqkiQqmyQqpCQqrSQqtiQqvyQqgC0qiS0qki0" +
    "qmy0qpC0qrS0qti0qvy0qgDYqiTYqkjYqmzYqpDYqrTYqtjYqvzYqgD8qiT8qkj8qmz8qpD8qrT8qtj8qvz8qgAA/yQA/0gA/2wA" +
    "/5AA/7QA/9gA//wA/wAk/yQk/0gk/2wk/5Ak/7Qk/9gk//wk/wBI/yRI/0hI/2xI/5BI/7RI/9hI//xI/wBs/yRs/0hs/2xs/5Bs" +
    "/7Rs/9hs//xs/wCQ/ySQ/0iQ/2yQ/5CQ/7SQ/9iQ//yQ/wC0/yS0/0i0/2y0/5C0/7S0/9i0//y0/wDY/yTY/0jY/2zY/5DY/7TY" +
    "/9jY//zY/wD8/yT8/0j8/2z8/5D8/7T8/9j8//z8/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQEGQAfACwAAAAAIAAgAAAI/wABCARw" +
    "oOABHAhx/Fj4A5hDYMciHsNHEd+/i/8GEjSY8NhDYAx/IIxY0SJGjQYPSvwYMiGOkhgzDjSIT6LHhy0TFqQYE+UBijZZMnRJs+fM" +
    "ikFxDtVp0KjAkkkd5kSYEsBJgf+grlS6kKhBrDKtao0otCvTgmDBjr0pdSnVr1jVIt3a1uxbtHExri0rMuEDuAP1ziXLte/dAxqt" +
    "Xtxb2CvewIsHswXpFsffx2CzSubrGLFGwUDpUl6Y4+yBAJ8jhyZc17BlwJkZt+6cGDS+ZxKDNTZdW3VN0VNfY1asefXkkKUPo04t" +
    "e7Try56tyqWIm7Vz2lgPPPhw4sbCHjx0lILGgwdXxXTgoCFLNoyYsYiHDh0puL379x3icZDHZR4eOGzQABOMMMMU815882nH3Qs/" +
    "+ABefvtR5B+AAgpDjIHHIDhffQz+wEN445XXHzoUDnjhgfLRt+B9EJYn4X8BmoghgtFt9FNQyMzGFE9XCZQSDsBVBlOPNh40EmdA" +
    "TlRRTAEBACH5BAUZAAIALAAAAwAgABsAAAjaAAUIHEiwoMGBDw4qXMiwoUOBOR5KVJhQIIKJGDNqfBisYcWNBiMaDACypMmTBT+i" +
    "FCngwECSEjsyVHkSx0EAKHOGPAnM40udLYHaFPgRZ8yDLF1KPDaRpsALH17c+OGjxw4dOXDgEYALnwB44LJBQxZsGTFjTA8dOeLy" +
    "QdSpPnhcxaEVV1d86MBhQwZM2LCzxw4dEsBWANQTcK3qoIvHrkCwY4EF+1vsWOC1Bw5AlUpV7mKtXPHh1ct3MrHKlwu7RUzVao6s" +
    "jbsKyLtXMuXAgwsrfCaAN1+NAQEAIfkEBRkAAgAsAAADACAAGwAACNwABQgcSLCgwYEHDipcuPABw4cKHUKcWDChQAAUM2oUGOyh" +
    "xI3ADuZAuJEhjpIoU6pc2NHgyJUKTxrESDEkxQAwcyp8ufHZQ5kbj6GkObHlRJwreaa0WRCoRp8rT7z48cMHjx05cODAgwsXPgHo" +
    "wEFLlkzYsmbGjh06dOTAgQcXPry48aMHDx06TuISgO8rOmzYkAETNqxYWoFH2sKVStcu1pNc+cL7C00wYWJp1x4R8Dbu1Lp3s+Lh" +
    "6hUstsrBCBtWy5bz4rmgH2/d6/e05WGYhQpI3JnhsWdMNQYEADs=",
    "base64",
  );
  const r = inspectGif(bytes);
  assert.deepEqual([r.width, r.height, r.frameCount, r.durationMs, r.loopCount], [32, 32, 3, 750, 0]);
  assert.deepEqual(r.frameDurationsMs, [250, 250, 250]);
});

test("aggregate logical canvas budget and bounded downscaled preview", () => {
  const sparseFrames = Array.from({ length: 16 }, () => ({ width: 1, height: 1 }));
  const allowed = inspectGif(gif(1600, 1600, sparseFrames));
  assert.deepEqual([allowed.previewFrame.width, allowed.previewFrame.height], [1024, 1024]);
  assert.throws(() => inspectGif(gif(1800, 1800, sparseFrames)), /aggregate decoded pixels/);
});

// FFmpeg's GIF encoder emits a final zero alignment bit after EOI. On byte-aligned
// EOI this becomes a zero padding byte; the raster and EOI have already been verified.
test("accepts only a single zero FFmpeg-style byte at byte-aligned EOI, including across sub-blocks", () => {
  const aligned = packCodes([[4,3],[1,3],[4,3],[2,3],[4,3],[3,3],[4,3],[5,3]]);
  assert.equal(aligned.length,3);
  for (const subBlockSize of [3,4]) {
    const decoded = inspectGif(gif(3,1,[{width:3,height:1,packedCodes:[...aligned,0],subBlockSize}]));
    assert.deepEqual(pixel(decoded,0,0),[255,0,0,255]);
    assert.deepEqual(pixel(decoded,1,0),[0,255,0,255]);
    assert.deepEqual(pixel(decoded,2,0),[0,0,255,255]);
    for (const padding of [[1],[0,0],[0,1]]) assert.throws(()=>inspectGif(gif(3,1,[{width:3,height:1,packedCodes:[...aligned,...padding],subBlockSize}])),/after end code/);
  }
  const nonAligned=packCodes([[4,3],[1,3],[5,3]]);
  assert.throws(()=>inspectGif(gif(1,1,[{width:1,height:1,packedCodes:[...nonAligned,0]}])),/after end code/);
});

// Independently generated with FFmpeg testsrc at 16×16, 5fps, five looping frames.
test("accepts a genuine animation encoded with byte-aligned EOI padding", () => {
  const bytes=Buffer.from(
    "R0lGODlhEAAQAPcfMQAAACQAAEgAAGwAAJAAALQAANgAAPwAAAAkACQkAEgkAGwkAJAkALQkANgkAPwkAABIACRIAEhIAGxIAJBI" +
    "ALRIANhIAPxIAABsACRsAEhsAGxsAJBsALRsANhsAPxsAACQACSQAEiQAGyQAJCQALSQANiQAPyQAAC0ACS0AEi0AGy0AJC0ALS0" +
    "ANi0APy0AADYACTYAEjYAGzYAJDYALTYANjYAPzYAAD8ACT8AEj8AGz8AJD8ALT8ANj8APz8AAAAVSQAVUgAVWwAVZAAVbQAVdgA" +
    "VfwAVQAkVSQkVUgkVWwkVZAkVbQkVdgkVfwkVQBIVSRIVUhIVWxIVZBIVbRIVdhIVfxIVQBsVSRsVUhsVWxsVZBsVbRsVdhsVfxs" +
    "VQCQVSSQVUiQVWyQVZCQVbSQVdiQVfyQVQC0VSS0VUi0VWy0VZC0VbS0Vdi0Vfy0VQDYVSTYVUjYVWzYVZDYVbTYVdjYVfzYVQD8" +
    "VST8VUj8VWz8VZD8VbT8Vdj8Vfz8VQAAqiQAqkgAqmwAqpAAqrQAqtgAqvwAqgAkqiQkqkgkqmwkqpAkqrQkqtgkqvwkqgBIqiRI" +
    "qkhIqmxIqpBIqrRIqthIqvxIqgBsqiRsqkhsqmxsqpBsqrRsqthsqvxsqgCQqiSQqkiQqmyQqpCQqrSQqtiQqvyQqgC0qiS0qki0" +
    "qmy0qpC0qrS0qti0qvy0qgDYqiTYqkjYqmzYqpDYqrTYqtjYqvzYqgD8qiT8qkj8qmz8qpD8qrT8qtj8qvz8qgAA/yQA/0gA/2wA" +
    "/5AA/7QA/9gA//wA/wAk/yQk/0gk/2wk/5Ak/7Qk/9gk//wk/wBI/yRI/0hI/2xI/5BI/7RI/9hI//xI/wBs/yRs/0hs/2xs/5Bs" +
    "/7Rs/9hs//xs/wCQ/ySQ/0iQ/2yQ/5CQ/7SQ/9iQ//yQ/wC0/yS0/0i0/2y0/5C0/7S0/9i0//y0/wDY/yTY/0jY/2zY/5DY/7TY" +
    "/9jY//zY/wD8/yT8/0j8/2z8/5D8/7T8/9j8//z8/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQEFAAfACwAAAAAEAAQAAAIkQABADhw" +
    "AAeOHz+AATt2DB++f/8EEsRxTCFCgw4hSsTH0OIPgwQ1AnDYEdhFHAQBRBzJsaLJjygPqFRJ0uXJlAL/1fQIUmbOnS97CqTZkmfM" +
    "oTqLBj36U+lNn0RLPpX44caPHTnw4MKHDlowYscOHTlw4YYPHga3okP21dixsR9eXM2q1uuwsEckFrQJM+O/gAAAIfkEBRQAAAAs" +
    "AAAMABAAAwAACC8AH5z40UMHDgD44GFDNswYgCMHHrwgqAMALgAKgQkrduxQxIEFDybEprHYQwABAQAh+QQFFAAAACwAAAwAEAAD" +
    "AAAIKwA/3PCxIwceXADQQQtG7NghAAA+QCwIER84ZAwdHok4cAeOgwkxNnx4ICAAIfkEBRQAAQAsAAAHABAACAAACD0AAwgcSFDg" +
    "g4IIEypcyLBhwxM/eujAEQAfPGzAhhkLcOTABYg9cuDAZRHjsGICDzwAqUOgRWjAhG3seCEgACH5BAUUAAEALAAABgAQAAkAAAhB" +
    "AAMIHEhQ4IOCCAkeSMiwocOHEB3e8LEDBx5cAcBBE0bs2KEADz5M3BEAj0BwyIJ1PHQkgEiKFjGCC6DSo8APAQEAOw==",
    "base64",
  );
  const r=inspectGif(bytes);
  assert.deepEqual([r.width,r.height,r.frameCount,r.durationMs,r.loopCount],[16,16,5,1000,0]);
  assert.deepEqual(r.frameDurationsMs,[200,200,200,200,200]);
});
