# Using the repo-sage MCP server

The server gives an MCP client read-only access to **one directory**: an overview, a file listing, text and semantic search, and reading line ranges. It needs Node.js 22.13+ and no API key of its own.

## Build it

```bash
git clone https://github.com/weberdantas/repo-sage.git
cd repo-sage
npm install
npm run build
```

Clients start the server themselves with:

```
node <repo-sage>/dist/mcp/server.js <directory-to-explore>
```

Use absolute paths for both: clients may start the server from any folder. Run `npm run build` again after pulling new changes, then restart the client.

## Index the directory (for semantic search)

```bash
npm run index -- /path/to/your/project
```

Run it from the repo-sage folder, with the same directory you give the server. The first run downloads the embedding model (about 207 MB) and takes longer. Run it again after the project changes: only what changed is processed, and until then changed files are left out of the results. The other tools work without an index.

To see what a question retrieves, without any client:

```bash
npm run search -- /path/to/your/project where is the database connection configured
```

## Claude Code

Run this inside the project where you want the tools:

```bash
claude mcp add repo-sage -- node /path/to/repo-sage/dist/mcp/server.js /path/to/your/project
```

Everything after `--` is the command that starts the server. By default the registration is private to you and to the current project (`--scope local`).

- Check it: `claude mcp get repo-sage`, or `/mcp` inside a session.
- Remove it: `claude mcp remove repo-sage`.

## Claude Desktop

Open **Settings → Developer → Edit Config** and add the server to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "repo-sage": {
      "command": "node",
      "args": [
        "C:/path/to/repo-sage/dist/mcp/server.js",
        "C:/path/to/your/project"
      ]
    }
  }
}
```

Forward slashes work on Windows and avoid escaping backslashes in JSON. On macOS and Linux, use the usual `/home/...` or `/Users/...` paths.

Quit Claude Desktop completely and open it again. If the server doesn't show up, look at `mcp-server-repo-sage.log` in `%APPDATA%\Claude\logs` (Windows) or `~/Library/Logs/Claude` (macOS).

## Things to ask

- "Give me an overview of this repository."
- "Where is the database connection configured?"
- "Which files are tests, and what does the largest one cover?"
- "How are failed requests retried? Cite the files and line numbers."

The tools return line numbers, so you can ask any client to cite them. Only repo-sage's own agent (`npm run hello`) checks the citations afterwards.

## Tools

| Tool | Arguments | Returns |
|---|---|---|
| `repo_stats` | `top?` (1–20) | Files and lines per language, largest files |
| `list_files` | `contains?`, `maxResults?` (up to 500) | File paths |
| `search_code` | `query`, `caseSensitive?`, `maxResults?` (up to 100) | File, line number and line, for a literal text |
| `semantic_search` | `query`, `maxResults?` (up to 15) | Relevant passages with file and line numbers |
| `read_snippet` | `path`, `startLine?`, `endLine?` | Up to 200 numbered lines |

## Before pointing it at a real project

- **What the tools return goes to the model your client uses.** Only expose directories whose content you may share with that provider.
- Secrets are recognized **by file name only**: `.env` variants (except `.env.example`), `.npmrc`, `*.pem` and `*.key`. Anything else is readable, including files listed in `.gitignore`.
- These rules cover **this server's tools only**. A client with its own file or shell tools, such as Claude Code, can still read files through those, under its own permissions.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `missing the repository directory argument` | The second path is absent from the command |
| `Cannot find module ... server.js` | The project wasn't built, or the path is not absolute |
| The client can't run `node` | Use the full path to the Node executable as `command` |
| New tools don't appear | Rebuild, then restart the client |
| `semantic_search` says there is no index | Run the index command on that exact directory |
| Its results say `"mode": "text"` | The `warning` field says why: usually the index was built with `--text-only` |
