/**
 * Splits source code at declaration boundaries, using tree-sitter syntax trees.
 *
 * Segments are defined by where they start: each one runs until the next, so
 * together they cover the whole file and never overlap.
 */
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { Language, Parser, type Node } from "web-tree-sitter";
import type { Segment } from "./chunk-types.js";
import { MAX_CHUNK_CHARS, MAX_CHUNK_LINES } from "./fit.js";

const GRAMMARS: Record<string, string> = {
  ".cjs": "javascript",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cts": "typescript",
  ".mts": "typescript",
  ".ts": "typescript",
  ".tsx": "tsx",
  ".py": "python",
};

const DECLARATIONS = new Set([
  "abstract_class_declaration",
  "class_declaration",
  "class_definition",
  "enum_declaration",
  "function_declaration",
  "function_definition",
  "generator_function_declaration",
  "interface_declaration",
  "internal_module",
  "type_alias_declaration",
]);

const CLASSES = new Set(["abstract_class_declaration", "class_declaration", "class_definition"]);

const IMPORTS = new Set(["future_import_statement", "import_from_statement", "import_statement"]);

let runtime: Promise<void> | undefined;
const parsers = new Map<string, Promise<Parser>>();

function parserFor(grammar: string): Promise<Parser> {
  let parser = parsers.get(grammar);
  if (!parser) {
    parser = (async () => {
      await (runtime ??= Parser.init());
      const wasm = import.meta.resolve(`@vscode/tree-sitter-wasm/wasm/tree-sitter-${grammar}.wasm`);
      const created = new Parser();
      created.setLanguage(await Language.load(fileURLToPath(wasm)));
      return created;
    })();
    parsers.set(grammar, parser);
  }
  return parser;
}

/** Segments for a source file, or `undefined` if there is no grammar for it. */
export async function codeSegments(path: string, lines: string[]): Promise<Segment[] | undefined> {
  const grammar = GRAMMARS[extname(path).toLowerCase()];
  if (!grammar) return undefined;

  const tree = (await parserFor(grammar)).parse(lines.join("\n"));
  if (!tree) return undefined;
  try {
    return segmentsOf(tree.rootNode.namedChildren, { start: 1, end: lines.length }, lines);
  } finally {
    tree.delete();
  }
}

/** Splits `range` where the given sibling nodes begin. */
function segmentsOf(nodes: Node[], range: Segment, lines: string[], owner?: string): Segment[] {
  const starts: { line: number; symbol?: string; node?: Node }[] = [
    { line: range.start, symbol: range.symbol },
  ];
  let commentLine: number | undefined; // first line of the comments waiting for their code
  let previousEnd = 0;
  let grouping = true;

  for (const node of nodes) {
    const first = node.startPosition.row + 1;
    const last = node.endPosition.row + 1;
    const sharesLine = first <= previousEnd;
    const detached = commentLine !== undefined && first > previousEnd + 1;
    previousEnd = last;

    if (node.type === "comment") {
      if (!sharesLine && (commentLine === undefined || detached)) commentLine = first;
      continue;
    }

    const start = commentLine !== undefined && !detached ? commentLine : first;
    commentLine = undefined;
    if (sharesLine) continue;

    const declaration = declarationOf(node);
    const name = nameOf(declaration ?? node);
    const standsAlone =
      !IMPORTS.has(node.type) && (first !== last || (declaration !== undefined && !owner));

    // Imports and one-liners that follow each other share a segment.
    if (!standsAlone && grouping) continue;
    grouping = !standsAlone;

    const symbol = standsAlone ? qualified(owner, name) : owner;
    const entry = { line: start, symbol, node: declaration };
    // Nothing precedes the first declaration but its comments: no separate segment.
    if (start <= range.start || isBlank(lines, range.start, start - 1)) {
      starts[0] = { ...entry, line: range.start };
    } else {
      starts.push(entry);
    }
  }

  return starts.flatMap(({ line, symbol, node }, index) => {
    const segment = { start: line, end: (starts[index + 1]?.line ?? range.end + 1) - 1, symbol };
    const body = node && CLASSES.has(node.type) ? node.childForFieldName("body") : null;

    // A class that doesn't fit in one chunk is split at its members.
    if (!body || fits(lines, segment)) return [segment];
    return segmentsOf(body.namedChildren, segment, lines, symbol);
  });
}

/** The declaration inside a node, looking through `export` and decorators. */
function declarationOf(node: Node): Node | undefined {
  if (node.type === "export_statement" || node.type === "decorated_definition") {
    const inner = node.childForFieldName("declaration") ?? node.childForFieldName("definition");
    return inner ? declarationOf(inner) : undefined;
  }
  return DECLARATIONS.has(node.type) || node.type === "method_definition" ? node : undefined;
}

function nameOf(node: Node): string | undefined {
  const target = node.type === "export_statement" ? node.childForFieldName("declaration") : node;
  if (!target) return undefined;
  const named =
    target.childForFieldName("name") ??
    target.namedChildren.find((c) => c.type === "variable_declarator")?.childForFieldName("name");
  return named?.text;
}

function qualified(owner: string | undefined, name: string | undefined): string | undefined {
  if (owner && name) return `${owner}.${name}`;
  return name ?? owner;
}

function isBlank(lines: string[], start: number, end: number): boolean {
  return lines.slice(start - 1, end).every((line) => line.trim() === "");
}

function fits(lines: string[], { start, end }: Segment): boolean {
  return end - start + 1 <= MAX_CHUNK_LINES &&
    lines.slice(start - 1, end).join("\n").length <= MAX_CHUNK_CHARS;
}
