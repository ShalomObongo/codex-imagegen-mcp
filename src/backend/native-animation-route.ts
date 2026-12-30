import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RuntimeConfig } from "../config.js";
import { NativeCodexCliProvider, nativeCodexEnvironment, NATIVE_CLI_FEATURE_ARGS } from "./native-codex-cli.js";
import { ImagegenError } from "../errors.js";
import { LEGACY_PROVIDER, type CreateImageRequest, type ImageProvider, type NativeCliReadiness, type ProviderCapabilities } from "./provider.js";

/** Public user opt-in: OpenAI's 0.168.0 changelog documents image_generation_animation. */
export const NATIVE_ANIMATION_MODE = "codex-cli";
export const DEFAULT_NATIVE_ANIMATION_MODE = "auto";
export const NATIVE_ANIMATION_OFF = "off";
const MIN_VERSION = { major: 0, minor: 168 };
const NATIVE_FLAG = "image_generation_animation";
const DISCOVERY_TIMEOUT_MS = 5_000;
const DISCOVERY_MAX_BYTES = 256 * 1024;
const REQUIRED_EXEC_FLAGS = ["--enable", "--disable", "--ignore-user-config", "--ephemeral", "--no-read-memories", "--no-subagents", "--web-search", "--sandbox", "--json", "--skip-git-repo-check", "--image", "--cd"] as const;

export interface NativeAnimationSelection {
  readonly readiness?: NativeCliReadiness;
  readonly provider?: ImageProvider;
}

function unavailable(detail: string, activation: "auto" | "explicit", cli_version?: string): NativeAnimationSelection {
  return { readiness: { status: "unavailable", activation, ...(cli_version ? { cli_version } : {}), detail } };
}

