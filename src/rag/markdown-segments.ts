/**
 * Splits Markdown at its headings. Each segment is named after the trail of
 * headings above it ("Guide > Install"), which tells a reader what it is about.
 */
import type { Segment } from "./chunk-types.js";

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export function markdownSegments(lines: string[]): Segment[] {
  const segments: Segment[] = [];
  const trail: { level: number; title: string }[] = [];
  let current: Segment = { start: 1, end: lines.length };
  let hasBody = false;
  let fence: string | undefined;

  lines.forEach((line, index) => {
    const marker = FENCE.exec(line);
    if (fence) {
      // Only a bare fence of the same character, at least as long, closes a block.
      if (marker && marker[1]!.startsWith(fence) && marker[2]!.trim() === "") fence = undefined;
      return;
    }

    const heading = HEADING.exec(line);
    if (!heading) {
      if (marker) fence = marker[1];
      if (line.trim() !== "") hasBody = true;
      return;
    }

    const level = heading[1]!.length;
    while (trail.length > 0 && trail.at(-1)!.level >= level) trail.pop();
    trail.push({ level, title: heading[2]! });
    const symbol = trail.map((entry) => entry.title).join(" > ");

    // A heading with nothing under it stays with the section that follows.
    if (hasBody) {
      segments.push({ ...current, end: index });
      current = { start: index + 1, end: lines.length, symbol };
      hasBody = false;
    } else {
      current = { ...current, symbol };
    }
  });

  segments.push(current);
  return segments;
}
