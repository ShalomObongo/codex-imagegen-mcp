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
const MIN_VERSION = { major: 0, minor: 168 };
const NATIVE_FLAG = "image_generation_animation";
const DISCOVERY_TIMEOUT_MS = 5_000;
const DISCOVERY_MAX_BYTES = 256 * 1024;
const REQUIRED_EXEC_FLAGS = ["--enable", "--disable", "--ignore-user-config", "--ephemeral", "--no-read-memories", "--no-subagents", "--web-search", "--sandbox", "--json", "--skip-git-repo-check", "--image", "--cd"] as const;

export interface NativeAnimationSelection {
  readonly readiness?: NativeCliReadiness;
  readonly provider?: ImageProvider;
}

function unavailable(detail: string, cli_version?: string): NativeAnimationSelection {
  return { readiness: { status: "unavailable", ...(cli_version ? { cli_version } : {}), detail } };
}

/** Do not invoke relative paths, shell wrappers on Windows, or implicit downloads/installers. */
export function findNativeCodexExecutable(explicit: string | undefined, env = process.env): string | undefined {
  const candidates: string[] = [];
  if (explicit !== undefined) {
    if (!path.isAbsolute(explicit)) return undefined;
    candidates.push(explicit);
  } else {
    if (process.platform === "darwin") candidates.push("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex", "/Applications/Codex.app/Contents/Resources/codex-cli/bin/codex");
    for (const dirname of (env.PATH ?? env.Path ?? "").split(path.delimiter)) {
      if (path.isAbsolute(dirname)) candidates.push(path.join(dirname, process.platform === "win32" ? "codex.exe" : "codex"));
    }
  }
  for (const candidate of candidates) {
    try {
      const actual = fs.realpathSync(candidate);
      if (!fs.statSync(actual).isFile() || (process.platform === "win32" && !/\.exe$/i.test(actual))) continue;
      fs.accessSync(actual, fs.constants.X_OK);
      return actual;
    } catch { /* keep looking; explicit paths never fall back to another binary */ }
  }
  return undefined;
}

function inspect(exe: string, args: readonly string[]): string | undefined {
  const result = spawnSync(exe, [...args], {
    cwd: os.tmpdir(), env: nativeCodexEnvironment(), encoding: "utf8", timeout: DISCOVERY_TIMEOUT_MS,
    maxBuffer: DISCOVERY_MAX_BYTES, killSignal: "SIGKILL", windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"],
  });
  return result.error || result.status !== 0 ? undefined : result.stdout + "\n" + result.stderr;
}

/** Command help, version and feature listing only: no account/credential/network or generation probes. */
export function selectNativeAnimation(config: Pick<RuntimeConfig, "nativeAnimationMode" | "nativeCodexExecutable" | "requestTimeoutMs">): NativeAnimationSelection {
  if (!config.nativeAnimationMode) return {};
  if (config.nativeAnimationMode !== NATIVE_ANIMATION_MODE) {
    return unavailable("Set CODEX_IMAGEGEN_NATIVE_ANIMATION=codex-cli to opt into the first-party CLI route; no animation adapter was enabled.");
  }
  const exe = findNativeCodexExecutable(config.nativeCodexExecutable);
  if (!exe) return unavailable("A native Codex CLI executable was not found. Install an official Codex CLI or set CODEX_IMAGEGEN_CODEX_CLI to its absolute executable path; restart the MCP server.");
  const versionText = inspect(exe, ["--version"]);
  const version = versionText?.match(/\bcodex(?:-cli)?\s+(\d+)\.(\d+)\.(\d+)([-+.\w]*)\b/i);
  if (!version) return unavailable("The selected executable did not report a recognized Codex CLI version; no animation adapter was enabled.");
  const cliVersion = `${version[1]}.${version[2]}.${version[3]}${version[4] ?? ""}`;
  const major = Number(version[1]), minor = Number(version[2]);
  if (major < MIN_VERSION.major || (major === MIN_VERSION.major && minor < MIN_VERSION.minor)) {
    return unavailable(`Native animation requires Codex CLI 0.168.0 or newer, plus the documented isolation options. Found ${cliVersion}.`, cliVersion);
  }
  const help = inspect(exe, ["exec", "--help"]);
  if (!help || REQUIRED_EXEC_FLAGS.some((flag) => !help.includes(flag))) {
    return unavailable("The selected Codex CLI lacks one or more required documented non-interactive isolation/image options; update it before enabling the GIF route.", cliVersion);
  }
  const featureList = inspect(exe, [...NATIVE_CLI_FEATURE_ARGS, "features", "list"]);
  if (!featureList || !new RegExp(`^${NATIVE_FLAG}\\s+[^\\r\\n]*\\btrue\\s*$`, "m").test(featureList)) {
    return unavailable("This Codex CLI did not confirm the documented per-session native animation opt-in; GIF remains unavailable.", cliVersion);
  }
  for (const feature of ["shell_tool", "apps", "plugins", "remote_plugin"]) {
    if (!new RegExp(`^${feature}\\s+[^\\r\\n]*\\bfalse\\s*$`, "m").test(featureList)) {
      return unavailable("The selected CLI did not confirm the required per-session narrowing options; no animation adapter was enabled.", cliVersion);
    }
  }
  return {
    readiness: {
      status: "ready", cli_version: cliVersion,
      detail: "Documented one-session animation opt-in and local CLI flags detected; actual service entitlement and animated output have not been verified. Uses the user's existing Codex ChatGPT sign-in, never a separate paid fallback.",
    },
    provider: new NativeCodexCliProvider({ executable: exe, timeoutMs: config.requestTimeoutMs }),
  };
}

export function routedCapabilities(selection: NativeAnimationSelection, legacy: ProviderCapabilities = LEGACY_PROVIDER): ProviderCapabilities {
  if (!selection.readiness) return legacy;
  if (!selection.provider || selection.readiness.status !== "ready") return { ...legacy, nativeCli: selection.readiness };
  return {
    ...legacy,
    id: "legacy_codex_with_native_cli_animation",
    label: "legacy still-image route and opt-in first-party Codex CLI animation route (live GIF unverified)",
    nativeAnimation: selection.provider.capabilities.nativeAnimation,
    nativeCli: selection.readiness,
  };
}

/** Stills retain their exact previous provider; GIFs go only to the explicitly selected CLI. */
export function routeNativeAnimation(legacy: ImageProvider, selection: NativeAnimationSelection): ImageProvider {
  if (!selection.readiness) return legacy;
  const animation = selection.provider;
  const capabilities = routedCapabilities(selection, legacy.capabilities);
  const route: ImageProvider = {
    capabilities,
    providerForRequest: (isAnimation) => isAnimation && animation ? animation.capabilities : legacy.capabilities,
    createImage(req: CreateImageRequest, options) {
      if (!req.animation) return legacy.createImage(req, options);
      if (!animation) throw new ImagegenError("unsupported", "The configured native CLI animation route is unavailable; no request or paid fallback was sent.");
      return animation.createImage(req, options);
    },
    cancelPending: () => { animation?.cancelPending?.(); legacy.cancelPending?.(); },
  };
  if (legacy.getUsage) route.getUsage = (options) => legacy.getUsage!(options);
  return route;
}
