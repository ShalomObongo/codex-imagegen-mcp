# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2026-12-30

### Added
- Native animated GIF generation and reference editing directly on the image endpoints already used for stills (`output_format`, `frame_count`, `frame_duration_ms`), with the same sign-in, usage limits and error handling. Live-verified on one ChatGPT Plus account through the packed MCP server; the service chose a 440×440 canvas. Access is checked by the service on each request, and a still image returned for a GIF request is rejected without retry or substitution.

### Removed
- The 0.3.2 Codex CLI adapter, its executable discovery and `CODEX_IMAGEGEN_CODEX_CLI`. Codex CLI is no longer needed for GIF. `CODEX_IMAGEGEN_NATIVE_ANIMATION=off` still turns GIF off, and `auto` or `codex-cli` keep it on.

## [0.3.2] - 2026-12-30

### Added
- Live native animated GIF generation and still-reference-guided editing through the official Codex CLI, using OpenAI’s documented per-session animation opt-in and normal ChatGPT authentication. Verified both actual live MCP calls on desktop CLI 0.180.0-alpha.5.1: three distinct frames with 250 ms delays, infinite loop, original byte preservation and matching native artifact/resource hashes. Account and CLI/service availability can vary.
- Automatic detection of a compatible native CLI for GIF (`CODEX_IMAGEGEN_NATIVE_ANIMATION=auto` or unset), explicit selection (`codex-cli` and optional absolute `CODEX_IMAGEGEN_CODEX_CLI`), and opt-out (`off`). Discovery is bounded, uses normal local version/help/feature listing, and excludes unsafe project/temp/world-writable candidates. PNG/JPEG retain their independent legacy route.
- Ephemeral native CLI execution, isolated still references, scoped native artifact validation, timeout and cancellation; no direct private GIF endpoint, credential copying, separate paid API, static-image substitution or automatic retry. Fail closed when the native service rejects or returns a non-GIF result.
- Permanent offline synthetic CLI integration and routing tests, including still-image regressions, GIF generation/edits, verified frame and resource metadata, malformed/static/artifact rejection, API-key login denial, quota handling and no fallback.

## [0.3.1] - 2026-12-29

### Added
- Provider-neutral native GIF animation request and result pipeline, gated per operation by explicit adapter capabilities. Supports 2–16 frames and 20–2000 ms requested frame timing, defaults 9/200, one animation per call; tested against a synthetic offline adapter only. The bundled legacy provider remains GIF-disabled and rejects requests before network access. No new live provider, paid fallback or flag override; issue #16 remains open.
- Dependency-free bounded GIF decoder validates actual LZW raster data, transparency, disposal, interlace, frame delays, loop marker and dimensions. Preserve original GIF bytes, SHA-256, scoped history and verified animation metadata; previews are static first frames.

### Changed
- Inline artifact resources limit raw blobs to 6 MiB (larger valid assets use static previews without altering originals), to leave room for base64 expansion.

### Fixed
- Accept the single zero padding byte emitted by FFmpeg at byte-aligned GIF LZW end-of-information, while still validating exact pixel count, end code, block terminator and payload bounds.

## [0.3.0] - 2026-12-29

### Security
- Stage reviewed compatible transitive dependency security updates (including Hono and body-parser).
- Bound image transfer size and decoded dimensions; scope and verify artifact IDs; avoid overwriting linked file contents and avoid persisting remote URLs in history labels.
- Retry bounded lock sharing violations without entering a protected section unless the lock is acquired.

### Added
- Installed desktop compatibility profile via offline CLI and MCP resource, explicit ordered artifact-ID edits, structured service metadata, unsaved-result previews and history privacy settings.

### Changed
- Update the pinned setup-node action to 7.2.0, subject to the same full release CI gates.
- Legacy provider availability is explicitly unverified; no separately billed fallback, experimental flags or new backend authentication. Default generation retries stop after ambiguous network/server failures. Older history IDs need explicit file selection.

## [0.2.3] - 2026-10-22

### Changed
- Update the MCP SDK from 1.30.0 to 1.32.1, smol-toml from 1.9.0 to 1.9.1, and Zod from 4.6.5 to 4.6.6.
- Update Node.js type definitions from 26.6.2 to 26.6.3.
- Update pinned GitHub Actions for Node.js setup and artifact upload/download.

### Security
- Update the transitive Hono dependency from 4.13.8 to 4.13.13, including upstream security fixes.

## [0.2.2] - 2026-09-23

### Changed
- Documentation:
  - The README's troubleshooting covers `npm error ETARGET` right after a release.
  - A new FAQ entry, and a Release integrity section in SECURITY, explain how releases are built and how to verify one yourself.
  - DEVELOPMENT lists the repository settings the release pipeline relies on, and warns against running `npx` inside the checkout.
