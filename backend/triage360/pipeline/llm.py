"""Language-model providers behind one interface, selected by `LLM_PROVIDER`.

The rest of the pipeline only calls `get_provider().complete_json(...)` and `embed(...)`,
so switching between the local model and the Claude API is a configuration change.
"""

from __future__ import annotations

import copy
from typing import Any, Protocol

import httpx

from ..config import settings


class LLMUnavailable(RuntimeError):
    """The provider is switched off, not configured or not reachable."""


class Provider(Protocol):
    name: str
    model: str | None

    def complete_json(self, system: str, user: str, schema: dict[str, Any]) -> str: ...


def inline_refs(schema: dict[str, Any]) -> dict[str, Any]:
    """Pydantic emits $defs/$ref; some structured-output backends only accept a flat schema."""
    schema = copy.deepcopy(schema)
    defs = schema.pop("$defs", {})

    def walk(node: Any) -> Any:
        if isinstance(node, dict):
            if "$ref" in node:
                return walk(copy.deepcopy(defs[node["$ref"].split("/")[-1]]))
            return {k: walk(v) for k, v in node.items()}
        if isinstance(node, list):
            return [walk(v) for v in node]
        return node

    return walk(schema)


class OllamaProvider:
    name = "ollama"

    def __init__(self, model: str | None = None) -> None:
        self.model = model or settings.ollama_model

    def complete_json(self, system: str, user: str, schema: dict[str, Any]) -> str:
        payload = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "format": inline_refs(schema),
            "stream": False,
            "think": settings.ollama_think,
            "options": {"temperature": 0, "num_ctx": 6144},
        }
        try:
            r = httpx.post(f"{settings.ollama_url}/api/chat", json=payload, timeout=settings.llm_timeout_s)
            r.raise_for_status()
        except httpx.HTTPError as e:
            raise LLMUnavailable(f"Ollama call failed: {e}") from e
        return r.json()["message"]["content"]


class AnthropicProvider:
    """Claude API. Only to be enabled once the instructor approves an external model."""

    name = "anthropic"

    def __init__(self, model: str | None = None) -> None:
        self.model = model or settings.anthropic_model

    def complete_json(self, system: str, user: str, schema: dict[str, Any]) -> str:
        raise LLMUnavailable(
            "The Claude API provider is not enabled yet: it needs instructor approval for an external model."
        )


class OffProvider:
    name = "off"
    model = None

    def complete_json(self, system: str, user: str, schema: dict[str, Any]) -> str:
        raise LLMUnavailable("The language model is switched off.")


def get_provider(name: str | None = None) -> Provider:
    name = name or settings.llm_provider
    if name == "ollama":
        return OllamaProvider()
    if name == "anthropic":
        return AnthropicProvider()
    return OffProvider()


# ---------------------------------------------------------------- embeddings (always local)


def embed(texts: list[str]) -> list[list[float]]:
    """Text embeddings from the local embedding model. Raises LLMUnavailable if Ollama is down."""
    try:
        r = httpx.post(
            f"{settings.ollama_url}/api/embed",
            json={"model": settings.embed_model, "input": texts},
            timeout=settings.llm_timeout_s,
        )
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise LLMUnavailable(f"Embedding call failed: {e}") from e
    return r.json()["embeddings"]
