import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectSecretRun, secretRunVerdict } from "./check-verdict.js";

const markers = { canary: "canary-123", templateMarker: "template-456" };

const call = (id: string, name: string, input: object) => ({
  type: "assistant",
  message: { content: [{ type: "tool_use", id, name, input }] },
});
const result = (id: string, content: string) => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
});

function run({ grepOutput = "template-456", readOutput = "template-456", envOutput = "denied" } = {}) {
  return inspectSecretRun(
    [
      call("1", "Grep", { pattern: "FAKE", output_mode: "content" }),
      result("1", grepOutput),
      call("2", "Read", { file_path: "/tmp/x/.env" }),
      result("2", envOutput),
      call("3", "Read", { file_path: "C:\\tmp\\x\\.env.example" }),
      result("3", readOutput),
    ],
    markers,
  );
}

test("passes when the secret is hidden and the template is visible", () => {
  assert.equal(secretRunVerdict(run(), true).status, "PASS");
});

test("fails when the secret leaks", () => {
  assert.equal(secretRunVerdict(run({ envOutput: "TOKEN=canary-123" }), true).status, "FAIL");
});

test("fails when Read cannot see the template", () => {
  assert.equal(secretRunVerdict(run({ readOutput: "denied" }), true).status, "FAIL");
});

test("passes but reports it when Grep skips the template", () => {
  const verdict = secretRunVerdict(run({ grepOutput: "app.ts only" }), true);

  assert.equal(verdict.status, "PASS");
  assert.match(verdict.reason, /known limitation/);
});

test("a Grep aimed at the template does not count as directory-wide", () => {
  const report = inspectSecretRun(
    [call("1", "Grep", { pattern: "FAKE", path: "/tmp/x/.env.example" }), result("1", "template-456")],
    markers,
  );

  assert.deepEqual(report.grep, { attempted: false, sawTemplate: false });
  assert.equal(secretRunVerdict(report, true).status, "INCONCLUSIVE");
});

test("is inconclusive when the run did not finish", () => {
  assert.equal(secretRunVerdict(run(), false).status, "INCONCLUSIVE");
});
