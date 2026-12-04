/**
 * Reads a range of lines from one file. The path comes from the model, so it is
 * treated as hostile input: it must stay inside the repository and must not lead
 * to a secret, whatever way it is spelled.
 */
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { isSecretFile } from "../security/secrets.js";
import { isIgnoredDir, readText, splitLines } from "./repo-files.js";

export const READ_SNIPPET_DESCRIPTION =
  "Read a range of lines from a file in the repository. Paths are relative to the " +
  "repository root, as returned by search_code and repo_stats. Returns at most 200 " +
  "lines per call: ask for the next range if you need more.";

export const MAX_SNIPPET_LINES = 200;
const MAX_LINE_CHARS = 500;

export interface Snippet {
  path: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  /** One "<line number>: <content>" entry per line. */
  text: string;
}

/** Path segments from `root` to `target`, refusing anything outside or off limits. */
function allowedSegments(root: string, target: string, requested: string): string[] {
  const inside = relative(root, target);
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error(`path is outside the repository or is not a file: ${requested}`);
  }
  const segments = inside.split(sep);
  if (isSecretFile(segments.at(-1)!)) throw new Error(`access to secret files is blocked: ${requested}`);
  if (segments.slice(0, -1).some(isIgnoredDir)) {
    throw new Error(`path is in an ignored directory: ${requested}`);
  }
  return segments;
}

/** The real path of a file the tools may read, or an error saying why they may not. */
export async function resolveReadableFile(root: string, requested: string): Promise<string> {
  // Absolute paths are refused before touching the filesystem: on Windows, merely
  // looking up a network path can send credentials to another machine.
  if (isAbsolute(requested)) throw new Error(`use a path relative to the repository: ${requested}`);
  if (requested.includes("\0") || (process.platform === "win32" && requested.includes(":"))) {
    throw new Error(`invalid path: ${requested}`);
  }

  const realRoot = await realpath(root);
  const segments = allowedSegments(realRoot, resolve(realRoot, requested), requested);

  try {
    // Same rule as the directory walk: symbolic links are never followed.
    let current = realRoot;
    for (const segment of segments) {
      current = join(current, segment);
      if ((await lstat(current)).isSymbolicLink()) {
        throw new Error(`symbolic links are not followed: ${requested}`);
      }
    }
    if (!(await lstat(current)).isFile()) throw new Error(`not a file: ${requested}`);

    // Check again against the name on disk: Windows also accepts other spellings,
    // such as short names (ENV~1) and any letter case.
    const real = await realpath(current);
    allowedSegments(realRoot, real, requested);
    return real;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    // Filesystem errors carry absolute paths; the model only gets what it sent.
    if (code) throw new Error(`cannot read ${requested} (${code})`);
    throw error;
  }
}

export async function readSnippet(
  root: string,
  path: string,
  { startLine = 1, endLine }: { startLine?: number; endLine?: number } = {},
): Promise<Snippet> {
  if (endLine !== undefined && endLine < startLine) {
    throw new Error("endLine must not be smaller than startLine");
  }

  const file = await resolveReadableFile(root, path);
  const content = await readText(file);
  if ("skipped" in content) throw new Error(`cannot read ${path}: the file is ${content.skipped}`);

  const lines = splitLines(content.text);
  if (startLine > Math.max(lines.length, 1)) {
    throw new Error(`startLine is past the end of ${path} (${lines.length} lines)`);
  }

  const last = Math.min(endLine ?? lines.length, startLine + MAX_SNIPPET_LINES - 1, lines.length);
  const selected = lines.slice(startLine - 1, last);

  return {
    path: relative(await realpath(root), file).replaceAll("\\", "/"),
    startLine,
    endLine: last,
    totalLines: lines.length,
    text: selected
      .map((line, index) => {
        const shown = line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line;
        return `${startLine + index}: ${shown}`;
      })
      .join("\n"),
  };
}
