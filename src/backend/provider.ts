import type { CredentialSource } from "../config.js";
import type { RateLimitSnapshot, UsageSnapshot } from "./ratelimits.js";
import { ImagegenError } from "../errors.js";

export type Background = "auto" | "transparent" | "opaque";
export const ANIMATION_LIMITS = {
  minFrames: 2, maxFrames: 16, defaultFrames: 9,
  minFrameDurationMs: 20, maxFrameDurationMs: 2000, defaultFrameDurationMs: 200,
} as const;

/** Portable caller options, not a legacy backend wire contract. */
export interface AnimationOptions {
  frame_count?: number;
  frame_duration_ms?: number;
}
export interface NativeAnimationRequest {
  frameCount: number;
  frameDurationMs: number;
}
/** Actual verified GIF properties, never inferred from the requested options. */
export interface AnimationMetadata {
  frame_count: number;
  frame_durations_ms: number[];
  frame_duration_ms?: number;
  duration_ms: number;
  /** Zero means infinite looping; absent means no explicit loop extension. */
  loop_count?: number;
}
export interface ImageInput { dataUrl: string }
export interface CreateImageRequest {
  prompt: string;
  background: Background;
  images?: readonly ImageInput[];
  /** Only a provider which explicitly advertises native animation may handle this request. */
  animation?: NativeAnimationRequest;
}
export interface CreatedImage {
  bytes: Buffer;
  mimeType: string;
  background?: string;
  size?: string;
  quality?: string;
  outputFormat?: string;
  generationId?: string;
  metadata?: Record<string, string | number | boolean>;
  requestId?: string;
  usage?: Record<string, unknown>;
  rateLimits?: RateLimitSnapshot;
  elapsedMs: number;
  credentialSource?: CredentialSource;
}
/** Client-side readiness only; this never asserts service/plan entitlement. */
export interface NativeCliReadiness {
  readonly status: "ready" | "unavailable";
  readonly cli_version?: string;
  readonly activation?: "auto" | "explicit";
  readonly detail: string;
}
export interface ProviderCapabilities {
  readonly id: string;
  readonly label: string;
  readonly access: "unverified_undocumented" | "supported_provider" | "offline_test";
  readonly officialThirdPartyImageApi: boolean;
  readonly nativeAnimation: { readonly generate: boolean; readonly edit: boolean };
  readonly nativeCli?: NativeCliReadiness;
}
export interface ImageProvider {
  readonly capabilities: ProviderCapabilities;
  createImage(req: CreateImageRequest, options?: { signal?: AbortSignal }): Promise<CreatedImage>;
  /** Actual route for recording request history/results when an adapter routes by format. */
  providerForRequest?(animation: boolean): ProviderCapabilities;
  /** Cancel children on MCP server shutdown (no provider fallback). */
  cancelPending?(): void;
  /** Optional: existing ChatGPT usage reporting; not required to implement native generation. */
  getUsage?(options?: { signal?: AbortSignal }): Promise<UsageSnapshot & { credentialSource: CredentialSource }>;
}
export const LEGACY_PROVIDER = {
  id: "legacy_codex_compatibility",
  label: "legacy Codex compatibility (not an officially supported third-party API)",
  access: "unverified_undocumented",
  officialThirdPartyImageApi: false,
  nativeAnimation: { generate: false, edit: false },
} as const satisfies ProviderCapabilities;

export function normalizeAnimation(opts: AnimationOptions = {}): NativeAnimationRequest {
  const frameCount = opts.frame_count ?? ANIMATION_LIMITS.defaultFrames;
  const frameDurationMs = opts.frame_duration_ms ?? ANIMATION_LIMITS.defaultFrameDurationMs;
  if (!Number.isInteger(frameCount) || frameCount < ANIMATION_LIMITS.minFrames || frameCount > ANIMATION_LIMITS.maxFrames) {
    throw new ImagegenError("invalid_input", "GIF frame_count must be an integer from 2 to 16.");
  }
  if (!Number.isInteger(frameDurationMs) || frameDurationMs < ANIMATION_LIMITS.minFrameDurationMs || frameDurationMs > ANIMATION_LIMITS.maxFrameDurationMs) {
    throw new ImagegenError("invalid_input", "GIF frame_duration_ms must be an integer from 20 to 2000.");
  }
  return { frameCount, frameDurationMs: Math.round(frameDurationMs / 10) * 10 };
}

export function requireNativeAnimation(provider: ProviderCapabilities, tool: "generate_image" | "edit_image"): void {
  const supported = tool === "edit_image" ? provider.nativeAnimation.edit : provider.nativeAnimation.generate;
  if (!supported) throw new ImagegenError("unsupported", "Native animated GIF output is unavailable with the configured image provider. Use PNG/JPEG or an explicitly supported animation provider; no request was sent and no paid fallback is attempted.");
}
