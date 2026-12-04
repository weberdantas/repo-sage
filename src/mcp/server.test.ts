/**
 * Protocol tests: a real MCP client starts the server as a child process and
 * talks to it over stdio, as Claude Code or Claude Desktop would. No API calls.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { indexRepository } from "../rag/index-repository.js";

const serverPath = fileURLToPath(new URL("./server.ts", import.meta.url));
const projectDir = fileURLToPath(new URL("../..", import.meta.url));
const serverArgs = ["--import", "tsx", serverPath];

let root: string;
let indexDir: string;

before(() => {
  indexDir = mkdtempSync(join(tmpdir(), "repo-sage-mcp-index-"));
  root = mkdtempSync(join(tmpdir(), "repo-sage-mcp-"));
  writeFileSync(join(root, "a.ts"), "one\ntwo\n");
  writeFileSync(join(root, ".env"), "SECRET=1\n");
});

after(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(indexDir, { recursive: true, force: true });
});

async function withClient(mode: "legacy" | "auto", run: (client: Client) => Promise<void>) {
  const client = new Client(
    { name: "repo-sage-test", version: "0.0.0" },
    { versionNegotiation: { mode } },
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [...serverArgs, root],
      cwd: projectDir,
      stderr: "ignore",
      // Keeps the tests away from the user's indexes and downloaded models.
      env: { ...getDefaultEnvironment(), REPO_SAGE_INDEX_DIR: indexDir, REPO_SAGE_MODEL_DIR: indexDir },
    }),
  );
  try {
    await run(client);
  } finally {
    await client.close();
  }
}

// "legacy" is the 2025 handshake older hosts use; "auto" negotiates the newest revision.
for (const [mode, era] of [["legacy", "legacy"], ["auto", "modern"]] as const) {
  test(`serves repo_stats to a client in ${mode} mode`, async () => {
    await withClient(mode, async (client) => {
      assert.equal(client.getProtocolEra(), era);
      assert.equal(client.getServerVersion()?.name, "repo-sage");

      const { tools } = await client.listTools();
      assert.deepEqual(
        tools.map((tool) => tool.name).sort(),
        ["list_files", "read_snippet", "repo_stats", "search_code", "semantic_search"],
      );
      assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint));

      const result = await client.callTool({ name: "repo_stats", arguments: { top: 5 } });
      const [block] = result.content;
      assert.equal(block?.type, "text");
      const stats = JSON.parse(block.type === "text" ? block.text : "");
      assert.equal(stats.totalFiles, 1); // the .env is not counted
      assert.deepEqual(stats.largestFiles.map((file: { path: string }) => file.path), ["a.ts"]);
    });
  });
}

test("searches and reads through the protocol without exposing the .env", async () => {
  await withClient("auto", async (client) => {
    const textOf = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      return { isError: result.isError === true, body: JSON.stringify(result.content) };
    };

    const found = await textOf("search_code", { query: "two" });
    assert.match(found.body, /a\.ts/);

    const snippet = await textOf("read_snippet", { path: "a.ts", startLine: 2 });
    assert.match(snippet.body, /2: two/);

    assert.doesNotMatch((await textOf("search_code", { query: "SECRET" })).body, /SECRET=1/);
    const denied = await textOf("read_snippet", { path: ".env" });
    assert.equal(denied.isError, true);
    assert.doesNotMatch(denied.body, /SECRET=1/);
  });
});

test("searches the index through the protocol, and says when there is none", async () => {
  await withClient("auto", async (client) => {
    const search = async () => {
      const result = await client.callTool({ name: "semantic_search", arguments: { query: "two" } });
      const [block] = result.content;
      return { isError: result.isError === true, text: block?.type === "text" ? block.text : "" };
    };

    const missing = await search();
    assert.equal(missing.isError, true);
    assert.match(missing.text, /no index yet/);

    await indexRepository(root, { indexDir });
    const body = JSON.parse((await search()).text);
    assert.equal(body.mode, "text");
    assert.match(body.warning, /no embeddings/);
    assert.deepEqual(body.results, [{ path: "a.ts", startLine: 1, endLine: 2, text: "1: one\n2: two" }]);
  });
});

test("rejects arguments outside the schema", async () => {
  await withClient("legacy", async (client) => {
    const result = await client.callTool({ name: "repo_stats", arguments: { top: 999 } });
    assert.equal(result.isError, true);
  });
});

test("refuses to start without a valid directory", () => {
  for (const args of [[], [join(root, "a.ts")], [join(root, "missing")]]) {
    const run = spawnSync(process.execPath, [...serverArgs, ...args], {
      cwd: projectDir,
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /Usage: server <repository-directory>/);
  }
});
