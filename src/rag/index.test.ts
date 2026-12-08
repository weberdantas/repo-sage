import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { indexPathFor } from "./index-db.js";
import { indexRepository } from "./index-repository.js";
import { searchIndex } from "./search-index.js";
import { identifierParts, matchExpression } from "./words.js";

let base: string;
let root: string;
let indexDir: string;

const write = (path: string, ...lines: string[]) => writeFileSync(join(root, path), lines.join("\n") + "\n");
const index = () => indexRepository(root, { indexDir });
const search = (query: string, maxResults?: number) => searchIndex(root, query, { indexDir, maxResults });
const paths = async (query: string) => (await search(query)).hits.map((hit) => hit.path);

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "repo-sage-index-"));
  root = join(base, "repo");
  indexDir = join(base, "indexes");
  mkdirSync(join(root, "src"), { recursive: true });

  write("src/reader.ts", "export function readSnippet(path: string) {", "  return path;", "}");
  write("src/other.ts", "// calls readSnippet once", "export const run = () => 1;");
  write("guia.md", "# Instalação", "Como configurar o servidor.");
  write(".env", "API_KEY=canary123");
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

test("splits compound identifiers into words", () => {
  assert.equal(identifierParts("readSnippet HTTPServer sha256 plain"), "read Snippet HTTP Server sha 256");
});

test("turns any question into a safe match expression", () => {
  assert.equal(matchExpression('readSnippet NOT "x" NEAR('), '"readsnippet" OR "read" OR "snippet" OR "not" OR "x" OR "near"');
  assert.equal(matchExpression("?! --"), undefined);
});

test("leaves out words that say nothing, unless there is nothing else", () => {
  assert.equal(matchExpression("Como os arquivos são lidos?"), '"arquivos" OR "lidos"');
  assert.equal(matchExpression("How is the isSecretFile check done?"), '"issecretfile" OR "secret" OR "file" OR "check" OR "done"');
  assert.equal(matchExpression("if"), '"if"');
});

test("finds code by identifier or by its words, declarations first", async () => {
  await index();

  for (const query of ["readSnippet", "read snippet", "SNIPPET reader?"]) {
    const { hits } = await search(query);
    assert.equal(hits[0]!.path, "src/reader.ts", query);
    assert.equal(hits[0]!.symbol, "readSnippet");
    assert.deepEqual([hits[0]!.startLine, hits[0]!.endLine], [1, 3]);
    assert.ok(hits[0]!.score >= hits.at(-1)!.score);
  }
  assert.equal((await search("readSnippet", 1)).hits.length, 1);
});

test("ignores accents, and returns nothing for unknown words", async () => {
  await index();

  assert.deepEqual(await paths("instalacao"), ["guia.md"]);
  assert.deepEqual(await paths("zebra"), []);
  assert.deepEqual(await paths("..."), []);
});

test("keeps secret files out of the index", async () => {
  await index();

  assert.deepEqual(await paths("canary123 API_KEY"), []);
  assert.ok(!readFileSync(indexPathFor(root, indexDir)).includes("canary123"));
});

test("updates only what changed", async () => {
  assert.deepEqual(await index(), { files: 3, chunks: 3, added: 3, updated: 0, removed: 0, embedded: 0 });
  assert.deepEqual(await index(), { files: 3, chunks: 3, added: 0, updated: 0, removed: 0, embedded: 0 });

  write("src/reader.ts", "export function openDocument() {}");
  write("src/new.ts", "export const fresh = true;");
  rmSync(join(root, "src", "other.ts"));

  assert.deepEqual(await index(), { files: 3, chunks: 3, added: 1, updated: 1, removed: 1, embedded: 0 });
  assert.deepEqual(await paths("openDocument"), ["src/reader.ts"]);
  assert.deepEqual(await paths("readSnippet"), []);
});

test("never answers from a file that changed or disappeared", async () => {
  await index();
  write("src/reader.ts", "export function openDocument() {}");
  rmSync(join(root, "src", "other.ts"));

  const { hits, stale } = await search("readSnippet");

  assert.deepEqual(hits, []);
  assert.deepEqual(stale.sort(), ["src/other.ts", "src/reader.ts"]);
});

test("leaves no trace of removed content in the index file", async () => {
  write("src/leak.ts", 'const key = "pastedkey987654";');
  await index();
  rmSync(join(root, "src", "leak.ts"));
  await index();

  assert.ok(!readFileSync(indexPathFor(root, indexDir)).includes("pastedkey987654"));
});

test("asks for an index that does not exist yet", async () => {
  await assert.rejects(search("anything"), /no index yet; run: npm run index/);
});

test("refuses to keep the index inside the repository", async () => {
  for (const inside of [root, join(root, ".data")]) {
    await assert.rejects(indexRepository(root, { indexDir: inside }), /outside the repository/);
  }
});
