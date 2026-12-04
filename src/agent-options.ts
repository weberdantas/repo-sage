import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { getModel } from "./config.js";
import { REPO_SERVER_NAME, REPO_TOOLS, repoServerConfig } from "./mcp/launch.js";
import { SECRET_DENY_RULES } from "./security/secrets.js";

/** Options for an agent that may explore `cwd` but not change it or reach the network. */
export function readOnlyAgentOptions(cwd: string): Options {
  return {
    model: getModel(),
    cwd,
    systemPrompt:
      "You are a careful code-reading assistant. Explore the repository with the " +
      "available tools before answering, and mention which files you based your answer on.",
    // No built-in tools at all: every file access goes through our MCP server,
    // so one set of rules decides what the agent can see.
    tools: [],
    mcpServers: { [REPO_SERVER_NAME]: repoServerConfig(cwd) },
    // Ignore servers configured anywhere else on this machine.
    strictMcpConfig: true,
    allowedTools: REPO_TOOLS,
    // Anything not listed above is refused instead of prompting.
    permissionMode: "dontAsk",
    // "@file" in a prompt would attach that file without going through our tools,
    // and the deny rules miss some spellings (@ENV~1 on Windows). Turn it off:
    // prompts are sent as written.
    verbatimPrompts: true,
    // A second layer, should a built-in way of reading files ever come back.
    disallowedTools: SECRET_DENY_RULES,
    // Don't inherit user/project Claude Code settings: keeps runs reproducible (matters for evals later).
    settingSources: [],
    // Safety rails while learning.
    maxTurns: 12,
    maxBudgetUsd: 0.5,
  };
}
