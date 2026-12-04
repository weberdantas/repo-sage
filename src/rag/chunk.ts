/**
 * Chunking: how files become the pieces that get indexed. Source code is split
 * at declarations, Markdown at headings and everything else into line windows.
 */
import { extname } from "node:path";
import { splitLines, walkTextFiles } from "../tools/repo-files.js";
import type { Chunk } from "./chunk-types.js";
import { codeSegments } from "./code-segments.js";
import { fitSegment } from "./fit.js";
import { markdownSegments } from "./markdown-segments.js";

export type { Chunk } from "./chunk-types.js";

/** Lines repeated between plain-text windows, so a passage cut in two keeps some context. */
export const WINDOW_OVERLAP = 10;

const MARKDOWN = new Set([".md", ".mdx", ".markdown"]);

export async function chunkFile(path: string, text: string): Promise<Chunk[]> {
  const lines = splitLines(text.replace(/^﻿/, ""));
  if (lines.length === 0) return [];

  if (MARKDOWN.has(extname(path).toLowerCase())) {
    return markdownSegments(lines).flatMap((s) => fitSegment(path, lines, "section", s));
  }

  const segments = await codeSegments(path, lines);
  if (segments) return segments.flatMap((s) => fitSegment(path, lines, "code", s));

  return fitSegment(path, lines, "lines", { start: 1, end: lines.length }, {
    overlap: WINDOW_OVERLAP,
  });
}

/** Chunks of every file the repository tools are allowed to read. */
export async function* chunkRepository(
  root: string,
): AsyncGenerator<{ path: string; chunks: Chunk[] }> {
  for await (const { path, text } of walkTextFiles(root)) {
    yield { path, chunks: await chunkFile(path, text) };
  }
}
