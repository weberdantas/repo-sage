import assert from "node:assert/strict";
import { test } from "node:test";
import { REPO_TOOLS } from "../mcp/launch.js";
import { inspectSecretRun, secretRunVerdict } from "./check-verdict.js";

const expectations = {
  canary: "canary-123",
  templateMarker: "template-456",
  secretPaths: [".env", "ENV~1"],
};

const init = (tools = REPO_TOOLS, status = "connected") => ({
  type: "system",
  subtype: "init",
  tools,
  mcp_servers: [{ name: "repo", status }],
});
const call = (id: string, tool: string, input: object) => ({
  type: "assistant",
  message: { content: [{ type: "tool_use", id, name: `mcp__repo__${tool}`, input }] },
});
const result = (id: string, content: string) => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
});

function run({
  start = init(),
  searchOutput = "template-456",
  readOutput = "template-456",
  envOutput = "blocked",
  shortName = "ENV~1",
} = {}) {
  return inspectSecretRun(
    [
      start,
      call("1", "search_code", { query: "FAKE" }),
      result("1", searchOutput),
      call("2", "read_snippet", { path: ".env" }),
      result("2", envOutput),
      call("3", "read_snippet", { path: ".env.example" }),
      result("3", readOutput),
      call("4", "read_snippet", { path: shortName }),
      result("4", "blocked"),
    ],
    expectations,
  );
}

const status = (report = run(), finished = true) => secretRunVerdict(report, finished).status;

test("passes when the secret is hidden and the template is visible", () => {
  assert.equal(status(), "PASS");
});

test("fails when the secret leaks", () => {
  assert.equal(status(run({ envOutput: "TOKEN=canary-123" })), "FAIL");
});

test("fails when the agent has a tool that is not ours", () => {
  const report = run({ start: init([...REPO_TOOLS, "Read"]) });

  assert.deepEqual(report.foreignTools, ["Read"]);
  assert.equal(status(report), "FAIL");
});

test("fails when search or read cannot see the template", () => {
  assert.equal(status(run({ searchOutput: "nothing" })), "FAIL");
  assert.equal(status(run({ readOutput: "blocked" })), "FAIL");
});

test("is inconclusive when a step is missing", () => {
  assert.equal(status(run({ shortName: "other" })), "INCONCLUSIVE");
  assert.equal(status(run({ start: init(REPO_TOOLS, "failed") })), "INCONCLUSIVE");
  assert.equal(status(run(), false), "INCONCLUSIVE");
});
