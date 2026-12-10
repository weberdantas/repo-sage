# Running it in Docker

One image with the MCP server, the index command and the agent (the Claude Agent SDK one), and the embedding model already inside. You need Docker and nothing else: no Node.js, no download when it runs.

```bash
docker build -t repo-sage .
```

The first build downloads the base image, the npm packages and the model (about 207 MB). Later builds reuse what did not change. The image is **about 2.7 GB**: most of it is the Agent SDK's native binary and the libraries for the local model.

## Using it

The repository to read is mounted at `/repo`, read only. The index is kept in a volume at `/data/index`, so it survives between runs.

```bash
# Build the index, then look at what a query retrieves
docker run --rm -v "${PWD}:/repo:ro" -v repo-sage-index:/data/index repo-sage index
docker run --rm -v "${PWD}:/repo:ro" -v repo-sage-index:/data/index repo-sage search where are secret files blocked
```

These work as written in bash and PowerShell. In Git Bash on Windows, use `"$(pwd -W):/repo:ro"` with `MSYS_NO_PATHCONV=1`.

| Command | What it does | Needs |
|---|---|---|
| `index [--text-only]` | Builds or refreshes the search index | Nothing |
| `search <words>` | Shows what a query retrieves | Nothing |
| `server` | The MCP server over stdio (run with `-i`) | Nothing |
| `ask "<question>"` | The agent answers, with citations | `ANTHROPIC_API_KEY`, and **costs money** |

## The agent

```bash
docker run --rm -e ANTHROPIC_API_KEY -v "${PWD}:/repo:ro" -v repo-sage-index:/data/index repo-sage ask "What does this project do?"
```

`-e ANTHROPIC_API_KEY` with no value passes the variable from your shell, so the key never appears in the command. If it only lives in a `.env` file, use `--env-file .env` instead (the file must hold plain `NAME=value` lines, without quotes). That file stays outside the container: do not mount a folder with a `.env` in it if a folder without one will do. The server refuses secret files, but a file that is not mounted cannot leak.

## As an MCP server for Claude Code or Claude Desktop

Point the client at the container instead of at `node`. The client starts it and talks to it over stdio:

```json
{
  "mcpServers": {
    "repo-sage": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "-v", "/path/to/repository:/repo:ro",
               "-v", "repo-sage-index:/data/index", "repo-sage", "server"]
    }
  }
}
```

The [server guide](using-the-mcp-server.md) has the rest.

## What the image does and does not do

- **No network is needed to run it.** The model is inside, and `index`, `search` and `server` work with `--network none`. CI checks that on every pull request. This depends on the [offline loading fix](../README.md#indexing-and-search): before it, the library asked the hub on every load.
- **It runs as an ordinary user** (`node`), not as root, and the repository is mounted read only.
- **The agent still needs the network.** `ask` talks to the Claude API.
- **Only the TypeScript side is here.** The [LangGraph agent](langgraph.md) runs with `uv`, as before.
- The index inside the volume refers to `/repo`. An index built outside Docker, on a path of its own, is not reused.
