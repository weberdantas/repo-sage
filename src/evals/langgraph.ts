/**
 * Asks the LangGraph agent in `python/`, through its command line, so that one
 * eval covers both agents. Needs uv installed.
 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { AgentRun, AskOptions } from "./answers.js";
import { checkSearch } from "./check-search.js";

const PYTHON_PROJECT = fileURLToPath(new URL("../../python", import.meta.url));

export async function askLangGraph(root: string, question: string, options: AskOptions): Promise<AgentRun> {
  const args = ["run", "--directory", PYTHON_PROJECT, "--locked", "python", "-m", "repo_sage_graph"];
  // After "--", a question that starts with a dash is still a question.
  args.push("ask", "--json", "--", root, question);

  // A failed run (API error, no price for the model) rejects, with its stderr.
  const { stdout } = await promisify(execFile)("uv", args, {
    env: { ...(options.env ?? process.env), REPO_SAGE_INDEX_DIR: options.indexDir },
    maxBuffer: 16 * 1024 * 1024,
  });
  const { searches, ...run } = JSON.parse(stdout) as AgentRun & {
    searches: { content: unknown; isError: boolean }[];
  };
  for (const { content, isError } of searches) checkSearch(content, isError, options.mode);
  return run;
}
