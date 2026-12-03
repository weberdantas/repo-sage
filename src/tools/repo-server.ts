/**
 * Our custom tools, exposed through an in-process MCP server.
 * (Phase 2 turns this idea into a standalone MCP server.)
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { collectRepoStats } from "./repo-stats.js";

export const REPO_SERVER_NAME = "repo";

/** Name the agent sees: mcp__<server>__<tool>. */
export const REPO_STATS_TOOL = `mcp__${REPO_SERVER_NAME}__repo_stats`;

/**
 * `root` is fixed by our code, not chosen by the model: the tool takes no path
 * argument, so it cannot be steered outside the repository.
 */
export function createRepoServer(root: string) {
  return createSdkMcpServer({
    name: REPO_SERVER_NAME,
    version: "0.1.0",
    alwaysLoad: true,
    tools: [
      tool(
        "repo_stats",
        "Overview of the current repository: total files and lines, breakdown by language, " +
          "and the largest files with their paths. Call this first when asked what a project " +
          "is, how it is organized or how big it is. It does not return file contents.",
        {
          top: z.number().int().min(1).max(20).optional().describe("How many largest files to list"),
        },
        async ({ top }) => {
          const stats = await collectRepoStats(root, { top });
          return { content: [{ type: "text", text: JSON.stringify(stats) }] };
        },
        { annotations: { readOnlyHint: true } },
      ),
    ],
  });
}
