/**
 * Retrieval metrics. A hit covers a place when its line range includes it.
 */
import type { Place } from "./dataset.js";

export interface Retrieved {
  path: string;
  startLine: number;
  endLine: number;
}

export interface Score {
  /** Share of the needed evidence that some hit covers. */
  recall: number;
  /** The same, counting a hit anywhere in the right file: tells "wrong file" from "wrong passage". */
  fileRecall: number;
  /** 1 / position of the first hit that covers any evidence; 0 if none does. */
  reciprocalRank: number;
}

function covers(hit: Retrieved, { path, line }: Place): boolean {
  return hit.path === path && hit.startLine <= line && line <= hit.endLine;
}

export function scoreHits(hits: Retrieved[], evidence: Place[][]): Score {
  if (evidence.length === 0) throw new Error("there is nothing to retrieve for this question");
  const share = (matches: (hit: Retrieved, place: Place) => boolean) =>
    evidence.filter((places) => places.some((p) => hits.some((hit) => matches(hit, p)))).length /
    evidence.length;
  const first = hits.findIndex((hit) => evidence.some((places) => places.some((p) => covers(hit, p))));
  return {
    recall: share(covers),
    fileRecall: share((hit, place) => hit.path === place.path),
    reciprocalRank: first < 0 ? 0 : 1 / (first + 1),
  };
}

export function mean(scores: Score[]): Score & { questions: number } {
  const average = (pick: (score: Score) => number) =>
    scores.length === 0 ? 0 : scores.reduce((sum, score) => sum + pick(score), 0) / scores.length;
  return {
    questions: scores.length,
    recall: average((score) => score.recall),
    fileRecall: average((score) => score.fileRecall),
    reciprocalRank: average((score) => score.reciprocalRank),
  };
}
