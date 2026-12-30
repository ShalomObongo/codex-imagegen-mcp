import type { AuthManager, Credentials } from "../auth/manager.js";
import { SOURCE_LABELS } from "../auth/manager.js";
import type { CredentialSource } from "../config.js";
import { LEGACY_PROVIDER, STILL_ONLY_PROVIDER, requireNativeAnimation, type ImageProvider, type CreateImageRequest, type CreatedImage } from "./provider.js";
export type { Background, ImageInput, CreateImageRequest, CreatedImage } from "./provider.js";
import { IMAGE_MODEL, MAX_INPUT_IMAGES, MAX_OUTPUT_IMAGE_BYTES } from "../constants.js";
import { ImagegenError, loginHint, toImagegenError } from "../errors.js";
import { sniffImageMime } from "../images/codec.js";
import type { Logger } from "../log.js";
import { formatWhen } from "../util/format.js";
import { anySignal, isRecord, num, readBody, sleep, snippet, str } from "../util/http.js";
import { exhaustedResetAt, parseRateLimitHeaders, parseUsageResponse, type RateLimitSnapshot, type UsageSnapshot } from "./ratelimits.js";

export interface ImagesClientOptions {
  baseUrl: string;
  usageUrl: string;
  originator: string;
  userAgent: string;
  timeoutMs: number;
  logger: Logger;
  fetchImpl?: typeof fetch;
  /** Native GIF controls; on unless the user turns them off. */
  animation?: boolean;
  /** Explicit opt-in retries for ambiguous failures; default 0 for generation POST, 2 for usage GET. */
  maxRetries?: number;
  retryDelaysMs?: readonly number[];
}

const DEFAULT_RETRY_DELAYS = [1_000, 3_000];

/**
 * Client for the ChatGPT backend image endpoints used by the Codex built-in `image_gen` tool:
 *   POST {base}/images/generations   {prompt, background, model, quality, size}
 *   POST {base}/images/edits         {…, images: [{image_url: data-url}]}   (max 5 images)
 * A native GIF adds {output_format: "gif", frame_count, frame_duration_ms}; the service assembles it.
 * Auth: `Authorization: Bearer <ChatGPT access token>` + `ChatGPT-Account-ID`.
 */
export class ImagesClient implements ImageProvider {
  readonly capabilities: ImageProvider["capabilities"];
  constructor(
    private readonly auth: AuthManager,
    private readonly o: ImagesClientOptions,
  ) {
    this.capabilities = o.animation === false ? STILL_ONLY_PROVIDER : LEGACY_PROVIDER;
  }

  private headers(creds: Credentials): Record<string, string> {
    const h: Record<string, string> = {
      authorization: `Bearer ${creds.accessToken}`,
      originator: this.o.originator,
      "user-agent": this.o.userAgent,
      accept: "application/json",
    };
    if (creds.accountId) h["chatgpt-account-id"] = creds.accountId;
    if (creds.identity.isFedramp) h["x-openai-fedramp"] = "true";
    return h;
  }

