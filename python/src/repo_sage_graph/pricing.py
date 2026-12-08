"""What a model reply cost. The API reports tokens, not dollars; the Agent SDK does this sum itself."""

from dataclasses import astuple, dataclass

from langchain_core.messages import AIMessage


@dataclass(frozen=True)
class Price:
    """US$ per million tokens."""

    input: float
    output: float
    cache_read: float
    cache_write_5m: float
    cache_write_1h: float


# Anthropic's list prices in December 2026. A model without a price here is refused,
# because the budget limit could not be enforced.
PRICES = {
    "claude-sonnet-5-5": Price(input=2, output=10, cache_read=0.10, cache_write_5m=2.50, cache_write_1h=4),
}


@dataclass(frozen=True)
class Tokens:
    """What was billed, by kind. `input` is only what did not go through the cache."""

    input: int = 0
    cache_read: int = 0
    cache_write_5m: int = 0
    cache_write_1h: int = 0
    output: int = 0

    def __add__(self, other: "Tokens") -> "Tokens":
        return Tokens(*(a + b for a, b in zip(astuple(self), astuple(other), strict=True)))


def tokens_of(message: AIMessage) -> Tokens:
    usage = message.usage_metadata
    if usage is None:
        raise ValueError("the reply reports no token usage, so its cost is unknown")
    details: dict[str, int] = dict(usage.get("input_token_details", {}))  # type: ignore[arg-type]
    read = details.get("cache_read", 0)
    write_1h = details.get("ephemeral_1h_input_tokens", 0)
    # LangChain reports a write either split by lifetime or as one total, never both.
    write_5m = details.get("ephemeral_5m_input_tokens", 0) + details.get("cache_creation", 0)
    # LangChain's `input_tokens` is the total, cached tokens included.
    uncached = usage["input_tokens"] - read - write_5m - write_1h
    return Tokens(uncached, read, write_5m, write_1h, usage["output_tokens"])


def cost_usd(tokens: Tokens, price: Price) -> float:
    return (
        tokens.input * price.input
        + tokens.cache_read * price.cache_read
        + tokens.cache_write_5m * price.cache_write_5m
        + tokens.cache_write_1h * price.cache_write_1h
        + tokens.output * price.output
    ) / 1_000_000
