# repo-sage

> Working name. An agentic RAG assistant that answers questions and performs tasks over a code repository and its documents — built step by step with the **Claude Agent SDK**, **MCP**, **RAG** and **evals**, in TypeScript.

This is a learning-in-public project: each phase is a self-contained, runnable milestone (one tag/commit per phase).

## Roadmap

| Phase | Deliverable | Status |
|---|---|---|
| 0 | Project setup: TypeScript, tooling, secrets handling | ✅ done |
| 1 | Agent with the Claude Agent SDK + custom tools | ✅ done |
| 2 | Own MCP server exposing repository search tools | ⏳ |
| 3 | RAG: code-aware chunking, embeddings, hybrid search, citations | ⏳ |
| 4 | Evals: golden dataset, retrieval + faithfulness metrics, CI | ⏳ |
| 5 | Orchestrator rewritten with LangGraph (Python) and compared | ⏳ |
| 6 | Polish: diagrams, demo GIF, Docker | ⏳ |

## Getting started

Requirements: Node.js 22+.

```bash
npm install
cp .env.example .env   # then put your ANTHROPIC_API_KEY in .env
npm run hello -- "What does this project do?"
```

Useful scripts:

| Script | What it does |
|---|---|
| `npm run hello` | Runs the Phase 1 "hello, agent" (read-only repo exploration) |
| `npm run typecheck` | Type-checks the whole project |
| `npm test` | Unit tests (no API calls) |
| `npm run check:secrets` | Live check that the agent cannot read a fake `.env` but can read `.env.example` (calls the API) |

## Project layout

```
src/
  config.ts          shared config (model, API key check)
  agent-options.ts   shared read-only agent configuration
  security/          secret-file protection, its tests and live check
  tools/             custom tools (`repo_stats`) served through an in-process MCP server
  phase1/            Claude Agent SDK basics
```

## Workflow

Work happens in branches and reaches `main` through pull requests checked by CI.
See [CONTRIBUTING.md](CONTRIBUTING.md). Licensed under [MIT](LICENSE).

## Security notes

- `.env` is git-ignored; never commit API keys.
- Agents run with an explicit allow/deny list of tools and a turn/budget cap.
- Env files are blocked for the agent with SDK deny rules plus a `PreToolUse` hook. The `.env.example` template can still be opened with `Read`.
- Known limitation: directory-wide `Grep` skips `.env.example` too. We prefer hiding a harmless template from searches over loosening the rule that covers `.env.*` files.
