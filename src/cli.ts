#!/usr/bin/env node
import { parseArgs, type ParseArgsConfig } from "node:util";
import { capabilitiesFor } from "./backend/capabilities.js";
import { routedCapabilities, selectNativeAnimation } from "./backend/native-animation-route.js";
import type { Background } from "./backend/images-client.js";
import type { AnimationOptions } from "./backend/provider.js";
import { loadConfig } from "./config.js";
import { DEFAULT_SERVER_NAME, PACKAGE_NAME, VERSION } from "./constants.js";
import { runDoctor } from "./doctor.js";
import { describeError, ImagegenError, toImagegenError } from "./errors.js";
import { ASPECT_RATIOS, runGeneration, type AspectRatio, type GenerationRequest } from "./generation.js";
import type { OutputFormat } from "./images/output.js";
import { configCommand, installCommand, uninstallCommand, UsageError, type CommandEnv } from "./install/commands.js";
import { currentContext } from "./install/context.js";
import { currentRuntime } from "./install/launch.js";
import { colorEnabled, createTheme } from "./install/theme.js";
import { clackPrompter } from "./install/wizard.js";
import { createLogger } from "./log.js";
import { describeSignIn, performLogin } from "./login.js";
import { runRemoveBackground } from "./remove-background.js";
import { createDeps, runStdioServer } from "./server/index.js";
import { collectStatus, formatStatus } from "./status.js";
import { formatBytes, formatSeconds } from "./util/format.js";
import { cliInvocation, serverCommand } from "./util/invocation.js";

const HELP = `${PACKAGE_NAME} ${VERSION}
Legacy Codex still-image compatibility plus native GIF via a compatible official Codex CLI (account access required; no paid fallback)
+ Agent Skill for opencode, Claude Code, Codex, Cursor, VS Code, Gemini CLI and 20 more tools.

Usage: ${PACKAGE_NAME} <command> [options]

Setup
  install                   Interactive installer: pick your coding tools, review, apply
  install <tool…>           Install into the named tools (see --list), no questions asked
      --all                 every detected tool          --list [--json]  show tools + status
      --project             this project instead of your user config   (--scope global|project)
      --launch <auto|node|npx|global>  how tools start the server   --command "<cmd …>"  exact command
      --no-skill  --skill-only  --name <server>  --timeout <ms>  --env KEY=VALUE (repeatable)
      --dry-run  --json  --force (replace entries/skills that aren't ours)  -y (= --all)
  uninstall [tool…]         Remove it again; no names: choose interactively
      --all  --project  --keep-skill  --name <server>  --dry-run  --json  --force
  config <tool>             Print the config to add by hand (--project, --launch, --command)
  capabilities              Offline compatibility profile (no credential or network checks)
  doctor                    Diagnose Node, credentials, backend reachability and installed tools

Account
  login                     Sign in with your ChatGPT account in the browser
      --device              use a device code instead (headless/remote machines)
      --no-browser          print the URL instead of opening it
  logout                    Delete this tool's saved sign-in   (--no-revoke keeps it valid server-side)
  status                    Sign-in state, credential sources and usage   (--json, --no-usage)

Images (terminal use; the same engine as the MCP tools)
  generate <prompt…>        Generate an image; with --image it edits/uses references
      -o, --out <path>      file or directory (default: ~/.local/share/${PACKAGE_NAME}/images)
      -i, --image <ref>     input image path/URL (repeatable, max 5)
      --image-id <id>       scoped saved artifact ID (repeatable, instead of --image)
      -a, --aspect <ratio>  ${ASPECT_RATIOS.join(", ")}
      -b, --background <auto|transparent|opaque>   -n <1-4>   --format <png|jpeg|gif>   --overwrite   --json
      --gif  --frame-count <2-16>  --frame-duration-ms <20-2000>  (native GIF: auto-detected compatible Codex CLI; see capabilities)
  remove-bg <input>         Remove a flat background locally (chroma key) -> transparent PNG
      -o, --out <path>  --key-color <#hex>  --hard  --no-despill  --tolerance <n>
      --transparent-threshold <n>  --opaque-threshold <n>  --edge-contract <n>  --edge-feather <n>  --overwrite

Server
  serve                     Run the MCP server on stdio (this is what MCP clients launch)

Environment: CODEX_IMAGEGEN_HOME, CODEX_IMAGEGEN_OUTPUT_DIR, CODEX_IMAGEGEN_CREDENTIALS
(auto|own|codex|opencode), CODEX_IMAGEGEN_TIMEOUT_MS, CODEX_IMAGEGEN_LOG_LEVEL, CODEX_IMAGEGEN_HISTORY (full|metadata|off), CODEX_HOME.
Native GIF: CODEX_IMAGEGEN_NATIVE_ANIMATION=auto (default)|codex-cli|off; optional CODEX_IMAGEGEN_CODEX_CLI=<absolute executable>.
Docs: README.md and docs/ in the package.`;

