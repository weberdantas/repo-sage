/**
 * Searches the index by words (BM25) and, with an embedder, by meaning (cosine
 * similarity), fusing both rankings. The index can be older than the repository,
 * so a hit is only returned if its file can still be read under the current
 * rules and has not changed since it was indexed.
 */
import type { DatabaseSync } from "node:sqlite";
import { readText } from "../tools/repo-files.js";
import { resolveReadableFile } from "../tools/read-snippet.js";
import type { Chunk } from "./chunk.js";
import { dot, fromBlob, type Embedder } from "./embedder.js";
import { contentHash, openIndexForReading } from "./index-db.js";
import { fuseRankings } from "./rank.js";
import { matchExpression } from "./words.js";

const DEFAULT_MAX_RESULTS = 8;
/** Extra candidates, to fill the places of hits that turn out to be stale. */
const CANDIDATES_PER_RESULT = 5;

export interface SearchHit extends Chunk {
  /** Higher is better. Only comparable between hits of the same search. */
  score: number;
}

export interface SearchOutcome {
  hits: SearchHit[];
  /** `hybrid` when meaning was searched too, `text` when only words were. */
  mode: "hybrid" | "text";
  /** Why the search was less complete than it could be. */
  warning?: string;
  /** Files that matched but changed or disappeared: the index needs a refresh. */
  stale: string[];
}

export interface SearchOptions {
  maxResults?: number;
  indexDir?: string;
  embedder?: Embedder;
}

function textRanking(db: DatabaseSync, expression: string, limit: number): number[] {
  // A match in the declaration name or the path says more than one in the body.
  return db
    .prepare(
      `SELECT rowid AS id FROM chunks_fts WHERE chunks_fts MATCH ?
       ORDER BY bm25(chunks_fts, 5.0, 2.0, 1.0, 1.0), rowid LIMIT ?`,
    )
    .all(expression, limit)
    .map((row) => row.id as number);
}

async function meaningRanking(
  db: DatabaseSync,
  embedder: Embedder,
  query: string,
  limit: number,
): Promise<{ ids?: number[]; warning?: string }> {
  const rows = db.prepare("SELECT chunk_id, vector FROM vectors WHERE model = ?").all(embedder.id);
  if (rows.length === 0) return { warning: "the index has no embeddings; run the index command" };

  let target: Float32Array;
  try {
    target = await embedder.embedQuery(query);
  } catch {
    return { warning: "the embedding model is not available; run the index command" };
  }

  const ids = rows
    .map((row) => ({ id: row.chunk_id as number, score: dot(target, fromBlob(row.vector as Uint8Array)) }))
    .sort((a, b) => b.score - a.score || a.id - b.id)
    .slice(0, limit)
    .map((entry) => entry.id);

  const total = db.prepare("SELECT count(*) AS n FROM chunks").get()!.n as number;
  const missing = total - rows.length;
  return {
    ids,
    ...(missing > 0 ? { warning: `${missing} chunks have no embedding yet; run the index command` } : {}),
  };
}

async function isCurrent(root: string, path: string, hash: string): Promise<boolean> {
  try {
    const content = await readText(await resolveReadableFile(root, path));
    return "text" in content && contentHash(content.text) === hash;
  } catch {
    return false;
  }
}

export async function searchIndex(
  root: string,
  query: string,
  { maxResults = DEFAULT_MAX_RESULTS, indexDir, embedder }: SearchOptions = {},
): Promise<SearchOutcome> {
  const db = openIndexForReading(root, indexDir);
  let mode: SearchOutcome["mode"] = "text";
  let warning: string | undefined;
  let candidates;
  try {
    const expression = matchExpression(query);
    if (!expression) return { hits: [], mode, stale: [] };

    const limit = maxResults * CANDIDATES_PER_RESULT;
    const rankings = [textRanking(db, expression, limit)];
    if (embedder) {
      const meaning = await meaningRanking(db, embedder, query, limit);
      warning = meaning.warning;
      if (meaning.ids) {
        rankings.push(meaning.ids);
        mode = "hybrid";
      }
    }

    const chunk = db.prepare(
      `SELECT c.path, c.start_line, c.end_line, c.kind, c.symbol, c.text, f.hash
       FROM chunks c JOIN files f ON f.path = c.path WHERE c.id = ?`,
    );
    candidates = fuseRankings(rankings).flatMap(({ item, score }) => {
      const row = chunk.get(item);
      return row ? [{ row, score }] : [];
    });
  } finally {
    db.close();
  }

  const checked = new Map<string, boolean>();
  const hits: SearchHit[] = [];
  for (const { row, score } of candidates) {
    if (hits.length >= maxResults) break;
    const path = row.path as string;
    let current = checked.get(path);
    if (current === undefined) {
      current = await isCurrent(root, path, row.hash as string);
      checked.set(path, current);
    }
    if (!current) continue;

    hits.push({
      path,
      startLine: row.start_line as number,
      endLine: row.end_line as number,
      kind: row.kind as Chunk["kind"],
      ...(row.symbol ? { symbol: row.symbol as string } : {}),
      text: row.text as string,
      score,
    });
  }

  const stale = [...checked].filter(([, ok]) => !ok).map(([path]) => path);
  return { hits, mode, ...(warning ? { warning } : {}), stale };
}
