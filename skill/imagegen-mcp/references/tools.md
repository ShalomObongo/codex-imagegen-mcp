# imagegen MCP tools reference

The server exposes five tools. Check offline `imagegen://capabilities`; legacy third-party access is unverified, and access denial is not a reason to bypass the provider. Clients add a prefix (`imagegen_generate_image` in opencode, `mcp__imagegen__generate_image` in Claude Code). All paths may be absolute, `~/…`, or relative to the workspace root (the client's MCP root, or the directory the server was started in).

## generate_image

Create a new image from text. The bundled legacy still-image adapter calls `POST /backend-api/codex/images/generations`.

| Parameter | Default | Notes |
|---|---|---|
| `prompt` | required | 1-32000 characters. Use the labeled schema from `SKILL.md`. |
| `aspect_ratio` | `auto` | `1:1`, `4:5`, `5:4`, `4:3`, `3:4`, `3:2`, `2:3`, `16:9`, `9:16`, `21:9`, `9:21`. Appended to the prompt as an explicit line; the service then picks a matching canvas. |
| `background` | `auto` | `transparent` requests alpha; verify the actual PNG. `opaque` asks for a filled background; it's a hint, so also describe the backdrop in the prompt, and avoid wording like "the backdrop will be removed". |
| `n` | `1` | 1-4 variants of the same prompt, run as parallel requests. Each one may consume quota. |
| `output_path` | library | File (`.png`, `.jpg`, `.jpeg`, or `.gif` when native animation is advertised) or directory. Without it, the image goes to the server's image library, outside the project. |
| `output_format` | `png` | `jpeg` is converted locally, flattened on white, and cannot be transparent. Inferred from the `output_path` extension. `gif` is advertised only for the selected native animation route. |
| `overwrite` | `false` | When false, an existing file is never replaced; `name-2.png`, `name-3.png`… is used instead. |
| `include_preview` | `true` | Attaches a downscaled JPEG preview (longest edge 1024 px). Transparent areas are shown as a checkerboard. |

The text result lists each saved file with its dimensions, size, background, and id such as `img_ab12…`. If a generated image was not saved, report it accurately (available preview but no fake path); do not resubmit automatically. It also includes the exact prompt sent and any warnings.

## edit_image

Edit images, or generate with reference images. The bundled legacy still-image adapter calls `POST /backend-api/codex/images/edits`. It takes the same parameters as `generate_image`, plus:

| Parameter | Notes |
|---|---|
| `images` | 1–5 selected local paths or URLs/data URLs. PNG, JPEG or WebP, up to 15 MiB each. |
| `image_ids` | Alternative 1–5 ordered, verified same-workspace saved artifact IDs. Mutually exclusive with `images`. |

- **Indexing:** The first item in the chosen array is Image 1, the primary edit target. Refer to the others by index in the prompt.
- **Inputs:** the input files are never modified.
- **Iterating:** select a previous saved ID or output path as Image 1. Changed or out-of-scope IDs fail closed.

## Native animation (provider-dependent, v0.3.1 readiness)

The bundled legacy provider does **not** support GIF generation/editing. Check the offline `imagegen://capabilities` (`native_animation.generate` or `.edit`) and actual operation schema. Legacy schemas omit GIF controls; `.gif` output paths and CLI animation options fail closed before a generation request. The official native CLI route is automatically discovered (`CODEX_IMAGEGEN_NATIVE_ANIMATION=auto`; `off` disables it), and uses the documented per-session native animation opt-in. Local readiness is shown by `native_cli_animation.status=ready`; this is not a guarantee of current account entitlement. Both native generation and still-reference editing passed real MCP live tests on the desktop baseline; offline integration tests verify safe dispatch and result handling. The official CLI must already be signed in with ChatGPT; never use the legacy `sign_in` tool to solve a native CLI auth error. No hidden flags, alternate private routes, or automatic paid fallback.

Only with an explicitly capable adapter, request `output_format: "gif"`, a `.gif` destination, or `gif: {}` options. Use `n: 1`; `gif.frame_count` 2–16 (default 9); `gif.frame_duration_ms` 20–2000 ms (default 200, rounded to nearest 10 ms). GIF options cannot be mixed with PNG/JPEG format. For guided animation, edit references must be still images, not GIFs. The CLI recognizes `--gif`, `--format gif`, `--frame-count` and `--frame-duration-ms` but the bundled provider rejects such requests before network access.

A valid animation is never flattened or re-encoded: save exact `.gif` bytes and return `image/gif`, dimensions, SHA-256, scoped ID and verified `animation` metadata (`frame_count`, `frame_durations_ms`, `frame_duration_ms` only if uniform, `duration_ms` for one pass, optional `loop_count`, 0 = infinite). A timing or looping difference from the request is reported honestly, without automatic regeneration. Invalid/truncated/static or oversized GIFs fail closed. Limits: 64 MiB encoded, 16 frames, 16,384 px per edge, 24 million logical-canvas pixels, 48 million aggregate logical-canvas pixels and one million sub-blocks; generated animation delays must be 20–2000 ms. Tool preview is a static first-frame JPEG; a scoped resource returns exact original bytes up to 6 MiB, and a static preview above that limit. Never suggest the preview contains motion.

The [official native GIF documentation](https://developers.openai.com/api/docs/guides/image-generation#generate-animated-gif-output) is a separately authorized API surface, not evidence of legacy support. [Feature request #16](https://github.com/ShalomObongo/codex-imagegen-mcp/issues/16) is not fulfilled until a supported native provider is available and verified.

## remove_background

Local chroma-key removal. This is a port of the Codex skill's `remove_chroma_key.py`. It makes no network call and uses no quota.

| Parameter | Default | Notes |
|---|---|---|
| `input_path` | required | PNG or JPEG. |
| `output_path` | `<input>-transparent.png` | Must be `.png`. Never overwrites unless `overwrite: true`. |
| `key_color` | auto | Hex color such as `#00ff00`. When omitted, it is the median color of the image border. |
| `soft_matte` | `true` | Smooth alpha ramp between `transparent_threshold` (12) and `opaque_threshold` (96), using per-channel max distance to the key. |
| `despill` | `true` | Removes key-color fringe from semi-transparent edge pixels. |
| `tolerance` | `12` | Hard-key tolerance, used only when `soft_matte: false`. |
| `edge_contract` | `0` | Erodes the matte by N pixels (0-16) to remove a thin halo. |
| `edge_feather` | `0` | Gaussian blur radius (0-64) for softer edges. |

The result reports the key color used and the fully and partially transparent percentages. It warns when nothing matched or when almost everything became transparent.

## auth_status

- **Reports:** whether a usable sign-in exists, which source and ChatGPT account/plan it belongs to, and when its token expires.
- **Quota:** the usage windows (5-hour and weekly), fetched from `GET /backend-api/wham/usage`, which uses no image quota.
- **During sign-in:** it also shows any sign-in that is in progress.

## sign_in

| Parameter | Default | Notes |
|---|---|---|
| `method` | `browser` | `browser`: the user opens a link on this machine, and the sign-in redirects to `http://localhost:1455`. `device`: the user enters a code at `https://auth.openai.com/codex/device` from any device; it must be enabled in ChatGPT → Settings → Security. |
| `open_browser` | `true` | Tries to open the link automatically. |
| `force` | `false` | Starts a new sign-in even if one exists, e.g. to switch accounts. |

Returns immediately with the link or code, and sign-in completes in the background. Relay the link or code to the user verbatim, then call `auth_status`.

## Where credentials come from

The server checks these sources in order:
1. **Its own sign-in** (`codex-imagegen-mcp login` or `sign_in`). Refreshed automatically.
2. **The Codex CLI/app sign-in** at `~/.codex/auth.json`. Read-only; used while its token is valid.
3. **The opencode ChatGPT sign-in** at `~/.local/share/opencode/auth.json`. Read-only.

Borrowed sign-ins are never refreshed or modified, because refreshing them would sign the other app out. When a borrowed token expires, opening that app renews it, or you can sign in to this server directly.

## Errors and what to do

| Error | Meaning | Do |
|---|---|---|
| not signed in / session expired / HTTP 401 | No usable ChatGPT credentials | `sign_in` (relay the link), or ask the user to run the login command in the message, then `auth_status`. |
| usage limit (HTTP 429) | ChatGPT image or Codex usage limit reached | Stop. Tell the user when it resets (included in the message). |
| content policy | The prompt or output was blocked by OpenAI's safety system | Rephrase within policy, or ask the user. Don't resend the same prompt. |
| HTTP 403 | The plan or workspace doesn't include Codex image generation (e.g. Free), or the request was blocked | Tell the user; `auth_status` shows the plan. |
| server error / network / timeout | Transient | Do not automatically repeat; an ambiguous POST may already have consumed quota. Verify first. |
| invalid input | Bad path, unsupported format (GIF without ready native route, SVG), too large, too many images | Fix the arguments. |

## Limits
- Up to 5 input images, each at most 15 MB; up to 4 variants per call.
- Typical latency is 15-60 s per image. Requests are parallel, so `n: 4` takes about as long as one.
- Service output is a PNG up to about 1672×941 / 1536×1024 / 1024×1536 (roughly 1.5-1.6 MP). Larger or exact sizes need local resizing.
