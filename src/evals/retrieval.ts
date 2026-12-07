/**
 * Runs the retrieval eval: indexes a fresh copy of the corpus and asks every
 * question that has an answer in it, through the same search the agent uses.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Embedder } from "../rag/embedder.js";
import { indexRepository } from "../rag/index-repository.js";
import { searchIndex } from "../rag/search-index.js";
import { extractRef } from "./corpus.js";
import { locateEvidence, type Dataset, type Question } from "./dataset.js";
import { scoreHits, type Score } from "./metrics.js";

/** What the semantic_search tool returns when the model doesn't ask for more. */
export const TOP = 5;

export type Mode = "text" | "hybrid";

export interface QuestionResult extends Score {
  id: string;
  category: Question["category"];
  split: Question["split"];
  mode: Mode;
  /** The hits, best first, as path:start-end. */
  retrieved: string[];
}

export async function evaluateRetrieval(
  repository: string,
  dataset: Dataset,
  { embedder }: { embedder?: Embedder } = {},
): Promise<QuestionResult[]> {
  const work = mkdtempSync(join(tmpdir(), "repo-sage-eval-"));
  try {
    const root = join(work, "corpus");
    const indexDir = join(work, "indexes");
    extractRef(repository, dataset.corpus, root);

    // Locate every place before indexing: a wrong answer key must stop the run.
    const answerable = [];
    for (const question of dataset.questions) {
      if (question.evidence.length === 0) continue;
      answerable.push({ question, evidence: await locateEvidence(root, question) });
    }

    await indexRepository(root, { indexDir, embedder });

    const results: QuestionResult[] = [];
    for (const mode of embedder ? (["text", "hybrid"] as const) : (["text"] as const)) {
      for (const { question, evidence } of answerable) {
        const outcome = await searchIndex(root, question.question, {
          indexDir,
          maxResults: TOP,
          embedder: mode === "hybrid" ? embedder : undefined,
        });
        // A search that quietly fell back or skipped files would be scored as a bad ranking.
        if (outcome.mode !== mode || outcome.warning || outcome.stale.length > 0) {
          const reason = outcome.warning ?? `mode ${outcome.mode}, stale: ${outcome.stale.join(", ")}`;
          throw new Error(`${question.id}: the ${mode} search did not run as expected (${reason})`);
        }
        const { id, category, split } = question;
        const retrieved = outcome.hits.map((hit) => `${hit.path}:${hit.startLine}-${hit.endLine}`);
        results.push({ id, category, split, mode, retrieved, ...scoreHits(outcome.hits, evidence) });
      }
    }
    return results;
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