function out(line = ""): void {
  process.stdout.write(`${line}\n`);
}

function fail(message: string, code = 1): never {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(code);
}

function parse<T extends NonNullable<ParseArgsConfig["options"]>>(args: string[], options: T, allowPositionals = false) {
  try {
    return parseArgs({ args, options, allowPositionals, strict: true });
  } catch (err) {
    fail(`${err instanceof Error ? err.message : String(err)}\nRun \`${PACKAGE_NAME} help\` for usage.`, 2);
  }
}

function cliDeps() {
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel === "debug" ? "debug" : "warn", stderr: true });
  return createDeps(config, logger);
}

function intOption(value: string | undefined, name: string, min: number, max: number): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) fail(`--${name} must be a number between ${min} and ${max}.`, 2);
  return n;
}

function abortOnSigint(): AbortSignal {
  const controller = new AbortController();
  process.once("SIGINT", () => {
    process.stderr.write("\nCancelled.\n");
    controller.abort(new ImagegenError("cancelled", "Cancelled by user."));
  });
  return controller.signal;
}

async function cmdLogin(args: string[]): Promise<void> {
  const { values } = parse(args, { device: { type: "boolean" }, "no-browser": { type: "boolean" } });
  const deps = cliDeps();
  const { identity, revokedPrevious } = await performLogin(deps, {
    method: values.device ? "device" : "browser",
    openBrowser: !values["no-browser"],
    signal: abortOnSigint(),
    print: out,
  });
  out(`\n✓ ${describeSignIn(identity)}`);
  if (revokedPrevious) out("  The previous sign-in of this tool was revoked.");
  if (identity.planType === "free") out("  Note: Codex image generation is not available on the ChatGPT Free plan.");
  out(`  Credentials saved to ${deps.config.authFile} (readable only by you).`);
}

async function cmdLogout(args: string[]): Promise<void> {
  const { values } = parse(args, { "no-revoke": { type: "boolean" } });
  const deps = cliDeps();
  const r = await deps.auth.logout({ revoke: !values["no-revoke"] });
  if (!r.hadCredentials && !r.removed) {
    out(`Not signed in (no credentials at ${deps.config.authFile}).`);
  } else {
    out(`✓ Signed out: removed ${deps.config.authFile}${r.revoked ? " and revoked the sign-in" : values["no-revoke"] ? "" : " (revocation could not be confirmed)"}.`);
  }
  out("Borrowed Codex/opencode sign-ins are never modified; sign out of those apps separately if needed.");
}

async function cmdStatus(args: string[]): Promise<void> {
  const { values } = parse(args, { json: { type: "boolean" }, "no-usage": { type: "boolean" } });
  const deps = cliDeps();
  const report = await collectStatus(deps, { checkUsage: !values["no-usage"] });
  if (values.json) out(JSON.stringify(report, null, 2));
  else out(formatStatus(report));
  if (!report.signedIn) process.exitCode = 1;
}

