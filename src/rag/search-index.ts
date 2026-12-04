/**
 * Full-text search over the index, ranked by BM25. The index can be older than
 * the repository, so a hit is only returned if its file can still be read under
 * the current rules and has not changed since it was indexed.
 */
import { readText } from "../tools/repo-files.js";
import { resolveReadableFile } from "../tools/read-snippet.js";
import type { Chunk } from "./chunk.js";
import { contentHash, openIndexForReading } from "./index-db.js";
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
  /** Files that matched but changed or disappeared: the index needs a refresh. */
  stale: string[];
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
  { maxResults = DEFAULT_MAX_RESULTS, indexDir }: { maxResults?: number; indexDir?: string } = {},
): Promise<SearchOutcome> {
  const db = openIndexForReading(root, indexDir);
  let rows;
  try {
    const expression = matchExpression(query);
    if (!expression) return { hits: [], stale: [] };

    // A match in the declaration name or the path says more than one in the body.
    rows = db
      .prepare(
        `SELECT c.path, c.start_line, c.end_line, c.kind, c.symbol, c.text, f.hash,
                bm25(chunks_fts, 5.0, 2.0, 1.0, 1.0) AS rank
         FROM chunks_fts
         JOIN chunks c ON c.id = chunks_fts.rowid
         JOIN files f ON f.path = c.path
         WHERE chunks_fts MATCH ?
         ORDER BY rank, c.path, c.start_line
         LIMIT ?`,
      )
      .all(expression, maxResults * CANDIDATES_PER_RESULT);
  } finally {
    db.close();
  }

  const checked = new Map<string, boolean>();
  const hits: SearchHit[] = [];
  for (const row of rows) {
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
      score: -(row.rank as number),
    });
  }

  return { hits, stale: [...checked].filter(([, ok]) => !ok).map(([path]) => path) };
}
