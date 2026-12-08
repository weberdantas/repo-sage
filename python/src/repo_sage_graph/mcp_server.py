"""How this agent uses the repo-sage MCP server: the TypeScript one, unchanged."""

import os
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path

from fastmcp.client.transports import StdioTransport
from langchain.mcp import MCPAdapter
from langchain_core.tools import BaseTool

PROJECT_ROOT = Path(__file__).resolve().parents[3]
SERVER_SETTINGS = ("REPO_SAGE_INDEX_DIR", "REPO_SAGE_MODEL_DIR")


def server_transport(root: Path) -> StdioTransport:
    """The command that starts the server over stdio, for the repository `root`."""
    server = PROJECT_ROOT / "src" / "mcp" / "server.ts"
    return StdioTransport(
        command="node",
        args=["--import", "tsx", str(server), str(root.resolve())],
        # Added to the MCP SDK's short list of safe variables, which has no API key.
        env={name: os.environ[name] for name in SERVER_SETTINGS if name in os.environ},
        # Where `tsx` is installed. The explored repository is an argument, not this.
        cwd=str(PROJECT_ROOT),
        keep_alive=False,
    )


@asynccontextmanager
async def repo_tools(root: Path) -> AsyncGenerator[list[BaseTool]]:
    """The server's tools. One server process lives as long as the `async with` block."""
    async with MCPAdapter(server_transport(root)) as adapter:
        yield await adapter.list_tools()
