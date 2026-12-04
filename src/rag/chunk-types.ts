/** A contiguous piece of a file: the unit that will be indexed, retrieved and cited. */
export interface Chunk {
  path: string;
  /** 1-based, inclusive. */
  startLine: number;
  /** 1-based, inclusive. */
  endLine: number;
  /** How the boundaries were found. */
  kind: "code" | "section" | "lines";
  /** Declaration name (`Class.method`) or Markdown heading trail, when there is one. */
  symbol?: string;
  text: string;
}

/** A range of lines that should stay together if it fits in one chunk. */
export interface Segment {
  /** 1-based, inclusive. */
  start: number;
  /** 1-based, inclusive. */
  end: number;
  symbol?: string;
}
