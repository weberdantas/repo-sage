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

## Comparison

Both agents answered the 30 questions of the [dataset](evals.md) about the same frozen copy (`v0.3.0`), one question at a time, in December 2026. Agent model: Claude Sonnet 5.5. Judge: Claude Opus 5.5. One run each.

| | Claude Agent SDK | LangGraph |
|---|---|---|
| Correct | 30/30 | 30/30 |
| Supported by the cited lines | 25/30 | 24/30 |
| Citations (pointing nowhere) | 237 (0) | 207 (0) |
| Turns per question | 3.6 | 3.7 |
| Tool calls | 79 | 81 |
| Cost, 30 questions | US$0.59 | US$0.53 |
| Time per question (median) | 10.6 s | 15.1 s |
| Lines of code for the agent | 44 | 174 |

**Quality and behaviour: a tie.** One question of difference in `supported` is within what a single run and the judge can tell apart. Both started with `semantic_search` on 23 questions and used the tools about as often.

**Cost: LangGraph about 10% cheaper**, on 26 of the 30 questions. The SDK sends more text of its own with each request, about 570 tokens in a question that needed no tool, and its answers were about 7% longer, which may be chance. It also makes a second request per question to name the session (seen against a fake API; about 1,200 input tokens). That request is in the SDK's cost, at a lower price than the agent's model, and in its token counts, so the two token totals can't be compared line by line.

**Time: measures the process start, not the graph.** Each question runs in a new process, and importing the Python libraries alone takes 7 to 9 seconds on the machine used (Windows). A service that stays running would pay that once.

**Code: the SDK needs a quarter of it.** The lines counted are those that define each agent, without comments: [agent-options.ts](../src/agent-options.ts) and [launch.ts](../src/mcp/launch.ts) against [agent.py](../python/src/repo_sage_graph/agent.py), [pricing.py](../python/src/repo_sage_graph/pricing.py) and [mcp_server.py](../python/src/repo_sage_graph/mcp_server.py). The extra lines are the loop, the limits, the price table and the report.

### Which one, then

For this task, the Agent SDK gives the same answers with far less code to maintain. LangGraph is worth it when the loop itself has to change, for example to check an answer and send it back before it reaches the user, or to run on other models. It also leaves you the upkeep that the SDK hides: the prices, the limits and, today, an MCP integration still in beta.

## Running it

From the project root, after `npm install` and with the key in `.env`. Index the repository first, for search by meaning (`npm run index -- .`).

```bash
uv run --directory python --env-file ../.env python -m repo_sage_graph ask .. "Where are secret files filtered?"
```

This calls the API and costs money. The tests do not: they run the graph and the real MCP server against a fake API.

```bash
cd python && uv run pytest
```
