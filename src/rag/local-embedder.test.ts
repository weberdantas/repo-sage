/**
 * Once the model is on disk, loading and using it must not touch the network.
 * Needs the real model, so it is skipped where it was never downloaded (CI's
 * Docker job checks the same thing with the network turned off).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalEmbedder, isModelDownloaded } from "./local-embedder.js";

test(
  "embeds with the downloaded model without any network request",
  { skip: !isModelDownloaded() && "the embedding model is not downloaded" },
  async () => {
    const real = globalThis.fetch;
    const requests: string[] = [];
    globalThis.fetch = async () => {
      requests.push("fetch");
      throw new Error("network is off");
    };
    try {
      const vector = await createLocalEmbedder().embedQuery("where are secret files blocked");
      assert.ok(vector.length > 0);
      assert.deepEqual(requests, []);
    } finally {
      globalThis.fetch = real;
    }
  },
);
