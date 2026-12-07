/**
 * Runs the real agent runtime against a fake API on this machine, and inspects
 * what it would have sent to the model. No API key and no cost.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { readOnlyAgentOptions } from "./agent-options.js";
import { REPO_TOOLS } from "./mcp/launch.js";

const requests: string[] = [];
let api: Server;
let repo: string;
let configDir: string;

before(async () => {
  repo = mkdtempSync(join(tmpdir(), "repo-sage-offline-"));
  configDir = mkdtempSync(join(tmpdir(), "repo-sage-offline-config-"));
  writeFileSync(join(repo, ".env"), "FAKE=content-of-dotenv\n");
  writeFileSync(join(repo, "app.ts"), "export const marker = 'content-of-app';\n");

  // Records each model request, then rejects it so the run ends right away.
  api = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.url?.includes("/v1/messages")) requests.push(body);
      response.writeHead(400, { "content-type": "application/json" });
      response.end('{"type":"error","error":{"type":"invalid_request_error","message":"offline"}}');
    });
  });
  await new Promise<void>((done) => api.listen(0, "127.0.0.1", done));
});

after(() => {
  api.closeAllConnections();
  api.close();
  for (const folder of [repo, configDir]) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

/** The current environment, minus anything that could reach a real account. */
function offlineEnv(): Record<string, string | undefined> {
  const inherited = Object.entries(process.env).filter(([key]) => !/^(ANTHROPIC|CLAUDE)/i.test(key));
  return {
    ...Object.fromEntries(inherited),
    ANTHROPIC_API_KEY: "offline-test-not-a-key",
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
    CLAUDE_CONFIG_DIR: configDir,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
}

test("the agent starts with only our tools and attaches no mentioned file", { timeout: 90_000 }, async () => {
  let tools: string[] = [];
  let servers: { name: string; status: string }[] = [];

  try {
    const stream = query({
      prompt: "Look at @app.ts, @.env and @ENV~1",
      options: { ...readOnlyAgentOptions(repo), env: offlineEnv() },
    });
    for await (const message of stream) {
      if (message.type === "system" && message.subtype === "init") {
        tools = message.tools;
        servers = message.mcp_servers;
      }
    }
  } catch {
    // Expected: the fake API rejects every request.
  }

  assert.deepEqual([...tools].sort(), [...REPO_TOOLS].sort());
  assert.deepEqual(servers.map((server) => server.status), ["connected"]);
  assert.ok(requests.some((body) => body.includes("path:startLine-endLine"))); // asked to cite

  const sent = requests.join("\n");
  assert.match(sent, /Look at @app\.ts/); // the prompt went out, as written
  assert.doesNotMatch(sent, /content-of-(app|dotenv)/);
});