- The npm description and keywords mention the installer and more of the supported tools.

## [0.2.1] - 2026-09-23

Continuous delivery: releases are one click, and verified before and after publishing.

### Added
- **A release pipeline.** *Prepare release* (or `gh workflow run prepare-release.yml -f bump=patch`) bumps the version and turns the `[Unreleased]` notes into the new version's changelog section. It waits for CI to pass on `main`, pushes the release commit and tag in one atomic push, and starts the Release workflow on the tag. There:
  - the full test matrix runs on the tag;
  - the tarball is built once, with signed build provenance, and installed and started on Linux, macOS and Windows before anything is published;
  - the GitHub release and the npm package publish that same file, the latter through trusted publishing;
  - a final stage installs the published version through `npx` on all three systems. It checks that npm's provenance names the release workflow, the tag and its commit, and that npm and GitHub serve byte-identical tarballs. It also runs `npm audit signatures` and `gh attestation verify`.

  Every stage can be re-run safely. Pre-releases (`-rc.N`) go to npm's `next` tag. Publishing deploys to the `github-releases` and `npm` environments, which accept only `v*` tags.
- **An end-to-end smoke test** (`scripts/smoke.ts`), run by CI on Linux, macOS and Windows for every push. In a throwaway home it installs the packed tarball, installs into 18 tools, reads every config back, and starts the server through each one over MCP, with only a GUI app's `PATH` for GUI apps. Then it runs `doctor` and uninstalls.
- **A weekly check of the latest release** from npm on all three systems, which catches a dependency update that breaks fresh installs.
- **A changelog lint** in CI (`release.js check`), so a malformed changelog fails the push instead of a release.
- `install --json` and `uninstall --json` report each config entry's key path (`key`), for scripts.

### Changed
- The README quick start now opens with `npx -y codex-imagegen-mcp install`, so there's nothing to install first. A global install is still available, for the short `codex-imagegen-mcp` command and an absolute-Node launch. CLIENTS and SUPPORT show the npx form too.
- Release builds no longer restore a dependency cache, as npm recommends for trusted publishing.

## [0.2.0] - 2026-09-23

One installer for every coding tool.

### Added
- **An interactive installer.** In a terminal, `codex-imagegen-mcp install`:
  - finds the coding tools on the machine and pre-selects them;
  - asks for the scope (all projects, or this project), the Agent Skill and the launch method;
  - shows a review of every file it will create or change, then applies it once you confirm;
  - prints the JSON to paste for tools configured only in their UI, offers a ChatGPT sign-in, and ends with next steps for each tool.

  `uninstall` without arguments works the same way in reverse.
