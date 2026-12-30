import { normalizeAnimation, requireNativeAnimation, type AnimationMetadata, type AnimationOptions, type Background, type ImageProvider, type NativeAnimationRequest } from "./backend/provider.js";
import type { RuntimeConfig } from "./config.js";
import { MAX_INPUT_IMAGE_BYTES, MAX_INPUT_IMAGES, MAX_VARIANTS, MAX_OUTPUT_IMAGE_BYTES } from "./constants.js";
import { ImagegenError, toImagegenError } from "./errors.js";
import { digest, workspaceId, type History, type HistoryTool } from "./history.js";
import { decodeImage, encodeJpeg, encodePng, flatten, hasTransparency, imageDimensions, sniffImageMime } from "./images/codec.js";
import { checkRaster, verifyRelativePath } from "./images/bounds.js";
import { loadImageRef, type LoadedImage } from "./images/inputs.js";
import { newImageId, planOutputs, writeImageFile, type OutputFormat } from "./images/output.js";
import { buildPreview, buildRgbaPreview, type Preview } from "./images/preview.js";
import { inspectGif, type GifInspection } from "./images/gif.js";
import type { Logger } from "./log.js";

export const ASPECT_RATIOS = ["auto", "1:1", "4:5", "5:4", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9", "9:21"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

const ASPECT_WORDS: Record<Exclude<AspectRatio, "auto">, string> = {
  "1:1": "square",
  "4:5": "portrait (vertical)",
  "5:4": "landscape (horizontal)",
  "4:3": "landscape (horizontal)",
  "3:4": "portrait (vertical)",
  "3:2": "landscape (horizontal)",
  "2:3": "portrait (vertical)",
  "16:9": "wide landscape (horizontal)",
  "9:16": "tall portrait (vertical)",
  "21:9": "ultra-wide landscape (horizontal)",
  "9:21": "ultra-tall portrait (vertical)",
};

/**
 * The ChatGPT image service ignores the `size` parameter and derives the canvas from the prompt
 * (e.g. "9:16" produced 941x1672). So an aspect ratio is expressed as an explicit prompt line.
 */
export function applyAspectRatio(prompt: string, ratio: AspectRatio | undefined): string {
  if (!ratio || ratio === "auto") return prompt;
  return `${prompt.trimEnd()}\n\nAspect ratio: ${ratio}, ${ASPECT_WORDS[ratio]} canvas.`;
}

export interface GenerationRequest {
  tool: Extract<HistoryTool, "generate_image" | "edit_image">;
  prompt: string;
  /** Input image references; non-empty => edit endpoint. */
  imageRefs?: readonly string[];
  imageIds?: readonly string[];
  aspectRatio?: AspectRatio;
  background: Background;
  n: number;
  outputPath?: string;
  outputFormat?: OutputFormat;
  gif?: AnimationOptions;
  overwrite: boolean;
  preview: boolean;
}

export interface GenerationDeps {
  images: ImageProvider;
  history: History;
  config: RuntimeConfig;
  logger: Logger;
}

export interface SavedImage {
  id: string;
  path: string;
  mimeType: string;
  bytes: number;
  width?: number;
  height?: number;
  background?: string;
  transparent?: boolean;
  serviceSize?: string;
  serviceQuality?: string;
  requestId?: string;
  generationId?: string;
  metadata?: Record<string, string | number | boolean>;
  sha256?: string;
  animation?: AnimationMetadata;
  elapsedMs: number;
  preview?: Preview;
}

export interface UnsavedImage {
  mimeType: string;
  bytes: number;
  requestId?: string;
  reason: string;
  animation?: AnimationMetadata;
  preview?: Preview;
}

export interface GenerationResult {
  saved: SavedImage[];
  unsaved: UnsavedImage[];
  failures: ImagegenError[];
  promptSent: string;
  inputs: LoadedImage[];
  warnings: string[];
  elapsedMs: number;
  provider: string;
  providerLabel: string;
}

export interface GenerationContext {
  baseDir: string;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

function validate(req: GenerationRequest): void {
  if (!req.prompt.trim()) throw new ImagegenError("invalid_input", "prompt must not be empty.");
  if (!Number.isInteger(req.n) || req.n < 1 || req.n > MAX_VARIANTS) {
    throw new ImagegenError("invalid_input", `n must be an integer between 1 and ${MAX_VARIANTS}.`);
  }
  if (req.imageRefs !== undefined && req.imageIds !== undefined) throw new ImagegenError("invalid_input", "Choose images or image_ids, not both.");
  const refs = req.imageIds ?? req.imageRefs ?? [];
  if (req.tool === "edit_image" && refs.length === 0) throw new ImagegenError("invalid_input", "edit_image needs at least one input image.");
  if (refs.length > MAX_INPUT_IMAGES) throw new ImagegenError("invalid_input", `At most ${MAX_INPUT_IMAGES} input images are supported.`);
  const jpegRequested = req.outputFormat === "jpeg" || /\.jpe?g$/i.test(req.outputPath ?? "");
  if (req.gif !== undefined && req.outputFormat !== undefined && req.outputFormat !== "gif") throw new ImagegenError("invalid_input", "GIF options require output_format=gif.");
  if (req.background === "transparent" && jpegRequested) {
    throw new ImagegenError("invalid_input", "JPEG cannot store transparency: use a .png output for background=\"transparent\".");
  }
}

/** Convert still images locally; never re-encode or flatten a native GIF. */
function encodeFor(bytes: Buffer, format: OutputFormat): { data: Buffer; mimeType: string; transparent: boolean; gif?: GifInspection } {
  if (bytes.length === 0 || bytes.length > MAX_OUTPUT_IMAGE_BYTES) throw new ImagegenError("invalid_input", "Empty or oversized generated image response.");
  const mime = sniffImageMime(bytes);
  if (format === "gif") {
    if (mime !== "image/gif") throw new ImagegenError("unsupported", "The provider did not return an animated GIF. No still image was renamed or flattened.");
    const gif = inspectGif(bytes);
    if (gif.frameCount < 2 || gif.frameDurationsMs.some((ms) => ms < 20 || ms > 2000)) throw new ImagegenError("invalid_input", "The provider returned a non-animated GIF or GIF frame timing outside 20–2000ms.");
    return { data: bytes, mimeType: mime, transparent: gif.transparent, gif };
  }
  if (mime !== "image/png" && mime !== "image/jpeg") throw new ImagegenError("unsupported", "This request only supports PNG/JPEG raster output; no animation was flattened.");
  checkRaster(bytes);
  const img = decodeImage(bytes);
  const transparent = hasTransparency(img);
  if (format === "png" && mime === "image/png") return { data: bytes, mimeType: mime, transparent };
  if (format === "jpeg" && mime === "image/jpeg") return { data: bytes, mimeType: mime, transparent: false };
  if (format === "jpeg") {
    const flattened = transparent ? flatten(img, [255, 255, 255]) : img;
    return { data: encodeJpeg(flattened, 92), mimeType: "image/jpeg", transparent: false };
  }
  return { data: encodePng(img), mimeType: "image/png", transparent };
}

function animationMetadata(gif: GifInspection): AnimationMetadata {
  return {
    frame_count: gif.frameCount, frame_durations_ms: gif.frameDurationsMs,
    ...(gif.frameDurationMs === undefined ? {} : { frame_duration_ms: gif.frameDurationMs }),
    duration_ms: gif.durationMs, ...(gif.loopCount === undefined ? {} : { loop_count: gif.loopCount }),
  };
}

/**
 * Generate or edit images: load inputs, fire `n` concurrent requests, save each result as soon as
 * it arrives (so partial success is kept), record history, and build previews.
 */
export async function runGeneration(deps: GenerationDeps, req: GenerationRequest, ctx: GenerationContext): Promise<GenerationResult> {
  validate(req);
  const started = Date.now();
  const scope = await workspaceId(ctx.baseDir);
  const promptSent = applyAspectRatio(req.prompt, req.aspectRatio);
  const planOptions: Parameters<typeof planOutputs>[0] = {
    baseDir: ctx.baseDir,
    defaultDir: deps.config.outputDir,
    label: deps.config.historyMode === "full" ? req.prompt : "image",
    count: req.n,
  };
  if (req.outputPath) planOptions.outputPath = req.outputPath;
  if (req.outputFormat) planOptions.format = req.outputFormat;
  else if (req.gif !== undefined) planOptions.format = "gif";
  const plans = await planOutputs(planOptions);
  let animation: NativeAnimationRequest | undefined;
  if (plans.some((plan) => plan.format === "gif")) {
    // Gate before loading references, sign-in, provider calls or writing any output.
    requireNativeAnimation(deps.images.capabilities, req.tool);
    if (req.n !== 1) throw new ImagegenError("invalid_input", "Native GIF output supports exactly one animation per call (n=1).");
    animation = normalizeAnimation(req.gif);
  }
  const actualProvider = deps.images.providerForRequest?.(animation !== undefined) ?? deps.images.capabilities;
  const inputs = req.imageIds?.length
    ? await Promise.all(req.imageIds.map(async (id) => {
        const { entry, bytes } = await deps.history.resolveArtifact(id, ctx.baseDir, deps.config.outputDir, MAX_INPUT_IMAGE_BYTES);
        const img = await loadImageRef(`data:${entry.mime_type};base64,${bytes.toString("base64")}`, ctx.baseDir);
        img.label = `artifact ${id}`;
        return img;
      }))
    : await Promise.all((req.imageRefs ?? []).map((ref) => loadImageRef(ref, ctx.baseDir, ctx.signal ? { signal: ctx.signal } : {})));

  const warnings: string[] = [];
  const saved: SavedImage[] = [];
  const unsaved: UnsavedImage[] = [];
  const failures: ImagegenError[] = [];
  let completed = 0;

  await Promise.all(
    plans.map(async (plan, index) => {
      try {
        const requestOptions: { signal?: AbortSignal } = {};
        if (ctx.signal) requestOptions.signal = ctx.signal;
        const created = await deps.images.createImage(
          { prompt: promptSent, background: req.background, images: inputs.map((i) => ({ dataUrl: i.dataUrl })), ...(animation ? { animation } : {}) },
          requestOptions,
        );
        let encoded: ReturnType<typeof encodeFor>;
        try { encoded = encodeFor(created.bytes, plan.format); }
        catch (err) {
          const e = toImagegenError(err);
          throw new ImagegenError(e.kind, e.message, { cause: e, details: { ...e.details, ...(created.requestId ? { requestId: created.requestId } : {}) } });
        }
        const actualAnimation = encoded.gif ? animationMetadata(encoded.gif) : undefined;
        const previewFor = () => encoded.gif ? buildRgbaPreview(encoded.gif.previewFrame) : buildPreview(encoded.data);
        if (animation && actualAnimation) {
          if (actualAnimation.frame_count !== animation.frameCount || actualAnimation.frame_durations_ms.some((ms) => ms !== animation.frameDurationMs)) warnings.push("Native GIF frame count or timing differs from the request; the exact returned animation and verified actual timing are preserved without retry.");
          if (actualAnimation.loop_count !== 0) warnings.push("Native GIF does not contain an infinite-loop marker. Actual loop metadata is reported; output is not modified.");
        }
        let finalPath: string;
        try {
          if (req.outputPath) await verifyRelativePath(ctx.baseDir, req.outputPath.trim(), plan.path);
          finalPath = await writeImageFile(plan.path, encoded.data, req.overwrite);
        } catch (err) {
          // Generation already happened; never automatically re-submit or relocate an unauthorized write.
          const item: UnsavedImage = { mimeType: encoded.mimeType, bytes: encoded.data.length, reason: "Image generated but could not be saved to the selected destination. No alternate file was written." };
          if (created.requestId) item.requestId = created.requestId;
          if (actualAnimation) item.animation = actualAnimation;
          if (req.preview) {
            try {
              const p = previewFor();
              if (p) item.preview = p;
            } catch { /* do not resubmit */ }
          }
          unsaved[index] = item;
          deps.logger.warn("image not saved", { code: (err as NodeJS.ErrnoException).code });
          return;
        }
        const image: SavedImage = {
          id: newImageId(),
          path: finalPath,
          mimeType: encoded.mimeType,
          bytes: encoded.data.length,
          elapsedMs: created.elapsedMs,
          sha256: digest(encoded.data),
        };
        const dims = imageDimensions(encoded.data);
        if (dims) {
          image.width = dims.width;
          image.height = dims.height;
        }
        if (created.background) image.background = created.background;
        if (created.size) image.serviceSize = created.size;
        if (created.quality) image.serviceQuality = created.quality;
        if (created.requestId) image.requestId = created.requestId;
        if (created.generationId) image.generationId = created.generationId;
        if (created.metadata) image.metadata = created.metadata;
        if (actualAnimation) image.animation = actualAnimation;
        if (encoded.mimeType === "image/png" || encoded.mimeType === "image/gif") {
          image.transparent = encoded.transparent;
          if (req.background === "transparent" && image.transparent === false) {
            warnings.push(
              encoded.gif ? `${finalPath} contains no verified transparent pixels. GIF only supports binary transparency.` : `${finalPath} came back fully opaque although a transparent background was requested. Try again, or generate on a flat solid-color backdrop and use remove_background.`,
            );
          }
        }
        if (req.preview) {
          try {
            const preview = previewFor();
            if (preview) image.preview = preview;
          } catch (err) {
            deps.logger.warn("preview failed", { message: err instanceof Error ? err.message : String(err) });
          }
        }
        saved[index] = image;
        const entry: Parameters<History["append"]>[0] = {
          id: image.id,
          created_at: new Date().toISOString(),
          tool: req.tool,
          path: finalPath,
          mime_type: image.mimeType,
          bytes: image.bytes,
          prompt: promptSent,
          elapsed_ms: created.elapsedMs,
          ...(created.credentialSource ? { credential_source: created.credentialSource } : {}),
          provider: actualProvider.id,
          workspace_id: scope,
          sha256: digest(encoded.data),
        };
        if (image.width !== undefined) entry.width = image.width;
        if (image.height !== undefined) entry.height = image.height;
        if (inputs.length > 0) entry.inputs = inputs.map((i) => i.label);
        if (image.background) entry.background = image.background;
        if (image.transparent !== undefined) entry.transparent = image.transparent;
        if (image.metadata) entry.image_metadata = image.metadata;
        if (image.animation) entry.animation = image.animation;
        if (image.serviceSize) entry.service_size = image.serviceSize;
        if (image.serviceQuality) entry.service_quality = image.serviceQuality;
        if (image.requestId) entry.request_id = image.requestId;
        if (image.generationId) entry.generation_id = image.generationId;
        await deps.history.append(entry).catch((err: unknown) => deps.logger.warn("history append failed", { message: String(err) }));
      } catch (err) {
        failures[index] = toImagegenError(err);
      } finally {
        completed++;
        if (req.n > 1) ctx.onProgress?.(`${completed}/${req.n} images finished`);
      }
    }),
  );

  return {
    saved: saved.filter(Boolean),
    unsaved: unsaved.filter(Boolean),
    failures: failures.filter(Boolean),
    promptSent,
    inputs,
    warnings,
    elapsedMs: Date.now() - started,
    provider: actualProvider.id,
    providerLabel: actualProvider.label,
  };
}
