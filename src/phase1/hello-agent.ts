/**
 * Phase 1 — "hello, agent".
 *
 * The smallest useful agent: it explores a directory using the read-only tools
 * of our MCP server and answers a question about it. The goal here is to SEE
 * the agent loop: every assistant message and tool call is printed as the agent
 * works. At the end, the citations in the answer are checked against the files.
 *
 * Run:  npm run hello -- "What does this project do?"
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import { readOnlyAgentOptions } from "../agent-options.js";
import { checkCitations, citationReport } from "../citations.js";
import { assertApiKey } from "../config.js";

assertApiKey();

const question =
  process.argv.slice(2).join(" ").trim() ||
  "Give me a short overview of this project: what it is, and how it is organized.";

const stream = query({
  prompt: question,
  options: readOnlyAgentOptions(process.cwd()),
});

for await (const message of stream) {
  if (message.type === "system" && message.subtype === "init") {
    // Without the server the agent has no tools and could only guess.
    const down = message.mcp_servers.filter((server) => server.status !== "connected");
    if (down.length > 0) {
      console.error(`MCP server not connected: ${JSON.stringify(down)}`);
      process.exitCode = 1;
      break;
    }
  } else if (message.type === "assistant") {
    for (const block of message.message.content) {
      if (block.type === "text" && block.text.trim()) {
        console.log(`\n[assistant] ${block.text.trim()}`);
      } else if (block.type === "tool_use") {
        console.log(`\n[tool] ${block.name} ${JSON.stringify(block.input)}`);
      }
    }
  } else if (message.type === "result") {
    if (message.subtype === "success") {
      console.log(`
${citationReport(await checkCitations(process.cwd(), message.result))}`);
      console.log(
        `\n--- done: ${message.num_turns} turns, ~$${message.total_cost_usd.toFixed(4)} ---`,
      );
    } else {
      console.error(`\n--- ended with: ${message.subtype} ---`);
      process.exitCode = 1;
    }
  }
}
