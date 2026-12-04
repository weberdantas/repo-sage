/**
 * Turns segments into chunks that respect the size limits. Every strategy
 * (code, Markdown, plain lines) ends here.
 */
import type { Chunk, Segment } from "./chunk-types.js";

export const MAX_CHUNK_LINES = 80;
export const MAX_CHUNK_CHARS = 4000;

export function fitSegment(
  path: string,
  lines: string[],
  kind: Chunk["kind"],
  { start, end, symbol }: Segment,
  { overlap = 0 } = {},
): Chunk[] {
  const chunks: Chunk[] = [];
  const emit = (startLine: number, endLine: number, text: string) =>
    chunks.push({ path, startLine, endLine, kind, ...(symbol ? { symbol } : {}), text });

  const blank = (line: number) => lines[line - 1]!.trim() === "";
  while (start <= end && blank(start)) start++;
  while (end >= start && blank(end)) end--;

  let from = start;
  while (from <= end) {
    let to = from;
    let size = lines[from - 1]!.length;

    // A single line that is too long (minified code, data) is cut by characters.
    if (size > MAX_CHUNK_CHARS) {
      for (let at = 0; at < size; at += MAX_CHUNK_CHARS) {
        emit(from, from, lines[from - 1]!.slice(at, at + MAX_CHUNK_CHARS));
      }
      from++;
      continue;
    }

    while (to < end && to - from + 1 < MAX_CHUNK_LINES) {
      const next = size + 1 + lines[to]!.length;
      if (next > MAX_CHUNK_CHARS) break;
      size = next;
      to++;
    }

    const text = lines.slice(from - 1, to).join("\n");
    if (text.trim() !== "") emit(from, to, text);
    if (to >= end) break;
    from = Math.max(to + 1 - overlap, from + 1);
  }

  return chunks;
}
