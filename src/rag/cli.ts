/**
 * Command line for the index: `index <directory>` builds or refreshes it, and
 * `search <directory> <words...>` shows what a query retrieves.
 */
import { statSync } from "node:fs";
import { indexPathFor } from "./index-db.js";
import { indexRepository } from "./index-repository.js";
import { searchIndex } from "./search-index.js";

const USAGE = "Usage: cli index <repository-directory>\n       cli search <repository-directory> <query>";
const PREVIEW_LINES = 3;

async function main([command, root, ...words]: string[]): Promise<void> {
  if (!root || (command !== "index" && command !== "search") || (command === "search" && !words.length)) {
    throw new Error(USAGE);
  }
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`not a directory: ${root}\n${USAGE}`);
  }

  if (command === "index") {
    const { files, chunks, added, updated, removed } = await indexRepository(root);
    console.log(`${files} files, ${chunks} chunks (${added} added, ${updated} updated, ${removed} removed)`);
    console.log(`Index: ${indexPathFor(root)}`);
    return;
  }

  const { hits, stale } = await searchIndex(root, words.join(" "));
  for (const { path, startLine, endLine, symbol, score, text } of hits) {
    console.log(`\n${path}:${startLine}-${endLine}  ${symbol ?? ""}  (${score.toFixed(2)})`);
    for (const line of text.split("\n").slice(0, PREVIEW_LINES)) console.log(`  ${line.slice(0, 120)}`);
  }
  if (hits.length === 0) console.log("No results.");
  if (stale.length > 0) console.log(`\nOut of date, run index again: ${stale.join(", ")}`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
