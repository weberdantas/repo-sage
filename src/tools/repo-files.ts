/**
 * What every repository tool is allowed to see. Listing, searching and reading
 * share these rules so that a file hidden from one is hidden from all.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { isSecretFile } from "../security/secrets.js";

const IGNORED_DIRS = new Set([
  ".git",
  ".data",
  ".venv",
  "__pycache__",
  "build",
  "coverage",
  "dist",
  "node_modules",
]);

/** Generated files that would drown out the real code in overviews and searches. */
const GENERATED_FILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "uv.lock"]);

export const MAX_FILE_BYTES = 1_000_000;

export function isIgnoredDir(name: string): boolean {
  return IGNORED_DIRS.has(name.toLowerCase());
}

/** File content, or the reason why the tools won't treat it as text. */
export async function readText(
  path: string,
): Promise<{ text: string } | { skipped: "too large" | "binary" }> {
  if ((await stat(path)).size > MAX_FILE_BYTES) return { skipped: "too large" };
  const text = await readFile(path, "utf8");
  return text.includes("\0") ? { skipped: "binary" } : { text };
}

export function splitLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop(); // a final newline doesn't start a new line
  return lines;
}

/** Every file under `root` that the tools may mention, in a stable order. */
export async function* walkFiles(
  root: string,
): AsyncGenerator<{ path: string; fullPath: string }> {
  const pending = [root];

  while (pending.length > 0) {
    const dir = pending.pop()!;
    const entries = await readdir(dir, { withFileTypes: true });

    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const fullPath = join(dir, entry.name);

      // Symlinks are neither isDirectory() nor isFile() here, so they are never
      // followed: nothing outside `root` (or behind an alias to .env) gets read.
      if (entry.isDirectory()) {
        if (!isIgnoredDir(entry.name)) pending.push(fullPath);
        continue;
      }
      if (!entry.isFile() || GENERATED_FILES.has(entry.name) || isSecretFile(entry.name)) continue;

      yield { path: relative(root, fullPath).replaceAll("\\", "/"), fullPath };
    }
  }
}

/** The same files, with their content, leaving out binaries and oversized ones. */
export async function* walkTextFiles(
  root: string,
): AsyncGenerator<{ path: string; text: string }> {
  for await (const { path, fullPath } of walkFiles(root)) {
    const content = await readText(fullPath);
    if ("text" in content) yield { path, text: content.text };
  }
}
