# Architecture

Three views of repo-sage: the parts and who talks to whom, what happens when a question is asked, and how the search index is built and queried. Each names the file where the code lives.

## The parts

```mermaid
flowchart LR
  user([you])

  subgraph agents["Agents: same prompt, same limits"]
    sdk["Claude Agent SDK<br/>(TypeScript)<br/>agent-options.ts"]
    lg["LangGraph<br/>(Python)<br/>python/"]
  end

  clients["Claude Code, Claude Desktop,<br/>any MCP client"]
  api[("Claude API")]

  subgraph server["MCP server (TypeScript, stdio, no API key)"]
    tools["repo_stats · list_files · search_code<br/>semantic_search · read_snippet"]
    rules["File rules<br/>(tools/repo-files.ts)"]
    tools --> rules
  end

  repo[("Repository")]
  index[("Search index<br/>SQLite, outside the repository")]
  cli["index command<br/>(local embeddings)"]

  evals["Evals<br/>(evals/, src/evals/)"]
  ci["CI: retrieval gate<br/>on every pull request"]

  user --> sdk
  user --> lg
  sdk <--> api
  lg <--> api
  sdk -- "stdio" --> tools
  lg -- "stdio" --> tools
  clients -- "stdio" --> tools
  rules -- "read only" --> repo
  tools -- "semantic_search" --> index
  repo --> cli --> index
  evals -- "asks both agents" --> agents
  evals -- "retrieval, no API calls" --> index
  ci --> evals
```

Two choices shape everything else:

- **The agent has no built-in tools.** What it can see in a repository is exactly what the MCP server returns, so one set of [file rules](using-the-mcp-server.md) decides, whichever agent or client is asking.
- **The server is the only thing that touches the repository.** The agents and the clients are interchangeable; the [comparison](langgraph.md#comparison) swaps one agent for the other without touching the server.

## A question, step by step

```mermaid
sequenceDiagram
  actor U as You
  participant A as Agent
  participant M as Claude API
  participant S as MCP server
  participant R as Repository and index

  U->>A: question
  A->>M: system prompt, tools, question
  loop until the model answers, at most 12 rounds and US$0.50
    M-->>A: wants a tool (semantic_search, search_code, read_snippet…)
    A->>S: call the tool
    S->>R: read under the file rules
    R-->>S: passages with file and line numbers
    S-->>A: numbered lines
    A->>M: tool result
  end
  M-->>A: answer with citations such as src/rag/rank.ts:9-18
  A-->>U: answer
  U->>R: check every citation (citations.ts)
  R-->>U: the citations that point nowhere
```

- The system prompt ([prompts/system.md](../prompts/system.md)) tells the model to start with `semantic_search` or `search_code`, to read before it claims, and to cite as `path:startLine-endLine`.
- The loop stops on a limit as well as on an answer. Both agents count a turn the same way: one per tool call, plus the final reply.
- The last step runs in the caller (`npm run hello` and the evals), not in the agent. It proves the cited lines **exist**. Whether they support the claim is what the judge in the [answer eval](evals.md) measures.

## Indexing and search

```mermaid
flowchart TB
  subgraph build["index command (rag/index-repository.ts)"]
    walk["Walk the files the tools may read"] --> hash{"Content hash<br/>changed?"}
    hash -- "no" --> skip["Keep what is indexed"]
    hash -- "yes" --> chunk["Cut into chunks<br/>(rag/chunk.ts)"]
    chunk --> store[("SQLite<br/>files, chunks,<br/>full-text table")]
    store --> embed["Embed chunks with no vector<br/>EmbeddingGemma 2, on your CPU"]
    embed --> vectors[("Vectors")]
  end

  subgraph ask["semantic_search (rag/search-index.ts)"]
    query["Query"] --> words["Ranking by words<br/>BM25 over names, paths, text"]
    query --> meaning["Ranking by meaning<br/>cosine similarity"]
    words --> fuse["Reciprocal Rank Fusion<br/>(rag/rank.ts)"]
    meaning --> fuse
    fuse --> fresh{"File still readable<br/>and unchanged?"}
    fresh -- "yes" --> shape["Top passages, numbered lines,<br/>at most 30 lines each"]
    fresh -- "no" --> stale["Reported as out of date"]
  end

  store --> words
  vectors --> meaning
```

- **Chunks** follow the code: declarations for TypeScript, JavaScript and Python (found with tree-sitter), headings for Markdown, overlapping windows of lines for the rest. None passes 80 lines or 4000 characters.
- **Indexing is incremental.** Only files whose hash changed are chunked again, and vectors are saved one by one, so an interrupted run continues where it stopped.
- **Without vectors** (`--text-only`, or a query before the model is installed) search falls back to words only and says so.
- **The freshness check** is why a stale index cannot cite code that has changed: a result is returned only if its file can still be read under the current rules and still has the hash that was indexed.
- The index holds a copy of file contents, so it lives outside the repository (`~/.repo-sage/indexes`, or `REPO_SAGE_INDEX_DIR`).
