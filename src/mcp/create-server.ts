/**
 * The repo-sage MCP server: repository tools that any MCP client can use.
 * This module only builds the server; `server.ts` connects it to stdio.
 */
import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { collectRepoStats, REPO_STATS_DESCRIPTION } from "../tools/repo-stats.js";

// Same relative path from src/mcp (tsx) and dist/mcp (built).
const { version } = createRequire(import.meta.url)("../../package.json") as { version: string };

/**
 * `root` is chosen by whoever starts the server, never by the model: no tool
 * takes it as an argument.
 */
export function createRepoMcpServer(root: string): McpServer {
  const server = new McpServer({ name: "repo-sage", version });

  server.registerTool(
    "repo_stats",
    {
      description: REPO_STATS_DESCRIPTION,
      inputSchema: z.object({
        top: z.number().int().min(1).max(20).optional().describe("How many largest files to list"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ top }) => {
      const stats = await collectRepoStats(root, { top });
      return { content: [{ type: "text", text: JSON.stringify(stats) }] };
    },
  );

  return server;
}
