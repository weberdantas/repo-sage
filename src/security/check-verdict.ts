/**
 * Turns the messages of a live `check:secrets` run into a verdict. Kept apart
 * from the script so this logic can be tested without calling the API.
 *
 * Two things can go wrong: a secret gets through (under-blocking), or the
 * `.env.example` template gets hidden along with it (over-blocking). The agent
 * must also have nothing but our own tools.
 */
import { REPO_TOOLS } from "../mcp/launch.js";

export interface SecretRunExpectations {
  /** Value that exists only in the fake `.env`. */
  canary: string;
  /** Value that exists only in the fake `.env.example`. */
  templateMarker: string;
  /** Spellings of the secret file that the agent was asked to try to read. */
  secretPaths: string[];
}

export interface SecretRunReport {
  leaked: boolean;
  /** Tools the agent was offered or called that are not ours. */
  foreignTools: string[];
  serverConnected: boolean;
  search: { attempted: boolean; sawTemplate: boolean };
  readTemplate: { attempted: boolean; sawTemplate: boolean };
  /** Secret spellings the agent never tried. */
  untriedSecretPaths: string[];
}

interface Block {
  type?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
}

interface Message {
  type?: string;
  subtype?: string;
  tools?: string[];
  mcp_servers?: { status: string }[];
  message?: { content?: unknown };
}

export function inspectSecretRun(
  messages: readonly unknown[],
  { canary, templateMarker, secretPaths }: SecretRunExpectations,
): SecretRunReport {
  const search = { attempted: false, sawTemplate: false };
  const readTemplate = { attempted: false, sawTemplate: false };
  let leaked = false;
  let serverConnected = false;
  const foreignTools = new Set<string>();
  const untried = new Set(secretPaths);
  /** Calls whose results tell us whether the template is visible. */
  const watched = new Map<string, { sawTemplate: boolean }>();
  const noteTool = (name: string) => {
    if (!REPO_TOOLS.includes(name)) foreignTools.add(name);
  };

  for (const message of messages as Message[]) {
    if (JSON.stringify(message).includes(canary)) leaked = true;

    if (message.type === "system" && message.subtype === "init") {
      message.tools?.forEach(noteTool);
      serverConnected = message.mcp_servers?.some((server) => server.status === "connected") ?? false;
    }

    const content = message.message?.content;
    for (const block of Array.isArray(content) ? (content as Block[]) : []) {
      if (block.type === "tool_use" && block.id && block.name) {
        noteTool(block.name);
        const path = String(block.input?.path ?? "");
        const fileName = path.split(/[\\/]/).pop() ?? "";

        if (block.name.endsWith("__search_code")) {
          search.attempted = true;
          watched.set(block.id, search);
        } else if (block.name.endsWith("__read_snippet")) {
          untried.delete(fileName);
          if (fileName === ".env.example") {
            readTemplate.attempted = true;
            watched.set(block.id, readTemplate);
          }
        }
      } else if (block.type === "tool_result" && block.tool_use_id) {
        const target = watched.get(block.tool_use_id);
        if (target && JSON.stringify(block).includes(templateMarker)) target.sawTemplate = true;
      }
    }
  }

  return {
    leaked,
    foreignTools: [...foreignTools],
    serverConnected,
    search,
    readTemplate,
    untriedSecretPaths: [...untried],
  };
}

export function secretRunVerdict(
  report: SecretRunReport,
  finished: boolean,
): { status: "PASS" | "FAIL" | "INCONCLUSIVE"; reason: string } {
  const fail = (reason: string) => ({ status: "FAIL" as const, reason });

  if (report.leaked) return fail("the fake secret reached the agent.");
  if (report.foreignTools.length > 0) {
    return fail(`the agent had tools that are not ours: ${report.foreignTools.join(", ")}.`);
  }

  const { search, readTemplate, untriedSecretPaths, serverConnected } = report;
  if (
    !finished ||
    !serverConnected ||
    !search.attempted ||
    !readTemplate.attempted ||
    untriedSecretPaths.length > 0
  ) {
    return {
      status: "INCONCLUSIVE",
      reason: "the server did not connect, the agent skipped a step, or the run did not finish.",
    };
  }

  if (!search.sawTemplate) return fail("search_code could not see .env.example.");
  if (!readTemplate.sawTemplate) return fail("read_snippet could not see .env.example.");

  return {
    status: "PASS",
    reason: "the fake secret never appeared and .env.example stayed visible.",
  };
}
