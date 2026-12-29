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
  live_entitlement: "not_verified",
} as const;
