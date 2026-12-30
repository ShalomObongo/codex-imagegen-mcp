/**
 * Sent in the MCP `initialize` result. opencode injects it into the system prompt (inside
 * <mcp_instructions>), so it is kept short; detailed guidance lives in the imagegen-mcp skill.
 */
export const SERVER_INSTRUCTIONS = `Legacy Codex image compatibility for the user's ChatGPT plan (undocumented third-party path; access is unverified, no paid fallback). Read imagegen://capabilities for the selected provider capability profile. Native animated GIF output is unavailable through this legacy path. Do not try to bypass restrictions or fall back to a paid provider.

Tools:
- generate_image: new image from a prompt. edit_image: modify images or use them as references (1-5 inputs; refer to them as Image 1, Image 2…). Choose explicit images OR scoped image_ids; never infer recent images.
- remove_background: local chroma-key cutout of a flat backdrop (no quota).
- auth_status: sign-in + quota. sign_in: start a ChatGPT sign-in and relay the link/code to the user.

Rules of thumb:
- Write structured prompts (use case, subject, style, composition, lighting, palette, exact text in quotes, constraints, avoid). For edits, state what changes and what must stay the same.
- The service picks pixel size and quality; set aspect_ratio (or describe the orientation) instead. Use background="transparent" for assets that need real alpha.
- One call per distinct asset; n (1-4) is only for variants of one prompt. Each image counts against the user's ChatGPT usage limits.
- Saved files return a path; a denied save returns a warning and available preview without automatic retry. For project assets pass output_path inside the workspace; existing files are never overwritten unless overwrite=true.
- Check the attached preview before finishing, and report saved paths.
- If a tool says the user is not signed in, call sign_in (or ask the user to run the login command it names). On a usage-limit error, stop and tell the user when it resets.
- For detailed prompting guidance, load the "imagegen-mcp" skill if available, or read the imagegen://skill/SKILL.md resource.`;

import type { ProviderCapabilities } from "../backend/provider.js";

export function instructionsFor(provider: ProviderCapabilities): string {
  if (provider.nativeCli?.status === "ready") return `Still images continue through the legacy integration (third-party access unverified). The compatible official Codex CLI route for native GIF is enabled. Live generation and still-reference editing passed on the desktop baseline; this account's entitlement is checked at request time. Read imagegen://capabilities for the actual enabled schema. Native GIF generation/edits accept output_format=gif, gif.frame_count (2–16), gif.frame_duration_ms (20–2000), n=1. The CLI performs the documented per-session animation opt-in and uses its existing ChatGPT sign-in. If it returns an access or quota error, stop and tell the user; no still/paid fallback. For native auth problems ask the user to run codex login using ChatGPT, not sign_in (legacy only). GIF outputs must be genuine multi-frame GIFs; full bytes are preserved and preview is a static first frame. Use explicit references or verified artifact IDs, never guess recent files.`;
  if (provider.id === "legacy_codex_compatibility") return SERVER_INSTRUCTIONS;
  return `Selected image adapter: ${provider.label}. Read imagegen://capabilities before choosing a format. Native GIF generation: ${provider.nativeAnimation.generate ? "supported" : "unavailable"}; GIF edits: ${provider.nativeAnimation.edit ? "supported" : "unavailable"}. If supported, GIF is one animation per call, 2–16 frames, 20–2000ms per frame, defaults 9 frames at 200ms. The full file is preserved; the preview is a static first frame. Use explicit paths or verified scoped image IDs, never guess recent assets. Do not switch providers or retry ambiguous requests automatically.`;
}
