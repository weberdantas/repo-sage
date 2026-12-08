import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { readOnlyAgentOptions } from "./agent-options.js";
import { REPO_SERVER_NAME, REPO_TOOLS, repoServerConfig } from "./mcp/launch.js";

let root: string;

before(() => {
  root = mkdtempSync(join(tmpdir(), "repo-sage-agent-"));
});

after(() => rmSync(root, { recursive: true, force: true }));

test("the agent has no built-in tools and only our MCP server", () => {
  const options = readOnlyAgentOptions(root);

  assert.deepEqual(options.tools, []);
  assert.deepEqual(Object.keys(options.mcpServers ?? {}), [REPO_SERVER_NAME]);
  assert.equal(options.strictMcpConfig, true);
  assert.equal(options.permissionMode, "dontAsk");
  assert.equal(options.verbatimPrompts, true); // no "@file" attachments
  assert.deepEqual(options.allowedTools, REPO_TOOLS);
  assert.match(String(options.systemPrompt), /`path:startLine-endLine`/); // from prompts/system.md
});

test("the launch command works from the repository being explored", async () => {
  const { command, args } = repoServerConfig(root);
  const client = new Client({ name: "repo-sage-test", version: "0.0.0" });
  // cwd is the explored folder, which has no node_modules of its own.
  await client.connect(new StdioClientTransport({ command, args, cwd: root, stderr: "ignore" }));
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((tool) => `mcp__${REPO_SERVER_NAME}__${tool.name}`).sort(),
      [...REPO_TOOLS].sort(),
    );
  } finally {
    await client.close();
  }
});
