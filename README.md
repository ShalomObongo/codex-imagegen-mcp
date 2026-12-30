<p align="center">
  <img src="docs/assets/hero.jpg" width="100%" alt="Codex ImageGen MCP — a 1930s travel-poster illustration: an enormous empty picture frame stands on a desert plain and frames a rising sun behind a peak, while a small train runs along a railway toward it">
</p>

<p align="center">
  <b>Desktop-inspired image and animated GIF workflows for MCP clients.</b><br>
  Generate and edit images from opencode, Claude Code, Codex, Cursor, VS Code, Gemini CLI and 20 more tools.<br>
  Native GIF via a compatible official Codex CLI; legacy still-image compatibility. No automatic paid API fallback.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/codex-imagegen-mcp"><img alt="npm version" src="https://img.shields.io/npm/v/codex-imagegen-mcp?style=flat-square&label=npm&color=A6553B"></a>
  <a href="https://github.com/ShalomObongo/codex-imagegen-mcp/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/ShalomObongo/codex-imagegen-mcp/ci.yml?branch=main&style=flat-square&label=CI"></a>
  <img alt="MCP stdio server" src="https://img.shields.io/badge/MCP-stdio%20server-2A2523?style=flat-square">
  <img alt="Node 22 or newer" src="https://img.shields.io/badge/node-%E2%89%A5%2022-4E6E63?style=flat-square">
  <img alt="Legacy compatibility" src="https://img.shields.io/badge/Legacy%20compatibility-unverified-A6553B?style=flat-square">
  <a href="LICENSE"><img alt="Apache-2.0 license" src="https://img.shields.io/badge/license-Apache--2.0-D9A05B?style=flat-square"></a>
</p>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="#see-it-work"><b>See it work</b></a> &nbsp;·&nbsp;
  <a href="docs/TOOLS.md"><b>Tools</b></a> &nbsp;·&nbsp;
  <a href="docs/AUTH.md"><b>Sign-in</b></a> &nbsp;·&nbsp;
  <a href="docs/CLIENTS.md"><b>Clients</b></a> &nbsp;·&nbsp;
  <a href="docs/README.md"><b>All docs</b></a>
</p>

<br>

> [!IMPORTANT]
> This third-party MCP is not an official ChatGPT-plan image API. The legacy PNG/JPEG integration remains unofficial and its current access is unverified; GIF uses the installed official Codex CLI with its normal account limits. [official ChatGPT plan OAuth limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) exclude hosted image generation. Do not bypass denied access. See [Desktop compatibility](docs/DESKTOP-COMPATIBILITY.md). Use the offline `capabilities` command to see supported local behavior.

## What's new in 0.3

- **Desktop compatibility profile:** `codex-imagegen-mcp capabilities` / `imagegen://capabilities` describes verified local behavior against the installed desktop 0.180.0-alpha.5.1 baseline, without contacting any service or inspecting credentials.
- **Scoped edits:** choose one to five ordered `image_ids` instead of file references; IDs verify workspace ownership and the saved bytes' SHA-256 before reuse.
- **Reliable results:** richer MIME/dimension/alpha/integrity/request metadata, bounded response and pixel handling, unsaved-result previews, active limit/reset information, and no automatic repeat after an ambiguous generation failure.
- **Local history controls:** `CODEX_IMAGEGEN_HISTORY=full|metadata|off`. No paid fallback or new authentication methods; the original v0.3.0 legacy provider remains still-image-only.

[Compatibility and migration details →](docs/DESKTOP-COMPATIBILITY.md) · [Changelog →](CHANGELOG.md)

### Native GIF animation (v0.3.2)

**Create real looping animated GIFs from prompts or still-image references.** v0.3.2 automatically enables the official native Codex CLI route when it discovers a compatible local CLI. This was verified end-to-end using the installed ChatGPT desktop bundle (Codex 0.180.0-alpha.5.1): both live prompt-to-GIF and still-reference-to-GIF produced genuine three-frame animations, 250 ms per frame, with infinite looping, distinct decoded frames and byte-identical artifact retrieval. Individual account access, CLI version and service policy may vary.

