/**
 * Command line of the retrieval eval. It needs no API key.
 *
 *   npm run eval:retrieval                  text and hybrid search
 *   npm run eval:retrieval -- --text-only   without the embedding model
 *
 * Per-question results go to .data/evals/retrieval.json (git-ignored).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createLocalEmbedder } from "../rag/local-embedder.js";
import { parseDataset } from "./dataset.js";
import { mean } from "./metrics.js";
import { evaluateRetrieval, TOP, type QuestionResult } from "./retrieval.js";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const OUTPUT_DIR = new URL(".data/evals/", new URL("../../", import.meta.url));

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

async function main(args: string[]): Promise<void> {
  const textOnly = args.includes("--text-only");
  const dataset = parseDataset(readFileSync(new URL("evals/questions.json", new URL("../../", import.meta.url)), "utf8"));

  const results = await evaluateRetrieval(repository, dataset, {
    embedder: textOnly ? undefined : createLocalEmbedder(),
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
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
