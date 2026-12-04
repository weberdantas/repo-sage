/**
 * Deterministic repository overview: files and lines per language, plus the
 * largest files. It gives the agent in one call what would otherwise take
 * several Glob/Grep/Read turns.
 *
 * Custom tools are NOT covered by the SDK's `Read` deny rules: what may be seen
 * is decided in `repo-files.ts`.
 */
import { basename, extname } from "node:path";
import { splitLines, walkTextFiles } from "./repo-files.js";

/** Shared by both ways of exposing the tool, so the model reads the same text. */
export const REPO_STATS_DESCRIPTION =
  "Overview of the current repository: total files and lines, breakdown by language, " +
  "and the largest files with their paths. Call this first when asked what a project " +
  "is, how it is organized or how big it is. It does not return file contents.";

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

export async function collectRepoStats(
  root: string,
  { top = 5, maxFiles = DEFAULT_MAX_FILES } = {},
): Promise<RepoStats> {
  const files: FileStat[] = [];
  let truncated = false;

  for await (const { path, text } of walkTextFiles(root)) {
    if (files.length >= maxFiles) {
      truncated = true;
      break;
    }
    files.push({
      path,
      language: LANGUAGES[extname(basename(path)).toLowerCase()] ?? "Other",
      lines: splitLines(text).length,
    });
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