  async createImage(req: CreateImageRequest, options: { signal?: AbortSignal } = {}): Promise<CreatedImage> {
    const images = req.images ?? [];
    if (req.animation !== undefined) requireNativeAnimation(this.capabilities, images.length ? "edit_image" : "generate_image");
    if (images.length > MAX_INPUT_IMAGES) {
      throw new ImagegenError("invalid_input", `At most ${MAX_INPUT_IMAGES} input images are supported (got ${images.length}).`);
    }
    const endpoint = images.length > 0 ? "images/edits" : "images/generations";
    // Same body the Codex built-in tool sends. The service picks model/quality/size itself;
    // only `prompt`, `background`, `images` and the GIF fields influence the result.
    const body: Record<string, unknown> = {
      prompt: req.prompt,
      background: req.background,
      model: IMAGE_MODEL,
      quality: "auto",
      size: "auto",
    };
    if (req.animation) {
      body.output_format = "gif";
      body.frame_count = req.animation.frameCount;
      body.frame_duration_ms = req.animation.frameDurationMs;
    }
    if (images.length > 0) body.images = images.map((i) => ({ image_url: i.dataUrl }));
    const payload = JSON.stringify(body);

    const { res, creds, started } = await this.send(`${this.o.baseUrl}/${endpoint}`, "POST", payload, options.signal);
    const requestId = requestIdOf(res.headers);
    const rateLimits = parseRateLimitHeaders(res.headers);
    const { json } = await readBody(res, Math.ceil(MAX_OUTPUT_IMAGE_BYTES / 3) * 4 + 1024 * 1024);
    const first = isRecord(json) && Array.isArray(json.data) ? (json.data[0] as unknown) : undefined;
    const b64 = isRecord(first) ? str(first.b64_json) : undefined;
    if (!b64) {
      throw new ImagegenError("server_error", `The image service returned no image data.`, {
        details: { requestId },
      });
    }
    if (b64.length > Math.ceil(MAX_OUTPUT_IMAGE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new ImagegenError("server_error", "Invalid or oversized encoded image.", { details: { requestId } });
    const bytes = Buffer.from(b64, "base64");
    if (bytes.length === 0 || bytes.length > MAX_OUTPUT_IMAGE_BYTES) {
      throw new ImagegenError("server_error", `The image service returned an invalid image (${bytes.length} bytes).`, { details: { requestId } });
    }
    const mimeType = sniffImageMime(bytes);
    if (req.animation) {
      if (mimeType !== "image/gif") throw new ImagegenError("unsupported", "The image service did not return a GIF for this account or request. The request may have used quota; no still image was substituted and nothing was retried.", { details: { requestId } });
    } else if (mimeType !== "image/png" && mimeType !== "image/jpeg") throw new ImagegenError("unsupported", "Unsupported image response format; no unrequested animation or new format is accepted.", { details: { requestId } });
    const result: CreatedImage = {
      bytes,
      mimeType,
      elapsedMs: Date.now() - started,
      credentialSource: creds.source,
    };
    const meta = isRecord(json) ? json : {};
    const background = str(meta.background);
    if (background && background.length <= 128) result.background = background;
    const size = str(meta.size);
    if (size && size.length <= 128) result.size = size;
    const quality = str(meta.quality);
    if (quality && quality.length <= 128) result.quality = quality;
    const format = str(meta.output_format);
    if (format && format.length <= 128) result.outputFormat = format;
    if (isRecord(first)) {
      const gen = str(first.generation_id);
      if (gen && gen.length <= 256) result.generationId = gen;
      // Only useful small scalar fields; never retain arbitrary server objects or credentials.
      if (isRecord(first.image_metadata)) {
        const selected: Record<string, string | number | boolean> = {};
        for (const key of ["model", "output_format", "size", "quality", "width", "height"]) {
          const value = first.image_metadata[key];
          if ((typeof value === "string" && value.length <= 128) || (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean") selected[key] = value;
        }
        if (Object.keys(selected).length) result.metadata = selected;
      }
    }
    if (requestId) result.requestId = requestId;
    if (isRecord(meta.usage)) result.usage = meta.usage;
    if (rateLimits) result.rateLimits = rateLimits;
    return result;
  }

  /** Current plan + quota windows (does not consume any quota). */
  async getUsage(options: { signal?: AbortSignal } = {}): Promise<UsageSnapshot & { credentialSource: CredentialSource }> {
    const { res, creds } = await this.send(this.o.usageUrl, "GET", undefined, options.signal);
    const { json } = await readBody(res, 1024 * 1024);
    return { ...parseUsageResponse(json), credentialSource: creds.source };
  }

  /**
   * Send with auth, a per-attempt timeout, one 401 recovery (refresh / re-read / next source) and
   * bounded retries for transient failures. Returns only successful responses.
   */
  private async send(url: string, method: "GET" | "POST", payload: string | undefined, signal: AbortSignal | undefined) {
    const fetchImpl = this.o.fetchImpl ?? fetch;
    const maxRetries = this.o.maxRetries ?? (method === "GET" ? 2 : 0);
    const delays = this.o.retryDelaysMs ?? DEFAULT_RETRY_DELAYS;
    let creds = await this.auth.getCredentials();
    let authRecovered = false;
    let attempt = 0;
    for (;;) {
      const started = Date.now();
      let res: Response;
      try {
        const headers = this.headers(creds);
        if (payload !== undefined) headers["content-type"] = "application/json";
        const init: RequestInit = { method, headers, signal: anySignal(signal, AbortSignal.timeout(this.o.timeoutMs)) ?? null };
        if (payload !== undefined) init.body = payload;
        res = await fetchImpl(url, init);
      } catch (err) {
        const e = signal?.aborted ? new ImagegenError("cancelled", "The request was cancelled.") : toImagegenError(err, "network");
        if (e.retryable && attempt < maxRetries) {
          this.o.logger.warn("request failed; retrying", { url, attempt, message: e.message });
          await sleep(delays[Math.min(attempt, delays.length - 1)] ?? 1_000, signal);
          attempt++;
          continue;
        }
        throw e;
      }
      if (res.ok) return { res, creds, started };
      const error = await errorFromResponse(res, creds);
      if (res.status === 401 && !authRecovered) {
        authRecovered = true;
        const next = await this.auth.recoverFromUnauthorized(creds);
        if (next) {
          this.o.logger.info("retrying with recovered credentials", { from: creds.source, to: next.source });
          creds = next;
          continue;
        }
      }
      if (error.retryable && attempt < maxRetries) {
        this.o.logger.warn("transient backend error; retrying", { url, status: res.status, attempt });
        await sleep(delays[Math.min(attempt, delays.length - 1)] ?? 1_000, signal);
        attempt++;
        continue;
      }
      this.o.logger.warn("backend request failed", { url, status: res.status, kind: error.kind, requestId: error.details.requestId });
      throw error;
    }
  }
}

function requestIdOf(headers: Headers): string | undefined {
  const id = headers.get("x-codex-imagegen-request-id") ?? headers.get("x-oai-request-id") ?? headers.get("x-request-id");
  return id && id.length <= 256 ? id : undefined;
}

const POLICY_CODES = new Set(["moderation_blocked", "content_policy_violation", "safety_violation", "image_generation_user_error_moderation"]);

/** Map a non-2xx backend response onto an actionable ImagegenError. */
export async function errorFromResponse(res: Response, creds: Credentials): Promise<ImagegenError> {
  const { json, text } = await readBody(res, 256 * 1024).catch(() => ({ json: undefined, text: "" }));
  const status = res.status;
  const err = isRecord(json) && isRecord(json.error) ? json.error : undefined;
  const type = str(err?.type);
  const code = str(err?.code);
  const detail = isRecord(json) ? (str(json.detail) ?? (isRecord(json.detail) ? str(json.detail.message) : undefined)) : undefined;
  const message = str(err?.message) ?? detail ?? (isRecord(json) ? str(json.message) : undefined);
  const requestId = requestIdOf(res.headers);
  const rateLimits = parseRateLimitHeaders(res.headers);
  const details: Record<string, unknown> = { status, type, code, requestId, cfRay: res.headers.get("cf-ray") ?? undefined };
  const isCloudflare = /cloudflare|cf-chl|just a moment/i.test(text) && !json;

  if (status === 401) {
    return new ImagegenError(
      "auth_failed",
      `ChatGPT rejected the ${SOURCE_LABELS[creds.source]} (HTTP 401${message ? `: ${message}` : ""}). ${loginHint()}`,
      { details },
    );
  }
  if (status === 403) {
    if (isCloudflare) {
      return new ImagegenError("blocked", "The request was blocked by Cloudflare before reaching ChatGPT (HTTP 403).", { details });
    }
    return new ImagegenError(
      "auth_failed",
      `Access denied (HTTP 403${message ? `: ${message}` : ""}). Your ChatGPT plan or workspace may not include Codex image generation (it is not available on the Free plan).`,
      { details },
    );
  }
  if (status === 429) {
    const limitId = str(err?.limit_id) ?? rateLimits?.activeLimit;
    if (limitId && limitId.length <= 128) details.limitId = limitId;
    const normalized = limitId?.replaceAll("_", "-");
    const matching = normalized ? rateLimits?.limits[normalized] : undefined;
    const activeReset = matching ? exhaustedResetAt({ limits: { [normalized!]: matching } }) : undefined;
    const retryAfter = num(res.headers.get("retry-after"));
    const resetsAt = num(err?.resets_at) ?? activeReset ?? exhaustedResetAt(rateLimits) ?? (retryAfter !== undefined && retryAfter >= 0 ? Math.floor(Date.now() / 1000) + retryAfter : undefined);
    const plan = str(err?.plan_type) ?? rateLimits?.planType ?? creds.identity.planType;
    if (resetsAt !== undefined) details.resetsAt = resetsAt;
    if (type === "usage_not_included") {
      return new ImagegenError("usage_limit", `Your ChatGPT${plan ? ` ${plan}` : ""} plan does not include Codex image generation.`, { details });
    }
    const when = resetsAt !== undefined ? ` It resets ${formatWhen(resetsAt * 1000)}.` : "";
    const what = type === "usage_limit_reached" ? "You've hit your ChatGPT image-generation usage limit" : "Rate limited by ChatGPT (HTTP 429)";
    return new ImagegenError("usage_limit", `${what}${plan ? ` (${plan} plan)` : ""}.${when}${message && type !== "usage_limit_reached" ? ` ${message}` : ""}`, {
      details,
    });
  }
  if (status === 400 || status === 422) {
    const policy =
      (code !== undefined && POLICY_CODES.has(code)) || /safety|moderation|content policy|policy violation|not allowed/i.test(message ?? "");
    if (policy) {
      return new ImagegenError("content_policy", `The request was rejected by OpenAI's safety system${message ? `: ${message}` : "."}`, { details });
    }
    return new ImagegenError("invalid_request", `The image service rejected the request (HTTP ${status})${message ? `: ${message}` : "."}`, { details });
  }
  if (status === 413) {
    return new ImagegenError("invalid_input", "The request is too large — use fewer or smaller input images.", { details });
  }
  if (status >= 500) {
    return new ImagegenError("server_error", `OpenAI's image service had a problem (HTTP ${status})${message ? `: ${message}` : "."}`, {
      details,
      retryable: true,
    });
  }
  return new ImagegenError("internal", `Unexpected response from the image service (HTTP ${status})${message ? `: ${message}` : text ? `: ${snippet(text, 200)}` : "."}`, {
    details,
  });
}
