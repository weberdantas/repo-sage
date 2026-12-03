import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { getModel } from "./config.js";
import { protectSecrets, SECRET_DENY_RULES } from "./security/secrets.js";
import { createRepoServer, REPO_SERVER_NAME, REPO_STATS_TOOL } from "./tools/repo-server.js";

/** Options for an agent that may explore `cwd` but not change it or reach the network. */
export function readOnlyAgentOptions(cwd: string, { repoTools = true } = {}): Options {
  return {
    // Our own tools. Can be switched off to compare turns and cost.
    mcpServers: repoTools ? { [REPO_SERVER_NAME]: createRepoServer(cwd) } : {},
    model: getModel(),
    cwd,
    systemPrompt:
      "You are a careful code-reading assistant. Explore the repository with the " +
      "available tools before answering, and mention which files you based your answer on.",
    // Read-only exploration: these tools run without asking for permission...
    allowedTools: ["Read", "Glob", "Grep", ...(repoTools ? [REPO_STATS_TOOL] : [])],
    // ...everything that can change state or reach the outside world is removed,
    // and secret files are denied even to the read tools.
    disallowedTools: [
      "Bash",
      "Edit",
      "Write",
      "NotebookEdit",
      "WebFetch",
      "WebSearch",
      ...SECRET_DENY_RULES,
    ],
    hooks: {
      PreToolUse: [{ matcher: "Read|Grep", hooks: [protectSecrets] }],
    },
    // Don't inherit user/project Claude Code settings: keeps runs reproducible (matters for evals later).
    settingSources: [],
    // Safety rails while learning.
    maxTurns: 12,
    maxBudgetUsd: 0.5,
  };
}
