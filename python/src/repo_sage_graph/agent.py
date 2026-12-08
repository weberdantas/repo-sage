"""The agent loop that the Claude Agent SDK hides, written as a LangGraph graph.

            ┌──────────────┐
    START ─►│    model     │─► END      an answer, or a limit was reached
            └──┬───────▲───┘
               │ wants │ results
               ▼ tools │
            ┌──────────┴───┐
            │    tools     │
            └──────────────┘

The state is only the list of messages: turns and cost are counted from it.
"""

import json
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from langchain_anthropic import ChatAnthropic
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import BaseTool
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode

from repo_sage_graph.mcp_server import PROJECT_ROOT, repo_tools
from repo_sage_graph.pricing import PRICES, Price, Tokens, cost_usd, tokens_of

DEFAULT_MODEL = "claude-sonnet-5-5"
# The same limits as the TypeScript agent (src/agent-options.ts).
MAX_TOOL_ROUNDS = 12
MAX_BUDGET_USD = 0.5
# The Agent SDK marks the system prompt for caching, and then the end of each request.
CACHE = {"type": "ephemeral"}


@dataclass(frozen=True)
class AgentRun:
    """The same shape as `AgentRun` in src/evals/answers.ts."""

    answer: str | None
    failure: str | None
    cost_usd: float
    turns: int
    tools: list[str]
    tokens: Tokens
    # What semantic_search returned: the eval checks that the search really ran.
    searches: list[dict[str, Any]]

    def to_json(self) -> str:
        """For the TypeScript eval, with its names. Absent fields are left out."""
        written = self.tokens.cache_write_5m + self.tokens.cache_write_1h
        run = {
            "answer": self.answer,
            "failure": self.failure,
            "costUsd": self.cost_usd,
            "turns": self.turns,
            "tools": self.tools,
            "tokens": {
                "input": self.tokens.input,
                "cacheRead": self.tokens.cache_read,
                "cacheWrite": written,
                "output": self.tokens.output,
            },
            "searches": self.searches,
        }
        return json.dumps({key: value for key, value in run.items() if value is not None})


def create_model(model: str, **overrides: Any) -> ChatAnthropic:
    """Claude with the settings the Agent SDK sends for this agent."""
    settings: dict[str, Any] = {
        "model": model,
        "max_tokens": 16_000,
        "thinking": {"type": "adaptive"},
        "effort": "medium",
        **overrides,
    }
    return ChatAnthropic(**settings)


def system_message() -> SystemMessage:
    prompt = (PROJECT_ROOT / "prompts" / "system.md").read_text(encoding="utf-8").strip()
    return SystemMessage(content=[{"type": "text", "text": prompt, "cache_control": CACHE}])


def replies(messages: Sequence[AnyMessage]) -> list[AIMessage]:
    return [message for message in messages if isinstance(message, AIMessage)]


def used(messages: Sequence[AnyMessage]) -> Tokens:
    return sum((tokens_of(reply) for reply in replies(messages)), Tokens())


def next_step(messages: Sequence[AnyMessage], price: Price) -> str:
    """After a model reply: "tools", "answer", or why the run failed."""
    last = replies(messages)[-1]
    stop_reason = str(last.response_metadata.get("stop_reason"))
    if stop_reason in ("refusal", "max_tokens"):
        return stop_reason
    if not last.tool_calls:
        return "answer"
    # The names the Agent SDK uses for the same two limits.
    if sum(1 for reply in replies(messages) if reply.tool_calls) > MAX_TOOL_ROUNDS:
        return "error_max_turns"
    if cost_usd(used(messages), price) >= MAX_BUDGET_USD:
        return "error_max_budget_usd"
    return "tools"


def build_graph(model: ChatAnthropic, tools: list[BaseTool], price: Price):
    with_tools = model.bind_tools(tools)
    system = system_message()

    async def call_model(state: MessagesState) -> dict[str, list[AIMessage]]:
        # `cache_control` here caches everything up to the last block of this request.
        reply = await with_tools.ainvoke([system, *state["messages"]], cache_control=CACHE)
        return {"messages": [reply]}

    def route(state: MessagesState) -> str:
        return "tools" if next_step(state["messages"], price) == "tools" else END

    graph = StateGraph(MessagesState)
    graph.add_node("model", call_model)
    graph.add_node("tools", ToolNode(tools))
    graph.add_edge(START, "model")
    graph.add_conditional_edges("model", route, ["tools", END])
    graph.add_edge("tools", "model")
    return graph.compile()


def summarize(messages: Sequence[AnyMessage], price: Price) -> AgentRun:
    called = [call["name"] for reply in replies(messages) for call in reply.tool_calls]
    outcome = next_step(messages, price)
    answered = outcome == "answer"
    return AgentRun(
        answer=str(replies(messages)[-1].text) if answered else None,
        failure=None if answered else outcome,
        cost_usd=cost_usd(used(messages), price),
        # How the Agent SDK counts: one per tool call, plus the final reply.
        turns=len(called) + 1,
        tools=called,
        tokens=used(messages),
        searches=[
            {"content": message.content, "isError": message.status == "error"}
            for message in messages
            if isinstance(message, ToolMessage) and message.name == "semantic_search"
        ],
    )


async def ask(root: Path, question: str, model: ChatAnthropic) -> AgentRun:
    """Answers one question about the repository `root`. API errors are raised, not returned."""
    price = PRICES.get(model.model)
    if price is None:
        raise ValueError(f"no price for the model {model.model}: add it to pricing.py")

    async with repo_tools(root) as tools:
        graph = build_graph(model, tools, price)
        state = await graph.ainvoke(
            {"messages": [HumanMessage(question)]},
            # LangGraph's own step limit, kept above ours: a round is two steps.
            {"recursion_limit": 2 * MAX_TOOL_ROUNDS + 5},
        )
    return summarize(state["messages"], price)
