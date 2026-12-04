/**
 * What retrieval needs from an embedding model. Keeping it this small lets tests
 * use a fake and lets another model be compared later.
 */
export interface Embedder {
  /** Identifies model and settings: vectors made by different ids don't mix. */
  id: string;
  /** Vectors of length 1, so that a dot product is the cosine similarity. */
  embedDocument(title: string, text: string): Promise<Float32Array>;
  embedQuery(query: string): Promise<Float32Array>;
}

export function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

export function toBlob(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
}

export function fromBlob(blob: Uint8Array): Float32Array {
  return new Float32Array(blob.slice().buffer); // a copy, which is always aligned
}