```bash
codex-imagegen-mcp capabilities
```

If `native_cli_animation.status` is `ready`, the server advertises GIF and frame/timing controls. **No additional setup** is necessary with a compatible official CLI and existing ChatGPT sign-in. Install or update Codex if the capability is unavailable, then reconnect your MCP client; use `codex login` with ChatGPT (not an API key). Default discovery prefers the macOS desktop bundle, then a trusted native executable on an absolute PATH entry. For other installations, set `CODEX_IMAGEGEN_CODEX_CLI` to the absolute official executable path. `CODEX_IMAGEGEN_NATIVE_ANIMATION=auto` is the default, `codex-cli` is a compatible explicit selection, and `off` disables GIF discovery entirely. Global installers also accept `--env CODEX_IMAGEGEN_NATIVE_ANIMATION=off`.

Choose `output_format: "gif"` (or a `.gif` destination) and optionally `gif: { "frame_count": 3, "frame_duration_ms": 250 }`, with `n: 1`. The [official Codex CLI animation opt-in](https://learn.chatgpt.com/docs/changelog?date=2026-11-13) is applied for each isolated native request, never persisted to your Codex settings. The official CLI handles its own sign-in and usage; no copied tokens, private GIF endpoint or paid fallback. PNG/JPEG remain on the original legacy route. The MCP accepts genuine native GIFs only, verifies and preserves their bytes, and returns a static first-frame preview. No local animation assembly, static-image substitution, or automatic retry.

[Setup, constraints and results →](docs/TOOLS.md#native-gif-animation-provider-dependent)

## What it does

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/assets/badges/signin.png" width="76" alt=""><br>
      <b>Legacy integration, no paid fallback</b><br>
      Historical integrations may be unavailable under current provider or workspace policy. No public Images API or automatic paid fallback is included.
    </td>
    <td width="33%" valign="top">
      <img src="docs/assets/badges/clients.png" width="76" alt=""><br>
      <b>One installer, 25+ tools</b><br>
      <code>npx -y codex-imagegen-mcp install</code> finds your coding tools, shows every file it will touch, and edits only its own entry, keeping your comments.
    </td>
    <td width="33%" valign="top">
      <img src="docs/assets/badges/transparency.png" width="76" alt=""><br>
      <b>Real transparent PNGs</b><br>
      Ask for <code>background: "transparent"</code> and get genuine alpha, checked on every file. A local chroma-key tool handles the rest.
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/assets/badges/aspect.png" width="76" alt=""><br>
      <b>Any canvas shape</b><br>
      Eleven aspect ratios from 21:9 to 9:21, and up to four variants of a prompt in parallel.
    </td>
    <td width="33%" valign="top">
      <img src="docs/assets/badges/versions.png" width="76" alt=""><br>
      <b>Saves into your project, safely</b><br>
      Paths resolve to your workspace. An existing file is never overwritten; you get <code>hero-2.png</code> instead.
    </td>
    <td width="33%" valign="top">
      <img src="docs/assets/badges/skill.png" width="76" alt=""><br>
      <b>Codex's own playbook</b><br>
      Ships the Codex app's <code>imagegen</code> skill as <code>imagegen-mcp</code>, adapted to these tools: prompt structure, edit invariants, save rules.
    </td>
  </tr>
</table>

## See it work

Two real opencode sessions in a scratch project. The images are exactly what came back:

<p align="center">
  <img src="docs/assets/examples/real-session.jpg" width="100%" alt="Three real outputs: a transparent cartoon cactus sticker, the same sticker edited to wear a straw hat, and a 16:9 photographic hero of a cactus shop at sunset">
</p>

> **You:** I need a sticker-style illustration of a cute cartoon cactus with a transparent background for this project. Save it as `assets/cactus-sticker.png`.
>
> **opencode** · `openai/gpt-5.5` loads the skill → `imagegen_generate_image` with `background: "transparent"` → *"Saved `assets/cactus-sticker.png`, 1254×1254 PNG with a transparent background."*
>
> **You:** Make a 16:9 hero banner for the Cactus Shop landing page, and a variant of the sticker where the cactus wears a tiny straw hat. Keep everything else identical.
>
> **opencode** · `github-copilot/claude-sonnet-5` → `imagegen_auth_status` → `imagegen_generate_image` (`aspect_ratio: "16:9"`) and `imagegen_edit_image` (`images: ["assets/cactus-sticker.png"]`) in parallel → both saved, the edit with *"transparent background (alpha verified)"*.

**One prompt, three canvases.** `aspect_ratio` doesn't crop. The service composes a new picture for each shape:

<p align="center">
  <img src="docs/assets/examples/aspect-ratios.jpg" width="100%" alt="The same travel-poster prompt of a train crossing a trestle bridge, generated at 1:1 (1254×1254), 16:9 (1672×941) and 9:16 (941×1672)">
</p>

**A green screen becomes alpha on your machine.** `remove_background` keys out a flat backdrop locally, with no network call and no quota:

<p align="center">
  <img src="docs/assets/examples/remove-background.jpg" width="82%" alt="A striped hot-air balloon generated on a flat green backdrop, and the same balloon cut out onto a transparent checkerboard">
</p>

> [!TIP]
> Every image in this repository was made with codex-imagegen-mcp itself. That covers the posters, the badges, the logo and the examples; the installer screenshots are real terminal output. The prompts and the art-direction record are in [docs/assets](docs/assets/README.md).

## Quick start

> [!NOTE]
> You need **Node.js 22+** and a **ChatGPT plan that includes Codex** (Plus, Pro, Business, Enterprise, Edu…). Native Codex image generation is not available on the Free plan; eligibility for native use does not establish third-party API access.

**1 · Run the installer.** npx fetches the latest release, so there's nothing to install first. The installer finds the coding tools on this machine, shows exactly which files it will create or change, and writes nothing until you confirm. Each config keeps its comments and formatting.

```bash
npx -y codex-imagegen-mcp install
```

<p align="center">
  <img src="docs/assets/screens/installer-pick.png" width="100%" alt="The interactive installer: it found 10 of 25 supported tools and lists them grouped as terminal agents and editors, with the detected ones pre-selected">
</p>

The configs it writes start the server through npx as well; npm downloads it on first use and caches it. The installer also runs without questions, for scripts and dotfiles:

```bash
npx -y codex-imagegen-mcp install opencode cursor claude-code   # named tools (see --list)
npx -y codex-imagegen-mcp install --all --dry-run               # every detected tool, preview only
```

<details>
<summary>Prefer a global install, the GitHub release, or a source checkout?</summary>
<br>

A global install gives you the short `codex-imagegen-mcp` command. The installer then writes an absolute Node path instead of npx, which starts faster and doesn't depend on npx. That suits GUI apps like Claude Desktop and Cursor best:

```bash
npm install --global codex-imagegen-mcp
codex-imagegen-mcp install
```

The same package is attached to every [GitHub release](https://github.com/ShalomObongo/codex-imagegen-mcp/releases) with a signed build-provenance attestation:

```bash
npm install --global https://github.com/ShalomObongo/codex-imagegen-mcp/releases/latest/download/codex-imagegen-mcp.tgz
```

From source:

```bash
git clone https://github.com/ShalomObongo/codex-imagegen-mcp.git && cd codex-imagegen-mcp
npm ci && npm run build
npm link                                  # puts `codex-imagegen-mcp` on your PATH
```

</details>

**2 · Sign in with ChatGPT.** The installer offers this at the end. Skip it if Codex or opencode is already signed in with ChatGPT.

```bash
npx -y codex-imagegen-mcp login           # opens the browser; use --device on a headless machine
```

**3 · Check, then ask for pictures**

```bash
npx -y codex-imagegen-mcp doctor          # Node, credentials, quota, and every tool it's installed in
```

```text
you › Make a 16:9 hero image of a lighthouse at dusk and save it to assets/hero.png
```

> [!TIP]
> From here on, commands use the short `codex-imagegen-mcp` from a global install. Without one, run them through npx the same way, for example `npx -y codex-imagegen-mcp status`.

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant A as Your agent<br/>(opencode, Claude Code…)
    participant M as imagegen MCP server<br/>(local · stdio)
    participant O as auth.openai.com
    participant C as chatgpt.com<br/>/backend-api/codex
    A->>M: generate_image {prompt, aspect_ratio, background}
    M->>M: pick credentials: own sign-in → Codex → opencode
    opt token expires within 5 minutes
        M->>O: refresh (under a cross-process lock)
        O-->>M: new access token + rotated refresh token
    end
    M->>C: POST /images/generations · Bearer token · ChatGPT-Account-ID
    loop every 5 s while the image renders
        M-->>A: progress notification (keeps the client's timeout alive)
    end
    C-->>M: PNG + usage headers
    M->>M: save without overwriting · verify alpha · build preview
    M-->>A: path, size, background + a 1024 px preview
```

The existing legacy still-image adapter mirrors the observed Codex request shape. Desktop changes and service capabilities are not third-party access or upgrade guarantees. [How that was reverse-engineered →](docs/BACKEND.md)

## Signing in

| You already have… | What happens |
|---|---|
| **Codex** (CLI or desktop app) signed in with ChatGPT | Works immediately. The server borrows `~/.codex/auth.json` **read-only**. |
| **opencode** signed in with *OpenAI → ChatGPT Plus/Pro* | Works immediately. It borrows `~/.local/share/opencode/auth.json` read-only. |
| Neither, or you want an independent sign-in | Run `codex-imagegen-mcp login`, or ask your agent to call the `sign_in` tool. |

```bash
codex-imagegen-mcp login            # browser → sign in → "You're signed in to Codex ImageGen MCP"
codex-imagegen-mcp login --device   # SSH/headless: enter a code at auth.openai.com/codex/device
codex-imagegen-mcp status           # account, plan, credential source and usage windows
codex-imagegen-mcp logout           # remove and revoke this tool's own sign-in
```

> [!IMPORTANT]
> OpenAI refresh tokens are **single-use**. The legacy integration never refreshes or modifies borrowed sign-ins. The native animation route lets the official Codex CLI manage its own login. The legacy MCP’s own tokens are stored `0600` and refreshed under a lock shared by its processes. [Authentication in depth →](docs/AUTH.md)

## Tools

| Tool | What it does | Key parameters |
|---|---|---|
| `generate_image` | A new PNG/JPEG or [native animated GIF](docs/TOOLS.md#native-gif-animation-provider-dependent) from a prompt | `prompt` · `aspect_ratio` · `background` · `n` · `output_path` · `output_format` · `gif` (provider-dependent) |
| `edit_image` | Edit images using 1–5 ordered explicit references; animate still images with the native CLI | `images` **or** `image_ids` · `prompt` · same options |
| `remove_background` | Cut a flat backdrop out locally (no quota) | `input_path` · `key_color` (auto) · `output_path` |
| `auth_status` | Sign-in, plan, credential source, usage windows | `check_usage` |
| `sign_in` | Start a ChatGPT sign-in and return a link or code for you | `method` (`browser` · `device`) |

**Animation availability:** a compatible installed official Codex CLI activates GIF automatically. `output_format: "gif"`, `gif.frame_count` and `gif.frame_duration_ms` become available in `generate_image` and `edit_image`; use `imagegen://capabilities` to check local readiness. Live native generation and reference editing were verified on the desktop baseline, but each user’s account/service access is checked at request time. PNG/JPEG continue to use the original route; opt out with `CODEX_IMAGEGEN_NATIVE_ANIMATION=off`. [Animation reference →](docs/TOOLS.md#native-gif-animation-provider-dependent)

The server also exposes the offline `imagegen://capabilities` resource, scoped `imagegen://history`, `imagegen://images/{id}` and `imagegen://skill/*`, and the prompts `generate` and `edit`. In opencode the prompts appear as `/imagegen:generate` and `/imagegen:edit`. [Full reference →](docs/TOOLS.md)

## From the terminal

The CLI uses the same engine as the MCP tools:

```bash
codex-imagegen-mcp generate "a watercolor fox in a snowy forest" -a 16:9 -o art/fox.png
codex-imagegen-mcp generate "Image 1: add a tiny straw hat; keep everything else" \
  -i assets/cactus.png -b transparent -o assets/cactus-hat.png
codex-imagegen-mcp generate "a simple looping fox animation" --gif --frame-count 3 --frame-duration-ms 250 -o art/fox.gif
codex-imagegen-mcp remove-bg sprite-on-green.png -o sprite.png
codex-imagegen-mcp config zed              # print a tool's config snippet to add by hand
```

The CLI recognizes `--gif`, `--format gif`, `--frame-count` and `--frame-duration-ms`. With a compatible official Codex CLI discovered locally, the native route is automatically enabled. Without a ready CLI, GIF fails before contacting the legacy provider. Use `capabilities` to check readiness and `CODEX_IMAGEGEN_NATIVE_ANIMATION=off` to disable discovery.

## Supported tools

| | |
|---|---|
| **Terminal agents** | OpenCode · Claude Code · Codex · Gemini CLI · GitHub Copilot CLI · Amp · Goose · Factory Droid · Qwen Code · JetBrains Junie · Augment (Auggie) |
| **Editors & IDEs** | Cursor · VS Code, Insiders and VSCodium · Devin Desktop (formerly Windsurf) · Zed · Kiro · Google Antigravity · Visual Studio (Windows) |
| **Desktop apps** | Claude Desktop, with the skill as an uploadable zip |
| **Editor extensions** | Cline · Zoo Code / Roo Code · Kilo Code |
| **By hand** | JetBrains AI Assistant (the installer prints the JSON to paste) · anything else: `codex-imagegen-mcp config <tool>` |

Each tool gets its own config format, timeout field and skill folder. `install --list` shows which ones are on your machine. [Files, timeouts and skill folders per tool →](docs/CLIENTS.md#supported-tools)

## Documentation

<table>
  <tr>
    <td width="33%" valign="top">
      <a href="docs/TOOLS.md"><img src="docs/assets/thumbs/banner-tools.jpg" alt="Tools"></a><br>
      <b><a href="docs/TOOLS.md">Tools</a></b><br>
      Every tool, parameter, result field, resource and error.
    </td>
    <td width="33%" valign="top">
      <a href="docs/AUTH.md"><img src="docs/assets/thumbs/banner-auth.jpg" alt="Authentication"></a><br>
      <b><a href="docs/AUTH.md">Authentication</a></b><br>
      PKCE and device-code sign-in, token rotation, borrowing, security.
    </td>
    <td width="33%" valign="top">
      <a href="docs/CLIENTS.md"><img src="docs/assets/thumbs/banner-clients.jpg" alt="Clients"></a><br>
      <b><a href="docs/CLIENTS.md">Clients</a></b><br>
      The installer, and the 25+ supported tools: files, timeouts, skills.
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <a href="docs/BACKEND.md"><img src="docs/assets/thumbs/banner-backend.jpg" alt="Backend"></a><br>
      <b><a href="docs/BACKEND.md">Backend</a></b><br>
      How Codex's image generation really works: extracted and measured.
    </td>
    <td width="33%" valign="top">
      <a href="docs/ARCHITECTURE.md"><img src="docs/assets/thumbs/banner-architecture.jpg" alt="Architecture"></a><br>
      <b><a href="docs/ARCHITECTURE.md">Architecture</a></b><br>
      Modules, the request flow and the design decisions behind them.
    </td>
    <td width="33%" valign="top">
      <a href="docs/DEVELOPMENT.md"><img src="docs/assets/thumbs/banner-development.jpg" alt="Development"></a><br>
      <b><a href="docs/DEVELOPMENT.md">Development</a></b><br>
      Build, the mock-backed test suite, live testing, the release pipeline.
    </td>
  </tr>
</table>

## FAQ

<details>
<summary><b>Does it cost anything?</b></summary>
<br>

No separate paid API fallback is implemented. The legacy integration has historically consumed ChatGPT plan quota, but access and current limits are not verified. `codex-imagegen-mcp status` (or the `auth_status` tool) shows the 5-hour and weekly windows, and checking them uses no quota.

</details>

<details>
<summary><b>Is the output the same as Codex's built-in image tool?</b></summary>
<br>

Yes. The endpoint, request body and auth headers are identical to the ones the Codex desktop app sends. The service picks the model, resolution and quality itself, for Codex and for this server alike.

</details>

<details>
<summary><b>Can I choose <code>gpt-image-2.5</code>, an exact size or a quality level?</b></summary>
<br>

Not with a ChatGPT sign-in. The service ignores `model`, `size`, `quality` and `n`. Historical measurements in September are not a current service guarantee. The tools do not expose those controls; no paid API fallback is implemented. Choose the shape with `aspect_ratio`; for exact pixels, resize or crop afterwards. Selecting a model explicitly requires the billed OpenAI Platform API, which is out of scope by design. [The measurements →](docs/BACKEND.md#newer-image-models)

</details>

<details>
<summary><b>Where do images go?</b></summary>
<br>

They go to `output_path`, relative to your workspace, when you give one. Otherwise they land in the image library at `~/.local/share/codex-imagegen-mcp/images/<date>/`. Saved outputs are recorded in scoped `imagegen://history` unless history is off. Existing files are never replaced unless you pass `overwrite: true`. If a save fails, the result explicitly says so and can return a preview without an invented path or a second generation.

</details>

<details>
<summary><b>Will it sign me out of Codex or opencode?</b></summary>
<br>

No. Borrowed sign-ins are read-only: they're used while their access token is valid and are never refreshed or written. Its own sign-in (`login`) is independent. [Why that matters →](docs/AUTH.md#why-borrowed-sign-ins-are-read-only)

</details>

<details>
<summary><b>Is this official?</b></summary>
<br>

No. It is a legacy compatibility integration, not an officially supported third-party image-generation API. OpenAI’s [ChatGPT-plan OAuth preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) exclude hosted image generation. Service access is unverified; use native Codex for its supported workflows and do not bypass denied access.

</details>

<details>
<summary><b>Is the npm package really built from this repository?</b></summary>
<br>

Yes, and you can check. The [release pipeline](docs/DEVELOPMENT.md#releasing) builds each release once, from a tagged commit on `main`, and tests it on Linux, macOS and Windows. It then publishes it through npm's trusted publishing, so no token is involved. The npm package and the GitHub release tarball are the same file, and both carry signed provenance that names the tag and commit:

```bash
npm audit signatures        # in a project that depends on codex-imagegen-mcp
gh attestation verify codex-imagegen-mcp-X.Y.Z.tgz --repo ShalomObongo/codex-imagegen-mcp
```

[Release integrity →](.github/SECURITY.md#release-integrity)

</details>

## Configuration

<details>
<summary>Environment variables</summary>
<br>

| Variable | Default | Purpose |
|---|---|---|
| `CODEX_IMAGEGEN_HOME` | `~/.local/share/codex-imagegen-mcp` | Credentials, history, logs and the default image library |
| `CODEX_IMAGEGEN_HISTORY` | `full` | `metadata` suppresses prompt/input history and neutralizes generated filenames; `off` disables new history writes and reads/ID lookup. Existing files remain on disk. |
| `CODEX_IMAGEGEN_OUTPUT_DIR` | `$CODEX_IMAGEGEN_HOME/images` | Where images go when no `output_path` is given |
| `CODEX_IMAGEGEN_CREDENTIALS` | `auto` | `auto` (own → Codex → opencode), or pin `own`, `codex` or `opencode` |
| `CODEX_IMAGEGEN_TIMEOUT_MS` | `300000` | Per-request timeout for the image service / native CLI |
| `CODEX_IMAGEGEN_NATIVE_ANIMATION` | `auto` | Detect compatible native Codex CLI for GIF only; `codex-cli` explicit selection; `off` disables detection. Account access checked on request. |
| `CODEX_IMAGEGEN_CODEX_CLI` | auto-discover | Optional absolute official Codex executable path (not a shell command) |
| `CODEX_IMAGEGEN_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent`; the log is `$CODEX_IMAGEGEN_HOME/server.log` |
| `CODEX_IMAGEGEN_NO_BROWSER` | unset | Never open a browser automatically |
| `CODEX_HOME` | `~/.codex` | Where to look for a Codex sign-in |
| `CODEX_IMAGEGEN_ORIGINATOR` | `codex-imagegen-mcp` | The `originator` identifying this client to OpenAI |

Test-only overrides: `CODEX_IMAGEGEN_BASE_URL`, `CODEX_IMAGEGEN_USAGE_URL`, `CODEX_IMAGEGEN_AUTH_ISSUER`, `CODEX_IMAGEGEN_CLIENT_ID`, `CODEX_IMAGEGEN_OPENCODE_AUTH_FILE`.

</details>

## Troubleshooting

Start with the offline `codex-imagegen-mcp capabilities` command to check local options. For connection diagnostics you can run `codex-imagegen-mcp doctor`. It checks Node, the data directory, credentials, backend reachability and quota, the sign-in ports, every tool that has imagegen configured, and the skill copies.

<details>
<summary>Common problems</summary>
<br>

| Symptom | Fix |
|---|---|
| `Not signed in` | `codex-imagegen-mcp login` (or `--device`), or open Codex/opencode once so their sign-in refreshes |
| `usage limit … resets in …` | Wait for the reset; `status` shows the windows |
| `ports 1455 and 1457 are busy` | Another Codex or opencode login is waiting. Finish it, or use `login --device` |
| `Device-code sign-in is not enabled` | ChatGPT → Settings → Security → allow device code authorization for Codex |
| Tools missing in a client | Run `doctor`, re-run `install <tool>`, then restart the tool (`install --list` shows the ids) |
| `conflict` in the installer | Another server already uses the name `imagegen`: pass `--name`, or `--force` to replace it |
| An opaque result despite `transparent` | Retry, or generate on a flat `#00FF00` backdrop and run `remove_background` |
| `npm error ETARGET` · `No matching version found` | The release is minutes old: npm takes a minute or two to serve a new version to installs. Wait and retry; `npx --prefer-online -y codex-imagegen-mcp install` also skips npm's local metadata cache |

Still stuck? See [getting help](.github/SUPPORT.md).

</details>

## Contributing

Bug reports, docs fixes, support for more clients and backend measurements are welcome. Start with [CONTRIBUTING.md](.github/CONTRIBUTING.md); security issues go through [SECURITY.md](.github/SECURITY.md), never public issues. Every release is listed in the [changelog](CHANGELOG.md).

---

<p align="center">
  <img src="docs/assets/logo.png" width="64" alt="The Codex ImageGen MCP emblem: a sun rising behind a peak"><br>
  <a href="CHANGELOG.md">Changelog</a> &nbsp;·&nbsp;
  <a href=".github/CONTRIBUTING.md">Contributing</a> &nbsp;·&nbsp;
  <a href=".github/SECURITY.md">Security</a> &nbsp;·&nbsp;
  <a href=".github/CODE_OF_CONDUCT.md">Code of Conduct</a> &nbsp;·&nbsp;
  <a href=".github/SUPPORT.md">Support</a><br>
  <sub>
    Unofficial; not affiliated with or endorsed by OpenAI. Legacy service access and quota behavior are unverified and subject to account/workspace policy and OpenAI’s Terms of Use.<br>
    Generated images carry OpenAI's C2PA provenance metadata. Apache-2.0; the bundled skill is adapted from OpenAI Codex (Apache-2.0), see <a href="NOTICE">NOTICE</a>.
  </sub>
</p>
