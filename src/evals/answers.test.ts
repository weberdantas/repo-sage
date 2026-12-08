/**
 * The answer eval end to end against a fake API on this machine: the real agent
 * runtime, MCP server and index, with a scripted model. No API key and no cost.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { evaluateAnswers, selectQuestions, type AnswerRecord } from "./answers.js";
import { breakAnswers } from "./controls.js";
import type { Dataset } from "./dataset.js";
import { judgeAnswer } from "./judge.js";
import { agreement, parseReview, renderReview } from "./review.js";
import { describeRuns } from "./summary.js";

const ANSWER = "It is `time.ts:1`, not `time.ts:99`.";
const requests: string[] = [];
let api: Server;
let url: string;
let repository: string;
let configDir: string;

const usage = {
  input_tokens: 1000,
  output_tokens: 100,
  cache_read_input_tokens: 2000,
  cache_creation_input_tokens: 400,
};
const message = (content: object[], stop_reason: string | null) => ({
  id: "msg_fake",
  type: "message",
  role: "assistant",
  model: "claude-sonnet-5-5",
  content,
  stop_reason,
  stop_sequence: null,
  usage,
});

/** One block of a reply, in the event stream the agent runtime reads. */
function stream(response: ServerResponse, block: { type: "text" | "tool_use"; value: string }) {
  const tool = block.type === "tool_use";
  const send = (type: string, data: object) =>
    response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  response.writeHead(200, { "content-type": "text/event-stream" });
  send("message_start", { message: message([], null) });
  send("content_block_start", {
    index: 0,
    content_block: tool
      ? { type: "tool_use", id: "toolu_fake", name: "mcp__repo__semantic_search", input: {} }
      : { type: "text", text: "" },
  });
  send("content_block_delta", {
    index: 0,
    delta: tool ? { type: "input_json_delta", partial_json: block.value } : { type: "text_delta", text: block.value },
  });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: tool ? "tool_use" : "end_turn" }, usage });
  send("message_stop", {});
  response.end();
}

