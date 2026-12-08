# The LangGraph agent

[python/](../python/) rebuilds with LangGraph the agent that the Claude Agent SDK provides ready-made. Both get the same question, the same [system prompt](../prompts/system.md) and the same MCP server, so that the eval can compare them.

## The graph

```mermaid
flowchart LR
  start([question]) --> model
  model -- wants tools --> tools
  tools -- results --> model
  model -- answer, refusal or limit --> stop([end])
```

The state is only the list of messages. Turns and cost are counted from it, so there is no second record that could disagree. The code is in [agent.py](../python/src/repo_sage_graph/agent.py).

## What the SDK did for us, written here

| | Claude Agent SDK | LangGraph agent |
|---|---|---|
| Loop | built in | two nodes and a conditional edge |
| Limits | `maxTurns`, `maxBudgetUsd` | `next_step` |
| Cost | `total_cost_usd` | token counts times [a price table](../python/src/repo_sage_graph/pricing.py) |
| Prompt caching | built in | two `cache_control` marks |

## Same settings

Read from the requests the Agent SDK sends, captured against a fake API: model, adaptive thinking, `medium` effort and caching of the system prompt and of the end of each request. Limits are 12 rounds of tools and US$0.50. Turns are counted the SDK's way: one per tool call, plus the final reply.

## Differences that remain

- The SDK adds to the prompt a line saying it is a Claude agent, and a note about the working directory and operating system.
- The SDK names the tools `mcp__repo__…`; here they keep the server's names.
- The SDK streams and allows 128,000 output tokens per reply; here replies are not streamed and stop at 16,000.
- Only models with a price in `pricing.py` are accepted, because the budget limit depends on it. Today that is Claude Sonnet 5.5.

## The eval

The [answer eval](evals.md) asks either agent. For the LangGraph one it runs the command line with `--json`, so citations, judge and summary are the same code. A test gives both agents the same replies from a fake API and expects the same record, cost included.

Time is measured from asking until the run ends, so it includes starting each agent's process.

## Running it

From the project root, after `npm install` and with the key in `.env`. Index the repository first, for search by meaning (`npm run index -- .`).

```bash
uv run --directory python --env-file ../.env python -m repo_sage_graph ask .. "Where are secret files filtered?"
```

This calls the API and costs money. The tests do not: they run the graph and the real MCP server against a fake API.

```bash
cd python && uv run pytest
```
