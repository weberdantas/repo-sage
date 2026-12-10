#!/bin/sh
# One entry point for the image. The repository to read is always /repo.
set -eu

usage() {
  cat >&2 <<'EOF'
Usage: docker run --rm -v "$PWD:/repo:ro" -v repo-sage-index:/data/index repo-sage <command>

  index [--text-only]       build or refresh the search index (no network)
  search <words...>         show what a query retrieves from the index
  server                    MCP server over stdio (run with -i, no API key)
  ask "<question>"          the agent answers (needs ANTHROPIC_API_KEY, costs money)
EOF
}

command="${1:-help}"
[ "$#" -gt 0 ] && shift

case "$command" in
  index)  exec node /app/dist/rag/cli.js index /repo "$@" ;;
  search) exec node /app/dist/rag/cli.js search /repo "$@" ;;
  server) exec node /app/dist/mcp/server.js /repo ;;
  ask)
    # The agent reads the folder it starts in.
    cd /repo
    exec node /app/dist/phase1/hello-agent.js "$@"
    ;;
  help|-h|--help) usage ;;
  *) echo "Unknown command: $command" >&2; usage; exit 2 ;;
esac