before(async () => {
  repository = mkdtempSync(join(tmpdir(), "repo-sage-answertest-"));
  configDir = mkdtempSync(join(tmpdir(), "repo-sage-answertest-config-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repository, stdio: "ignore" });
  git("init");
  writeFileSync(join(repository, "time.ts"), "export function parseDuration() {}\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-m", "x");
  git("-c", "tag.gpgsign=false", "tag", "v1");

  api = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (!request.url?.startsWith("/v1/messages") || request.url.includes("count_tokens")) {
        response.writeHead(404).end();
        return;
      }
      requests.push(body);
      const sent = JSON.parse(body) as { stream?: boolean; output_config?: { format?: unknown } };
      const json = (content: object[], stopReason: string) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(message(content, stopReason)));
      };
      const searched = body.includes('"tool_result"');
      if (sent.output_config?.format) {
        // The judge.
        const verdict = { reasoning: "ok", correct: true, supported: false };
        json([{ type: "text", text: JSON.stringify(verdict) }], "end_turn");
      } else if (sent.stream) {
        // The Agent SDK.
        if (searched) stream(response, { type: "text", value: ANSWER });
        else stream(response, { type: "tool_use", value: '{"query":"parse duration"}' });
      } else if (searched) {
        // The LangGraph agent, which does not stream.
        json([{ type: "text", text: ANSWER }], "end_turn");
      } else {
        const call = { type: "tool_use", id: "toolu_fake", name: "semantic_search" };
        json([{ ...call, input: { query: "parse duration" } }], "tool_use");
      }
    });
  });
  await new Promise<void>((done) => api.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

after(() => {
  api.closeAllConnections();
  api.close();
  for (const folder of [repository, configDir]) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

/** The current environment, minus anything that could reach a real account. */
function offlineEnv(): Record<string, string | undefined> {
  const inherited = Object.entries(process.env).filter(([key]) => !/^(ANTHROPIC|CLAUDE)/i.test(key));
  return {
    ...Object.fromEntries(inherited),
    ANTHROPIC_API_KEY: "offline-test-not-a-key",
    ANTHROPIC_BASE_URL: url,
    CLAUDE_CONFIG_DIR: configDir,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
}

const question = {
  id: "q",
  category: "exact" as const,
  split: "dev" as const,
  question: "where is parseDuration",
  evidence: [["time.ts :: function parseDuration"]],
  answer: ["It is in time.ts."],
};
let record: AnswerRecord;

test("asks the agent about the corpus and keeps the cited lines", { timeout: 90_000 }, async () => {
  const records: AnswerRecord[] = [];
  await evaluateAnswers(repository, "v1", {
    questions: [question],
    maxUsd: 1,
    env: offlineEnv(),
    onAnswer: (answered) => records.push(answered),
  });

  record = records[0]!;
  assert.equal(record.answer, ANSWER);
  assert.deepEqual(record.tools, ["semantic_search"]);
  assert.deepEqual(record.cited, ["time.ts:1-1\n1: export function parseDuration() {}"]);
  assert.deepEqual(record.citations.map((c) => Boolean(c.problem)), [false, true]);
  // The search ran over the index built for this run, not one of the machine's.
  assert.ok(requests.at(-1)!.includes("parseDuration() {}"));
});

const hasUv = spawnSync("uv", ["--version"]).status === 0;

test("the LangGraph agent reports the same as the SDK one", { skip: !hasUv, timeout: 180_000 }, async () => {
  const records: AnswerRecord[] = [];
  await evaluateAnswers(repository, "v1", {
    questions: [question],
    agent: "langgraph",
    maxUsd: 1,
    env: offlineEnv(),
    onAnswer: (answered) => records.push(answered),
  });
  const other = records[0]!;

  // The same replies from the model must give the same record, cost included.
  const comparable = ({ durationMs, costUsd, ...rest }: AnswerRecord) => rest;
  assert.deepEqual(comparable(other), comparable(record));
  assert.ok(Math.abs(other.costUsd - record.costUsd) < 1e-9, `${other.costUsd} and ${record.costUsd}`);
  assert.ok(other.durationMs! > 0);
});

test("sends the judge the reference and the cited lines", async () => {
  const client = new Anthropic({ apiKey: "offline-test-not-a-key", authToken: null, baseURL: url, maxRetries: 0 });
  const verdict = await judgeAnswer(client, "claude-haiku-5-5", record, question.answer);

  assert.equal(verdict.correct, true);
  assert.equal(verdict.supported, false);
  assert.equal(verdict.costUsd, (1000 * 0.1 + 100 * 0.5) / 1e6);
  const sent = requests.at(-1)!;
  for (const part of ["It is in time.ts.", "1: export function parseDuration", "json_schema"]) {
    assert.ok(sent.includes(part), part);
  }

  const before = requests.length;
  const none = await judgeAnswer(client, "claude-haiku-5-5", { ...record, answer: undefined }, question.answer);
  assert.equal(none.correct, false);
  assert.equal(requests.length, before); // no answer, no paid call
});

test("asks only unanswered questions unless they are named", () => {
  const dataset: Dataset = { corpus: "v1", questions: [question, { ...question, id: "r" }, { ...question, id: "s" }] };
  const ids = (options: { only?: string[]; limit?: number }) =>
    selectQuestions(dataset, new Set(["q"]), options).map((q) => q.id);
  assert.deepEqual(ids({}), ["r", "s"]);
  assert.deepEqual(ids({ limit: 1 }), ["r"]);
  assert.deepEqual(ids({ only: ["q"] }), ["q"]);
  assert.throws(() => ids({ only: ["typo"] }), /no question typo/);
});

test("reads the labels of a review file, only for the answers that were read", () => {
  const review = renderReview([record], new Map([["q", question.answer]]));
  assert.equal(parseReview(review, [record]).size, 0);

  const graded = review.replace("correct: \nsupported: ", "correct: s\nsupported: não");
  assert.deepEqual(parseReview(graded, [record]).get("q"), { correct: true, supported: false });
  // As saved by a Windows editor.
  assert.equal(parseReview(graded.replaceAll("\n", "\r\n"), [record]).size, 1);
  assert.throws(() => parseReview(graded, [{ ...record, answer: "another" }]), /changed/);
  assert.throws(() => parseReview(graded.replace("correct: s", "correct: talvez"), [record]), /s or n/);
});

test("breaks answers in ways a judge has to reject", () => {
  const base = { ...record, id: "a", answer: "It reads files.", cited: ["a.ts:1-1"] };
  const other = { ...record, id: "b", answer: "x", cited: ["b.ts:1-1"] };
  const [swapped, changed] = breakAnswers(
    JSON.stringify([{ id: "a", citedFrom: "b" }, { id: "a", find: "reads", replace: "deletes" }]),
    [base, other],
  );
  assert.deepEqual([swapped!.record.cited, swapped!.expected], [["b.ts:1-1"], { supported: false }]);
  assert.deepEqual([changed!.record.answer, changed!.record.cited], ["It deletes files.", ["a.ts:1-1"]]);
  assert.throws(
    () => breakAnswers(JSON.stringify([{ id: "a", find: "writes", replace: "" }]), [base]),
    /exactly once/,
  );
});

test("counts agreement on rejections apart", () => {
  const judge = { correct: true, supported: true };
  const [correct, supported] = agreement([
    { human: { correct: true, supported: false }, judge },
    { human: { correct: false }, judge },
  ]);
  assert.deepEqual(correct, { criterion: "correct", labeled: 2, agreed: 1, rejected: 1, rejectedToo: 0 });
  assert.deepEqual(supported, { criterion: "supported", labeled: 1, agreed: 0, rejected: 1, rejectedToo: 0 });
});

test("sums up a round, leaving out what older answers did not record", () => {
  const tokens = { input: 1, cacheRead: 2, cacheWrite: 3, output: 4 };
  const run = { ...record, costUsd: 0.5, turns: 2, durationMs: 1000, tokens };
  const lines = describeRuns([run, { ...run, turns: 4, durationMs: 9000 }, { ...run, durationMs: 2000 }]);
  assert.match(lines, /US\$1\.5000 in total, US\$0\.5000 each, 2\.7 turns each, 0 without/);
  assert.match(lines, /2\.0 s \(median\)/);
  assert.match(lines, /3 input, 6 read from cache, 9 written to it, 12 output/);
  assert.doesNotMatch(describeRuns([{ ...run, durationMs: undefined, tokens: undefined }]), /Time|Tokens/);
});
