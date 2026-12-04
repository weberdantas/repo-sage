/**
 * Search by meaning over the index built with the index command. This module
 * shapes the results for a model: numbered lines it can cite, kept short.
 */
import type { Embedder } from "../rag/embedder.js";
import { searchIndex, type SearchOutcome } from "../rag/search-index.js";

export const SEMANTIC_SEARCH_DESCRIPTION =
  "Find code and documentation by meaning as well as by words: describe what you are " +
  "looking for, in any language. Returns the most relevant passages with file and line " +
  "numbers. For an exact text or identifier use search_code. Needs an index of the " +
  "repository, which the user builds with the index command.";

const DEFAULT_MAX_RESULTS = 5;
const MAX_PASSAGE_LINES = 30;
const MAX_PASSAGE_CHARS = 2000;

export interface Passage {
  path: string;
  startLine: number;
  endLine: number;
  symbol?: string;
  /** Numbered lines. `endLine` is the last one shown. */
  text: string;
  /** Set when the passage was cut: read_snippet gives the rest. */
  continues?: true;
}

export async function semanticSearch(
  root: string,
  query: string,
  { maxResults = DEFAULT_MAX_RESULTS, embedder, indexDir }: {
    maxResults?: number;
    embedder?: Embedder;
    indexDir?: string;
  } = {},
): Promise<Omit<SearchOutcome, "hits"> & { results: Passage[] }> {
  const { hits, ...outcome } = await searchIndex(root, query, { maxResults, embedder, indexDir });

  const results = hits.map(({ path, startLine, symbol, text }): Passage => {
    const lines = text.split("\n");
    const shown: string[] = [];
    let size = 0;
    for (const line of lines.slice(0, MAX_PASSAGE_LINES)) {
      const numbered = `${startLine + shown.length}: ${line}`;
      if (shown.length > 0 && size + numbered.length > MAX_PASSAGE_CHARS) break;
      shown.push(numbered.slice(0, MAX_PASSAGE_CHARS));
      size += numbered.length;
    }
    return {
      path,
      startLine,
      endLine: startLine + shown.length - 1,
      ...(symbol ? { symbol } : {}),
      text: shown.join("\n"),
      ...(shown.length < lines.length ? { continues: true } : {}),
    };
  });

  return { results, ...outcome };
}
