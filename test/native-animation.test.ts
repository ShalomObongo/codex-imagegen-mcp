import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test, before, after } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { inspectGif } from "../src/images/gif.js";
import { digest } from "../src/history.js";
import { normalizeAnimation, STILL_ONLY_PROVIDER } from "../src/backend/provider.js";
import { ImagesClient } from "../src/backend/images-client.js";
import { silentLogger } from "../src/log.js";
import { loadConfig, nativeAnimationEnabled } from "../src/config.js";
import { fixtureGif } from "./helpers/animation-fixture.js";
import { testPng, startMockOpenAI } from "./helpers/mock-openai.js";
import { seedOwnAuth, testConfig, testEnv } from "./helpers/env.js";

const entry = path.resolve(path.dirname(fileURLToPath(import.meta.url)),"helpers/animation-server.js");
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../src/cli.js");
let root:string,workspace:string,client:Client;
async function fixtureClient(mode?:string, project=workspace):Promise<Client>{
  const client=new Client({name:"native-animation-test",version:"1.0.0"});
  await client.connect(new StdioClientTransport({command:process.execPath,args:[entry,root,...(mode?[mode]:[])],cwd:project,env:getDefaultEnvironment(),stderr:"pipe"}));
  await client.listTools();return client;
}
before(async()=>{root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"imagegen-native-animation-")));workspace=path.join(root,"workspace");await fs.mkdir(workspace);client=await fixtureClient();});
after(async()=>{await client?.close();await fs.rm(root,{recursive:true,force:true});});
const text=(r:CallToolResult)=>r.content.filter(c=>c.type==="text").map(c=>c.text).join("\n");
const countRequests=async()=>((await fs.readFile(path.join(root,"requests.jsonl"),"utf8").catch(()=>"")).trim().split("\n").filter(Boolean));
const call=async(name:string,args:Record<string,unknown>,c=client):Promise<CallToolResult>=>CallToolResultSchema.parse(await c.callTool({name,arguments:args},CallToolResultSchema));
const readJson=async(uri:string,c=client)=>{const r=(await c.readResource({uri})).contents[0]!;assert.ok("text" in r);return JSON.parse(r.text);};

// Exact public defaults, with GIF's centisecond timing. No mutable runtime capability override.
test("animation parameter bounds, rounding and switched-off provider deny before auth/fetch",async()=>{
  assert.deepEqual(normalizeAnimation(),{frameCount:9,frameDurationMs:200});
  assert.deepEqual(normalizeAnimation({frame_count:2,frame_duration_ms:205}),{frameCount:2,frameDurationMs:210});
  for(const opts of [{frame_count:1},{frame_count:17},{frame_count:2.5},{frame_duration_ms:19},{frame_duration_ms:2001},{frame_duration_ms:30.5}]) assert.throws(()=>normalizeAnimation(opts),/GIF/);
  let authCalled=false,networkCalled=false;
  const legacy=new ImagesClient({getCredentials:async()=>{authCalled=true;throw Error("not allowed");}} as never,{baseUrl:"https://invalid.example",usageUrl:"https://invalid.example",originator:"test",userAgent:"test",timeoutMs:1,logger:silentLogger,animation:false,fetchImpl:async()=>{networkCalled=true;throw Error("not allowed");}});
  assert.equal(legacy.capabilities,STILL_ONLY_PROVIDER);
  await assert.rejects(legacy.createImage({prompt:"x",background:"auto",animation:normalizeAnimation()}),/unavailable/);
  assert.equal(authCalled,false);assert.equal(networkCalled,false);
});

