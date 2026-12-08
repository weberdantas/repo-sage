/**
 * Asks the agent the questions of the dataset, about a frozen copy of the corpus,
 * and keeps what is needed to judge each answer: the text, its citations and the
 * cited lines. Every question asked here is a paid API call.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query, type Options } from "@anthropic-ai/claude-agent-sdk";
import { readOnlyAgentOptions } from "../agent-options.js";
import { checkCitations, type CheckedCitation } from "../citations.js";
import { REPO_SERVER_NAME } from "../mcp/launch.js";
import type { Embedder } from "../rag/embedder.js";
import { indexRepository } from "../rag/index-repository.js";
import { splitLines } from "../tools/repo-files.js";
import { checkSearch } from "./check-search.js";
import { extractRef } from "./corpus.js";
import type { Dataset, Question } from "./dataset.js";
import { askLangGraph } from "./langgraph.js";

/** Enough to check a claim without making the judge read whole files. */
const MAX_CITED_LINES = 60;

/** The Claude Agent SDK agent, or the same one rebuilt with LangGraph in `python/`. */
export const AGENTS = ["sdk", "langgraph"] as const;
export type Agent = (typeof AGENTS)[number];

/** Billed tokens, by kind. `input` is only what did not go through the cache. */
export interface Tokens {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface AgentRun {
  /** Absent when the run ended without an answer, for example at the turn limit. */
  answer?: string;
  failure?: string;
  costUsd: number;
  turns: number;
  tools: string[];
  /** Absent in answers saved before it was recorded, like `durationMs`. */
  tokens?: Tokens;
}

export interface AnswerRecord extends AgentRun {
  id: string;
  category: Question["category"];
  split: Question["split"];
  question: string;
  citations: CheckedCitation[];
  /** The lines each valid citation points to, numbered. */
  cited: string[];
  /** From asking until the run ended, process start included. */
  durationMs?: number;
}

export interface AskOptions {
  indexDir: string;
  /** What semantic_search must report: anything else means the setup is broken. */
  mode: "text" | "hybrid";
  /** Replaces the environment of the agent runtime; tests point it at a fake API. */
  env?: Options["env"];
}

export async function askAgent(root: string, question: string, options: AskOptions): Promise<AgentRun> {
  const base = readOnlyAgentOptions(root);
  const server = base.mcpServers![REPO_SERVER_NAME] as { env?: Record<string, string> };
  server.env = { REPO_SAGE_INDEX_DIR: options.indexDir };

  const tools: string[] = [];
  const searches = new Set<string>();
  const stream = query({ prompt: question, options: { ...base, ...(options.env ? { env: options.env } : {}) } });

  for await (const message of stream) {
    if (message.type === "system" && message.subtype === "init") {
      const down = message.mcp_servers.filter((s) => s.status !== "connected");
      if (down.length > 0) throw new Error(`MCP server not connected: ${JSON.stringify(down)}`);
    } else if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (block.type !== "tool_use") continue;
        const name = block.name.replace(`mcp__${REPO_SERVER_NAME}__`, "");
        tools.push(name);
        if (name === "semantic_search") searches.add(block.id);
      }
    } else if (message.type === "user" && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (block.type === "tool_result" && searches.has(block.tool_use_id)) {
          checkSearch(block.content, block.is_error === true, options.mode);
        }
      }
    } else if (message.type === "result") {
      const tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
      for (const used of Object.values(message.modelUsage)) {
        tokens.input += used.inputTokens;
        tokens.cacheRead += used.cacheReadInputTokens;
        tokens.cacheWrite += used.cacheCreationInputTokens;
        tokens.output += used.outputTokens;
      }
      const run = { costUsd: message.total_cost_usd, turns: message.num_turns, tools, tokens };
      if (message.subtype !== "success") return { ...run, failure: message.subtype };
      // An API error (bad key, no credit) is not an answer: stop instead of scoring it.
      if (message.is_error) throw new Error(`the API call failed: ${message.result}`);
      return { ...run, answer: message.result };
    }
  }
  throw new Error("the agent ended without a result");
}

function citedLines(root: string, citations: CheckedCitation[]): string[] {
  return citations
    .filter((citation) => !citation.problem)
    .map(({ path, startLine, endLine }) => {
      const lines = splitLines(readFileSync(join(root, path), "utf8"));
      const last = Math.min(endLine, startLine + MAX_CITED_LINES - 1);
      const numbered = lines.slice(startLine - 1, last).map((line, i) => `${startLine + i}: ${line}`);
      if (last < endLine) numbered.push(`(cut: the citation goes to line ${endLine})`);
      return [`${path}:${startLine}-${endLine}`, ...numbered].join("\n");
    });
}

/** The questions to ask now: the named ones, or those without an answer yet. */
export function selectQuestions(
  dataset: Dataset,
  answered: ReadonlySet<string>,
  { only, limit }: { only?: string[]; limit?: number },
): Question[] {
  if (only) {
    return only.map((id) => {
      const question = dataset.questions.find((q) => q.id === id);
      if (!question) throw new Error(`there is no question ${id}`);
      return question;
    });
  }
  return dataset.questions.filter((q) => !answered.has(q.id)).slice(0, limit);
}

export interface EvaluateOptions {
  questions: Question[];
  /** Default: sdk. */
  agent?: Agent;
  embedder?: Embedder;
  /** No new question is started once this much was spent. */
  maxUsd: number;
  env?: Options["env"];
  /** Called after each answer, so that paid answers are saved right away. */
  onAnswer: (record: AnswerRecord) => void;
}

export async function evaluateAnswers(
  repository: string,
  corpus: string,
  { questions, agent = "sdk", embedder, maxUsd, env, onAnswer }: EvaluateOptions,
): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), "repo-sage-answers-"));
  try {
    const root = join(work, "corpus");
    const indexDir = join(work, "indexes");
    extractRef(repository, corpus, root);
    await indexRepository(root, { indexDir, embedder });

    let spent = 0;
    for (const { id, category, split, question } of questions) {
      if (spent >= maxUsd) break;
      const ask = agent === "sdk" ? askAgent : askLangGraph;
      const started = performance.now();
      const run = await ask(root, question, { indexDir, mode: embedder ? "hybrid" : "text", env });
      const durationMs = Math.round(performance.now() - started);
      spent += run.costUsd;
      const citations = run.answer ? await checkCitations(root, run.answer) : [];
      const cited = citedLines(root, citations);
      onAnswer({ id, category, split, question, ...run, durationMs, citations, cited });
    }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
