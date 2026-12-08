"""The real MCP server, started over stdio. Needs `npm ci` at the project root. No API calls."""

import asyncio
from pathlib import Path
from typing import Any

import pytest
from langchain_core.messages import ToolMessage

from repo_sage_graph.mcp_server import repo_tools, server_transport


def call(root: Path, name: str, arguments: dict[str, Any]) -> ToolMessage:
    """Calls one tool the way the graph will: with a tool call, getting a message back."""

    async def run() -> ToolMessage:
        async with repo_tools(root) as tools:
            tool = next(t for t in tools if t.name == name)
            return await tool.ainvoke({"type": "tool_call", "id": "1", "name": name, "args": arguments})

    return asyncio.run(run())


def test_offers_the_same_tools_as_the_typescript_agent(tmp_path: Path) -> None:
    async def run() -> list[str]:
        async with repo_tools(tmp_path) as tools:
            return sorted(t.name for t in tools)

    assert asyncio.run(run()) == [
        "list_files",
        "read_snippet",
        "repo_stats",
        "search_code",
        "semantic_search",
    ]


def test_reads_from_the_chosen_repository(tmp_path: Path) -> None:
    (tmp_path / "app.py").write_text("one\ntwo\n", encoding="utf-8")

    message = call(tmp_path, "read_snippet", {"path": "app.py"})

    assert message.status == "success"
    assert "two" in str(message.content)


def test_keeps_the_server_rules_about_secret_files(tmp_path: Path) -> None:
    (tmp_path / ".env").write_text("API_KEY=canary123\n", encoding="utf-8")

    message = call(tmp_path, "read_snippet", {"path": ".env"})

    assert message.status == "error"
    assert "canary123" not in str(message.content)


def test_does_not_hand_the_api_key_to_the_server(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not-a-real-key")
    monkeypatch.setenv("REPO_SAGE_INDEX_DIR", str(tmp_path))

    assert server_transport(tmp_path).env == {"REPO_SAGE_INDEX_DIR": str(tmp_path)}