test("capable offline adapter advertises GIF per operation; real stdio native prompt to original animated artifact + static preview",async(t)=>{
  const tools=(await client.listTools()).tools;
  for(const name of ["generate_image","edit_image"]){const t=tools.find(t=>t.name===name)!;const props=t.inputSchema.properties as Record<string,{enum?:string[]}>;assert.ok(props.output_format?.enum?.includes("gif"));assert.ok(props.gif);}
  const capability=await readJson("imagegen://capabilities");
  assert.equal(capability.access,"offline_test");assert.equal(capability.native_animation.generate,true);assert.equal(capability.native_animation.edit,true);assert.ok(!capability.unavailable.includes("gif"));assert.equal(capability.official_third_party_image_api,false);
  const before=(await countRequests()).length;
  const result=await call("generate_image",{prompt:"A red green blue test loop",gif:{frame_count:3,frame_duration_ms:245},output_path:"loop.gif"});
  assert.notEqual(result.isError,true,text(result));
  const data=result.structuredContent as {images:{id:string,path:string,sha256:string,mime_type:string,animation:unknown}[],provider:string};const image=data.images[0]!;
  const file=await fs.readFile(image.path);const expected=fixtureGif(3,[250,250,250]);assert.deepEqual(file,expected);assert.equal(image.sha256,digest(expected));assert.equal(image.mime_type,"image/gif");assert.equal(data.provider,"offline_animation_fixture");
  assert.deepEqual(image.animation,{frame_count:3,frame_durations_ms:[250,250,250],frame_duration_ms:250,duration_ms:750,loop_count:0});
  assert.equal(path.basename(image.path),"loop.gif");assert.match(text(result),/static first frames/);assert.match(text(result),/3 frames/);assert.equal(result.content.filter(c=>c.type==="image").length,1);assert.equal(result.content.find(c=>c.type==="image")?.mimeType,"image/jpeg");
  assert.deepEqual(JSON.parse((await countRequests()).at(-1)!).animation,{frameCount:3,frameDurationMs:250});assert.equal((await countRequests()).length,before+1);
  const read=(await client.readResource({uri:`imagegen://images/${image.id}`})).contents[0]!;assert.equal(read.mimeType,"image/gif");assert.deepEqual(Buffer.from(("blob" in read ? read.blob : ""),"base64"),expected);
  const entries=await readJson("imagegen://history");assert.deepEqual(entries.find((e:{id:string})=>e.id===image.id).animation,image.animation);
  // Independent decoder if available on the test machine; not a runtime dependency.
  const ff=spawnSync("ffprobe",["-v","error","-ignore_loop","1","-count_frames","-select_streams","v:0","-show_entries","stream=codec_name,nb_read_frames,duration","-show_entries","frame=duration_time,pkt_duration_time","-of","json",image.path],{encoding:"utf8"});
  if(!ff.error){assert.equal(ff.status,0,ff.stderr);const decoded=JSON.parse(ff.stdout);assert.equal(decoded.streams[0].codec_name,"gif");assert.equal(Number(decoded.streams[0].nb_read_frames),3);assert.equal(Number(decoded.streams[0].duration),0.75);assert.equal(decoded.frames.length,3);for(const frame of decoded.frames) assert.equal(Number(frame.duration_time??frame.pkt_duration_time),0.25);t.diagnostic("Independent FFprobe verified 3 GIF frames, 250ms each, total 750ms.");}else t.diagnostic("FFprobe unavailable; built-in deterministic fixture checks still verified timing.");
});

test("GIF selector variants, defaults, existing path protection, still reference edit and per-operation gating",async()=>{
  const defaults=await call("generate_image",{prompt:"default loop",output_format:"gif",output_path:"defaults"});assert.notEqual(defaults.isError,true,text(defaults));
  const d=(defaults.structuredContent as {images:unknown}).images as {path:string,animation:{frame_count:number,frame_duration_ms:number}}[];assert.equal(path.basename(d[0]!.path),"defaults.gif");assert.equal(d[0]!.animation.frame_count,9);assert.equal(d[0]!.animation.frame_duration_ms,200);
  await fs.writeFile(path.join(workspace,"existing.gif"),"original");
  const infer=await call("generate_image",{prompt:"infers format",output_path:"existing.gif"});assert.notEqual(infer.isError,true,text(infer));assert.match(text(infer),/existing-2\.gif/);assert.equal(await fs.readFile(path.join(workspace,"existing.gif"),"utf8"),"original");
  await fs.writeFile(path.join(workspace,"reference.png"),testPng(2,2));const edited=await call("edit_image",{prompt:"reference-guided animation",images:["reference.png"],gif:{frame_count:2},output_path:"edited.gif",include_preview:false});assert.notEqual(edited.isError,true,text(edited));assert.equal(edited.content.filter(c=>c.type==="image").length,0);assert.equal(JSON.parse((await countRequests()).at(-1)!).inputCount,1);
  const only=await fixtureClient("generate-only");try {const tools=(await only.listTools()).tools;const edit=tools.find(t=>t.name==="edit_image")!;assert.ok(!(edit.inputSchema.properties as Record<string,unknown>).gif);const before=(await countRequests()).length;const r=await call("edit_image",{prompt:"disabled",images:["reference.png"],output_path:"disabled.gif"},only);assert.equal(r.isError,true);assert.match(text(r),/unavailable/);assert.equal((await countRequests()).length,before);}finally{await only.close();}
});

