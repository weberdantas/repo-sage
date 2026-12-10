# repo-sage

[![CI](https://github.com/weberdantas/repo-sage/actions/workflows/ci.yml/badge.svg)](https://github.com/weberdantas/repo-sage/actions/workflows/ci.yml)

Ask questions about a code repository and get answers that cite files and lines. A read-only agent built with the **Claude Agent SDK**, with its own **MCP** server, **hybrid search** that runs on your machine and **evals** that measure it. The same agent is rebuilt in **LangGraph** (Python) to compare.

- **Retrieval:** hybrid search finds 87% of the needed evidence in its top 5 passages, against 65% by words only, and CI fails a pull request that lowers it ([evals](docs/evals.md)).
- **Answers:** on 30 questions, 30 judged correct and 25 fully supported by the cited lines with the Agent SDK; LangGraph got 30 and 24, cost about 10% less and took four times the code ([comparison](docs/langgraph.md#comparison)).
- **Safety:** the agent has no built-in tools. It sees only what the server returns, which never includes secret files by name ([what is protected, and what isn't](#what-the-server-protects-and-what-it-doesnt)).
- **Easy to try:** Node.js, or one [Docker image](docs/docker.md) with the embedding model inside.

## Demo

A real run on this repository, with the first question tried and nothing edited: two tool calls, an answer with citations, and every citation checked against the code.

![Terminal session: the agent searches the repository and explains where secret files are refused, citing files and lines](docs/demo.svg)

It took 3 turns and about US$0.02 with Claude Sonnet 5.5. The cited lines were also checked by hand: they say what the answer claims. The text of the session is in [docs/demo.txt](docs/demo.txt); the line numbers it cites are those of commit `eec833b`.

## How it fits together

```mermaid
flowchart LR
  agent["repo-sage agent<br/>(Claude Agent SDK)"]
  graphAgent["the same agent<br/>(LangGraph, Python)"]
  clients["Claude Code,<br/>Claude Desktop,<br/>any MCP client"]

  subgraph server["repo-sage MCP server"]
    tools["repo_stats · list_files · search_code<br/>semantic_search · read_snippet"]
    rules["File rules:<br/>stay inside the root,<br/>never expose secret files"]
    tools --> rules
  end

  repo[("Repository<br/>directory")]
  indexer["index command<br/>chunk and embed<br/>(runs locally)"]
  index[("Search index<br/>outside the repository")]

  agent -- "stdio" --> tools
  graphAgent -- "stdio" --> tools
  clients -- "stdio" --> tools
  rules -- "read only" --> repo
  repo --> indexer --> index
  tools -- "semantic_search" --> index
```

The agent has no built-in tools: what it can see in a repository is exactly what the server returns. [Architecture](docs/architecture.md) has the parts in detail, the path of a question and how indexing and search work.

## Getting started

Requirements: Node.js 22.13+ and git. An [Anthropic API key](https://console.anthropic.com/) is needed **only to ask the agent**: indexing, searching and the MCP server run without one.

### 1. Install

```bash
git clone https://github.com/weberdantas/repo-sage.git
cd repo-sage
npm install
npm run build
```

### 2. Try it without a key

```bash
npm run index -- .
```

```bash
npm run search -- . where are secret files blocked
```

The first command downloads the embedding model once (about 207 MB). The second shows the passages the agent would get.

### 3. Ask about this repository

```bash
cp .env.example .env
```

Put your key in `.env`, then:

```bash
npm run hello -- "What does this project do?"
```

Each question **costs money**: the [demo](#demo) one cost about US$0.02, and a run stops at 12 turns or US$0.50.

### 4. Ask about your own repository

`npm run hello` always reads repo-sage itself. For another project, index it from the repo-sage folder:

```bash
npm run index -- /path/to/your/project
```

Then run the compiled agent **from inside that project**, which is the directory it reads:

```bash
cd /path/to/your/project
node --env-file=/path/to/repo-sage/.env /path/to/repo-sage/dist/phase1/hello-agent.js "Where is the database connection configured?"
```

What the agent reads is sent to the Claude API, so only use it on code you may share ([what is protected](#what-the-server-protects-and-what-it-doesnt)).

### Without Node.js: Docker

From the folder of the repository you want to read, after [building the image](docs/docker.md) (the same commands work in bash and PowerShell):

```bash
docker run --rm -v "${PWD}:/repo:ro" -v repo-sage-index:/data/index repo-sage index
```

```bash
docker run --rm -e ANTHROPIC_API_KEY -v "${PWD}:/repo:ro" -v repo-sage-index:/data/index repo-sage ask "What does this project do?"
```

### From Claude Code or Claude Desktop

The MCP server can be used on its own, with no key of its own: see [Using the MCP server](docs/using-the-mcp-server.md).

### Configuration

| Variable | What it changes | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` | Required to ask the agent | (none) |
| `AGENT_MODEL` | Model the agents use | `claude-sonnet-5-5` |
| `REPO_SAGE_MODEL_DIR` | Where the embedding model is kept | `~/.repo-sage/models` |
| `REPO_SAGE_INDEX_DIR` | Where search indexes are kept | `~/.repo-sage/indexes` |

### Scripts

| Script | What it does |
|---|---|
| `npm run hello` | Runs the agent: it explores the current repository through the MCP server and checks its citations |
| `npm run typecheck` | Type-checks the whole project |
| `npm run build` | Compiles to `dist/` (needed to run the MCP server) |
| `npm test` | Unit, protocol and offline agent tests (no API calls) |
| `npm run index -- <directory>` | Builds or refreshes the search index of a directory (downloads the embedding model once) |
| `npm run search -- <directory> <query>` | Shows what a query retrieves from that index |
| `npm run eval:retrieval` | Measures retrieval on the [eval dataset](docs/evals.md) (no API calls) |
| `npm run eval:answers -- <command>` | Asks the agent the dataset and judges the answers ([guide](docs/evals.md); **costs money**) |
| `npm run check:secrets` | Live check that the agent cannot get a fake secret and only has our tools (calls the API) |

## MCP server

A standalone [Model Context Protocol](https://modelcontextprotocol.io) server over stdio, built with the MCP TypeScript SDK v2. MCP clients start it themselves:

```bash
npm run build
node dist/mcp/server.js /path/to/repository
```

See **[Using the MCP server](docs/using-the-mcp-server.md)** to set it up in Claude Code or Claude Desktop.

| Tool | What it returns |
|---|---|
| `repo_stats` | Files and lines per language, and the largest files (no file contents) |
| `list_files` | File paths, optionally filtered by part of the path |
| `search_code` | Lines containing a literal text (no regular expressions), with file and line number |
| `semantic_search` | Passages relevant to a description, with file and line numbers (needs an [index](#indexing-and-search)) |
| `read_snippet` | Up to 200 numbered lines of one file |

No API key is needed to run the server.

### What the server protects, and what it doesn't

The server enforces its own rules, whatever the client allows:

- The repository directory is a required start-up argument; no tool lets the model change it.
- Paths outside the repository, absolute paths and symbolic links are refused.
- Secret files are never listed, searched or read: `.env` variants (except `.env.example`), `.npmrc`, `*.pem` and `*.key`.
- `.git`, `node_modules` and build output are skipped, as are binary files and files over 1 MB.

It recognizes secrets **by file name only**. A key pasted into a source file, or kept in a file with another name (including ones listed in `.gitignore`), will be returned like any other content.

## Chunking

The first step of retrieval is cutting files into the pieces that will be indexed and cited, each with its path and line range:

| Files | Cut at | Named after |
|---|---|---|
| TypeScript, JavaScript, Python | Declarations, found with [tree-sitter](https://tree-sitter.github.io/tree-sitter/); large classes at their methods | The declaration (`Class.method`) |
| Markdown | Headings | The heading trail (`Guide > Install`) |
| Everything else | Windows of lines that overlap | (none) |

No chunk exceeds 80 lines or 4000 characters, and only files the repository tools may read are chunked.

## Indexing and search

```bash
npm run index -- /path/to/repository
npm run search -- /path/to/repository where are secret files blocked
```

Search is **hybrid**: two rankings, fused with [Reciprocal Rank Fusion](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf).

| Ranking | Good at | How |
|---|---|---|
| By words | Exact names | SQLite full-text search (BM25); `readSnippet` also matches `read` and `snippet`; words like "the" or "como" are left out |
| By meaning | Descriptions, other languages | Cosine similarity between embeddings |

Embeddings come from [EmbeddingGemma 2](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX) (Apache-2.0) running **on your CPU**: no API key, and nothing is sent anywhere to index or search. What the agent or another MCP client retrieves still goes to its model.

- The first `index` run downloads about 207 MB to `~/.repo-sage/models` (override with `REPO_SAGE_MODEL_DIR`). Only that command downloads it; searching never does. Once it is on disk, loading it makes no network request, so indexing and searching work offline. `--text-only` skips the model altogether.
- When this repository had 278 chunks (it has about 600 now), indexing it took about 40 seconds on the development machine; with the model loaded, expect about 1.2 GB of memory. Running it again only processes what changed.
- The index **holds a copy of file contents**. It is kept outside the indexed repository, in `~/.repo-sage/indexes` (override with `REPO_SAGE_INDEX_DIR`). Delete the file to discard it.
- A result is only returned if its file can still be read under the current rules and has not changed since it was indexed. Otherwise the file is reported as out of date.
- Ranking quality is measured by the [retrieval eval](docs/evals.md): hybrid search finds 87% of the needed evidence in its top 5 passages, against 65% by words only. CI fails a pull request that lowers these numbers.

## Answers with citations

The agent is asked to back its claims with citations such as `src/rag/rank.ts:9-18`, citing only lines a tool showed it. After the answer, `npm run hello` checks every citation against the repository and lists the wrong ones: a file that doesn't exist or may not be read, or lines past its end.

The check proves that the cited lines **exist**, not that they support the claim. The [answer eval](docs/evals.md) measures that with a calibrated judge.

## LangGraph agent

[python/](python/) rebuilds the agent with LangGraph, to compare both on the same eval. It uses the same MCP server, unchanged, and the same [system prompt](prompts/system.md). On the 30 questions of the eval both answered all correctly; LangGraph cost about 10% less and needed four times the code. The graph and the full [comparison](docs/langgraph.md#comparison) are in the docs.

Requirements: [uv](https://docs.astral.sh/uv/), besides `npm install` at the root (it starts the TypeScript server).

```bash
cd python
uv run python -m repo_sage_graph tools ..   # lists the server's tools (no API calls)
uv run pytest                               # no API calls either
```

To ask it something (**costs money**; it reads the key from the `.env` at the root):

```bash
uv run --env-file ../.env python -m repo_sage_graph ask .. "What does this project do?"
```

## Project layout

```
src/
  config.ts          shared config (model, API key check)
  agent-options.ts   shared read-only agent configuration
  citations.ts       checking the citations of an answer
  security/          what counts as a secret, and the live check
  tools/             tool logic and the file rules they share
  rag/               chunking, embeddings, the search index and its command line
  evals/             eval runner and metrics
  mcp/               MCP server over stdio, how the agent launches it, protocol tests
  phase1/            Claude Agent SDK basics
evals/               eval dataset and baseline
docker/              entry point of the Docker image (see Dockerfile)
prompts/             the system prompt both agents use
python/              the agent rebuilt with LangGraph
docs/                architecture, guides and eval results
.portfolio/          how this project is presented on my portfolio site
```

## How it was built

A learning-in-public project: each phase is a self-contained, runnable milestone with its own tag.

| Phase | Deliverable | Status |
|---|---|---|
| 0 | Project setup: TypeScript, tooling, secrets handling | ✅ done |
| 1 | Agent with the Claude Agent SDK + custom tools | ✅ done |
| 2 | Own MCP server exposing repository search tools | ✅ done |
| 3 | RAG: code-aware chunking, embeddings, hybrid search, citations | ✅ done |
| 4 | Evals: golden dataset, retrieval + faithfulness metrics, CI | ✅ done |
| 5 | Orchestrator rewritten with LangGraph (Python) and compared | ✅ done |
| 6 | Polish: diagrams, demo, Docker | ✅ done |

## Workflow

Work happens in branches and reaches `main` through pull requests checked by CI.
See [CONTRIBUTING.md](CONTRIBUTING.md). Licensed under [MIT](LICENSE).

## Security notes

- `.env` is git-ignored; never commit API keys.
- The agent has **no built-in tools**: no shell, no editing, no network and no built-in file reading. It only has the MCP server's read-only tools, and ignores MCP servers configured elsewhere on the machine.
- Prompts are sent as written. `@file` mentions are not expanded, because they would attach files without going through the server's rules (on Windows, `@ENV~1` attached the contents of `.env`).
- SDK deny rules for secret files remain as a second layer, and every run has a turn and budget cap.