- **26 supported tools.**
  - Terminal agents: OpenCode, Claude Code, Codex, Gemini CLI, GitHub Copilot CLI, Amp, Goose, Factory Droid, Qwen Code, JetBrains Junie and Augment (Auggie CLI).
  - Editors: Cursor, VS Code, VS Code Insiders, VSCodium, Devin Desktop (formerly Windsurf), legacy Windsurf, Zed, Kiro, Google Antigravity and Visual Studio (Windows).
  - Desktop apps: Claude Desktop.
  - Editor extensions: Cline, Zoo Code / Roo Code and Kilo Code.
  - JetBrains AI Assistant, which is configured in its UI, gets the JSON to paste.

  Each tool gets its own config format and timeout, in its own unit. For example, Codex gets `tool_timeout_sec = 300` and `startup_timeout_sec = 60`, Copilot CLI `timeout: 300000` and Zed, Cline and Goose `timeout: 300`. Paths come in per-OS variants, and the installer honours `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `COPILOT_HOME` and similar overrides.
- **Scripted use:**
  - `install <tool…>`, `install --all` (or `-y`), `install --list [--json]`, `--project`, `--launch auto|node|npx|global`, `--skill-only`, `--dry-run` and `--json`;
  - `uninstall <tool…> | --all`;
  - `config <tool>` for any supported tool.
- **Safe edits.**
  - JSONC is edited in place, keeping comments and formatting. Only the `[mcp_servers.imagegen]` table is replaced in Codex's TOML. Goose's YAML keeps its comments.
  - Every edit is re-parsed and verified before it is written, and each file is backed up, written atomically with its permissions kept, and followed through symlinks.
  - Entries that don't launch this package are left alone unless you pass `--force`, and broken files are reported and skipped.
  - Claude Code's user config goes through `claude mcp add-json` when the CLI can be run.
- **A robust launch command.**
  - Global installs use an absolute Node and script path, so GUI apps without the shell `PATH` work too.
  - Project files, and runs through npx, get `npx -y codex-imagegen-mcp@0.2 serve`.
  - Windows commands are wrapped as `cmd /c`.
  - `CODEX_HOME`, `XDG_DATA_HOME` and the `CODEX_IMAGEGEN_*` location variables are pinned into global entries. Copilot CLI, Codex, Cline and others pass servers only part of the environment.
- **Skill placement across tools.** The skill goes into the fewest folders that every selected tool reads, preferring the shared `~/.agents/skills`. Claude Code, Qwen Code, Kiro and Antigravity get copies in their own folders, and Claude Desktop gets `imagegen-mcp-skill.zip` to upload.
- **`doctor` checks every installation.** For each tool with imagegen configured, at user or project scope, it checks the launch command and script and that the entry is enabled. It also reports the skill copies.
- **On npm:** `npm install --global codex-imagegen-mcp`. 0.1.2 was published from the attested GitHub-release tarball. From this release on, the release workflow publishes each version through npm trusted publishing (OIDC): no tokens, and npm attaches signed provenance automatically.
- Installer screenshots from a real terminal session, and `scripts/render-installer-screens.py` to rebuild them.

### Changed
- **The skill is now called `imagegen-mcp`** (it was `imagegen`). Codex ships a system skill named `imagegen`, and Codex and Cursor listed both. The installer replaces copies it installed earlier. The MCP server key (`imagegen`), the tool names and the `imagegen://skill/*` resources are unchanged.
- **`install` without tool names starts the interactive installer.** It used to install into opencode. In scripts it now exits with status 2 and a hint, so name the tool: `install opencode`.
- For OpenCode, the skill now goes to `~/.agents/skills/imagegen-mcp`, which OpenCode and most other tools read, instead of `~/.config/opencode/skills/imagegen`.
- `uninstall` removes a skill copy only when no tool that stays installed still reads it.
- Documentation:
  - CLIENTS is now the installer guide and support matrix, with files, timeouts and skill folders per tool.
  - The README quick start uses the installer.
  - INSTALLER.md holds the design notes.
  - DEVELOPMENT explains how to add a client.

### Removed
- The opencode-only installer module and the hand-written per-client snippets. `config <tool>` now prints snippets from the client registry.

### Fixed
- `uninstall opencode` removed any server named `imagegen`, even one that ran something else. Uninstall now removes only entries that launch this package, unless you pass `--force`.
- `auth_status` right after a background `sign_in` could say "Signed in: yes" next to a stale "Sign-in in progress" (an occasional CI failure). The server now records the outcome as soon as the credentials are written, and the status reads both at the same moment.

## [0.1.2] - 2026-09-23

The project is public on GitHub, with automated, verifiable releases.

### Added
- **One-command install** from the latest GitHub release: `npm install --global https://github.com/ShalomObongo/codex-imagegen-mcp/releases/latest/download/codex-imagegen-mcp.tgz`.
- **Continuous integration.** Tests run on Node 22, 24 and 26 on Linux, plus macOS and Windows, with a job that packs the tarball, installs it globally and runs it.
- **Release automation.** Pushing a `vX.Y.Z` tag tests the code, checks the tag against `package.json`, and packs versioned and stable-named tarballs with `SHA256SUMS`. It signs a build-provenance attestation (`gh attestation verify`) and publishes the release with notes from this changelog, plus an announcement discussion.
- **Community files:** contributing guide, security policy (private vulnerability reporting, with the security model spelled out), Contributor Covenant 2.1, support guide, issue forms, a pull-request template and CODEOWNERS.
- **Dependabot** for npm and GitHub Actions. Actions are pinned to commit SHAs.

### Changed
- **Node.js 22 or newer is required.** Node 20 reached end of life in April 2026, and 22, 24 and 26 are what CI tests.
- The build is cross-platform: no `rm -rf` or `chmod`, so it works in Windows `cmd.exe`.
- `config claude-desktop` and `config windsurf` print an absolute node and script path. A global install's launcher needs `node` on the PATH, which GUI apps often lack.
- `package.json` has repository, homepage and bugs links, and more keywords.
- `.gitattributes` normalizes line endings to LF on every platform and marks the vendored upstream skill for language statistics.

### Fixed
- A usage-limit test could fail at random, because a reset time 2 hours away sometimes rendered as "1h 59m".
- Tests assumed POSIX path separators and a POSIX environment in child processes.

## [0.1.1] - 2026-09-23

A documentation redesign, illustrated entirely with the tool itself.

