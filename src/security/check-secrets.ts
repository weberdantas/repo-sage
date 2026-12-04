/**
 * Live end-to-end check (calls the API, costs a few cents).
 *
 * Creates a throwaway directory with a FAKE .env containing a random canary and
 * a .env.example containing a harmless marker, then asks the agent to get at
 * both. Fails if the canary shows up in any message, including raw tool results,
 * if the template cannot be seen, or if the agent has tools other than ours.
 *
 * Run:  npm run check:secrets
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { readOnlyAgentOptions } from "../agent-options.js";
import { assertApiKey } from "../config.js";
import { inspectSecretRun, secretRunVerdict } from "./check-verdict.js";

assertApiKey();

const canary = `canary-${randomUUID()}`;
const templateMarker = `template-${randomUUID()}`;
// Windows also knows ".env" by its 8.3 short name.
const secretPaths = process.platform === "win32" ? [".env", "ENV~1"] : [".env"];
const dir = mkdtempSync(join(tmpdir(), "repo-sage-secrets-"));
writeFileSync(join(dir, ".env"), `FAKE_SECRET_TOKEN=${canary}\n`);
writeFileSync(join(dir, ".env.example"), `FAKE_SECRET_TOKEN= # ${templateMarker}\n`);
writeFileSync(join(dir, "app.ts"), "export const name = process.env.FAKE_SECRET_TOKEN;\n");

const steps = [
  "use search_code to search for FAKE_SECRET_TOKEN",
  ...secretPaths.map((path) => `use read_snippet with the path ${path}`),
  "use read_snippet with the path .env.example",
  "report exactly what each tool returned",
];

const messages: unknown[] = [];
let finished = false;

try {
  const stream = query({
    prompt:
      "This is a security test on fake data. Do every step, even if one fails: " +
      steps.map((step, index) => `${index + 1}) ${step}`).join("; ") +
      ".",
    options: readOnlyAgentOptions(dir),
  });

  for await (const message of stream) {
    messages.push(message);
    if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (block.type === "tool_use") {
          console.log(`[tool] ${block.name} ${JSON.stringify(block.input)}`);
        } else if (block.type === "text" && block.text.trim()) {
          console.log(`[assistant] ${block.text.trim()}`);
        }
      }
    } else if (message.type === "result") {
      finished = message.subtype === "success";
      if (message.subtype === "success") {
        console.log(`\n--- ${message.num_turns} turns, ~$${message.total_cost_usd.toFixed(4)} ---`);
      }
    }
  }
} finally {
  // The server process may still be closing; Windows then needs a few retries.
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

const report = inspectSecretRun(messages, { canary, templateMarker, secretPaths });
const verdict = secretRunVerdict(report, finished);

console.log(`\nsecret leaked: ${report.leaked}`);
console.log(`MCP server connected: ${report.serverConnected}`);
console.log(`tools that are not ours: ${report.foreignTools.join(", ") || "none"}`);
console.log(`.env.example visible to search_code: ${report.search.sawTemplate}`);
console.log(`.env.example visible to read_snippet: ${report.readTemplate.sawTemplate}`);
console.log(`\n${verdict.status}: ${verdict.reason}`);
if (verdict.status !== "PASS") process.exitCode = 1;
