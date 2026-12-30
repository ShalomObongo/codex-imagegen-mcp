<p align="center">
  <img src="assets/banner-tools.jpg" width="100%" alt="Tools — a travel-poster illustration of five colossal tools planted upright on a desert plain: a paintbrush, a pencil, scissors, a compass and a key">
</p>

# Tools

See [desktop compatibility](DESKTOP-COMPATIBILITY.md) for current scope, the offline `imagegen://capabilities` resource, `image_ids` edits (mutually exclusive with `images`), optional history privacy modes, and saved/unsaved result handling. Legacy backend access is unverified. GIF and additional renderer controls remain unavailable with the legacy still-image provider. Native GIF via the official CLI is live-verified on the desktop baseline; compatible CLI discovery is automatic. Local readiness does not guarantee each account’s entitlement.

The server exposes **five tools**, four resource categories and two **prompts**. Read `imagegen://capabilities` offline before selecting a feature. This page documents every parameter, every result field and every error.

**On this page:** [Choosing a tool](#choosing-a-tool) · [generate_image](#generate_image) · [edit_image](#edit_image) · [Native animation](#native-gif-animation-provider-dependent) · [remove_background](#remove_background) · [auth_status](#auth_status) · [sign_in](#sign_in) · [Errors](#errors) · [Resources](#resources) · [Prompts](#prompts) · [Progress, timeouts and cancellation](#progress-timeouts-and-cancellation)

| Tool | Purpose | Network | Quota |
|---|---|---|---|
| [`generate_image`](#generate_image) | A new still image; [native GIF animation](#native-gif-animation-provider-dependent) with a compatible native CLI | Legacy ChatGPT / optional official Codex CLI for GIF | Still: 1 image per variant; GIF: general Codex usage |
| [`edit_image`](#edit_image) | Edit images, or guide a new image/animation using 1–5 still references; GIF requires a compatible native CLI | Legacy ChatGPT / optional official Codex CLI for GIF | Still: 1 image per variant; GIF: general Codex usage |
| [`remove_background`](#remove_background) | Key out a flat, solid-colour backdrop | none | none |
| [`auth_status`](#auth_status) | Sign-in, plan, credential source, usage windows | ChatGPT (usage only) | none |
| [`sign_in`](#sign_in) | Start a ChatGPT sign-in and return a link or code | OpenAI auth | none |

The server's name in client configs defaults to `imagegen`, and clients add a prefix to the tool names:

| Client | Tool name as the model sees it |
|---|---|
| opencode | `imagegen_generate_image` |
| Claude Code, OpenAI Codex | `mcp__imagegen__generate_image` |
| Other clients | listed under the `imagegen` server |

> [!NOTE]
> **Relative paths** resolve against the **workspace root**. That is the first `file://` root the client reports through MCP roots (opencode reports the project directory). Without one, the server uses the directory it was started in. A filesystem root such as `/` falls back to your home directory.

## Choosing a tool

```mermaid
flowchart LR
    start(["request"]):::ink --> q1{"existing<br/>image?"}:::cream
    q1 -- "no" --> gen["generate_image"]:::rust
    q1 -- "yes" --> q2{"only a flat<br/>backdrop to remove?"}:::cream
    q2 -- "yes" --> rb["remove_background<br/>local · no quota"]:::teal
    q2 -- "no" --> edit["edit_image<br/>edit or use as reference"]:::rust
    gen --> q3{"needs<br/>transparency?"}:::cream
    edit --> q3
    q3 -- "yes" --> tr["background: transparent<br/>check 'alpha verified'"]:::ochre
    q3 -- "no" --> done(["save to output_path,<br/>report the path"]):::ink
    tr --> done
    classDef ink fill:#2A2523,stroke:#9A8C76,color:#E4D9C6
    classDef rust fill:#A6553B,stroke:#7E3F2B,color:#FFFFFF
    classDef ochre fill:#D9A05B,stroke:#B5813F,color:#2A2523
    classDef teal fill:#4E6E63,stroke:#3A544B,color:#FFFFFF
    classDef cream fill:#E4D9C6,stroke:#A89A80,color:#2A2523
```

## generate_image

Generate a new image from a text prompt. The bundled legacy still-image adapter calls `POST https://chatgpt.com/backend-api/codex/images/generations`.

| Parameter | Type | Default | Description |
|---|---|---|---|
| `prompt` | string, 1–32 000 chars | required | The image description. Structure it: use case, subject, style, composition, lighting, palette, exact text in quotes, constraints. |
| `aspect_ratio` | enum | `auto` | `1:1` `4:5` `5:4` `4:3` `3:4` `3:2` `2:3` `16:9` `9:16` `21:9` `9:21`. Appended to the prompt as, for example, `Aspect ratio: 16:9, wide landscape (horizontal) canvas.` |
| `background` | enum | `auto` | `transparent` requests a PNG with real alpha; verify the result. `opaque` asks for a filled background. |
| `n` | int, 1–4 | `1` | Variants of the *same* prompt, sent as concurrent requests. Each may consume quota. |
| `output_path` | string | image library | A `.png`, `.jpg`, `.jpeg` or (with a compatible native CLI) `.gif` file, or a directory (existing, or ending in `/`). With `n > 1`, `-1`, `-2`… is inserted before the extension. |
| `output_format` | `png` · `jpeg` · `gif` (native CLI only) | `png` | JPEG is converted locally, flattened on white, and can't be transparent. It's inferred from the `output_path` extension. For native GIF controls, see [animation](#native-gif-animation-provider-dependent). |
| `overwrite` | bool | `false` | When false, an existing file is never replaced; the next free `name-2.png`, `name-3.png`… is used. |
| `include_preview` | bool | `true` | Attach a JPEG preview (longest edge 1024 px, transparency shown as a checkerboard). |

> [!TIP]
> The service picks the pixel size itself and sizes the canvas from the prompt. Measured results: `16:9` → 1672×941, `9:16` → 941×1672, `21:9` → 1916×821, `1:1` → 1254×1254. For exact dimensions, generate the closest ratio, then resize or crop locally.

> [!NOTE]
> `background: "opaque"` is a **hint**. In one measured case the service returned a transparent PNG when the prompt described a backdrop that "will be keyed out", even though `opaque` was sent. If you need a filled background, describe it as part of the picture.

**Default location** (no `output_path`): `$CODEX_IMAGEGEN_OUTPUT_DIR`, which defaults to `~/.local/share/codex-imagegen-mcp/images`, in `/YYYY-MM-DD/HHMMSS-<prompt-slug>.png`.

**The result has three parts:**

1. **Text.** One line per saved file (path, dimensions, format, size, background, id), then any warnings, then guidance for the model.
2. **Image blocks.** A preview per saved or generated-but-unsaved image when available and `include_preview` is on.
3. **`structuredContent`**, validated against the declared `outputSchema`:

```json
{
  "images": [
    { "id": "img_aa289474550c", "path": "/abs/project/assets/hero.png", "mime_type": "image/png",
      "bytes": 2063882, "width": 1672, "height": 941, "background": "opaque" }
  ],
  "prompt": "…the exact prompt sent, including the aspect-ratio line…",
  "elapsed_ms": 22834,
  "failures": [],
  "warnings": [],
  "unsaved": [],
  "failure_details": []
}
```

For an inspectable PNG, each image can carry `transparent: true|false`. Optional saved-image fields include `sha256`, `request_id`, `generation_id`, `service_size`, `service_quality` and whitelisted `image_metadata`.

An image that could not be saved is listed under `unsaved` with `mime_type`, `bytes`, a reason and optional `request_id`; it has no path and may include a preview. `failure_details` adds structured kind/message and available limit/reset/request identifiers. No alternate path or new generation is used automatically. It records whether the decoded PNG actually contains non-opaque pixels, which is what the text reports as *alpha verified*.

**Partial success:** with `n > 1`, finished variants are saved and returned, and failed ones are listed in `failures`. The call is an error (`isError: true`) only if nothing was produced.

## edit_image

Edit images, or generate using reference images. The bundled legacy still-image adapter calls `POST https://chatgpt.com/backend-api/codex/images/edits` with the images inlined as data URLs. It takes every `generate_image` parameter, plus:

| Parameter | Type | Description |
|---|---|---|
| `images` | string[], 1–5 | Explicit local paths, HTTPS/HTTP or data URLs. PNG, JPEG or WebP, bounded to 15 MiB each. |
| `image_ids` | string[], 1–5 | Explicit unchanged saved artifact IDs in the current workspace. Choose exactly one of `images` and `image_ids`. |

- The first item in either selected array is **Image 1**, the primary edit target. Refer to the inputs by index in the prompt, and spell out what must stay unchanged.
- The input files are never modified.
- To iterate, pass a scoped saved ID or explicitly select the previous path. Replaced/legacy/foreign IDs fail closed. Relative paths cannot escape the workspace or existing symlink containment. Selected absolute paths retain intentional local file semantics.

```text
Image 1: add a tiny woven straw hat on top of the cactus, tilted slightly.
Keep the cactus, flowers, pot, outline and transparent background exactly unchanged.
```

## Native GIF animation (provider-dependent)

The legacy provider still accepts PNG/JPEG only; its direct request format and auth are unchanged. The optional **native Codex CLI route** invokes OpenAI's first-party CLI using the documented `--enable image_generation_animation` option (see [Codex CLI 0.168.0 release notes](https://learn.chatgpt.com/docs/changelog?date=2026-11-13)). It does not enable native GIF on the undocumented legacy backend.

### Availability and setup

- **Automatic:** v0.3.2 discovers a compatible local official CLI by default (`CODEX_IMAGEGEN_NATIVE_ANIMATION=auto`, or unset). The installer need not modify Codex's own configuration. Reconnect/restart the MCP after installing or updating Codex. `CODEX_IMAGEGEN_NATIVE_ANIMATION=codex-cli` remains a compatible explicit selection; `off` disables discovery altogether. For example, a global installer can pin `--env CODEX_IMAGEGEN_NATIVE_ANIMATION=off`.
- Discovery prefers installed macOS desktop bundles (system or user Applications), then native executables on absolute PATH entries. It excludes project-local, temporary, and (on POSIX) world-writable executable/location candidates; it does not run shell commands or download tools. Set `CODEX_IMAGEGEN_CODEX_CLI=/absolute/path/to/codex` for a trusted official executable not auto-discovered (Windows: absolute native `codex.exe`, not `.cmd`/`.bat`). Explicit paths never fall back to another executable. Discovery is bounded.
- The offline `capabilities` command/resource checks local `--version`, `exec --help` and the feature listing only. Codex CLI ≥0.168.0, documented animation support and required per-session isolation options must be confirmed. `native_cli_animation.status=ready` means local CLI compatibility, not a promise of account entitlement. If discovery fails, `native_cli_animation.detail` explains why GIF is unavailable. A missing or disabled CLI does not affect still-image calls.
- For an actual GIF request, the official CLI must already be signed in using ChatGPT. Run `codex login` yourself to sign in; `sign_in` and `auth_status` refer to the separate legacy still-image route. The adapter checks native CLI login status on demand and refuses API-key authentication. It forwards only necessary OS/runtime environment variables, not API keys, external provider overrides, or copied tokens. The native CLI uses its normal account usage limits; requests may be denied by the service. No paid fallback is attempted.
- Each native request is one isolated ephemeral CLI session: read-only shell sandbox, no user config, memory, subagents or web search; documented shell/apps/plugins/remote-plugin feature switches are disabled for that invocation. Only native image-generation completion within the unique thread is accepted. Reference images are validated and passed as controlled temporary still files; originals are not modified. Bounded child output, timeout, cancellation and process-tree cleanup enforce fail-closed behavior. The adapter reads a single regular native GIF from the confirmed thread's generated-image directory, rejects other formats, malformed or oversized data, and does not trust model-supplied paths or assemble frames. Native Codex may retain its own generated artifact and ordinary sign-in/usage state; the MCP removes its scratch references.
- **Live verification:** on the installed macOS ChatGPT desktop bundle (Codex CLI 0.180.0-alpha.5.1), real `generate_image` and `edit_image` MCP calls each returned a genuine three-frame GIF with 250 ms delays and loop count 0. FFmpeg independently decoded all frames and confirmed three distinct pixel hashes per GIF; saved bytes matched the native artifacts and retrieved MCP resources. Offline tests also cover route isolation, still references, malformed/static results, timing, API-key-login denial, quota/reset, timeout and no fallback. Actual native CLI/service access on Windows/Linux and other versions/accounts is not guaranteed. The original legacy provider remains still-image-only. If the native service refuses GIF or returns a still/sprite sheet, the MCP reports failure without retry or silent substitution.

When the selected adapter explicitly advertises support for the requested operation (`generate` or `edit`), its tool schema adds the following controls. They are not available with the legacy provider alone.

| Parameter | Accepted values | Default |
|---|---|---|
| `output_format` | `gif`, or use `.gif` in `output_path` or provide `gif` options | PNG for ordinary still-image requests |
| `gif` | Object, e.g. `{ "frame_count": 9, "frame_duration_ms": 200 }`; `{}` requests defaults | Omitted |
| `gif.frame_count` | Integer from 2–16 | 9 |
| `gif.frame_duration_ms` | Integer from 20–2000, rounded to the nearest 10 ms | 200 |
| `n` | Exactly `1` for GIF requests | 1 |

For a capable adapter, `edit_image` can guide a new animation using still-image references (PNG, JPEG or WebP). GIF files/IDs are **not** supported as edit inputs. GIF options and an explicit PNG/JPEG destination conflict. This is native prompt-to-GIF, not local frame assembly, and it never renames a still image with a `.gif` extension or flattens an animated response.

The original GIF bytes are saved losslessly with `.gif`, `image/gif`, SHA-256 verification, a scoped ID and history entry. The optional preview is a **static first frame** JPEG, not a motion preview; open the full saved file to review animation. `imagegen://images/{id}` returns exact file bytes through 6 MiB inclusive; larger valid assets return a static JPEG preview instead, leaving the full original file on disk.

Actual decoded animation properties are reported in `structuredContent.images[].animation` (or `unsaved[].animation` when the selected save fails), as well as in scoped history if enabled. Example from a **synthetic** three-frame fixture:

```json
{
  "animation": {
    "frame_count": 3,
    "frame_durations_ms": [250, 250, 250],
    "frame_duration_ms": 250,
    "duration_ms": 750,
    "loop_count": 0
  }
}
```

`frame_duration_ms` is omitted when actual frame delays differ; `duration_ms` is the sum of encoded delays for one pass. `loop_count` is the encoded loop extension value (`0` means infinite looping, omitted if no marker). A valid result with timing/frame count different from the request or no infinite-loop marker is preserved with a warning, not regenerated. Unsupported, malformed, static, oversized or invalid-timing GIFs fail without flattening or automatic retry. The decoder validates GIF headers, complete LZW raster data, palettes, interlace, disposal, frame rectangles and transparency. Bounds: 64 MiB encoded, 16 frames, 16,384 pixels per edge, 24 million pixels per logical canvas, 48 million aggregate logical-canvas pixels, and one million GIF sub-blocks. Frame delays for generated animation must be 20–2000 ms. The decoder rejects truncated/malformed data, unsupported rendering/control extensions and bytes following the GIF trailer. It permits only the single zero padding byte emitted by common FFmpeg encoders at byte-aligned LZW end-of-information, while still requiring the exact decoded pixel count and a valid sub-block terminator.

The CLI parses `--gif`, `--format gif`, `--frame-count <2-16>` and `--frame-duration-ms <20-2000>`. These require a compatible discovered or explicitly selected native CLI; otherwise they fail closed before the legacy provider is called. The [official OpenAI native GIF API documentation](https://developers.openai.com/api/docs/guides/image-generation#generate-animated-gif-output) is for a separate, authorized API project. No such adapter or billing setup is shipped.

## remove_background

A local chroma-key cutout, ported to TypeScript from the Codex skill's `scripts/remove_chroma_key.py`. It uses the same algorithm, makes no network call and costs no quota.

| Parameter | Type | Default | Description |
|---|---|---|---|
| `input_path` | string | required | PNG or JPEG |
| `output_path` | string (`.png`) | `<input>-transparent.png` | Never overwrites unless `overwrite: true` |
| `key_color` | `#rrggbb` | auto | When omitted, the median of a 6 px border band |
| `soft_matte` | bool | `true` | Smoothstep alpha between `transparent_threshold` and `opaque_threshold`, combined with key-channel dominance |
| `despill` | bool | `true` | Caps key-coloured channels on semi-transparent pixels |
| `tolerance` | 0–255 | `12` | Hard key (`soft_matte: false`): the maximum per-channel distance treated as background |
| `transparent_threshold` | 0–255 | `12` | Soft matte: at or below this distance a pixel is fully transparent |
| `opaque_threshold` | 0–255 | `96` | Soft matte: at or above this distance a pixel is fully opaque |
| `edge_contract` | 0–16 | `0` | Erode the matte N px (3×3 minimum filter) to remove halos |
| `edge_feather` | 0–64 | `0` | Gaussian blur radius for the alpha edge |
| `overwrite`, `include_preview` | bool | `false`, `true` | As above |

The result reports the key colour it used and the percentage of fully transparent and soft-edge pixels. It warns when nothing matched the key, or when more than 97% of the image became transparent.

<p align="center">
  <img src="assets/examples/remove-background.jpg" width="78%" alt="A striped balloon generated on a flat green backdrop, and the same balloon cut out with remove_background">
  <br><sub>Real run: key auto-detected as <code>#03f902</code> · 63.8% fully transparent · 0.4% soft edge pixels.</sub>
</p>

## auth_status

| Parameter | Default | Description |
|---|---|---|
| `check_usage` | `true` | Also fetch `GET /backend-api/wham/usage` (free) for the usage windows |

The text report covers:
- the active source, account email, plan and account suffix;
- when the token expires;
- the usage windows, e.g. `Codex 5-hour window: 6% used, resets in 32m`;
- any sign-in in progress, and the outcome of the last one;
- every credential source with its state: `✓` ready, `·` missing, `✗` expired or unusable, `-` disabled.

## sign_in

| Parameter | Default | Description |
|---|---|---|
| `method` | `browser` | `browser`: an authorize link that redirects to `http://localhost:1455` on this machine. `device`: a code to enter at `https://auth.openai.com/codex/device` from any device. |
| `open_browser` | `true` | Try to open the link on this machine |
| `force` | `false` | Start a new sign-in even when one already exists, e.g. to switch account or workspace |

The tool returns the link or code **immediately**, and the sign-in completes in the background. Only one sign-in runs at a time, so a second call returns the pending one. The model should relay the link or code verbatim, then call `auth_status` to confirm. [How sign-in works →](AUTH.md)

## Errors

Errors come back as `isError: true` results. The text states both the problem and the next step:

| Kind | Typical message → next step |
|---|---|
| `not_signed_in` | *Not signed in to ChatGPT. Sign in by running `… login` … or call the `sign_in` tool* |
| `session_expired` | *Your sign-in was invalidated … Please sign in again.* |
| `auth_failed` | HTTP 401 means the credentials were rejected; 403 means the plan or workspace lacks the feature |
| `usage_limit` | *You've hit your ChatGPT image-generation usage limit (plus plan). It resets in 1h 12m …* → don't retry |
| `content_policy` | *The request was rejected by OpenAI's safety system: …* → rephrase |
| `invalid_request` · `invalid_input` · `unsupported` | Bad parameters, paths, formats or sizes → fix the arguments |
| `server_error` · `network` · `timeout` | A generation POST may have consumed quota. No automatic ambiguous retry by default; verify outcome before retrying. |
| `blocked` | Service access denied; stop rather than attempting to bypass the restriction. |

The ChatGPT request id (`x-codex-imagegen-request-id`) is appended when available.

## Resources

| URI | Type | Content |
|---|---|---|
| `imagegen://capabilities` | `application/json` | Offline provider/capability profile; no entitlement check. |
| `imagegen://history` | `application/json` | Up to 50 visible scoped entries, newest first, subject to history mode. |
| `imagegen://images/{id}` | image blob | Verified in-scope, unchanged artifact bytes up to 6 MiB, or a static JPEG preview above that threshold. GIF originals retain all frames on disk. Legacy/changed IDs require explicit file selection. |
| `imagegen://skill/SKILL.md`, `imagegen://skill/references/*.md` | `text/markdown` | The bundled skill, for clients without Agent Skills support |

History is appended to `$CODEX_IMAGEGEN_HOME/history.jsonl` unless off; metadata mode strips prompts/input labels from new writes and reads. These modes do not retroactively erase records or imply provider retention settings.

## Prompts

| Prompt | Arguments | Expands to |
|---|---|---|
| `generate` | `description` | A request to use `generate_image` with the skill's workflow checklist |
| `edit` | `image`, `change` | A request to use `edit_image` with invariant-preserving instructions |

In opencode they appear as `/imagegen:generate` and `/imagegen:edit`.

## Progress, timeouts and cancellation

```mermaid
sequenceDiagram
    participant C as MCP client
    participant S as imagegen server
    participant B as ChatGPT backend
    C->>S: tools/call (with a progress token)
    S->>B: POST /images/generations
    loop every 5 s
        S-->>C: notifications/progress, which resets the client's request timeout
    end
    B-->>S: PNG after 15–60 s
    S-->>C: result
    Note over C,S: notifications/cancelled aborts the HTTP request immediately
```

- **Progress:** while a request runs, the server sends a progress notification every 5 s, provided the client supplied a progress token. opencode supplies one and resets its request timeout on each notification (`resetTimeoutOnProgress`), so 15–60 s generations never hit its 60 s default.
- **Timeout:** the backend request itself times out after `CODEX_IMAGEGEN_TIMEOUT_MS`, 300 s by default.
- **Cancellation:** cancelling the tool call aborts the HTTP request.

---

<p align="center"><a href="README.md">← Docs home</a> &nbsp;·&nbsp; <a href="AUTH.md">Authentication →</a></p>
