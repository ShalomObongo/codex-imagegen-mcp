import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";
import { findNativeCodexExecutable, routeNativeAnimation, routedCapabilities, selectNativeAnimation } from "../src/backend/native-animation-route.js";
import { LEGACY_PROVIDER, normalizeAnimation, requireNativeAnimation, type ImageProvider } from "../src/backend/provider.js";
import { tempDir } from "./helpers/env.js";

test("native CLI auto default, explicit mode, opt-out, and invalid values fail safely", async () => {
  const root = await tempDir("native-cli-selection-");
  try {
    const missing = path.resolve(root, "not-installed.exe");
    const base = { CODEX_IMAGEGEN_CODEX_CLI: missing, CODEX_IMAGEGEN_HOME: root };
    for (const [mode, value] of [[undefined, "auto"], ["auto", "auto"], ["codex-cli", "explicit"]] as const) {
      const config = loadConfig({...base, ...(mode === undefined ? {} : { CODEX_IMAGEGEN_NATIVE_ANIMATION: mode })});
      const selection = selectNativeAnimation(config);
      assert.equal(selection.readiness?.status, "unavailable");
      assert.equal(selection.readiness?.activation, value);
      assert.equal(selection.provider, undefined);
      assert.equal(routedCapabilities(selection).nativeAnimation.generate, false);
      assert.equal(routedCapabilities(selection).nativeAnimation.edit, false);
    }
    const disabled = selectNativeAnimation(loadConfig({...base, CODEX_IMAGEGEN_NATIVE_ANIMATION: "off"}));
    assert.deepEqual(disabled, {});
    assert.strictEqual(routedCapabilities(disabled), LEGACY_PROVIDER);
    assert.equal(selectNativeAnimation(loadConfig({...base,CODEX_IMAGEGEN_NATIVE_ANIMATION:"unknown"})).provider, undefined);
    assert.equal(findNativeCodexExecutable(missing), undefined);
    assert.equal(findNativeCodexExecutable("relative/codex"), undefined);
    // A temp/project-local executable cannot be automatically selected, even if PATH contains it.
    const tempCandidate = path.resolve(root, process.platform === "win32" ? "codex.exe" : "codex");
    await fs.writeFile(tempCandidate, "not a real executable", {mode:0o700});
    const realCandidate=await fs.realpath(tempCandidate);
    const automatic = findNativeCodexExecutable(undefined, {PATH:root});
    if (automatic) assert.notEqual(await fs.realpath(automatic), realCandidate); // compare real physical paths (Windows 8.3 aliases)
    const selected = findNativeCodexExecutable(tempCandidate);
    assert(selected);
    assert.equal(await fs.realpath(selected), realCandidate); // explicit user choice (not executed here)
    if (process.platform === "win32") {
      const script = path.resolve(root, "codex.cmd");
      await fs.writeFile(script, "@echo incompatible");
      assert.equal(findNativeCodexExecutable(script), undefined);
    }
  } finally { await fs.rm(root, { recursive:true, force:true }); }
});

test("native route isolation on every platform: stills retain legacy provider, GIFs never fall back", async () => {
  const calls: string[] = [];
  const legacy: ImageProvider = {
    capabilities: LEGACY_PROVIDER,
    async createImage() { calls.push("legacy"); return {bytes:Buffer.from("still"), mimeType:"image/png",elapsedMs:1}; },
  };
  const native: ImageProvider = {
    capabilities: {...LEGACY_PROVIDER,id:"native-test",nativeAnimation:{generate:true,edit:true}},
    async createImage() { calls.push("native"); throw Error("synthetic animation fail"); },
  };
  const route = routeNativeAnimation(legacy,{readiness:{status:"ready",detail:"fixture",activation:"auto"},provider:native});
  const req = {prompt:"fixture",background:"auto" as const};
  assert.equal(route.providerForRequest?.(false).id,LEGACY_PROVIDER.id);
  assert.equal(route.providerForRequest?.(true).id,"native-test");
  assert.deepEqual(await route.createImage(req),{bytes:Buffer.from("still"),mimeType:"image/png",elapsedMs:1});
  await assert.rejects(route.createImage({...req,animation:normalizeAnimation()}),/synthetic animation fail/);
  assert.deepEqual(calls,["legacy","native"]);
  const unavailable = routeNativeAnimation(legacy,{readiness:{status:"unavailable",detail:"fixture",activation:"auto"}});
  await assert.rejects(unavailable.createImage({...req,animation:normalizeAnimation()}),/unavailable/);
  assert.deepEqual(calls,["legacy","native"]);
  assert.throws(()=>requireNativeAnimation(legacy.capabilities,"generate_image"),/unavailable/);
  assert.throws(()=>requireNativeAnimation(legacy.capabilities,"edit_image"),/unavailable/);
});
