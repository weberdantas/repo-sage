"""The graph with the real MCP server and a scripted model on a fake API. No key, no cost."""

import asyncio
import json
import threading
from collections.abc import Callable, Generator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from langchain_core.messages import AIMessage

from repo_sage_graph.agent import MAX_TOOL_ROUNDS, AgentRun, ask, create_model
from repo_sage_graph.pricing import PRICES, Tokens, cost_usd, tokens_of

Body = dict[str, Any]

USAGE: Body = {"input_tokens": 1000, "output_tokens": 100}
ONE_CALL_USD = (1000 * 2 + 100 * 10) / 1_000_000
THINKING: Body = {"type": "thinking", "thinking": "", "signature": "sig-kept-as-is"}
ANSWER: Body = {"type": "text", "text": "It is in `app.py:1`."}


def read_app(call: int) -> Body:
    return {"type": "tool_use", "id": f"toolu_{call}", "name": "read_snippet", "input": {"path": "app.py"}}


class FakeApi:
    """Answers each request with what `script` returns, and keeps the requests."""

    def __init__(self) -> None:
        self.requests: list[Body] = []
        self.script: Callable[[int], tuple[list[Body], str, Body]] = lambda _: ([ANSWER], "end_turn", USAGE)
        api = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                api.requests.append(json.loads(self.rfile.read(int(self.headers["content-length"]))))
                content, stop_reason, usage = api.script(len(api.requests))
                reply = json.dumps(
                    {
                        "id": f"msg_{len(api.requests)}",
                        "type": "message",
                        "role": "assistant",
                        "model": "claude-sonnet-5-5",
                        "content": content,
                        "stop_reason": stop_reason,
                        "stop_sequence": None,
                        "usage": usage,
                    }
                ).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(reply)))
                self.end_headers()
                self.wfile.write(reply)

            def log_message(self, format: str, *args: Any) -> None:
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)

    def ask(self, root: Path) -> AgentRun:
        model = create_model(
            "claude-sonnet-5-5",
            api_key="offline-test-not-a-key",
            base_url=f"http://127.0.0.1:{self.server.server_port}",
            max_retries=0,
        )
        return asyncio.run(ask(root, "Where is the marker?", model))


@pytest.fixture
def api() -> Generator[FakeApi]:
    fake = FakeApi()
    thread = threading.Thread(target=fake.server.serve_forever, daemon=True)
    thread.start()
    yield fake
    fake.server.shutdown()
    fake.server.server_close()


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    (tmp_path / "app.py").write_text("marker = 'content-of-app'\n", encoding="utf-8")
    return tmp_path


def test_uses_a_tool_and_then_answers(api: FakeApi, repo: Path) -> None:
    api.script = lambda call: (
        ([THINKING, read_app(call)], "tool_use", USAGE) if call == 1 else ([ANSWER], "end_turn", USAGE)
    )

    run = api.ask(repo)

    assert run == AgentRun(
        answer="It is in `app.py:1`.",
        failure=None,
        cost_usd=pytest.approx(2 * ONE_CALL_USD),  # type: ignore[arg-type]
        turns=2,
        tools=["read_snippet"],
        tokens=Tokens(input=2000, output=200),
        searches=[],
    )
    assert json.loads(run.to_json()) == {
        "answer": "It is in `app.py:1`.",
        "costUsd": run.cost_usd,
        "turns": 2,
        "tools": ["read_snippet"],
        "tokens": {"input": 2000, "cacheRead": 0, "cacheWrite": 0, "output": 200},
        "searches": [],
    }
    first, second = api.requests
    assert first["model"] == "claude-sonnet-5-5"
    assert first["thinking"] == {"type": "adaptive"}
    assert first["output_config"] == {"effort": "medium"}
    assert first["cache_control"] == {"type": "ephemeral"}
    assert "`path:startLine-endLine`" in first["system"][0]["text"]
    assert first["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert len(first["tools"]) == 5
    # The reply goes back as it came, thinking included, followed by what the tool returned.
    assert second["messages"][1]["content"][0] == THINKING
    assert "content-of-app" in json.dumps(second["messages"][2])


def test_stops_after_the_last_allowed_round_of_tools(api: FakeApi, repo: Path) -> None:
    api.script = lambda call: ([read_app(call)], "tool_use", USAGE)

    run = api.ask(repo)

    assert (run.answer, run.failure) == (None, "error_max_turns")
    assert len(api.requests) == MAX_TOOL_ROUNDS + 1


def test_stops_when_the_budget_is_spent(api: FakeApi, repo: Path) -> None:
    expensive = {"input_tokens": 300_000, "output_tokens": 10}  # about US$0.60
    api.script = lambda call: ([read_app(call)], "tool_use", expensive)

    run = api.ask(repo)

    assert run.failure == "error_max_budget_usd"
    assert len(api.requests) == 1


def test_a_refusal_is_not_an_answer(api: FakeApi, repo: Path) -> None:
    api.script = lambda _: ([{"type": "text", "text": "No."}], "refusal", USAGE)

    run = api.ask(repo)

    assert (run.answer, run.failure) == (None, "refusal")


def test_prices_cached_tokens_apart() -> None:
    reply = AIMessage(
        content="",
        usage_metadata={
            "input_tokens": 10_000,  # 1000 uncached + 6000 read + 3000 written
            "output_tokens": 500,
            "total_tokens": 10_500,
            "input_token_details": {"cache_read": 6000, "cache_creation": 3000},
        },
    )

    expected = (1000 * 2 + 6000 * 0.10 + 3000 * 2.50 + 500 * 10) / 1_000_000
    assert tokens_of(reply) == Tokens(input=1000, cache_read=6000, cache_write_5m=3000, output=500)
    assert cost_usd(tokens_of(reply), PRICES["claude-sonnet-5-5"]) == pytest.approx(expected)  # type: ignore[arg-type]


def test_counts_a_cache_write_split_by_lifetime_once(api: FakeApi, repo: Path) -> None:
    usage = {
        "input_tokens": 1000,
        "output_tokens": 100,
        "cache_creation_input_tokens": 3000,
        "cache_read_input_tokens": 0,
        "cache_creation": {"ephemeral_5m_input_tokens": 3000, "ephemeral_1h_input_tokens": 0},
    }
    api.script = lambda _: ([ANSWER], "end_turn", usage)

    run = api.ask(repo)

    assert run.cost_usd == pytest.approx(ONE_CALL_USD + 3000 * 2.50 / 1_000_000)  # type: ignore[arg-type]
