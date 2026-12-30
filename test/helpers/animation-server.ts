/** Test-only stdio entrypoint. NOT packed, selectable by production CLI, or a real generator. */
import fs from "node:fs/promises";
import path from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "../../src/config.js";
import { silentLogger } from "../../src/log.js";
import { createDeps, createImagegenServer } from "../../src/server/index.js";
import type { ImageProvider } from "../../src/backend/provider.js";
import { fixtureGif } from "./animation-fixture.js";
import { testPng } from "./mock-openai.js";

const root = process.argv[2];
if (!root) throw new Error("Fixture scratch directory required.");
const config = loadConfig({ CODEX_IMAGEGEN_HOME: path.join(root,"home"), CODEX_IMAGEGEN_OUTPUT_DIR:path.join(root,"library"), CODEX_HOME:path.join(root,"codex"), CODEX_IMAGEGEN_NO_BROWSER:"1", CODEX_IMAGEGEN_HISTORY:"full", CODEX_IMAGEGEN_CREDENTIALS:"own", CODEX_IMAGEGEN_NATIVE_ANIMATION:"off" });
const forbidNetwork: typeof fetch = async () => { throw new Error("Network forbidden in animation fixture."); };
const deps = createDeps(config,silentLogger,forbidNetwork);
const provider: ImageProvider = {
  capabilities: { id:"offline_animation_fixture", label:"offline synthetic fixture (no real generation)", access:"offline_test", officialThirdPartyImageApi:false, nativeAnimation:{generate:true,edit:process.argv[3] !== "generate-only"} },
  async createImage(req) {
    await fs.appendFile(path.join(root,"requests.jsonl"),JSON.stringify({ prompt:req.prompt, background:req.background, animation:req.animation, inputCount:req.images?.length ?? 0 })+"\n");
    if (!req.animation || req.prompt.includes("wrong-format")) return {bytes:testPng(2,2),mimeType:"image/png",elapsedMs:1,requestId:"fixture-png"};
    const frames=req.prompt.includes("static-only")?1:req.prompt.includes("too-many-frames")?17:req.prompt.includes("different-timing")?2:req.animation.frameCount;
    const delay=req.prompt.includes("invalid-delay")?10:req.prompt.includes("different-timing")?20:req.animation.frameDurationMs;
    let bytes=fixtureGif(frames,Array(frames).fill(delay),req.prompt.includes("finite-loop")?2:0,req.prompt.includes("large-resource")?6*1024*1024:0);
    if(req.prompt.includes("truncated")) bytes=bytes.subarray(0,bytes.length-1);
    if(req.prompt.includes("oversized-dimensions")) {bytes=Buffer.from(bytes);bytes.writeUInt16LE(65535,6);}
    return { bytes,mimeType:"image/gif",elapsedMs:1,requestId:"fixture-gif",generationId:"mock-generation",outputFormat:"gif",metadata:{output_format:"gif"} };
  },
  async getUsage(){throw new Error("No real account is attached to the fixture.");},
};
const server=createImagegenServer({...deps,images:provider});
await server.connect(new StdioServerTransport());
process.stdin.once("end",()=>{void server.close().finally(()=>process.exit(0));});
