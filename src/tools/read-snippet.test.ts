import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { readSnippet } from "./read-snippet.js";

let base: string;
let root: string;

before(() => {
  base = mkdtempSync(join(tmpdir(), "repo-sage-read-"));
  root = join(base, "repo");
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, ".git"));
  mkdirSync(join(base, "outside"));

  writeFileSync(join(root, "src", "a.ts"), "one\ntwo\nthree\n");
  writeFileSync(join(root, "src", "big.ts"), "line\n".repeat(500));
  writeFileSync(join(root, ".env"), "SECRET=hidden\n");
  writeFileSync(join(root, ".env.example"), "SECRET=\n");
  writeFileSync(join(root, "tls.key"), "hidden\n");
  writeFileSync(join(root, ".git", "config"), "hidden\n");
  writeFileSync(join(root, "image.bin"), Buffer.from([0, 1, 2]));
  writeFileSync(join(root, "huge.txt"), "x".repeat(1_000_001));
  writeFileSync(join(base, "outside", "notes.txt"), "hidden\n");
  // "junction" needs no special privileges on Windows and is ignored elsewhere.
  symlinkSync(join(base, "outside"), join(root, "link"), "junction");
});

after(() => rmSync(base, { recursive: true, force: true }));

test("returns the requested lines, numbered", async () => {
  assert.deepEqual(await readSnippet(root, "src/a.ts", { startLine: 2, endLine: 3 }), {
    path: "src/a.ts",
    startLine: 2,
    endLine: 3,
    totalLines: 3,
    text: "2: two\n3: three",
  });
});

test("reads the template, which holds no secrets", async () => {
  assert.equal((await readSnippet(root, ".env.example")).text, "1: SECRET=");
});

test("caps the number of lines per call", async () => {
  const snippet = await readSnippet(root, "src/big.ts", { startLine: 11, endLine: 500 });

  assert.equal(snippet.endLine, 210);
  assert.equal(snippet.totalLines, 500);
});

test("refuses secrets however the path is written", async () => {
  const spellings = [".env", "./.env", "src/../.env", ".ENV", "tls.key"];
  // Windows has more ways to name a file, including 8.3 short names (ENV~1).
  if (process.platform === "win32") spellings.push(".env::$DATA", ".env.", "src\\..\\.env", "ENV~1");

  for (const path of spellings) {
    await assert.rejects(readSnippet(root, path), /secret|invalid path|cannot read/, path);
  }
});

test("refuses to leave the repository", async () => {
  const escapes = ["..", "../outside/notes.txt", "src/../../outside/notes.txt", "."];
  for (const path of escapes) {
    await assert.rejects(readSnippet(root, path), /outside the repository/, path);
  }
  await assert.rejects(readSnippet(root, join(base, "outside", "notes.txt")), /relative/);
});

test("does not follow links", async () => {
  await assert.rejects(readSnippet(root, "link/notes.txt"), /symbolic links/);
});

test("refuses ignored folders, binaries, large files and bad ranges", async () => {
  await assert.rejects(readSnippet(root, ".git/config"), /ignored directory/);
  await assert.rejects(readSnippet(root, "image.bin"), /binary/);
  await assert.rejects(readSnippet(root, "huge.txt"), /too large/);
  await assert.rejects(readSnippet(root, "src"), /not a file/);
  await assert.rejects(readSnippet(root, "src/a.ts", { startLine: 4 }), /past the end/);
  await assert.rejects(readSnippet(root, "src/a.ts", { startLine: 3, endLine: 2 }), /endLine/);
});

test("errors don't reveal where the repository is", async () => {
  await assert.rejects(readSnippet(root, "src/missing.ts"), (error: Error) => {
    assert.equal(error.message, "cannot read src/missing.ts (ENOENT)");
    return true;
  });
});
