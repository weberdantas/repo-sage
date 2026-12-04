/**
 * Finds files by path. It works on names only and never opens a file.
 */
import { walkFiles } from "./repo-files.js";

export const LIST_FILES_DESCRIPTION =
  "List file paths in the repository, optionally only those containing a literal piece " +
  "of text (for example '.test.ts' or 'src/mcp/'). Use it to find files by name. " +
  "Secret files, lockfiles, dependencies and build output are not listed.";

const DEFAULT_MAX_RESULTS = 200;

export interface FileList {
  files: string[];
  /** True when the limit was reached and there are more files. */
  truncated: boolean;
}

export async function listFiles(
  root: string,
  { contains = "", maxResults = DEFAULT_MAX_RESULTS } = {},
): Promise<FileList> {
  const needle = contains.replaceAll("\\", "/").toLowerCase();
  const files: string[] = [];

  for await (const { path } of walkFiles(root)) {
    if (!path.toLowerCase().includes(needle)) continue;
    if (files.length >= maxResults) return { files, truncated: true };
    files.push(path);
  }

  return { files, truncated: false };
}