test("invalid combinations and input constraints fail before provider request",async()=>{
  const before=(await countRequests()).length;
  for(const args of [{gif:{frame_count:1}},{gif:{frame_count:17}},{gif:{frame_duration_ms:19}},{gif:{frame_duration_ms:2001}},{gif:{extra:true}},{gif:{},output_format:"png"},{gif:{},output_path:"wrong.png"},{output_format:"gif",n:2},{output_format:"gif",output_path:"../escape.gif"}]) {
    let r:CallToolResult | undefined;try {r=await call("generate_image",{prompt:"not dispatched",...args});}catch(e){assert.match(String(e),/validation error|Invalid arguments|Unrecognized key/i);}
    if(r) assert.equal(r.isError,true,JSON.stringify(args));
  }
  assert.equal((await countRequests()).length,before);
});

test("malformed, static, wrong format, invalid duration, excessive frames and oversized GIF responses fail without write or retry",async()=>{
  for(const marker of ["wrong-format","static-only","invalid-delay","too-many-frames","truncated","oversized-dimensions"]){
    const before=(await countRequests()).length;const out=`${marker}.gif`;
    const r=await call("generate_image",{prompt:marker,output_path:out,gif:{frame_count:3}});assert.equal(r.isError,true,marker);assert.equal(r.content.filter(c=>c.type==="image").length,0);await assert.rejects(fs.stat(path.join(workspace,out)),/ENOENT/);assert.equal((await countRequests()).length,before+1);
  }
  const mismatch=await call("generate_image",{prompt:"different-timing finite-loop",gif:{frame_count:3,frame_duration_ms:250},output_path:"different.gif"});assert.notEqual(mismatch.isError,true,text(mismatch));assert.match(text(mismatch),/differs from the request/);assert.match(text(mismatch),/infinite-loop marker/);const bytes=await fs.readFile(path.join(workspace,"different.gif"));const result=inspectGif(bytes);assert.equal(result.frameCount,2);assert.deepEqual(result.frameDurationsMs,[20,20]);assert.equal(result.loopCount,2);
});

test("large animation remains lossless on disk; resource returns bounded static JPEG; scoped digest rejects replacement",async()=>{
  const r=await call("generate_image",{prompt:"large-resource",gif:{frame_count:2},output_path:"large.gif",include_preview:false});assert.notEqual(r.isError,true,text(r));const [saved]=(r.structuredContent as {images:unknown}).images as {id:string,path:string,sha256:string}[];assert.ok(saved);const bytes=await fs.readFile(saved.path);assert.ok(bytes.length>6*1024*1024);assert.equal(saved.sha256,digest(bytes));assert.equal(inspectGif(bytes).frameCount,2);
  const uri=`imagegen://images/${saved.id}`;const res=(await client.readResource({uri})).contents[0]!;assert.equal(res.mimeType,"image/jpeg");assert.ok(Buffer.from(("blob" in res ? res.blob : ""),"base64").length<100_000);
  const other=path.join(root,"other");await fs.mkdir(other);const otherClient=await fixtureClient(undefined,other);try{await assert.rejects(otherClient.readResource({uri}),/out-of-workspace/);}finally{await otherClient.close();}
  await fs.writeFile(saved.path,fixtureGif(2,[200,200]));await assert.rejects(client.readResource({uri}),/changed/);
});


