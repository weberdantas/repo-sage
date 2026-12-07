/**
 * Command line for the index: `index <directory>` builds or refreshes it, and
 * `search <directory> <words...>` shows what a query retrieves.
 *
 * `--text-only` skips the embedding model: no download, and search by words only.
 */
import { statSync } from "node:fs";
import { indexPathFor } from "./index-db.js";
import { indexRepository } from "./index-repository.js";
import { createLocalEmbedder, defaultModelDir, DOWNLOAD_SIZE, isModelDownloaded } from "./local-embedder.js";
import { searchIndex } from "./search-index.js";

const USAGE =
  "Usage: cli index <repository-directory> [--text-only]\n" +
  "       cli search <repository-directory> <query> [--text-only]";
const PREVIEW_LINES = 3;
const PROGRESS_EVERY = 50;

async function main(args: string[]): Promise<void> {
  const textOnly = args.includes("--text-only");
  const [command, root, ...words] = args.filter((arg) => arg !== "--text-only");
  if (!root || (command !== "index" && command !== "search") || (command === "search" && !words.length)) {
    throw new Error(USAGE);
  }
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`not a directory: ${root}\n${USAGE}`);
  }

  if (command === "index") {
    // Only indexing may download the model: it is the step the user runs on purpose.
    const embedder = textOnly ? undefined : createLocalEmbedder({ allowDownload: true });
    if (embedder && !isModelDownloaded()) {
      console.log(`Downloading the embedding model (${DOWNLOAD_SIZE}, only once) to ${defaultModelDir()}`);
    }
    const { files, chunks, added, updated, removed, embedded } = await indexRepository(root, {
      embedder,
      onEmbedded: (done, total) => {
        if (done % PROGRESS_EVERY === 0 || done === total) console.log(`Embedded ${done}/${total} chunks`);
      },
    });
    console.log(`${files} files, ${chunks} chunks (${added} added, ${updated} updated, ${removed} removed, ${embedded} embedded)`);
    console.log(`Index: ${indexPathFor(root)}`);
    return;
  }

  const { hits, mode, warning, stale } = await searchIndex(root, words.join(" "), {
    embedder: textOnly ? undefined : createLocalEmbedder(),
  });
  console.log(`Search mode: ${mode}${warning ? ` (${warning})` : ""}`);
  for (const { path, startLine, endLine, symbol, score, text } of hits) {
    console.log(`\n${path}:${startLine}-${endLine}  ${symbol ?? ""}  (${score.toFixed(4)})`);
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
