/**
 * The golden dataset: questions about a frozen version of a repository, with the
 * places that answer them. A place is written "path :: text on that line", which
 * a person can review and which is checked against the files before any run.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { splitLines } from "../tools/repo-files.js";

const Question = z.object({
  id: z.string().min(1),
  category: z.enum(["exact", "concept", "multi", "docs", "unanswerable"]),
  /** Holdout questions are not looked at while tuning retrieval. */
  split: z.enum(["dev", "holdout"]),
  question: z.string().min(1),
  /** Each entry is something the answer needs, with the places that provide it. */
  evidence: z.array(z.array(z.string()).min(1)),
  /** What a correct answer says. Used to judge answers. */
  answer: z.array(z.string().min(1)).min(1),
});

const Dataset = z.object({
  /** The git ref the questions are about. */
  corpus: z.string().min(1),
  questions: z.array(Question).min(1),
});

export type Question = z.infer<typeof Question>;
export type Dataset = z.infer<typeof Dataset>;

export interface Place {
  path: string;
  line: number;
}

export function parseDataset(json: string): Dataset {
  const dataset = Dataset.parse(JSON.parse(json));
  const seen = new Set<string>();
  for (const { id, category, evidence } of dataset.questions) {
    if (seen.has(id)) throw new Error(`duplicate question id: ${id}`);
    seen.add(id);
    if ((category === "unanswerable") !== (evidence.length === 0)) {
      throw new Error(`${id}: only unanswerable questions have no evidence`);
    }
  }
  return dataset;
}

/** The line a place points to. The text must appear on exactly one line. */
async function locate(root: string, place: string): Promise<Place> {
  const separator = place.indexOf(" :: ");
  if (separator < 0) throw new Error(`write places as "path :: text": ${place}`);
  const path = place.slice(0, separator);
  const text = place.slice(separator + 4);
  const lines = splitLines(await readFile(join(root, path), "utf8"));
  const found = lines.flatMap((line, index) => (line.includes(text) ? [index + 1] : []));
  if (found.length !== 1) {
    throw new Error(`expected one line with "${text}" in ${path}, found ${found.length}`);
  }
  return { path, line: found[0]! };
}

/** The evidence of a question as lines of the corpus. */
export function locateEvidence(root: string, question: Question): Promise<Place[][]> {
  return Promise.all(question.evidence.map((places) => Promise.all(places.map((p) => locate(root, p)))));
}
