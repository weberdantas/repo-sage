/**
 * The retrieval numbers the project has already reached, kept in
 * evals/baseline.json. CI fails when a change drops below them; accepting a new
 * number means updating that file, where the review sees it.
 */
import * as z from "zod";
import { mean } from "./metrics.js";
import { TOP, type QuestionResult } from "./retrieval.js";

const modeSchema = z.object({
  recall: z.number(),
  fileRecall: z.number(),
  reciprocalRank: z.number(),
});

const baselineSchema = z.object({
  corpus: z.string(),
  top: z.number(),
  questions: z.number(),
  modes: z.object({ text: modeSchema, hybrid: modeSchema.optional() }),
});

export type Baseline = z.infer<typeof baselineSchema>;

/** Any drop in recall fails; the order inside the top 5 may move by about one position. */
const TOLERANCE = { recall: 0, reciprocalRank: 0.02 };

const round = (value: number) => Math.round(value * 10_000) / 10_000;

export function parseBaseline(json: string): Baseline {
  return baselineSchema.parse(JSON.parse(json));
}

export function summarize(corpus: string, results: QuestionResult[]): Baseline {
  const modes = Object.fromEntries(
    [...Map.groupBy(results, (result) => result.mode)].map(([mode, members]) => {
      const { recall, fileRecall, reciprocalRank } = mean(members);
      return [mode, { recall: round(recall), fileRecall: round(fileRecall), reciprocalRank: round(reciprocalRank) }];
    }),
  ) as Baseline["modes"];
  const questions = new Set(results.map((result) => result.id)).size;
  return { corpus, top: TOP, questions, modes };
}

export function compareToBaseline(baseline: Baseline, current: Baseline) {
  for (const key of ["corpus", "top", "questions"] as const) {
    if (baseline[key] !== current[key]) {
      throw new Error(
        `the baseline was measured with ${key} ${baseline[key]}, this run has ${current[key]}; ` +
          "update it with --update-baseline",
      );
    }
  }

  const worse: string[] = [];
  const better: string[] = [];
  for (const mode of ["text", "hybrid"] as const) {
    const now = current.modes[mode];
    if (!now) continue; // a --text-only run
    const before = baseline.modes[mode];
    if (!before) throw new Error(`the baseline has no ${mode} numbers; update it with --update-baseline`);
    for (const metric of ["recall", "reciprocalRank"] as const) {
      const change = round(now[metric] - before[metric]);
      const line = `${mode} ${metric}: ${before[metric]} -> ${now[metric]}`;
      if (change < -TOLERANCE[metric]) worse.push(line);
      else if (change > TOLERANCE[metric]) better.push(line);
    }
  }
  return { worse, better };
}