test("library animation IDs resolve; still-file IDs can guide native edit; GIF IDs are not still-image input",async()=>{
  const r=await call("generate_image",{prompt:"library animation",gif:{frame_count:2}});
  assert.notEqual(r.isError,true,text(r));const [saved]=(r.structuredContent as {images:{id:string,path:string}[]}).images;assert.ok(saved);
  assert.equal(path.extname(saved.path),".gif");assert.ok(saved.path.startsWith(path.join(root,"library")));
  const blob=(await client.readResource({uri:`imagegen://images/${saved.id}`})).contents[0]!;assert.equal(blob.mimeType,"image/gif");assert.ok("blob" in blob);assert.deepEqual(Buffer.from(blob.blob,"base64"),await fs.readFile(saved.path));
  const callsBefore=(await countRequests()).length;const gifInput=await call("edit_image",{prompt:"GIF is not a still reference",image_ids:[saved.id],gif:{}});assert.equal(gifInput.isError,true);assert.match(text(gifInput),/only PNG, JPEG and WebP/);assert.equal((await countRequests()).length,callsBefore);
  const still=await call("generate_image",{prompt:"reference still",output_path:"still-for-edit.png"});assert.notEqual(still.isError,true,text(still));const [png]=(still.structuredContent as {images:{id:string}[]}).images;assert.ok(png);
  const edit=await call("edit_image",{prompt:"animate a verified still artifact",image_ids:[png.id],output_format:"gif",gif:{frame_count:2}});assert.notEqual(edit.isError,true,text(edit));assert.equal(JSON.parse((await countRequests()).at(-1)!).inputCount,1);
});

test("generated-but-unsaved animation retains real metadata and static preview without a phantom path or retry",async()=>{
  await fs.writeFile(path.join(workspace,"blocking-file"),"existing");const before=(await countRequests()).length;
  const r=await call("generate_image",{prompt:"valid animation save denied",gif:{frame_count:2},output_path:path.join(workspace,"blocking-file","never.gif")});
  assert.notEqual(r.isError,true,text(r));const result=r.structuredContent as {images:unknown[],unsaved:{mime_type:string,animation:{frame_count:number},path?:string}[]};assert.equal(result.images.length,0);assert.equal(result.unsaved[0]?.mime_type,"image/gif");assert.equal(result.unsaved[0]?.animation.frame_count,2);assert.equal(result.unsaved[0]?.path,undefined);assert.match(text(r),/could not be saved/);assert.ok(r.content.some(c=>c.type==="image"&&c.mimeType==="image/jpeg"));assert.equal((await countRequests()).length,before+1);
});

test("0.3.2 animation settings keep their meaning after upgrade",()=>{
  const enabled=(value?:string)=>nativeAnimationEnabled(loadConfig({...(value===undefined?{}:{CODEX_IMAGEGEN_NATIVE_ANIMATION:value}),CODEX_IMAGEGEN_CODEX_CLI:"/not/installed"}));
  for(const value of [undefined,"auto","codex-cli","on"]) assert.equal(enabled(value),true,value);
  for(const value of ["off","unknown"]) assert.equal(enabled(value),false,value);
});

