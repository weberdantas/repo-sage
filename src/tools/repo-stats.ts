/**
 * Deterministic repository overview: files and lines per language, plus the
 * largest files. It gives the agent in one call what would otherwise take
 * several Glob/Grep/Read turns.
 *
 * Custom tools are NOT covered by the SDK's `Read` deny rules, so this module
 * has to skip secret files on its own.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join, relative } from "node:path";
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

/** Generated files that would drown out the real code. */
const IGNORED_FILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "uv.lock"]);

const LANGUAGES: Record<string, string> = {
  ".ts": "TypeScript",
  ".tsx": "TypeScript",
  ".js": "JavaScript",
  ".jsx": "JavaScript",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".py": "Python",
  ".json": "JSON",
  ".md": "Markdown",
  ".yml": "YAML",
  ".yaml": "YAML",
  ".html": "HTML",
  ".css": "CSS",
};

/** Shared by both ways of exposing the tool, so the model reads the same text. */
export const REPO_STATS_DESCRIPTION =
  "Overview of the current repository: total files and lines, breakdown by language, " +
  "and the largest files with their paths. Call this first when asked what a project " +
  "is, how it is organized or how big it is. It does not return file contents.";

const MAX_FILE_BYTES = 1_000_000;
const DEFAULT_MAX_FILES = 5_000;

export interface FileStat {
  path: string;
  language: string;
  lines: number;
}

export interface RepoStats {
  totalFiles: number;
  totalLines: number;
  languages: { language: string; files: number; lines: number }[];
  largestFiles: FileStat[];
  /** True when the file limit was reached and the numbers are partial. */
  truncated: boolean;
}

function countLines(text: string): number {
  if (text === "") return 0;
  const newlines = text.split("\n").length - 1;
  return text.endsWith("\n") ? newlines : newlines + 1;
}

export async function collectRepoStats(
  root: string,
  { top = 5, maxFiles = DEFAULT_MAX_FILES } = {},
): Promise<RepoStats> {
  const files: FileStat[] = [];
  const pending = [root];
  let truncated = false;

  while (pending.length > 0 && !truncated) {
    const dir = pending.pop()!;
    const entries = await readdir(dir, { withFileTypes: true });

    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const fullPath = join(dir, entry.name);

      // Symlinks are neither isDirectory() nor isFile() here, so they are never
      // followed: nothing outside `root` (or behind an alias to .env) gets read.
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) pending.push(fullPath);
        continue;
      }
      if (!entry.isFile() || IGNORED_FILES.has(entry.name) || isSecretFile(entry.name)) continue;

      if (files.length >= maxFiles) {
        truncated = true;
        break;
      }
      if ((await stat(fullPath)).size > MAX_FILE_BYTES) continue;

      const content = await readFile(fullPath, "utf8");
      if (content.includes("\0")) continue; // binary

      files.push({
        path: relative(root, fullPath).replaceAll("\\", "/"),
        language: LANGUAGES[extname(entry.name).toLowerCase()] ?? "Other",
        lines: countLines(content),
      });
    }
  }

  const byLanguage = new Map<string, { language: string; files: number; lines: number }>();
  for (const file of files) {
    const total = byLanguage.get(file.language) ?? { language: file.language, files: 0, lines: 0 };
    total.files += 1;
    total.lines += file.lines;
    byLanguage.set(file.language, total);
  }

  return {
    totalFiles: files.length,
    totalLines: files.reduce((sum, file) => sum + file.lines, 0),
    languages: [...byLanguage.values()].sort((a, b) => b.lines - a.lines),
    largestFiles: [...files].sort((a, b) => b.lines - a.lines).slice(0, top),
    truncated,
  };
}
