/**
 * Command-line entry point of the MCP server, speaking JSON-RPC over stdio.
 *
 * Usage:  node dist/mcp/server.js <repository-directory>
 *
 * stdout belongs to the protocol: anything meant for humans goes to stderr.
 */
import { realpathSync, statSync } from "node:fs";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createLocalEmbedder } from "../rag/local-embedder.js";
import { createRepoMcpServer } from "./create-server.js";

function resolveRoot(argument: string | undefined): string {
  if (!argument) throw new Error("missing the repository directory argument.");
  const root = realpathSync(argument);
  if (!statSync(root).isDirectory()) throw new Error(`not a directory: ${argument}`);
  return root;
}

let root: string;
try {
  // The directory is required on purpose: clients start servers from folders we
  // don't control, so falling back to the current one could expose anything.
  root = resolveRoot(process.argv[2]);
} catch (error) {
  console.error(`repo-sage: ${(error as Error).message}`);
  console.error("Usage: server <repository-directory>");
  process.exit(1);
}

// The server never downloads the model, and loads it only on the first search.
const embedder = createLocalEmbedder();

serveStdio(() => createRepoMcpServer(root, { embedder }), {
  onerror: (error) => console.error(`repo-sage: ${error.message}`),
});
console.error(`repo-sage: serving ${root} over stdio`);
