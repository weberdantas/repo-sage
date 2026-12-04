/**
 * Builds or refreshes the index of a repository. Only files whose content changed
 * are chunked again, and files that disappeared leave the index. With an
 * embedder, every chunk that has no vector from it gets one.
 */
import type { DatabaseSync } from "node:sqlite";
import { walkTextFiles } from "../tools/repo-files.js";
import { chunkFile, type Chunk } from "./chunk.js";
import { toBlob, type Embedder } from "./embedder.js";
import { contentHash, openIndexForWriting } from "./index-db.js";
import { identifierParts } from "./words.js";

export interface IndexSummary {
  /** Files and chunks in the index after this run. */
  files: number;
  chunks: number;
  added: number;
  updated: number;
  removed: number;
  /** Chunks that got a vector in this run. */
  embedded: number;
}

export interface IndexOptions {
  indexDir?: string;
  /** Without one, the index only supports text search. */
  embedder?: Embedder;
  onEmbedded?: (done: number, total: number) => void;
}

/**
 * Vectors are saved one by one: embedding is slow, and an interrupted run
 * continues from where it stopped.
 */
async function embedMissing(
  db: DatabaseSync,
  embedder: Embedder,
  onEmbedded: IndexOptions["onEmbedded"],
): Promise<number> {
  const missing = db
    .prepare(
      `SELECT c.id, c.path, c.symbol, c.text FROM chunks c
       LEFT JOIN vectors v ON v.chunk_id = c.id AND v.model = ?
       WHERE v.chunk_id IS NULL ORDER BY c.id`,
    )
    .all(embedder.id);
  // Matching on the text too: another run may have reused the id meanwhile.
  const save = db.prepare(
    `INSERT OR REPLACE INTO vectors (chunk_id, model, vector)
     SELECT id, ?, ? FROM chunks WHERE id = ? AND text = ?`,
  );

  for (const [done, row] of missing.entries()) {
    const title = row.symbol ? `${row.path} ${row.symbol}` : (row.path as string);
    const vector = await embedder.embedDocument(title, row.text as string);
    save.run(embedder.id, toBlob(vector), row.id as number, row.text as string);
    onEmbedded?.(done + 1, missing.length);
  }
  return missing.length;
}

export async function indexRepository(
  root: string,
  { indexDir, embedder, onEmbedded }: IndexOptions = {},
): Promise<IndexSummary> {
  const db = openIndexForWriting(root, indexDir);
  try {
    const known = new Map(
      db.prepare("SELECT path, hash FROM files").all().map((row) => [row.path as string, row.hash as string]),
    );

    // Read and chunk first, so the write transaction stays short.
    const changed: { path: string; hash: string; chunks: Chunk[] }[] = [];
    let added = 0;
    for await (const { path, text } of walkTextFiles(root)) {
      const hash = contentHash(text);
      const previous = known.get(path);
      known.delete(path); // whatever is left at the end no longer exists
      if (previous === hash) continue;
      if (previous === undefined) added++;
      changed.push({ path, hash, chunks: await chunkFile(path, text) });
    }

    const forget = [
      db.prepare("DELETE FROM vectors WHERE chunk_id IN (SELECT id FROM chunks WHERE path = ?)"),
      db.prepare("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE path = ?)"),
      db.prepare("DELETE FROM chunks WHERE path = ?"),
      db.prepare("DELETE FROM files WHERE path = ?"),
    ];
    const addFile = db.prepare("INSERT INTO files (path, hash) VALUES (?, ?)");
    const addChunk = db.prepare(
      "INSERT INTO chunks (path, start_line, end_line, kind, symbol, text) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const addWords = db.prepare(
      "INSERT INTO chunks_fts (rowid, symbol, path, text, parts) VALUES (?, ?, ?, ?, ?)",
    );

    db.exec("BEGIN IMMEDIATE");
    try {
      for (const path of [...known.keys(), ...changed.map((file) => file.path)]) {
        for (const statement of forget) statement.run(path);
      }
      for (const { path, hash, chunks } of changed) {
        addFile.run(path, hash);
        for (const { startLine, endLine, kind, symbol = null, text } of chunks) {
          const { lastInsertRowid } = addChunk.run(path, startLine, endLine, kind, symbol, text);
          const parts = identifierParts(`${symbol ?? ""} ${path} ${text}`);
          addWords.run(lastInsertRowid, symbol, path, text, parts);
        }
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    const embedded = embedder ? await embedMissing(db, embedder, onEmbedded) : 0;

    const count = (table: "files" | "chunks") =>
      db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n as number;

    return {
      files: count("files"),
      chunks: count("chunks"),
      added,
      updated: changed.length - added,
      removed: known.size,
      embedded,
    };
  } finally {
    db.close();
  }
}
