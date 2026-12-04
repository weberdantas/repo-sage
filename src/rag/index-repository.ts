/**
 * Builds or refreshes the index of a repository. Only files whose content changed
 * are chunked again, and files that disappeared leave the index.
 */
import { walkTextFiles } from "../tools/repo-files.js";
import { chunkFile, type Chunk } from "./chunk.js";
import { contentHash, openIndexForWriting } from "./index-db.js";
import { identifierParts } from "./words.js";

export interface IndexSummary {
  /** Files and chunks in the index after this run. */
  files: number;
  chunks: number;
  added: number;
  updated: number;
  removed: number;
}

export async function indexRepository(
  root: string,
  { indexDir }: { indexDir?: string } = {},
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

    const count = (table: "files" | "chunks") =>
      db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n as number;

    return {
      files: count("files"),
      chunks: count("chunks"),
      added,
      updated: changed.length - added,
      removed: known.size,
    };
  } finally {
    db.close();
  }
}
