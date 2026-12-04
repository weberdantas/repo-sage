/**
 * Where the index of a repository lives and what is inside it. The index holds a
 * copy of file contents, so it is kept outside the repository it describes.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Change it when the tables or the chunking change: old indexes are then rebuilt. */
const INDEX_VERSION = "2";

export function defaultIndexDir(): string {
  return process.env.REPO_SAGE_INDEX_DIR || join(homedir(), ".repo-sage", "indexes");
}

/** One database per repository, named after it and a hash of its real path. */
export function indexPathFor(root: string, indexDir = defaultIndexDir()): string {
  const real = realpathSync(root);
  const identity = process.platform === "win32" ? real.toLowerCase() : real;
  const hash = createHash("sha256").update(identity).digest("hex").slice(0, 16);
  const name = basename(real).replace(/[^\w.-]/g, "_") || "root";
  return join(resolve(indexDir), `${name}-${hash}.sqlite`);
}

function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function version(db: DatabaseSync): string | undefined {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'meta'").get();
  if (!table) return undefined;
  return db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value as string;
}

export function openIndexForWriting(root: string, indexDir?: string): DatabaseSync {
  const path = indexPathFor(root, indexDir);
  const refuse = () => {
    throw new Error(`the index directory must be outside the repository: ${dirname(path)}`);
  };
  if (isInside(realpathSync(root), dirname(path))) refuse();
  mkdirSync(dirname(path), { recursive: true });
  if (isInside(realpathSync(root), realpathSync(dirname(path)))) refuse(); // through a link

  const db = new DatabaseSync(path);
  // Removed content must not linger in the file: it may be a key someone deleted.
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;");

  if (version(db) !== INDEX_VERSION) {
    db.exec(`
      BEGIN;
      DROP TABLE IF EXISTS vectors;
      DROP TABLE IF EXISTS chunks_fts;
      DROP TABLE IF EXISTS chunks;
      DROP TABLE IF EXISTS files;
      DROP TABLE IF EXISTS meta;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL);
      CREATE TABLE chunks (
        id INTEGER PRIMARY KEY,
        path TEXT NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        kind TEXT NOT NULL,
        symbol TEXT,
        text TEXT NOT NULL
      );
      CREATE INDEX chunks_by_path ON chunks (path);
      CREATE TABLE vectors (chunk_id INTEGER PRIMARY KEY, model TEXT NOT NULL, vector BLOB NOT NULL);
      CREATE VIRTUAL TABLE chunks_fts USING fts5 (
        symbol, path, text, parts, tokenize = 'unicode61 remove_diacritics 2'
      );
      INSERT INTO chunks_fts (chunks_fts, rank) VALUES ('secure-delete', 1);
      INSERT INTO meta VALUES ('version', '${INDEX_VERSION}');
      COMMIT;
    `);
  }
  return db;
}

export function openIndexForReading(root: string, indexDir?: string): DatabaseSync {
  const path = indexPathFor(root, indexDir);
  // No absolute path here: the message may be shown to a model.
  const rebuild = "run: npm run index -- <repository-directory>";
  if (!existsSync(path)) throw new Error(`this repository has no index yet; ${rebuild}`);

  const db = new DatabaseSync(path, { readOnly: true });
  if (version(db) !== INDEX_VERSION) {
    db.close();
    throw new Error(`the index was built by another version; ${rebuild}`);
  }
  return db;
}

export function contentHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
