/**
 * Phase 1 — "hello, agent".
 *
 * The smallest useful agent: it explores a directory using read-only tools
 * (Read, Glob, Grep) and answers a question about it. The goal here is to
 * SEE the agent loop: every assistant message and tool call is printed as the
 * agent works.
 *
 * Run:  npm run hello -- "What does this project do?"
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import { readOnlyAgentOptions } from "../agent-options.js";
import { assertApiKey } from "../config.js";

assertApiKey();

const question =
  process.argv.slice(2).join(" ").trim() ||
  "Give me a short overview of this project: what it is, and how it is organized.";

const stream = query({
  prompt: question,
  // REPO_TOOLS=off runs the agent without our custom tools, for comparison.
  options: readOnlyAgentOptions(process.cwd(), { repoTools: process.env.REPO_TOOLS !== "off" }),
});

for await (const message of stream) {
  if (message.type === "assistant") {
    for (const block of message.message.content) {
      if (block.type === "text" && block.text.trim()) {
        console.log(`\n[assistant] ${block.text.trim()}`);
      } else if (block.type === "tool_use") {
        console.log(`\n[tool] ${block.name} ${JSON.stringify(block.input)}`);
      }
    }
  } else if (message.type === "result") {
    if (message.subtype === "success") {
      console.log(
        `\n--- done: ${message.num_turns} turns, ~$${message.total_cost_usd.toFixed(4)} ---`,
      );
    } else {
      console.error(`\n--- ended with: ${message.subtype} ---`);
      process.exitCode = 1;
    }
  }
}