### Added
- **Artwork generated with codex-imagegen-mcp**, following the bundled `imagegen` skill and a seeded art-direction procedure (a 1930s WPA silkscreen travel poster in palette C07). It comprises a logo, a README hero, seven page banners, six feature badges, a social preview and three showcase sheets: 15 generations plus one local `remove_background`.
- `scripts/compose-doc-art.py`, which builds the committed assets from raw generations:
  - snaps the service's 251–254 alpha to 255;
  - typesets every title locally in a slab serif, so no generated text is used;
  - slices the badge grid, builds the showcase sheets and writes the social preview.
- `docs/README.md`, a documentation hub with visual cards.
- `docs/assets/README.md`: the art-direction record, an inventory, and every prompt verbatim, extracted from `history.jsonl`.
- Twelve Mermaid diagrams in the brand palette, readable on GitHub light and dark: credential resolution, the browser and device-code sign-in flows, lock-serialized refresh, the module map, the request flow, choosing a tool, the test harness and more.

### Changed
- README, TOOLS, AUTH, CLIENTS, BACKEND, ARCHITECTURE and DEVELOPMENT rewritten with poster banners, GitHub alerts, feature and doc-card grids, collapsible FAQ, configuration and troubleshooting sections, "on this page" navigation and previous/next footers.
- BACKEND: new measurements.
  - `21:9` produces 1916×821 and `1:1` produces 1254×1254.
  - Style-referenced edits keep the reference's look while following the new prompt.
  - `background: "opaque"` is a hint: the service returned alpha for a prompt about keying out a backdrop.
  - The quota cost of generating the documentation's 15 images is recorded.
- Tool and skill descriptions now say `background: "opaque"` *asks for* a filled background rather than forcing one.
- CLIENTS: an accurate support matrix. Codex names MCP tools `mcp__<server>__<tool>`, confirmed in the binary.
- `package.json`: the description no longer mentions an API-key backend, `main` now points at the real server module, and the artwork is excluded from the npm package.

## [0.1.0] - 2026-09-23

First release.

### Added
- **MCP server** (stdio) with five tools:
  - `generate_image`, `edit_image`: the ChatGPT image service used by Codex's built-in `image_gen`.
  - `remove_background`: local chroma key.
  - `auth_status`: sign-in and quota.
  - `sign_in`: browser or device-code sign-in started from the agent.
- **Generation options:**
  - `aspect_ratio`, implemented as a prompt line; the service sizes the canvas from the prompt.
  - `background: transparent`, with alpha verification.
  - `n` 1-4 parallel variants.
  - JPEG output via local conversion.
  - Workspace-relative `output_path` that never overwrites.
  - Downscaled previews for the model.
- **Protocol features:**
  - Progress heartbeats, cancellation and partial-success handling.
  - Resources: `imagegen://history`, `imagegen://images/{id}`, `imagegen://skill/*`.
  - Prompts: `generate`, `edit`.
  - Concise server instructions.
- **Authentication:**
  - Sign-in: ChatGPT OAuth, browser (PKCE, loopback 1455/1457) and device code, using the Codex public client.
  - Tokens: a 0600 atomic store, and lock-serialized refresh of the rotating refresh tokens.
  - Sign-out revokes the refresh token.
  - Existing Codex and opencode ChatGPT sign-ins are borrowed read-only.
- **CLI:** `serve`, `login`, `logout`, `status`, `generate`, `remove-bg`, `install`/`uninstall` (opencode), `config` (8 clients), `doctor`.
- **opencode installer:** JSONC-preserving config edits with backup, skill installation with an ownership marker, and duplicate-skill detection.
- **`imagegen` Agent Skill** adapted from Codex's system skill (Apache-2.0) for the MCP tools, plus a tools reference.
- **Documentation:** README, AUTH, TOOLS, CLIENTS, BACKEND (measured behavior, including gpt-image-2.5 tests), ARCHITECTURE, DEVELOPMENT.
- **Test suite** (74 tests) against a mock of OpenAI's OAuth server and the ChatGPT backend.

### Verified
- Live: generations (including 16:9 and 9:16), transparent generations and edits, usage endpoint, 4 concurrent requests.
- Live sign-in:
  - A real browser sign-in: auth.openai.com accepts `originator=codex-imagegen-mcp` with the minimal scopes.
  - A forced real refresh: the refresh token rotated and was persisted, giving a new 10-day access token.
  - A generation using only this tool's own token.
  - A real device-code request (`XXXX-XXXXX` code, 5 s interval).
- opencode 1.18.32: `opencode mcp list` shows the server connected, and the skill loads. Ran end to end with `openai/gpt-5.5` (skill → generate, transparent) and `github-copilot/claude-sonnet-5` (auth_status → 16:9 generate + transparent edit).

[Unreleased]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.2.3...v0.3.0
[0.2.3]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/ShalomObongo/codex-imagegen-mcp/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/ShalomObongo/codex-imagegen-mcp/releases/tag/v0.1.0
