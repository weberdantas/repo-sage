import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chunkFile, chunkRepository, WINDOW_OVERLAP, type Chunk } from "./chunk.js";
import { MAX_CHUNK_CHARS, MAX_CHUNK_LINES } from "./fit.js";

const source = (...lines: string[]) => lines.join("\n") + "\n";
const outline = (chunks: Chunk[]) => chunks.map((c) => [c.startLine, c.endLine, c.symbol]);
const body = (count: number) => Array.from({ length: count }, (_, i) => `    step(${i});`);

/** Every non-blank line belongs to a chunk, and chunk text matches its line range. */
function assertCovers(text: string, chunks: Chunk[]) {
  const lines = text.split(/\r?\n/);
  for (const chunk of chunks) {
    assert.equal(chunk.text, lines.slice(chunk.startLine - 1, chunk.endLine).join("\n"));
  }
  lines.forEach((line, i) => {
    if (line.trim() === "") return;
    assert.ok(
      chunks.some((c) => c.startLine <= i + 1 && c.endLine >= i + 1),
      `line ${i + 1} is in no chunk`,
    );
  });
}

test("splits TypeScript at declarations, keeping comments with their code", async () => {
  const text = source(
    'import { a } from "a";',
    'import { b } from "b";',
    "",
    "const LIMIT = 10;",
    "",
    "/** Adds one. */",
    "export function addOne(n: number) {",
    "  return n + 1;",
    "}",
    "export interface Options { top: number }",
    "// Doubles.",
    "export const double = (n: number) => {",
    "  return n * 2;",
    "};",
    'test("works", () => {',
    "  addOne(1);",
    "});",
  );
  const chunks = await chunkFile("src/math.ts", text);

  assert.deepEqual(outline(chunks), [
    [1, 4, undefined],
    [6, 9, "addOne"],
    [10, 10, "Options"],
    [11, 14, "double"],
    [15, 17, undefined],
  ]);
  assert.ok(chunks.every((c) => c.kind === "code" && c.path === "src/math.ts"));
  assertCovers(text, chunks);
});

test("keeps a small class whole and splits a large one into its methods", async () => {
  const small = source("class Small {", "  one() {}", "  two() {}", "}");
  assert.deepEqual(outline(await chunkFile("small.ts", small)), [[1, 4, "Small"]]);

  const large = source(
    "export class Large {",
    "  private count = 0;",
    "",
    "  /** First. */",
    "  first() {",
    ...body(50),
    "  }",
    "",
    "  second() {",
    ...body(50),
    "  }",
    "}",
  );
  const chunks = await chunkFile("large.ts", large);

  assert.deepEqual(
    chunks.map((c) => c.symbol),
    ["Large", "Large.first", "Large.second"],
  );
  assert.match(chunks[1]!.text, /^ {2}\/\*\* First\. \*\//);
  assert.match(chunks[2]!.text, /\n}$/);
  assertCovers(large, chunks);
});

test("splits Python at functions, classes and decorators", async () => {
  const text = source(
    "import os",
    "from sys import argv",
    "",
    "# Entry point.",
    "@cached",
    "def main():",
    "    return os.sep",
    "",
    "class Repo:",
    "    def read(self):",
    "        return argv",
  );
  const chunks = await chunkFile("app.py", text);

  assert.deepEqual(outline(chunks), [
    [1, 2, undefined],
    [4, 7, "main"],
    [9, 11, "Repo"],
  ]);
  assertCovers(text, chunks);
});

test("handles TSX, JavaScript, CRLF line endings and broken code", async () => {
  const tsx = await chunkFile("a.tsx", "export function A() {\r\n  return <div />;\r\n}\r\n");
  assert.deepEqual(outline(tsx), [[1, 3, "A"]]);
  assert.ok(!tsx[0]!.text.includes("\r"));

  const js = await chunkFile("a.cjs", source("module.exports = {", "  a: 1,", "};"));
  assert.equal(js.length, 1);

  const broken = source("function ok() {}", "function (((", "  nonsense");
  assertCovers(broken, await chunkFile("broken.ts", broken));
});

test("splits a declaration that is too long, keeping its name", async () => {
  const text = source("function huge() {", ...body(200), "}");
  const chunks = await chunkFile("huge.js", text);

  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.symbol === "huge"));
  assert.ok(chunks.every((c) => c.endLine - c.startLine < MAX_CHUNK_LINES));
  assertCovers(text, chunks);
});

test("splits Markdown at headings and ignores headings inside code blocks", async () => {
  const text = source(
    "# Guide",
    "",
    "## Install",
    "Run it:",
    "````bash",
    "```",
    "# not a heading",
    "````",
    "## Use ##",
    "Ask.",
    "# Other",
    "Text.",
  );
  const chunks = await chunkFile("docs/guide.md", text);

  assert.deepEqual(outline(chunks), [
    [1, 8, "Guide > Install"],
    [9, 10, "Guide > Use"],
    [11, 12, "Other"],
  ]);
  assert.ok(chunks.every((c) => c.kind === "section"));
  assertCovers(text, chunks);
});

test("cuts other files into overlapping windows and long lines into pieces", async () => {
  const text = source(...Array.from({ length: 200 }, (_, i) => `row ${i}`));
  const chunks = await chunkFile("data.csv", text);

  assert.ok(chunks.every((c) => c.kind === "lines" && !c.symbol));
  assert.equal(chunks[1]!.startLine, chunks[0]!.endLine + 1 - WINDOW_OVERLAP);
  assert.equal(chunks.at(-1)!.endLine, 200);
  assertCovers(text, chunks);

  const long = await chunkFile("min.txt", "x".repeat(MAX_CHUNK_CHARS * 2 + 1));
  assert.deepEqual(
    long.map((c) => [c.startLine, c.text.length]),
    [
      [1, MAX_CHUNK_CHARS],
      [1, MAX_CHUNK_CHARS],
      [1, 1],
    ],
  );
});

test("returns nothing for empty or blank files", async () => {
  for (const path of ["a.ts", "a.md", "a.txt"]) {
    assert.deepEqual(await chunkFile(path, ""), []);
    assert.deepEqual(await chunkFile(path, "\n  \n"), []);
  }
});

test("chunks a repository without ever including secret files", async () => {
  const root = mkdtempSync(join(tmpdir(), "repo-sage-chunk-"));
  try {
    writeFileSync(join(root, "app.ts"), "export const a = 1;\n");
    writeFileSync(join(root, ".env"), "KEY=canary\n");
    writeFileSync(join(root, "server.pem"), "canary\n");

    const files: string[] = [];
    for await (const { path, chunks } of chunkRepository(root)) {
      files.push(path);
      assert.ok(chunks.every((c) => !c.text.includes("canary")));
    }
    assert.deepEqual(files, ["app.ts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
