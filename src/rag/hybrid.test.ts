/**
 * Hybrid search with a fake embedder that "understands" a few concepts, so the
 * tests need neither the model nor a network.
 */
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { semanticSearch } from "../tools/semantic-search.js";
import { fromBlob, toBlob, type Embedder } from "./embedder.js";
import { indexRepository } from "./index-repository.js";
import { isModelDownloaded } from "./local-embedder.js";
import { fuseRankings } from "./rank.js";
import { searchIndex } from "./search-index.js";

const CONCEPTS = [/secret|password|segredo/gi, /server|servidor/gi, /heading|título/gi];

function fakeEmbedder(id = "fake"): Embedder & { documents: string[] } {
  const documents: string[] = [];
  const vector = (text: string) => {
    const counts = CONCEPTS.map((concept) => text.match(concept)?.length ?? 0);
    counts.push(0.1); // no vector is all zeros
    const length = Math.hypot(...counts);
    return Float32Array.from(counts, (count) => count / length);
  };
  return {
    id,
    documents,
    embedDocument: async (title, text) => {
      documents.push(title);
      return vector(text);
    },
    embedQuery: async (query) => vector(query),
  };
}

let base: string;
let root: string;
let indexDir: string;

const write = (path: string, text: string) => writeFileSync(join(root, path), text + "\n");

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "repo-sage-hybrid-"));
  root = join(base, "repo");
  indexDir = join(base, "indexes");
  mkdirSync(root);
  write("vault.ts", "export function hidePassword() {}");
  write("boot.ts", "export function startServer() {}");
  write("split.md", "# Heading rules\nCut at each heading.");
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

test("knows when the model still has to be downloaded", () => {
  assert.equal(isModelDownloaded(indexDir), false);
});

test("round-trips a vector through the database format", () => {
  const vector = Float32Array.from([0.5, -0.25, 1]);
  assert.deepEqual(fromBlob(toBlob(vector)), vector);
});

test("fuses rankings, favoring what appears high in both", () => {
  const fused = fuseRankings([["a", "b", "c"], ["c", "b", "d"]]).map((entry) => entry.item);
  assert.deepEqual(fused.slice(0, 2).sort(), ["b", "c"]);
  assert.deepEqual(fused.slice(2), ["a", "d"]);
});

test("finds by meaning what shares no word with the query", async () => {
  const embedder = fakeEmbedder();
  await indexRepository(root, { indexDir, embedder });

  const byWords = await searchIndex(root, "onde fica o segredo", { indexDir });
  const hybrid = await searchIndex(root, "onde fica o segredo", { indexDir, embedder });

  assert.deepEqual(byWords.hits, []);
  assert.equal(byWords.mode, "text");
  assert.equal(hybrid.mode, "hybrid");
  assert.equal(hybrid.hits[0]!.path, "vault.ts");
  assert.equal(hybrid.warning, undefined);
});

test("embeds only new or changed chunks, naming each by path and symbol", async () => {
  const embedder = fakeEmbedder();
  assert.equal((await indexRepository(root, { indexDir, embedder })).embedded, 3);
  assert.ok(embedder.documents.includes("boot.ts startServer"));

  assert.equal((await indexRepository(root, { indexDir, embedder })).embedded, 0);
  write("boot.ts", "export function stopServer() {}");
  assert.equal((await indexRepository(root, { indexDir, embedder })).embedded, 1);
});

test("embeds again when the model changes", async () => {
  await indexRepository(root, { indexDir, embedder: fakeEmbedder("old") });
  const newer = fakeEmbedder("new");

  const before = await searchIndex(root, "server", { indexDir, embedder: newer });
  assert.equal(before.mode, "text");
  assert.match(before.warning!, /no embeddings/);

  assert.equal((await indexRepository(root, { indexDir, embedder: newer })).embedded, 3);
  assert.equal((await searchIndex(root, "server", { indexDir, embedder: newer })).mode, "hybrid");
});

test("keeps the vectors already made when indexing is interrupted", async () => {
  const failing = fakeEmbedder();
  const embedOne = failing.embedDocument;
  failing.embedDocument = async (title, text) => {
    if (failing.documents.length === 2) throw new Error("interrupted");
    return embedOne(title, text);
  };
  await assert.rejects(indexRepository(root, { indexDir, embedder: failing }), /interrupted/);

  const embedder = fakeEmbedder();
  const partial = await searchIndex(root, "server", { indexDir, embedder });
  assert.equal(partial.mode, "hybrid");
  assert.match(partial.warning!, /1 chunks have no embedding/);
  assert.equal((await indexRepository(root, { indexDir, embedder })).embedded, 1);
});

test("falls back to words when the model cannot be loaded", async () => {
  await indexRepository(root, { indexDir, embedder: fakeEmbedder() });
  const broken: Embedder = {
    ...fakeEmbedder(),
    embedQuery: async () => Promise.reject(new Error("C:/somewhere/private")),
  };

  const outcome = await searchIndex(root, "startServer", { indexDir, embedder: broken });

  assert.equal(outcome.mode, "text");
  assert.equal(outcome.hits[0]!.path, "boot.ts");
  assert.match(outcome.warning!, /not available/);
  assert.doesNotMatch(outcome.warning!, /private/);
});

test("does not return by meaning a file that changed since indexing", async () => {
  const embedder = fakeEmbedder();
  await indexRepository(root, { indexDir, embedder });
  rmSync(join(root, "vault.ts"));

  const outcome = await searchIndex(root, "segredo", { indexDir, embedder });

  assert.ok(outcome.hits.every((hit) => hit.path !== "vault.ts"));
  assert.deepEqual(outcome.stale, ["vault.ts"]);
});

test("returns numbered passages and says when one was cut", async () => {
  write("long.txt", Array.from({ length: 50 }, (_, i) => `server line ${i + 1}`).join("\n"));
  const embedder = fakeEmbedder();
  await indexRepository(root, { indexDir, embedder });

  const { results } = await semanticSearch(root, "server line", { indexDir, embedder });
  const long = results.find((passage) => passage.path === "long.txt")!;

  assert.deepEqual([long.startLine, long.endLine, long.continues], [1, 30, true]);
  assert.match(long.text, /^1: server line 1\n/);
  assert.match(long.text, /\n30: server line 30$/);
});
