import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { checkCitations, citationReport, extractCitations } from "./citations.js";

let root: string;

before(() => {
  root = mkdtempSync(join(tmpdir(), "repo-sage-cite-"));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "app.ts"), "one\ntwo\nthree\n");
  writeFileSync(join(root, "Makefile"), "all:\n");
  writeFileSync(join(root, ".env"), "KEY=1\n");
});

after(() => rmSync(root, { recursive: true, force: true }));

test("reads single lines and ranges, once each", () => {
  const answer = "See `src/app.ts:2`, `src\\app.ts:1–3`, `Makefile:1` and again `src/app.ts:2`.";

  assert.deepEqual(extractCitations(answer), [
    { path: "src/app.ts", startLine: 2, endLine: 2 },
    { path: "src/app.ts", startLine: 1, endLine: 3 },
    { path: "Makefile", startLine: 1, endLine: 1 },
  ]);
});

test("ignores what only looks like a citation", () => {
  const answer = "Open `http://localhost:3000`, `localhost:3000`, `a ? b:1`, src/app.ts:2 and `app.ts`.";

  assert.deepEqual(extractCitations(answer), []);
});

test("accepts citations of lines that exist", async () => {
  const checked = await checkCitations(root, "`src/app.ts:1-3` `./Makefile:1`");

  assert.ok(checked.every((citation) => !citation.problem));
  assert.equal(citationReport(checked), "Citations: 2 checked, all point to existing lines.");
});

test("rejects missing files, missing lines, bad ranges and files it may not read", async () => {
  const answer = [
    "`src/gone.ts:1`",
    "`src/app.ts:2-4`",
    "`src/app.ts:3-1`",
    "`src/app.ts:0`",
    "`.env:1`",
    "`../outside.ts:1`",
  ].join(" ");

  const problems = (await checkCitations(root, answer)).map((citation) => citation.problem!);

  const expected = [/ENOENT/, /only 3 lines/, /valid range/, /valid range/, /secret/, /outside/];
  assert.equal(problems.length, expected.length);
  expected.forEach((pattern, i) => assert.match(problems[i]!, pattern));
  assert.ok(problems.every((problem) => !problem.includes(root)));
});

test("reports wrong citations one per line, and the lack of any", async () => {
  const report = citationReport(await checkCitations(root, "`src/app.ts:1` `src/app.ts:9`"));

  assert.equal(report, "Citations: 1 of 2 are wrong.\n  src/app.ts:9-9: the file has only 3 lines");
  assert.equal(citationReport([]), "Citations: none found in the answer.");
});
