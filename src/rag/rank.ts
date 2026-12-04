/**
 * Combines rankings that score in unrelated units (BM25 and cosine similarity)
 * by looking only at positions: Reciprocal Rank Fusion.
 */

/** Dampens the advantage of the very first positions; 60 is the usual value. */
const K = 60;

export function fuseRankings<T>(rankings: T[][]): { item: T; score: number }[] {
  const scores = new Map<T, number>();
  for (const ranking of rankings) {
    ranking.forEach((item, position) => {
      scores.set(item, (scores.get(item) ?? 0) + 1 / (K + position + 1));
    });
  }
  // The sort is stable: ties keep the order in which the items first appeared.
  return [...scores].map(([item, score]) => ({ item, score })).sort((a, b) => b.score - a.score);
}
