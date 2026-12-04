/**
 * How our own agent starts the MCP server and names its tools.
 */
import { fileURLToPath } from "node:url";
import type { McpStdioServerConfig } from "@anthropic-ai/claude-agent-sdk";

export const REPO_SERVER_NAME = "repo";

/** Names the agent sees: mcp__<server>__<tool>. */
export const REPO_TOOLS = [
  "repo_stats",
  "list_files",
  "search_code",
  "semantic_search",
  "read_snippet",
].map((tool) => `mcp__${REPO_SERVER_NAME}__${tool}`);

export function repoServerConfig(root: string): McpStdioServerConfig {
  // Run from TypeScript sources (tsx) or from the build, matching this module.
  const fromSource = import.meta.url.endsWith(".ts");
  const server = fileURLToPath(new URL(fromSource ? "./server.ts" : "./server.js", import.meta.url));
  // The loader is resolved here: the server may start in a folder without tsx.
  const loader = fromSource ? ["--import", import.meta.resolve("tsx")] : [];

  return {
    type: "stdio",
    command: process.execPath,
    args: [...loader, server, root],
    // Keeps the tools in the first prompt, which also waits for the server.
    alwaysLoad: true,
  };
}
