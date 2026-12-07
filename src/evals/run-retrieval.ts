/**
 * Command line of the retrieval eval. It needs no API key.
 *
 *   npm run eval:retrieval                  text and hybrid search
 *   npm run eval:retrieval -- --text-only   without the embedding model
 *
 * --check            exit with an error when worse than evals/baseline.json
 * --update-baseline  write this run's numbers to that file
 * --download-model   fetch the embedding model if it is missing (used by CI)
 *
 * Per-question results go to .data/evals/retrieval.json (git-ignored).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createLocalEmbedder } from "../rag/local-embedder.js";
import { compareToBaseline, parseBaseline, summarize, type Baseline } from "./baseline.js";
import { parseDataset } from "./dataset.js";
import { mean } from "./metrics.js";
import { evaluateRetrieval, TOP, type QuestionResult } from "./retrieval.js";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const OUTPUT_DIR = new URL(".data/evals/", new URL("../../", import.meta.url));
const BASELINE = new URL("evals/baseline.json", new URL("../../", import.meta.url));
const FLAGS = ["--text-only", "--check", "--update-baseline", "--download-model"];

const percent = (share: number) => `${(share * 100).toFixed(1).padStart(5)}%`;

function table(results: QuestionResult[], group: (result: QuestionResult) => string): void {
  const groups = Map.groupBy(results, group);
  for (const [name, members] of groups) {
    const { questions, recall, fileRecall, reciprocalRank } = mean(members);
    console.log(
      `  ${name.padEnd(10)} recall@${TOP} ${percent(recall)}   files ${percent(fileRecall)}   ` +
        `MRR ${reciprocalRank.toFixed(3)}   (${questions} questions)`,
    );
  }
}

function check(current: Baseline): void {
  const { worse, better } = compareToBaseline(parseBaseline(readFileSync(BASELINE, "utf8")), current);
  if (worse.length > 0) {
    console.error(`\nWorse than the baseline:\n  ${worse.join("\n  ")}`);
    process.exitCode = 1;
  } else {
    console.log("\nNot worse than the baseline.");
  }
  if (better.length > 0) {
    console.log(`Better than the baseline (record it with --update-baseline):\n  ${better.join("\n  ")}`);
  }
}

async function main(args: string[]): Promise<void> {
  // A mistyped --check would pass without checking anything.
  const unknown = args.filter((arg) => !FLAGS.includes(arg));
  if (unknown.length > 0) throw new Error(`unknown option ${unknown.join(", ")}; use ${FLAGS.join(", ")}`);
  const textOnly = args.includes("--text-only");
  const update = args.includes("--update-baseline");
  if (update && textOnly) throw new Error("the baseline needs both searches: drop --text-only");

  const dataset = parseDataset(readFileSync(new URL("evals/questions.json", new URL("../../", import.meta.url)), "utf8"));

  const results = await evaluateRetrieval(repository, dataset, {
    embedder: textOnly ? undefined : createLocalEmbedder({ allowDownload: args.includes("--download-model") }),
  });

  console.log(`Corpus ${dataset.corpus}`);
  for (const [mode, members] of Map.groupBy(results, (result) => result.mode)) {
    console.log(`\n${mode}`);
    table(members, () => "all");
    table(members, (result) => result.split);
    table(members, (result) => result.category);

    // Only the development questions are listed: the holdout ones stay unseen.
    const missed = members.filter((result) => result.split === "dev" && result.recall < 1);
    if (missed.length > 0) console.log(`  incomplete (dev): ${missed.map((result) => result.id).join(", ")}`);
  }

  mkdirSync(OUTPUT_DIR, { recursive: true });
  const output = new URL("retrieval.json", OUTPUT_DIR);
  writeFileSync(output, JSON.stringify({ corpus: dataset.corpus, top: TOP, results }, null, 2));
  console.log(`\nPer-question results: ${fileURLToPath(output)}`);

  const current = summarize(dataset.corpus, results);
  if (update) {
    writeFileSync(BASELINE, `${JSON.stringify(current, null, 2)}\n`);
    console.log("Baseline updated: evals/baseline.json");
  }
  if (args.includes("--check")) check(current);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