async function cmdGenerate(args: string[]): Promise<void> {
  const { values, positionals } = parse(
    args,
    {
      out: { type: "string", short: "o" },
      image: { type: "string", short: "i", multiple: true },
      "image-id": { type: "string", multiple: true },
      aspect: { type: "string", short: "a" },
      background: { type: "string", short: "b" },
      n: { type: "string", short: "n" },
      format: { type: "string" },
      gif: { type: "boolean" },
      "frame-count": { type: "string" },
      "frame-duration-ms": { type: "string" },
      overwrite: { type: "boolean" },
      json: { type: "boolean" },
    },
    true,
  );
  const prompt = positionals.join(" ").trim();
  if (!prompt) fail("Provide a prompt, e.g. `generate \"a watercolor fox\" -o fox.png`.", 2);
  const aspect = values.aspect ?? "auto";
  if (!(ASPECT_RATIOS as readonly string[]).includes(aspect)) fail(`--aspect must be one of ${ASPECT_RATIOS.join(", ")}.`, 2);
  const background = values.background ?? "auto";
  if (!["auto", "transparent", "opaque"].includes(background)) fail("--background must be auto, transparent or opaque.", 2);
  if (values.format && !["png", "jpeg", "gif"].includes(values.format)) fail("--format must be png, jpeg or gif.", 2);
  const images = values.image ?? [];
  const ids = values["image-id"] ?? [];
  if (images.length && ids.length) fail("Choose --image or --image-id, not both.", 2);
  const req: GenerationRequest = {
    tool: images.length + ids.length > 0 ? "edit_image" : "generate_image",
    prompt,
    aspectRatio: aspect as AspectRatio,
    background: background as Background,
    n: intOption(values.n, "n", 1, 4) ?? 1,
    overwrite: Boolean(values.overwrite),
    preview: false,
  };
  if (images.length > 0) req.imageRefs = images;
  if (ids.length > 0) req.imageIds = ids;
  if (values.out) req.outputPath = values.out;
  if (values.format) req.outputFormat = values.format as OutputFormat;
  if (values.gif || values["frame-count"] !== undefined || values["frame-duration-ms"] !== undefined) {
    const gif: AnimationOptions = {};
    const fc = intOption(values["frame-count"], "frame-count", 2, 16);
    const fd = intOption(values["frame-duration-ms"], "frame-duration-ms", 20, 2000);
    if (fc !== undefined) gif.frame_count = fc;
    if (fd !== undefined) gif.frame_duration_ms = fd;
    req.gif = gif;
  }
  const deps = cliDeps();
  const signal = abortOnSigint();
  if (!values.json) process.stderr.write(`${req.tool === "edit_image" ? "Editing" : "Generating"}… (usually 15-60 s)\n`);
  const result = await runGeneration(deps, req, {
    baseDir: process.cwd(),
    signal,
    onProgress: (m) => (values.json ? undefined : process.stderr.write(`${m}\n`)),
  });
  if (values.json) {
    out(JSON.stringify({ ...result, inputs: result.inputs.map(({ label, path, width, height, mimeType }) => ({ label, path, width, height, mimeType })), saved: result.saved.map(({ preview: _p, ...s }) => s), unsaved: result.unsaved.map(({ preview: _p, ...u }) => u), failures: result.failures.map((f) => ({ kind: f.kind, message: f.message, details: f.details })) }, null, 2));
  } else {
    for (const s of result.saved) {
      out(`✓ ${s.path}  (${s.width ?? "?"}×${s.height ?? "?"}, ${formatBytes(s.bytes)}, ${s.animation ? (s.transparent ? "transparency verified" : "no transparent pixels") : s.transparent === true || s.background === "transparent" ? "transparent" : "opaque"}, ${formatSeconds(s.elapsedMs)}${s.animation ? `, GIF ${s.animation.frame_count} frames / ${s.animation.duration_ms}ms / ${s.animation.loop_count === 0 ? "infinite loop" : s.animation.loop_count === undefined ? "no loop extension" : `loop count ${s.animation.loop_count}`}` : ""})`);
    }
    for (const u of result.unsaved) process.stderr.write(`Warning: ${u.reason}\n`);
    for (const w of result.warnings) process.stderr.write(`Warning: ${w}\n`);
    for (const f of result.failures) process.stderr.write(`✗ ${describeError(f)}\n`);
  }
  if (result.saved.length === 0) process.exitCode = 1;
}

async function cmdRemoveBg(args: string[]): Promise<void> {
  const { values, positionals } = parse(
    args,
    {
      out: { type: "string", short: "o" },
      "key-color": { type: "string" },
      hard: { type: "boolean" },
      "no-despill": { type: "boolean" },
      tolerance: { type: "string" },
      "transparent-threshold": { type: "string" },
      "opaque-threshold": { type: "string" },
      "edge-contract": { type: "string" },
      "edge-feather": { type: "string" },
      overwrite: { type: "boolean" },
    },
    true,
  );
  const input = positionals[0];
  if (!input) fail("Provide an input image, e.g. `remove-bg sprite.png -o sprite-cutout.png`.", 2);
  const deps = cliDeps();
  const req: Parameters<typeof runRemoveBackground>[1] = {
    inputPath: input,
    softMatte: !values.hard,
    despill: !values["no-despill"],
    overwrite: Boolean(values.overwrite),
    preview: false,
  };
  if (values.out) req.outputPath = values.out;
  if (values["key-color"]) req.keyColor = values["key-color"];
  const tol = intOption(values.tolerance, "tolerance", 0, 255);
  if (tol !== undefined) req.tolerance = tol;
  const tt = intOption(values["transparent-threshold"], "transparent-threshold", 0, 255);
  if (tt !== undefined) req.transparentThreshold = tt;
  const ot = intOption(values["opaque-threshold"], "opaque-threshold", 0, 255);
  if (ot !== undefined) req.opaqueThreshold = ot;
  const ec = intOption(values["edge-contract"], "edge-contract", 0, 16);
  if (ec !== undefined) req.edgeContract = ec;
  const ef = intOption(values["edge-feather"], "edge-feather", 0, 64);
  if (ef !== undefined) req.edgeFeather = ef;
  const r = await runRemoveBackground(deps, req, { baseDir: process.cwd() });
  out(`✓ ${r.outputPath}  (${r.width}×${r.height}, key ${r.keyColor}, ${r.transparentPercent.toFixed(1)}% transparent, ${r.partialPercent.toFixed(1)}% soft edges)`);
  for (const w of r.warnings) process.stderr.write(`Warning: ${w}\n`);
}

