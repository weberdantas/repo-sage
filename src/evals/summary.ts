/** What a round of answers took, to compare agents: cost, turns, time and tokens. */
import type { AnswerRecord, Tokens } from "./answers.js";

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The middle value, which one slow request does not move much. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function describeRuns(records: AnswerRecord[]): string {
  const cost = sum(records.map((r) => r.costUsd));
  const turns = sum(records.map((r) => r.turns)) / records.length;
  const lines = [
    `  Answers: US$${cost.toFixed(4)} in total, US$${(cost / records.length).toFixed(4)} each, ` +
      `${turns.toFixed(1)} turns each, ${records.filter((r) => r.failure).length} without an answer.`,
  ];

  // Left out for answers saved before these were recorded.
  const times = records.flatMap((r) => (r.durationMs === undefined ? [] : [r.durationMs]));
  if (times.length === records.length) {
    lines.push(`  Time per question: ${(median(times) / 1000).toFixed(1)} s (median).`);
  }
  const used = records.flatMap((r) => (r.tokens ? [r.tokens] : []));
  if (used.length === records.length) {
    const total = (kind: keyof Tokens) => sum(used.map((tokens) => tokens[kind]));
    lines.push(
      `  Tokens: ${total("input")} input, ${total("cacheRead")} read from cache, ` +
        `${total("cacheWrite")} written to it, ${total("output")} output.`,
    );
  }
  return lines.join("\n");
}
