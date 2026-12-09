/**
 * EmbeddingGemma 2 running on this machine. Only the text model is used. The
 * library is loaded on first use, so nothing pays for it until a vector is needed.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Embedder } from "./embedder.js";

const MODEL = "onnx-community/embeddinggemma-2-ONNX";
/** Pinned: a new upload upstream must not change what gets downloaded and run. */
const REVISION = "daa72c51243991dfcaf9f9137d2c573d8f7790c0";
const DTYPE = "q4";

export const DOWNLOAD_SIZE = "about 207 MB";

export function defaultModelDir(): string {
  return process.env.REPO_SAGE_MODEL_DIR || join(homedir(), ".repo-sage", "models");
}

/** Everything the library fetches for the text model. */
const FILES = [
  "config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/model_q4.onnx",
  "onnx/model_q4.onnx_data",
];

export function isModelDownloaded(modelDir = defaultModelDir()): boolean {
  return FILES.every((file) => existsSync(join(modelDir, MODEL, REVISION, file)));
}

export function createLocalEmbedder({
  allowDownload = false,
  modelDir = defaultModelDir(),
}: { allowDownload?: boolean; modelDir?: string } = {}): Embedder {
  let loading: Promise<(text: string) => Promise<Float32Array>> | undefined;

  async function load() {
    const { AutoConfig, AutoModel, AutoTokenizer, env } = await import("@huggingface/transformers");
    env.cacheDir = modelDir;
    // Once downloaded, load from the folder itself. By name, the library asks the
    // hub whether the tokenizer exists on every load, and fails without a network.
    const downloaded = isModelDownloaded(modelDir);
    const source = downloaded ? join(modelDir, MODEL, REVISION) : MODEL;
    const from = downloaded
      ? { local_files_only: true }
      : { revision: REVISION, local_files_only: !allowDownload };

    let tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
    let model: Awaited<ReturnType<typeof AutoModel.from_pretrained>>;
    try {
      const config = await AutoConfig.from_pretrained(source, from);
      // Text only: without this the image and audio encoders are downloaded too.
      Object.assign(config, { vision_config: null, audio_config: null });
      tokenizer = await AutoTokenizer.from_pretrained(source, from);
      model = await AutoModel.from_pretrained(source, { ...from, config, dtype: DTYPE, device: "cpu" });
    } catch (error) {
      const hint = allowDownload ? "" : "; run the index command to download it";
      throw new Error(`the embedding model could not be loaded${hint} (${(error as Error).message})`);
    }

    return async (text: string) => {
      // One text at a time: on a CPU, padding a batch costs more than it saves.
      const output = await model(await tokenizer(text, { truncation: true }));
      return Float32Array.from(output.sentence_embedding.data as Float32Array);
    };
  }

  async function embed(text: string): Promise<Float32Array> {
    loading ??= load().catch((error) => {
      loading = undefined; // the model may be downloaded later
      throw error;
    });
    return (await loading)(text);
  }

  return {
    id: `${MODEL}@${REVISION.slice(0, 7)}:${DTYPE}`,
    // The prefixes this model was trained with for searching code.
    embedDocument: (title, text) => embed(`title: ${title} | text: ${text}`),
    embedQuery: (query) => embed(`task: code retrieval | query: ${query}`),
  };
}
