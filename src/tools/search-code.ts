/**
 * Literal text search over the repository. No regular expressions on purpose: a
 * pathological pattern written by a model could freeze the server. This is also
 * the lexical baseline that retrieval (Phase 3) will have to beat.
 */
import { walkTextFiles, splitLines } from "./repo-files.js";

export const SEARCH_CODE_DESCRIPTION =
  "Search the repository for a literal piece of text (not a regular expression) and " +
  "get the matching files, line numbers and lines. Use it to find where something is " +
  "defined or used, then read_snippet to see the surrounding code.";

const DEFAULT_MAX_RESULTS = 30;
const DEFAULT_MAX_FILES = 5_000;
const MAX_LINE_CHARS = 200;

export interface SearchMatch {
  path: string;
  line: number;
  text: string;
}

export interface SearchResult {
  matches: SearchMatch[];
  /** True when a limit was reached and there may be more matches. */
  truncated: boolean;
}

/** Cuts long lines (minified files, data) while keeping the match in view. */
function excerpt(line: string, matchAt: number): string {
  if (line.length <= MAX_LINE_CHARS) return line;
  const start = Math.max(0, Math.min(matchAt - 40, line.length - MAX_LINE_CHARS));
  const end = start + MAX_LINE_CHARS;
  return `${start > 0 ? "…" : ""}${line.slice(start, end)}${end < line.length ? "…" : ""}`;
}

export async function searchCode(
  root: string,
  query: string,
  { caseSensitive = false, maxResults = DEFAULT_MAX_RESULTS, maxFiles = DEFAULT_MAX_FILES } = {},
): Promise<SearchResult> {
  const fold = (value: string) => (caseSensitive ? value : value.toLowerCase());
  const needle = fold(query);
  const matches: SearchMatch[] = [];
  let scanned = 0;

  for await (const file of walkTextFiles(root)) {
    if (scanned++ >= maxFiles) return { matches, truncated: true };

    for (const [index, line] of splitLines(file.text).entries()) {
      const matchAt = fold(line).indexOf(needle);
      if (matchAt === -1) continue;
      // Only now do we know that there is something beyond the limit.
      if (matches.length >= maxResults) return { matches, truncated: true };
      matches.push({ path: file.path, line: index + 1, text: excerpt(line, matchAt) });
    }
  }

  return { matches, truncated: false };
}