test("production stdio server: default discovery offers GIF and sends the direct generate/edit contract; refusals are not retried or replaced",async()=>{
  const mock=await startMockOpenAI();const directRoot=path.join(root,"direct");await fs.mkdir(directRoot);const env=testEnv(directRoot,mock,{CODEX_IMAGEGEN_OUTPUT_DIR:path.join(directRoot,"outputs")});await seedOwnAuth(testConfig(directRoot,mock,env),mock.issue());
  const c=new Client({name:"direct-gif",version:"1"});
  try {
    await c.connect(new StdioClientTransport({command:process.execPath,args:[cli,"serve"],cwd:directRoot,env:{...getDefaultEnvironment(),...env},stderr:"pipe"}));
    for(const t of (await c.listTools()).tools.filter(t=>["generate_image","edit_image"].includes(t.name))){const props=t.inputSchema.properties as Record<string,{enum?:string[]}>;assert.deepEqual(props.output_format?.enum,["png","jpeg","gif"]);assert.ok(props.gif);}
    assert.match(c.getInstructions()??"",/output_format=gif/);
    assert.equal((await readJson("imagegen://capabilities",c)).native_animation.edit,true);
    const gif=fixtureGif(3,[250,250,250]);const ok={status:200,body:{data:[{b64_json:gif.toString("base64")}],output_format:"gif"}};
    const controls={output_format:"gif",frame_count:3,frame_duration_ms:250};
    await fs.writeFile(path.join(directRoot,"ref.png"),testPng(2,2));
    for(const [name,endpoint,extra] of [["generate_image","generations",{}],["edit_image","edits",{images:["ref.png"]}]] as const){
      mock.state.imageQueue.push(ok);
      const r=await call(name,{prompt:"loop",gif:{frame_count:3,frame_duration_ms:250},output_path:`${endpoint}.gif`,...extra},c);assert.notEqual(r.isError,true,text(r));
      const sent=mock.requestsTo(`/backend-api/codex/images/${endpoint}`).at(-1)!.json;const {images,...body}=sent;
      assert.deepEqual(body,{prompt:"loop",background:"auto",model:"gpt-image-2",quality:"auto",size:"auto",...controls});
      assert.equal(images?.length??0,name==="edit_image"?1:0);
      assert.deepEqual(await fs.readFile(path.join(directRoot,`${endpoint}.gif`)),gif);
    }
    for(const [response,message] of [[{status:200,body:{data:[{b64_json:testPng(2,2).toString("base64")}]}},/did not return a GIF/],[{status:400,body:{error:{message:"output_format gif is not enabled"}}},/not enabled/],[{status:403,body:{error:{message:"animation not permitted"}}},/animation not permitted/]] as const){
      const before=mock.state.requests.length;mock.state.imageQueue.push(response);
      const r=await call("generate_image",{prompt:"refused",output_format:"gif",output_path:"refused.gif"},c);assert.equal(r.isError,true);assert.match(text(r),message);
      assert.equal(mock.state.requests.length,before+1);await assert.rejects(fs.stat(path.join(directRoot,"refused.gif")),/ENOENT/);
    }
  } finally {await c.close();await mock.close();}
});

test("real production CLI and stdio server advertise and enforce switched-off GIF before network",async()=>{
  const mock=await startMockOpenAI();const legacyRoot=path.join(root,"legacy");await fs.mkdir(legacyRoot);const env=testEnv(legacyRoot,mock,{CODEX_IMAGEGEN_NATIVE_ANIMATION:"off",CODEX_IMAGEGEN_OUTPUT_DIR:path.join(legacyRoot,"outputs"),CODEX_IMAGEGEN_USAGE_URL:`${mock.url}/usage`});await seedOwnAuth(testConfig(legacyRoot,mock,env),mock.issue());
  const c=new Client({name:"legacy-offline",version:"1"});
  try {
    await c.connect(new StdioClientTransport({command:process.execPath,args:[cli,"serve"],cwd:legacyRoot,env:{...getDefaultEnvironment(),...env},stderr:"pipe"}));const tools=(await c.listTools()).tools;
    for(const t of tools.filter(t=>["generate_image","edit_image"].includes(t.name))){const props=t.inputSchema.properties as Record<string,{enum?:string[]}>;assert.deepEqual(props.output_format?.enum,["png","jpeg"]);assert.equal(props.gif,undefined);}
    const cap=await readJson("imagegen://capabilities",c);assert.equal(cap.native_animation.generate,false);assert.equal(cap.native_animation.edit,false);assert.ok(cap.unavailable.includes("gif"));
    const refused=await call("generate_image",{prompt:"denied",output_path:"denied.gif"},c);assert.equal(refused.isError,true);assert.match(text(refused),/unavailable/);
    // Gate is before input transfer (no URL reference download or real auth). A nonexistent still input cannot mask unsupported GIF.
    const edit=await call("edit_image",{prompt:"denied",images:["unreadable.png"],output_path:"denied.gif"},c);assert.equal(edit.isError,true);assert.match(text(edit),/unavailable/);
    for(const args of [["--format","gif"],["--gif"],["--out","denied.gif"],["--gif","--frame-count","2","--frame-duration-ms","20"],["--gif","--frame-count","17"]]){
      const p=spawnSync(process.execPath,[cli,"generate","offline denied",...args],{cwd:legacyRoot,env:{...getDefaultEnvironment(),...env},encoding:"utf8"});assert.notEqual(p.status,0);assert.match(p.stderr,/unavailable|frame-count/);
    }
    assert.equal(mock.state.requests.length,0);await assert.rejects(fs.stat(path.join(legacyRoot,"denied.gif")),/ENOENT/);
  } finally {await c.close();await mock.close();}
});
