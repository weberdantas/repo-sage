/**
 * The eval harness itself: a metric or answer key that is wrong would send the
 * whole project in the wrong direction.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { parseDataset, type Dataset } from "./dataset.js";
import { mean, scoreHits } from "./metrics.js";
import { evaluateRetrieval } from "./retrieval.js";

const evidence = [[{ path: "a.ts", line: 10 }], [{ path: "b.ts", line: 3 }, { path: "c.md", line: 1 }]];
const hit = (path: string, startLine: number, endLine: number) => ({ path, startLine, endLine });

test("scores full evidence as 1 and no hits as 0", () => {
  assert.deepEqual(scoreHits([hit("a.ts", 1, 10), hit("c.md", 1, 5)], evidence), {
    recall: 1,
    fileRecall: 1,
    reciprocalRank: 1,
  });
  assert.deepEqual(scoreHits([], evidence), { recall: 0, fileRecall: 0, reciprocalRank: 0 });
});

test("counts partial evidence and the position of the first useful hit", () => {
  const hits = [hit("a.ts", 11, 20), hit("other.ts", 1, 99), hit("b.ts", 3, 3)];
  assert.deepEqual(scoreHits(hits, evidence), { recall: 0.5, fileRecall: 1, reciprocalRank: 1 / 3 });
});

test("averages scores", () => {
  const scores = [
    { recall: 1, fileRecall: 1, reciprocalRank: 1 },
    { recall: 0, fileRecall: 1, reciprocalRank: 0.5 },
  ];
  assert.deepEqual(mean(scores), { questions: 2, recall: 0.5, fileRecall: 1, reciprocalRank: 0.75 });
});

const question = {
  id: "q",
  category: "exact" as const,
  split: "dev" as const,
  question: "where is parseDuration",
  evidence: [["time.ts :: function parseDuration"]],
  answer: ["time.ts"],
};

test("rejects duplicate ids and evidence that does not match the category", () => {
  const parse = (...questions: object[]) => parseDataset(JSON.stringify({ corpus: "v1", questions }));
  assert.throws(() => parse(question, question), /duplicate/);
  assert.throws(() => parse({ ...question, evidence: [] }), /unanswerable/);
  assert.throws(() => parse({ ...question, category: "unanswerable" }), /unanswerable/);
});

let repository: string;

before(() => {
  repository = mkdtempSync(join(tmpdir(), "repo-sage-evaltest-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repository, stdio: "ignore" });
  git("init");
  mkdirSync(join(repository, "src"));
  writeFileSync(join(repository, "time.ts"), "export function parseDuration() {}\n");
  writeFileSync(join(repository, "src", "other.ts"), "export const other = 1;\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-m", "x");
  git("-c", "tag.gpgsign=false", "tag", "v1");
  // Changed after the tag: the eval must not see this.
  writeFileSync(join(repository, "time.ts"), "export function renamed() {}\n");
});

after(() => rmSync(repository, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

test("evaluates the files of the ref, not the working tree", async () => {
  const dataset: Dataset = { corpus: "v1", questions: [question] };
  const [result] = await evaluateRetrieval(repository, dataset);
  assert.equal(result!.recall, 1);
  assert.equal(result!.mode, "text");
});

test("stops on an answer key that does not match the corpus", async () => {
  const wrong = { ...question, evidence: [["time.ts :: function renamed"]] };
  await assert.rejects(evaluateRetrieval(repository, { corpus: "v1", questions: [wrong] }), /found 0/);
});

test("keeps the shipped dataset valid, with both splits", () => {
  const dataset = parseDataset(readFileSync(new URL("../../evals/questions.json", import.meta.url), "utf8"));
  assert.equal(dataset.questions.length, 30);
  assert.equal(dataset.questions.filter((q) => q.split === "holdout").length, 10);
});
