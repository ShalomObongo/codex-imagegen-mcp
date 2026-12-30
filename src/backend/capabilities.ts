import { ANIMATION_LIMITS, LEGACY_PROVIDER, type ProviderCapabilities } from "./provider.js";

/** Static compatibility descriptor. This is not a service probe or entitlement decision. */
export const CAPABILITIES = {
  provider: "legacy_codex_compatibility",
  access: "unverified_undocumented",
  official_third_party_image_api: false,
  charge_fallback: false,
  desktop_baseline: {
    app_version: "26.1218.102019",
    build: "49173",
    bundled_cli: "0.180.0-alpha.5.1",
    public_source_commit: "60f833706f78dd3b923817d27484e6c6b1d79684",
  },
  generation: { background: "service_hint", aspect_ratio: "prompt_hint", variants: "separate_requests" },
  formats: { png: "raster", jpeg: "local_conversion" },
  edits: { max_references: 5, scoped_artifact_ids: true },
  unavailable: ["gif", "svg", "webp_output", "model_selection", "exact_size", "quality_selection", "remote_environment_paths"],
  native_animation: {
    generate: false, edit: false, provider_required: true,
    frame_count: { min: ANIMATION_LIMITS.minFrames, max: ANIMATION_LIMITS.maxFrames, default: ANIMATION_LIMITS.defaultFrames },
    frame_duration_ms: { min: ANIMATION_LIMITS.minFrameDurationMs, max: ANIMATION_LIMITS.maxFrameDurationMs, default: ANIMATION_LIMITS.defaultFrameDurationMs, rounded_to_ms: 10 },
    variants_per_call: 1, preview: "static_first_frame",
  },
  live_entitlement: "not_verified",
} as const;

/** The selected adapter is the sole source of capability truth; no overrides or service probes. */
export function capabilitiesFor(provider: ProviderCapabilities = LEGACY_PROVIDER) {
  const supported = provider.nativeAnimation.generate || provider.nativeAnimation.edit;
  return {
    ...CAPABILITIES,
    provider: provider.id,
    access: provider.access,
    official_third_party_image_api: provider.officialThirdPartyImageApi,
    formats: { ...CAPABILITIES.formats, ...(supported ? { gif: "native_animation_lossless" } : {}) },
    unavailable: CAPABILITIES.unavailable.filter((format) => format !== "gif" || !supported),
    native_animation: { ...CAPABILITIES.native_animation, ...provider.nativeAnimation },
    ...(provider.nativeCli ? { native_cli_animation: {
      ...provider.nativeCli,
      still_route: "legacy_codex_compatibility",
      animation_route: provider.nativeCli.status === "ready" ? "native_codex_cli_animation" : "unavailable",
      authentication: "existing_chatgpt_sign_in_in_official_cli",
      live_verification: "native_generate_and_reference_edit_verified_on_desktop_baseline",
      current_account_entitlement: "checked_at_request_time",
      opt_out: "CODEX_IMAGEGEN_NATIVE_ANIMATION=off",
    } } : {}),
  };
}
