/**
 * Checks the citations in an answer against the repository. It proves that the
 * cited lines exist, not that they say what the answer claims: that is a job for
 * evals.
 */
import { readText, splitLines } from "./tools/repo-files.js";
import { resolveReadableFile } from "./tools/read-snippet.js";

/** How the agent is asked to cite; the pattern below reads the same format. */
export const CITATION_INSTRUCTIONS =
  "Support claims about the repository with citations in backticks, in the form " +
  "`path:startLine-endLine` or `path:line`, with the path relative to the repository " +
  "root and one range per citation. Only cite lines that a tool actually showed you: " +
  "never guess line numbers.";

const CITATION = /`([^`\s]+?):(\d+)(?:[-–](\d+))?`/g;

export interface Citation {
  path: string;
  startLine: number;
  endLine: number;
}

export interface CheckedCitation extends Citation {
  /** Why the citation is wrong; absent when the lines exist. */
  problem?: string;
}

/** The distinct citations of an answer, in order of appearance. */
export function extractCitations(answer: string): Citation[] {
  const found = new Map<string, Citation>();
  for (const [, path = "", start, end] of answer.matchAll(CITATION)) {
    // Leaves out URLs and things like `localhost:3000`: a file path has a dot or
    // a slash, or starts with a capital letter (`Makefile`, `LICENSE`).
    if (path.includes("://") || !(/[./\\]/.test(path) || /^[A-Z]/.test(path))) continue;
    const citation = {
      path: path.replaceAll("\\", "/"),
      startLine: Number(start),
      endLine: Number(end ?? start),
    };
    found.set(`${citation.path}:${citation.startLine}-${citation.endLine}`, citation);
  }
  return [...found.values()];
}

async function problemWith(root: string, { path, startLine, endLine }: Citation) {
  if (startLine < 1 || endLine < startLine) return "not a valid range of lines";
  try {
    // The same rules as reading: a secret or outside file is not a valid source.
    const content = await readText(await resolveReadableFile(root, path));
    if ("skipped" in content) return `the file is ${content.skipped}`;
    const total = splitLines(content.text).length;
    return endLine > total ? `the file has only ${total} lines` : undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

export async function checkCitations(root: string, answer: string): Promise<CheckedCitation[]> {
  return Promise.all(
    extractCitations(answer).map(async (citation) => {
      const problem = await problemWith(root, citation);
      return problem ? { ...citation, problem } : citation;
    }),
  );
}

export function citationReport(citations: CheckedCitation[]): string {
  if (citations.length === 0) return "Citations: none found in the answer.";
  const wrong = citations.filter((citation) => citation.problem);
  if (wrong.length === 0) return `Citations: ${citations.length} checked, all point to existing lines.`;
  return [
    `Citations: ${wrong.length} of ${citations.length} are wrong.`,
    ...wrong.map((c) => `  ${c.path}:${c.startLine}-${c.endLine}: ${c.problem}`),
  ].join("\n");
}
