import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { searchCode } from "./search-code.js";

let root: string;

before(() => {
  root = mkdtempSync(join(tmpdir(), "repo-sage-search-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, ".git"));
  mkdirSync(join(root, "node_modules"));

  writeFileSync(join(root, "src", "app.ts"), "const a = 1;\r\nexport const Token = a;\r\n");
  writeFileSync(join(root, "src", "long.ts"), `${"x".repeat(900)}needle${"y".repeat(900)}\n`);
  writeFileSync(join(root, ".env.example"), "TOKEN=\n");
  // None of these may ever show up in a search.
  for (const hidden of [".env", "prod.env", ".npmrc", "server.pem", "tls.key"]) {
    writeFileSync(join(root, hidden), "TOKEN=hidden\n");
  }
  writeFileSync(join(root, ".git", "config"), "token\n");
  writeFileSync(join(root, "node_modules", "dep.js"), "token\n");
});

after(() => rmSync(root, { recursive: true, force: true }));

test("finds text with file and line, skipping secrets and ignored folders", async () => {
  const { matches, truncated } = await searchCode(root, "token");

  assert.deepEqual(matches, [
    { path: ".env.example", line: 1, text: "TOKEN=" },
    { path: "src/app.ts", line: 2, text: "export const Token = a;" },
  ]);
  assert.equal(truncated, false);
});

test("can match letter case", async () => {
  const { matches } = await searchCode(root, "Token", { caseSensitive: true });

  assert.deepEqual(matches.map((match) => match.path), ["src/app.ts"]);
});

test("treats the query as plain text, not as a pattern", async () => {
  assert.deepEqual((await searchCode(root, "T.ken")).matches, []);
  assert.deepEqual((await searchCode(root, "(a+)+$")).matches, []);
});

test("says when results were cut off", async () => {
  assert.equal((await searchCode(root, "token", { maxResults: 1 })).truncated, true);
  assert.equal((await searchCode(root, "token", { maxResults: 2 })).truncated, false);
  assert.equal((await searchCode(root, "token", { maxFiles: 1 })).truncated, true);
});

test("shortens long lines around the match", async () => {
  const [match] = (await searchCode(root, "needle")).matches;

  assert.ok(match!.text.includes("needle"));
  assert.ok(match!.text.length <= 202);
});
