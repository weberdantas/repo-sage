/**
 * The repo-sage MCP server: repository tools that any MCP client can use.
 * This module only builds the server; `server.ts` connects it to stdio.
 */
import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Embedder } from "../rag/embedder.js";
import { LIST_FILES_DESCRIPTION, listFiles } from "../tools/list-files.js";
import { MAX_SNIPPET_LINES,READ_SNIPPET_DESCRIPTION, readSnippet } from "../tools/read-snippet.js";
import { collectRepoStats, REPO_STATS_DESCRIPTION } from "../tools/repo-stats.js";
import { SEARCH_CODE_DESCRIPTION, searchCode } from "../tools/search-code.js";
import { SEMANTIC_SEARCH_DESCRIPTION, semanticSearch } from "../tools/semantic-search.js";

// Same relative path from src/mcp (tsx) and dist/mcp (built).
const { version } = createRequire(import.meta.url)("../../package.json") as { version: string };

/** All tools only read, and only local files. */
const annotations = { readOnlyHint: true, openWorldHint: false };

const asText = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});

/**
 * `root` is chosen by whoever starts the server, never by the model: no tool
 * takes it as an argument.
 */
export function createRepoMcpServer(
  root: string,
  { embedder }: { embedder?: Embedder } = {},
): McpServer {
  const server = new McpServer({ name: "repo-sage", version });

  server.registerTool(
    "repo_stats",
    {
      description: REPO_STATS_DESCRIPTION,
      inputSchema: z.object({
        top: z.number().int().min(1).max(20).optional().describe("How many largest files to list"),
      }),
      annotations,
    },
    async ({ top }) => asText(await collectRepoStats(root, { top })),
  );

  server.registerTool(
    "list_files",
    {
      description: LIST_FILES_DESCRIPTION,
      inputSchema: z.object({
        contains: z.string().max(200).optional().describe("Literal text the path must contain"),
        maxResults: z.number().int().min(1).max(500).optional().describe("Default: 200"),
      }),
      annotations,
    },
    async ({ contains, maxResults }) => asText(await listFiles(root, { contains, maxResults })),
  );

  server.registerTool(
    "search_code",
    {
      description: SEARCH_CODE_DESCRIPTION,
      inputSchema: z.object({
        query: z.string().min(1).max(200).describe("Literal text to look for, within a single line"),
        caseSensitive: z.boolean().optional().describe("Match letter case (default: false)"),
        maxResults: z.number().int().min(1).max(100).optional().describe("Default: 30"),
      }),
      annotations,
    },
    async ({ query, caseSensitive, maxResults }) =>
      asText(await searchCode(root, query, { caseSensitive, maxResults })),
  );

  server.registerTool(
    "semantic_search",
    {
      description: SEMANTIC_SEARCH_DESCRIPTION,
      inputSchema: z.object({
        query: z.string().min(1).max(500).describe("What you are looking for, in plain words"),
        maxResults: z.number().int().min(1).max(15).optional().describe("Default: 5"),
      }),
      annotations,
    },
    async ({ query, maxResults }) =>
      asText(await semanticSearch(root, query, { maxResults, embedder })),
  );

  server.registerTool(
    "read_snippet",
    {
      description: READ_SNIPPET_DESCRIPTION,
      inputSchema: z.object({
        path: z.string().min(1).max(500).describe("File path relative to the repository root"),
        startLine: z.number().int().min(1).optional().describe("First line, starting at 1"),
        endLine: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(`Last line, inclusive; at most ${MAX_SNIPPET_LINES} lines are returned`),
      }),
      annotations,
    },
    async ({ path, startLine, endLine }) =>
      asText(await readSnippet(root, path, { startLine, endLine })),
  );

  return server;
}