function containedBy(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`));
}

function realOrResolved(value: string): string {
  try { return fs.realpathSync.native(value); } catch { return path.resolve(value); }
}

/** Auto-discovery never executes a project-local/temp or world-writable executable. A user may
 * explicitly select a trusted official CLI elsewhere through its absolute path. */
function knownAppBundles(): string[] {
  return process.platform === "darwin" ? ["/Applications", path.join(os.homedir(), "Applications")]
    .flatMap((dir) => ["ChatGPT.app", "Codex.app"].map((name) => path.join(dir, name))) : [];
}

function safeAutomaticExecutable(candidate: string, actual: string): boolean {
  const tempRoots = [os.tmpdir(), ...(process.platform === "win32" ? [] : ["/tmp", "/var/tmp"])].map(realOrResolved);
  const cwd = realOrResolved(process.cwd());
  const home = realOrResolved(os.homedir());
  const candidateLocation = path.join(realOrResolved(path.dirname(candidate)), path.basename(candidate));
  if (tempRoots.some((tmp) => containedBy(tmp, actual) || containedBy(tmp, candidateLocation))) return false;
  if (/[\\/]node_modules[\\/]\.bin[\\/]/i.test(candidate)) return false;
  const knownBundle = knownAppBundles().some((bundle) => containedBy(bundle, candidate) && containedBy(realOrResolved(bundle), actual));
  if (!knownBundle && cwd !== home && cwd !== path.parse(cwd).root && (containedBy(cwd, actual) || containedBy(cwd, candidateLocation))) return false;
  return process.platform === "win32" || [actual, path.dirname(candidateLocation), path.dirname(actual)].every((file) => (fs.statSync(file).mode & 0o002) === 0);
}

/** Do not invoke relative paths, shell wrappers on Windows, or implicit downloads/installers. */
function nativeCodexExecutables(explicit: string | undefined, env = process.env): string[] {
  const candidates: string[] = [];
  const found = new Set<string>();
  if (explicit !== undefined) {
    if (!path.isAbsolute(explicit)) return [];
    candidates.push(explicit);
  } else {
    for (const bundle of knownAppBundles()) candidates.push(path.join(bundle, "Contents", "Resources", "codex-cli", "bin", "codex"));
    for (const dirname of (env.PATH ?? env.Path ?? "").split(path.delimiter)) {
      if (path.isAbsolute(dirname)) candidates.push(path.join(dirname, process.platform === "win32" ? "codex.exe" : "codex"));
    }
  }
  for (const candidate of candidates) {
    try {
      const actual = fs.realpathSync.native(candidate); // normalize Windows long/8.3 aliases before containment
      if (!fs.statSync(actual).isFile() || (process.platform === "win32" && !/\.exe$/i.test(actual))) continue;
      fs.accessSync(actual, fs.constants.X_OK);
      if (explicit === undefined && !safeAutomaticExecutable(candidate, actual)) continue;
      found.add(actual);
      if (found.size >= 4) break; // bound discovery even on unusually large PATHs
    } catch { /* keep looking; explicit paths never fall back to another binary */ }
  }
  return [...found];
}

export function findNativeCodexExecutable(explicit: string | undefined, env = process.env): string | undefined {
  return nativeCodexExecutables(explicit, env)[0];
}

function inspect(exe: string, args: readonly string[], deadline: number): string | undefined {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return undefined;
  const result = spawnSync(exe, [...args], {
    cwd: os.tmpdir(), env: nativeCodexEnvironment(), encoding: "utf8", timeout: Math.min(DISCOVERY_TIMEOUT_MS, remaining),
    maxBuffer: DISCOVERY_MAX_BYTES, killSignal: "SIGKILL", windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"],
  });
  return result.error || result.status !== 0 ? undefined : result.stdout + "\n" + result.stderr;
}

/** Command help, version and feature listing only: no account/credential/network or generation probes. */
export function selectNativeAnimation(config: Pick<RuntimeConfig, "nativeAnimationMode" | "nativeCodexExecutable" | "requestTimeoutMs">): NativeAnimationSelection {
  const mode = config.nativeAnimationMode ?? DEFAULT_NATIVE_ANIMATION_MODE;
  if (mode === NATIVE_ANIMATION_OFF) return {};
  const activation = mode === DEFAULT_NATIVE_ANIMATION_MODE ? "auto" : "explicit";
  if (mode !== DEFAULT_NATIVE_ANIMATION_MODE && mode !== NATIVE_ANIMATION_MODE) {
    return unavailable("Set CODEX_IMAGEGEN_NATIVE_ANIMATION=auto, codex-cli, or off; no animation adapter was enabled.", activation);
  }
  const exes = nativeCodexExecutables(config.nativeCodexExecutable);
  if (!exes.length) return unavailable("A native Codex CLI executable was not found. Install an official Codex CLI or set CODEX_IMAGEGEN_CODEX_CLI to its absolute executable path; restart the MCP server.", activation);
  let unavailableResult: NativeAnimationSelection | undefined;
  const deadline = Date.now() + 2 * DISCOVERY_TIMEOUT_MS;
  for (const exe of exes) {
    if (Date.now() >= deadline) break;
    const result = inspectNativeCli(exe, activation, config.requestTimeoutMs, deadline);
    if (result.provider) return result;
    unavailableResult ??= result;
  }
  return unavailableResult ?? unavailable("Native CLI discovery timed out; select its absolute executable path explicitly.", activation);
}

function inspectNativeCli(exe: string, activation: "auto" | "explicit", timeoutMs: number, deadline: number): NativeAnimationSelection {
  const versionText = inspect(exe, ["--version"], deadline);
  const version = versionText?.match(/\bcodex(?:-cli)?\s+(\d+)\.(\d+)\.(\d+)([-+.\w]*)\b/i);
  if (!version) return unavailable("The selected executable did not report a recognized Codex CLI version; no animation adapter was enabled.", activation);
  const cliVersion = `${version[1]}.${version[2]}.${version[3]}${version[4] ?? ""}`;
  const major = Number(version[1]), minor = Number(version[2]);
  if (major < MIN_VERSION.major || (major === MIN_VERSION.major && minor < MIN_VERSION.minor)) {
    return unavailable(`Native animation requires Codex CLI 0.168.0 or newer, plus the documented isolation options. Found ${cliVersion}.`, activation, cliVersion);
  }
  const help = inspect(exe, ["exec", "--help"], deadline);
  if (!help || REQUIRED_EXEC_FLAGS.some((flag) => !help.includes(flag))) {
    return unavailable("The selected Codex CLI lacks one or more required documented non-interactive isolation/image options; update it before enabling the GIF route.", activation, cliVersion);
  }
  const featureList = inspect(exe, [...NATIVE_CLI_FEATURE_ARGS, "features", "list"], deadline);
  if (!featureList || !new RegExp(`^${NATIVE_FLAG}\\s+[^\\r\\n]*\\btrue\\s*$`, "m").test(featureList)) {
    return unavailable("This Codex CLI did not confirm the documented per-session native animation opt-in; GIF remains unavailable.", activation, cliVersion);
  }
  for (const feature of ["shell_tool", "apps", "plugins", "remote_plugin"]) {
    if (!new RegExp(`^${feature}\\s+[^\\r\\n]*\\bfalse\\s*$`, "m").test(featureList)) {
      return unavailable("The selected CLI did not confirm the required per-session narrowing options; no animation adapter was enabled.", activation, cliVersion);
    }
  }
  return {
    readiness: {
      status: "ready", activation, cli_version: cliVersion,
      detail: "Compatible local native GIF CLI detected. Native generation and reference editing were live-verified on the desktop baseline; this account must be signed in with ChatGPT and the service must permit animation at request time. No separately paid fallback.",
    },
    provider: new NativeCodexCliProvider({ executable: exe, timeoutMs }),
  };
}

export function routedCapabilities(selection: NativeAnimationSelection, legacy: ProviderCapabilities = LEGACY_PROVIDER): ProviderCapabilities {
  if (!selection.readiness) return legacy;
  if (!selection.provider || selection.readiness.status !== "ready") return { ...legacy, nativeCli: selection.readiness };
  return {
    ...legacy,
    id: "legacy_codex_with_native_cli_animation",
    label: "legacy still-image route and first-party native Codex CLI animation route (account access checked per request)",
    nativeAnimation: selection.provider.capabilities.nativeAnimation,
    nativeCli: selection.readiness,
  };
}

/** Stills retain their exact previous provider; GIFs go only to the detected or explicitly selected official CLI. */
export function routeNativeAnimation(legacy: ImageProvider, selection: NativeAnimationSelection): ImageProvider {
  if (!selection.readiness) return legacy;
  const animation = selection.provider;
  const capabilities = routedCapabilities(selection, legacy.capabilities);
  const route: ImageProvider = {
    capabilities,
    providerForRequest: (isAnimation) => isAnimation && animation ? animation.capabilities : legacy.capabilities,
    async createImage(req: CreateImageRequest, options) {
      if (!req.animation) return legacy.createImage(req, options);
      if (!animation) throw new ImagegenError("unsupported", "The configured native CLI animation route is unavailable; no request or paid fallback was sent.");
      return animation.createImage(req, options);
    },
    cancelPending: () => { animation?.cancelPending?.(); legacy.cancelPending?.(); },
  };
  if (legacy.getUsage) route.getUsage = (options) => legacy.getUsage!(options);
  return route;
}
