import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { CAPABILITIES } from "../src/backend/capabilities.js";
import { History, digest, workspaceId, type HistoryEntry } from "../src/history.js";
import { loadImageRef } from "../src/images/inputs.js";
import { decodeImage } from "../src/images/codec.js";
import { planOutputs, writeImageFile } from "../src/images/output.js";
import { readResponseBytes } from "../src/util/http.js";
import { tempDir } from "./helpers/env.js";
import { testPng } from "./helpers/mock-openai.js";

test("offline capability profile does not claim entitlement, model selection or paid fallback", () => {
  assert.equal(CAPABILITIES.desktop_baseline.bundled_cli, "0.180.0-alpha.5.1");
  assert.equal(CAPABILITIES.live_entitlement, "not_verified");
  assert.equal(CAPABILITIES.charge_fallback, false);
  assert.ok(CAPABILITIES.unavailable.includes("model_selection"));
});

test("scoped artifact IDs reject other workspaces, changed bytes, legacy and explicit external paths", async () => {
  const root = await tempDir(), a = path.join(root, "a"), b = path.join(root, "b"), library = path.join(root, "library");
  await Promise.all([a,b,library].map((dir) => fs.mkdir(dir)));
  const history = new History(path.join(root, "history.jsonl"));
  const png = testPng(), file = path.join(library, "asset.png");
  await fs.writeFile(file, png);
  const entry: HistoryEntry = { id: "img_aabbccddeeff", created_at: new Date().toISOString(), tool: "generate_image", path: file, mime_type: "image/png", bytes: png.length, prompt: "sample", inputs: ["private input"], workspace_id: await workspaceId(a), sha256: digest(png) };
  await history.append(entry);
  assert.deepEqual((await history.resolveArtifact(entry.id, a, library)).bytes, png);
  await assert.rejects(history.resolveArtifact(entry.id, b, library), /out-of-workspace/);
  assert.equal((await history.listScoped(b, library)).length, 0);
  await fs.writeFile(file, testPng(20, 20));
  await assert.rejects(history.resolveArtifact(entry.id, a, library), /changed/);
  const legacyFile = path.join(a, "legacy.png");
  await fs.writeFile(legacyFile, png);
  const { workspace_id: _scope, sha256: _hash, ...legacy } = entry;
  await history.append({ ...legacy, path: legacyFile, id: "img_001122334455" });
  await assert.rejects(history.resolveArtifact("img_001122334455", a, library), /out-of-workspace/);
  const external = path.join(b, "external.png");
  await fs.writeFile(external, png);
  await history.append({ ...entry, id: "img_111222333444", path: external });
  await assert.rejects(history.resolveArtifact("img_111222333444", a, library), /out-of-workspace/);
});

test("metadata retention redacts prior and new prompt/input fields; off prevents new writes and returns no history", async () => {
  const root = await tempDir(), file = path.join(root, "history.jsonl");
  const entry: HistoryEntry = { id: "img_aabbccddeeff", created_at: "now", tool: "generate_image", path: "/synthetic/path.png", mime_type: "image/png", bytes: 1, prompt: "private prompt", inputs: ["private input"] };
  await new History(file).append(entry);
  const metadata = new History(file, "metadata");
  assert.equal((await metadata.list())[0]?.prompt, undefined);
  await metadata.append({ ...entry, id: "img_111222333444" });
  const raw = await fs.readFile(file, "utf8");
  const newLine = JSON.parse(raw.trim().split("\n").at(-1) ?? "");
  assert.equal(newLine.prompt, undefined);
  assert.equal(newLine.inputs, undefined);
  const off = new History(file, "off");
  await off.append(entry);
  assert.equal(await fs.readFile(file, "utf8"), raw);
  assert.deepEqual(await off.list(), []);
});

test("stream byte cap handles oversized chunked transfer and misleading declarations", async () => {
  const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(4)); c.enqueue(new Uint8Array(4)); c.close(); } });
  await assert.rejects(readResponseBytes(new Response(stream, { headers: { "content-length": "1" } }), 6), /byte limit/);
  assert.deepEqual(await readResponseBytes(new Response("123"), 3), Buffer.from("123"));
});

test("relative paths cannot traverse workspace or a symlink; explicit absolute selection remains possible", async () => {
  const root = await tempDir();
  const a = path.join(root,"a"), b = path.join(root,"b");
  await Promise.all([fs.mkdir(a),fs.mkdir(b)]);
  const other = path.join(b, "image.png");
  await fs.writeFile(other, testPng());
  await assert.rejects(loadImageRef("../b/image.png", a), /escapes/);
  await assert.rejects(planOutputs({ baseDir:a, defaultDir:a, label:"x", count:1, outputPath:"../b/out.png" }), /escapes/);
  assert.equal((await loadImageRef(other, a)).mimeType, "image/png");
  if (process.platform !== "win32") {
    await fs.symlink(b, path.join(a,"escape"), "dir");
    await assert.rejects(loadImageRef("escape/image.png", a), /outside/);
    await assert.rejects(planOutputs({ baseDir:a, defaultDir:a, label:"x", count:1, outputPath:"escape/out.png" }), /outside/);
  }
});

test("oversized raster metadata and unexpected data URLs fail before image decode", async () => {
  const png = testPng(); png.writeUInt32BE(200_000,16);
  assert.throws(() => decodeImage(png), /oversized raster/);
  await assert.rejects(loadImageRef("data:image/png;base64,!!!!", process.cwd()), /base64/);
});

test("overwrite atomically replaces a hardlinked entry without changing the linked file", async () => {
  const root = await tempDir(), original = path.join(root,"original.png"), alias = path.join(root,"alias.png");
  await fs.writeFile(original, "old");
  await fs.link(original, alias);
  await writeImageFile(alias, Buffer.from("new"), true);
  assert.equal(await fs.readFile(original,"utf8"), "old");
  assert.equal(await fs.readFile(alias,"utf8"), "new");
});
