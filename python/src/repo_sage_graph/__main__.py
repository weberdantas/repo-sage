"""Command line.

uv run python -m repo_sage_graph tools <repository>               free: no API calls
uv run python -m repo_sage_graph ask <repository> "<question>"    calls the API: costs money

With `--json`, `ask` prints the run as JSON: that is how the eval (npm run eval:answers) calls it.
"""

import argparse
import asyncio
import io
import os
import sys
from pathlib import Path

from repo_sage_graph.agent import DEFAULT_MODEL, ask, create_model
from repo_sage_graph.mcp_server import repo_tools


async def show_tools(root: Path) -> None:
    async with repo_tools(root) as tools:
        for tool in tools:
            print(f"{tool.name:16} {tool.description.splitlines()[0]}")


async def answer(root: Path, question: str, as_json: bool) -> int:
    model = create_model(os.environ.get("AGENT_MODEL", "").strip() or DEFAULT_MODEL)
    run = await ask(root, question, model)
    if as_json:
        # A run that ended at a limit is still a result: only errors exit with a failure.
        print(run.to_json())
        return 0
    print(run.answer if run.answer is not None else f"No answer: {run.failure}")
    print(f"\n{run.turns} turns, tools: {', '.join(run.tools) or 'none'}, about US${run.cost_usd:.4f}")
    t = run.tokens
    written = t.cache_write_5m + t.cache_write_1h
    print(f"Input tokens: {t.cache_read} read from cache, {written} written to it, {t.input} outside it")
    print(f"Output tokens: {t.output}")
    return 0 if run.failure is None else 1


def main() -> None:
    # Answers have accents and symbols that a redirected Windows output cannot encode.
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(prog="repo_sage_graph")
    commands = parser.add_subparsers(dest="command", required=True)
    tools = commands.add_parser("tools", help="list the tools the MCP server offers")
    asking = commands.add_parser("ask", help="ask the agent a question (costs money)")
    for command in (tools, asking):
        command.add_argument("root", type=Path, help="repository to explore")
    asking.add_argument("question")
    asking.add_argument("--json", action="store_true", help="print the run as JSON")
    arguments = parser.parse_args()

    if not arguments.root.is_dir():
        parser.error(f"not a directory: {arguments.root}")
    if arguments.command == "tools":
        asyncio.run(show_tools(arguments.root))
        return
    if not os.environ.get("ANTHROPIC_API_KEY", "").strip():
        parser.error("ANTHROPIC_API_KEY is not set: run with `uv run --env-file ../.env ...`")
    sys.exit(asyncio.run(answer(arguments.root, arguments.question, arguments.json)))


if __name__ == "__main__":
    main()
