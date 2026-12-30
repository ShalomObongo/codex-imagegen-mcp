<p align="center">
  <img src="assets/banner-architecture.jpg" width="100%" alt="Architecture — a travel-poster illustration of a three-tier stone viaduct spanning a canyon, its central arch framing a sun rising behind a peak">
</p>

# Architecture

A small, layered codebase: two entry points, a shared engine, and three focused subsystems for auth, the backend and images. This page maps the modules, traces one request end to end, and explains the decisions behind the design.

**On this page:** [Module map](#module-map) · [Modules](#modules) · [Request flow](#request-flow-generate_image) · [Design decisions](#design-decisions)

## Native animation route

`src/backend/native-animation-route.ts` discovers a compatible trusted local official CLI (or an explicitly selected executable), advertises GIF only when its documented feature and isolation options are present, and routes still images independently to the existing legacy adapter. `src/backend/native-codex-cli.ts` checks the official CLI's existing ChatGPT login on request, runs an isolated native animation session, enforces bounded/cancellable process I/O and only accepts the native thread's single verified animated GIF. The shared `generation.ts` pipeline preserves the original GIF, animation metadata, resource hash and static preview. No private GIF transport, copied credentials or automatic API fallback is introduced.

## Module map

```mermaid
flowchart TB
    client(["MCP client<br/>opencode · Claude Code · …"]):::ink
    term(["terminal"]):::ink
    subgraph entry ["entry points"]
        server["src/server/<br/>tools · resources · prompts<br/>progress · roots · background sign-in"]:::rust
        cli["src/cli.ts<br/>login · status · generate · install · doctor"]:::rust
    end
    subgraph engine ["shared engine"]
        gen["generation.ts · remove-background.ts · status.ts"]:::ochre
    end
    subgraph subsystems ["subsystems"]
        backend["src/backend/<br/>provider contract · images-client · ratelimits"]:::teal
        auth["src/auth/<br/>manager · oauth · browser/device login<br/>store (own) · borrowed (read-only)"]:::teal
        images["src/images/<br/>codec · gif · resize · preview · chroma<br/>inputs · output"]:::teal
    end
    chatgpt[("chatgpt.com/backend-api<br/>codex/images · wham/usage")]:::cream
    openai[("auth.openai.com<br/>oauth · deviceauth")]:::cream
    client -- "stdio JSON-RPC" --> server
    term --> cli
    server --> gen
    cli --> gen
    gen --> backend
    gen --> images
    backend --> auth
    backend --> chatgpt
    auth --> openai
    classDef ink fill:#2A2523,stroke:#9A8C76,color:#E4D9C6
    classDef rust fill:#A6553B,stroke:#7E3F2B,color:#FFFFFF
    classDef ochre fill:#D9A05B,stroke:#B5813F,color:#2A2523
    classDef teal fill:#4E6E63,stroke:#3A544B,color:#FFFFFF
    classDef cream fill:#E4D9C6,stroke:#A89A80,color:#2A2523
    style entry fill:#D9A05B1F,stroke:#B5813F,color:#B5813F
    style engine fill:#D9A05B1F,stroke:#B5813F,color:#B5813F
    style subsystems fill:#D9A05B1F,stroke:#B5813F,color:#B5813F
```

## Modules

| Path | Responsibility |
|---|---|
| `src/constants.ts` | Protocol constants (issuer, client id, ports, endpoints, limits), each with the reason it has that value |
| `src/config.ts` | Resolves the environment into a `RuntimeConfig`: paths, URLs, mode, timeouts |
| `src/auth/` | Sign-in flows, the token store, refresh, and credential source resolution |
| `src/backend/` | Provider capability contract, legacy ChatGPT image/usage HTTP adapter, error mapping, rate-limit parsing |
| `src/images/` | Pure-JS image handling: sniffing, codec, GIF validation/LZW decode and first-frame preview, resampling, previews, chroma key, I/O |
| `src/generation.ts` | One generate/edit operation: load inputs → *n* concurrent requests → save → history → previews |
| `src/remove-background.ts` | One chroma-key operation |
| `src/status.ts` | Collects and formats sign-in, source and usage status |
| `src/history.ts` | The append-only `history.jsonl` |
| `src/server/` | MCP wiring: tools, resources, prompts, instructions, progress, roots, background sign-in |
| `src/install/` | The multi-client installer: `clients.ts` (the registry of 26 tools), `formats.ts` (JSONC/TOML/YAML edits), `launch.ts`, `detect.ts`, `skills.ts`, `plan.ts` (plan, apply, uninstall), `wizard.ts` (the clack UI) and `commands.ts`. Design notes: [INSTALLER.md](INSTALLER.md) |
| `src/login.ts` | The terminal ChatGPT sign-in, shared by `login` and the installer |
| `src/doctor.ts` | Environment diagnostics |
| `src/cli.ts` | The command-line entry point; `serve` is the MCP entry |
| `skill/imagegen-mcp/` | The Agent Skill shipped with the server |
| `upstream/` | Byte-exact copy of Codex's original skill, for provenance and diffing |
| `scripts/compose-doc-art.py` | Builds the documentation artwork from raw generations |
| `scripts/render-installer-screens.py` | Renders the installer screenshots from a real terminal session |
| `scripts/release.ts` | Release tooling: version bumps, promoting the changelog, release notes, the changelog lint ([Releasing](DEVELOPMENT.md#releasing)) |
| `scripts/smoke.ts`, `scripts/verify-published.ts` | The pipeline's end-to-end checks of a packed or published version |

## Request flow: `generate_image`

```mermaid
sequenceDiagram
    autonumber
    participant T as tool handler
    participant G as runGeneration
    participant I as ImagesClient
    participant A as AuthManager
    participant B as ChatGPT backend
    T->>T: start progress heartbeats, resolve workspace (MCP root → cwd)
    T->>G: request
    G->>G: validate, load inputs, add the aspect-ratio line, plan output paths
    par one per variant (n = 1–4)
        G->>I: createImage
        I->>A: getCredentials (refresh under the lock if needed)
        A-->>I: bearer token + account id
        I->>B: POST Codex-identical body
        alt 401
            I->>A: recoverFromUnauthorized (refresh, re-read or next source)
            I->>B: retry once
        else ambiguous 5xx or network error
            I-->>G: fail without automatic generation retry
        end
        B-->>I: PNG
        I-->>G: bytes + metadata
        G->>G: convert if JPEG, write without overwriting, verify alpha, preview, append history
    end
    G-->>T: saved images + partial failures
    T-->>T: text + preview images + structuredContent (or isError with the next step)
```

Each variant is saved **as soon as it arrives**, so partial success is kept even if another variant fails.

## Design decisions

- **Legacy compatibility only.** Native desktop behavior is not a third-party access contract. The public Images API is a separate billed surface, not part of this package. Read the [compatibility profile](DESKTOP-COMPATIBILITY.md).
- **Capability honesty.** The portable profile cites the desktop baseline and labels legacy access unverified. `ImageProvider` explicitly declares native animation capability per operation. The shared engine gates GIF requests before reference loading or generation; the legacy adapter declares no animation and never receives native GIF parameters. Tests inject an offline capable provider; no additional live provider, flags or automatic paid fallback is shipped.
- **Borrowing is read-only.** Refresh tokens are single-use, so a second refresher would sign the owning app out. Borrowed tokens are used until they expire, and are never refreshed or written.
- **Refresh is lock-serialized.** Clients spawn several server processes (opencode runs one per project). A lock file plus a re-read under the lock means exactly one refresh per rotation.
- **Honest parameters.** Aspect ratio is a prompt hint, variants are independent requests, and JPEG is locally converted where needed. No exact model, size or quality guarantees.
- **Scoped artifacts.** Saved image IDs use workspace identity and SHA-256; relative file references honor workspace boundaries. History supports full, metadata and off. Save-denied results keep available previews without re-submission.
- **Previews, not full images, in tool results.** A JPEG preview of at most 1024 px goes to the model and the full-resolution file goes to disk. Animation previews are static composited first frames. Scoped resource reads send original bytes only up to 6 MiB; larger files use a static preview to avoid oversized inline base64 payloads.
- **No `resource_link` content.** Older clients reject unknown content types, and opencode drops them. Paths go in text and `structuredContent` instead.
- **Constraints repeated in descriptions.** opencode strips `min`, `max` and `default` from JSON Schemas for OpenAI models, so every limit is also written in the parameter description.
- **Progress heartbeats.** opencode resets its per-request timeout on progress, so long generations survive its 60 s default without special configuration.
- **Background sign-in inside the server.** `sign_in` can hand the user a link at once. MCP elicitation isn't widely supported (opencode lacks it), so returning the link as text is the portable choice.
- **Pure-JS image handling.** `pngjs`, `jpeg-js` and a dependency-free bounded GIF decoder avoid native dependencies. GIF inspection checks every frame, LZW raster data, palettes, interlace, disposal, alpha, actual timing and looping, while keeping only a current canvas, an optional restore rectangle and a bounded first-frame preview. Storage preserves animated bytes, hashes and actual metadata without re-encoding.
- **Never overwrite.** This mirrors the Codex skill's save policy, and it's enforced in code (`wx` exclusive create with versioned siblings) rather than merely requested of the model.
- **The installer plans, then applies.** Planning is read-only and produces the review the user sees; applying re-reads each file before writing. Clients are declarative records, so adding one is data plus a test, and every client gets the same backups, conflict protection and uninstall rules.
- **Edit, don't rewrite.** Configs belong to other tools and often to their users' dotfiles. JSONC, TOML and YAML are edited only at our key, and each edit is re-parsed and compared before anything is written.
- **stdout hygiene.** In `serve`, `console.log`, `console.info` and `console.debug` are redirected to stderr, and logs go to stderr plus `server.log`. The server exits when stdin closes, which is how clients stop stdio servers.

---

<p align="center"><a href="BACKEND.md">← Backend</a> &nbsp;·&nbsp; <a href="README.md">Docs home</a> &nbsp;·&nbsp; <a href="DEVELOPMENT.md">Development →</a></p>