function commandEnv(): CommandEnv {
  const ctx = currentContext();
  return {
    ctx,
    theme: createTheme(colorEnabled(process.stdout)),
    out,
    err: (line) => process.stderr.write(`${line}\n`),
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    runtime: () => currentRuntime(ctx),
    prompter: clackPrompter,
    credentials: async () => {
      const status = await collectStatus(cliDeps(), { checkUsage: false });
      if (!status.active) return { ready: false };
      return { ready: true, label: `${status.active.label}${status.active.identity?.email ? `, ${status.active.identity.email}` : ""}` };
    },
    signIn: async (method, print) => {
      const controller = new AbortController();
      const onSigint = () => controller.abort(new ImagegenError("login_cancelled", "Sign-in cancelled."));
      process.once("SIGINT", onSigint);
      try {
        const { identity } = await performLogin(cliDeps(), { method, openBrowser: true, signal: controller.signal, print });
        return describeSignIn(identity);
      } finally {
        process.off("SIGINT", onSigint);
      }
    },
    cli: cliInvocation(),
  };
}

async function runCommand(fn: (args: string[], env: CommandEnv) => Promise<number>, args: string[]): Promise<void> {
  try {
    process.exitCode = await fn(args, commandEnv());
  } catch (err) {
    if (err instanceof UsageError) fail(`${err.message}\nRun \`${PACKAGE_NAME} help\` for usage.`, 2);
    throw err;
  }
}

async function cmdDoctor(args: string[]): Promise<void> {
  const { values } = parse(args, { name: { type: "string" } });
  const deps = cliDeps();
  const checks = await runDoctor(deps, { serverName: values.name ?? DEFAULT_SERVER_NAME, projectDir: process.cwd() });
  const mark = { ok: "✓", warn: "!", fail: "✗" } as const;
  for (const c of checks) out(`${mark[c.status]} ${c.name}: ${c.detail}`);
  if (checks.some((c) => c.status === "fail")) process.exitCode = 1;
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
      if (!process.stdin.isTTY) return runStdioServer();
      out(HELP);
      out(`\nTip: MCP clients start this with \`${serverCommand().join(" ")}\`.`);
      return;
    case "serve":
      return runStdioServer();
    case "login":
      return cmdLogin(rest);
    case "logout":
      return cmdLogout(rest);
    case "status":
      return cmdStatus(rest);
    case "generate":
      return cmdGenerate(rest);
    case "remove-bg":
    case "remove-background":
      return cmdRemoveBg(rest);
    case "install":
      return runCommand(installCommand, rest);
    case "uninstall":
      return runCommand(uninstallCommand, rest);
    case "config":
      return runCommand(configCommand, rest);
    case "capabilities":
      out(JSON.stringify(capabilitiesFor(routedCapabilities(selectNativeAnimation(loadConfig()))), null, 2));
      return;
    case "doctor":
      return cmdDoctor(rest);
    case "help":
    case "--help":
    case "-h":
      out(HELP);
      return;
    case "version":
    case "--version":
    case "-v":
      out(VERSION);
      return;
    default:
      fail(`Unknown command "${command}". Run \`${PACKAGE_NAME} help\`.`, 2);
  }
}

main(process.argv.slice(2)).catch((err: unknown) => {
  const e = toImagegenError(err);
  process.stderr.write(`Error: ${describeError(e)}\n`);
  process.exit(e.kind === "cancelled" || e.kind === "login_cancelled" ? 130 : 1);
});
