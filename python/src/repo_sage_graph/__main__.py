"""Command line: `uv run python -m repo_sage_graph tools <repository>`. Free: no API calls."""

import argparse
import asyncio
from pathlib import Path

from repo_sage_graph.mcp_server import repo_tools


async def show_tools(root: Path) -> None:
    async with repo_tools(root) as tools:
        for tool in tools:
            print(f"{tool.name:16} {tool.description.splitlines()[0]}")


def main() -> None:
    parser = argparse.ArgumentParser(prog="repo_sage_graph")
    commands = parser.add_subparsers(dest="command", required=True)
    tools = commands.add_parser("tools", help="list the tools the MCP server offers")
    tools.add_argument("root", type=Path, help="repository to explore")
    arguments = parser.parse_args()

    if not arguments.root.is_dir():
        parser.error(f"not a directory: {arguments.root}")
    asyncio.run(show_tools(arguments.root))


if __name__ == "__main__":
    main()
