import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError, type ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";
import { capabilitiesFor } from "../backend/capabilities.js";
import { SKILL_SOURCE_DIR } from "../constants.js";
import { buildPreview } from "../images/preview.js";
import type { ToolContext } from "./context.js";

// 6 MiB raw produces 8 MiB base64, leaving room for the MCP envelope.
const MAX_BLOB_BYTES = 6 * 1024 * 1024;

/** SKILL.md plus references/*.md of the bundled skill, as [relativePath, absolutePath]. */
export function skillFiles(dir = SKILL_SOURCE_DIR): [string, string][] {
  const files: [string, string][] = [];
  const main = path.join(dir, "SKILL.md");
  if (fs.existsSync(main)) files.push(["SKILL.md", main]);
  const refs = path.join(dir, "references");
  if (fs.existsSync(refs)) {
    for (const name of fs.readdirSync(refs).sort()) {
      if (name.endsWith(".md")) files.push([`references/${name}`, path.join(refs, name)]);
    }
  }
  return files;
}

export function registerResources(server: McpServer, ctx: ToolContext): void {
  server.registerResource("capabilities", "imagegen://capabilities", {
    title: "Image compatibility capabilities (offline)", description: "Static capability profile; does not promise access or probe credentials.", mimeType: "application/json",
  }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(capabilitiesFor(ctx.images.capabilities), null, 2) }] }));

  server.registerResource(
    "history",
    "imagegen://history",
    {
      title: "Recent images",
      description: "JSON list of the 50 most recent images generated, edited or cut out by this server (newest first), with paths and prompts.",
      mimeType: "application/json",
    },
    async (uri): Promise<ReadResourceResult> => ({
      contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(await ctx.history.listScoped(await ctx.workspace.baseDir(), ctx.config.outputDir, 50), null, 2) }],
    }),
  );

  server.registerResource(
    "image",
    new ResourceTemplate("imagegen://images/{id}", {
      list: async () => ({
        resources: (await ctx.history.listScoped(await ctx.workspace.baseDir(), ctx.config.outputDir, 25)).filter((e) => e.workspace_id && e.sha256).map((e) => ({
          uri: `imagegen://images/${e.id}`,
          name: path.basename(e.path),
          mimeType: e.mime_type,
          ...(e.prompt ? { description: e.prompt.slice(0, 160) } : {}),
        })),
      }),
    }),
    { title: "Generated image", description: "A verified saved image by id (see imagegen://history). Large assets return a static JPEG preview; animation remains intact on disk." },
    async (uri, variables): Promise<ReadResourceResult> => {
      const id = String(variables.id ?? "");
      let resolved;
      try {
        resolved = await ctx.history.resolveArtifact(id, await ctx.workspace.baseDir(), ctx.config.outputDir);
      } catch {
        throw new McpError(ErrorCode.InvalidParams, "Unknown image id, changed, legacy or out-of-workspace artifact. Select the file explicitly if intended.");
      }
      const { entry, bytes } = resolved;
      if (bytes.length <= MAX_BLOB_BYTES) {
        return { contents: [{ uri: uri.href, mimeType: entry.mime_type, blob: bytes.toString("base64") }] };
      }
      const preview = buildPreview(bytes, 2048);
      if (!preview) throw new McpError(ErrorCode.InternalError, `Image ${id} is too large to return (${bytes.length} bytes).`);
      return { contents: [{ uri: uri.href, mimeType: preview.mimeType, blob: preview.data }] };
    },
  );

  for (const [relative, absolute] of skillFiles()) {
    server.registerResource(
      `skill:${relative}`,
      `imagegen://skill/${relative}`,
      {
        title: relative === "SKILL.md" ? "imagegen-mcp skill (how to use these tools well)" : `imagegen-mcp skill: ${relative}`,
        description:
          relative === "SKILL.md"
            ? "Workflow and prompting guidance for image generation. Read this if your client does not load Agent Skills."
            : "Reference material for the imagegen-mcp skill.",
        mimeType: "text/markdown",
      },
      async (uri): Promise<ReadResourceResult> => ({
        contents: [{ uri: uri.href, mimeType: "text/markdown", text: await fsp.readFile(absolute, "utf8") }],
      }),
    );
  }
}
