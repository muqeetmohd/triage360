"""Language-model providers behind one interface, selected by `LLM_PROVIDER`.

The rest of the pipeline only calls `get_provider().complete_json(...)` and `embed(...)`,
so switching between the local model and the Claude API is a configuration change.
"""

from __future__ import annotations

import copy
import json
import re
import time
from functools import lru_cache
from typing import Any, Protocol

import httpx

from ..config import REPO_DIR, settings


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


class RecordedProvider:
    """Replays the answers a real model gave in an earlier evaluation run.

    For demos on machines that cannot run the model, and as a fallback if the model fails on the day.
    It is labelled as recorded everywhere it appears; it never invents an answer for a report it has
    not seen (those fall back to the rules, exactly like a model outage).
    """

    name = "recorded"

    def __init__(self, path: str | None = None) -> None:
        self.path = path or settings.recorded_results
        self.model = settings.model_name if settings.llm_provider == "recorded" else f"recorded output ({self.path})"

    def complete_json(self, system: str, user: str, schema: dict[str, Any]) -> str:
        m = re.search(r"<<<REPORT (\S+) START>>>", user)
        answers = _recorded_answers(self.path)
        if not m or answers.get(m.group(1)) is None:
            raise LLMUnavailable(f"no recorded model output for {m.group(1) if m else 'this report'}")
        time.sleep(settings.recorded_delay_s)
        return json.dumps(answers[m.group(1)])


@lru_cache(maxsize=4)
def _recorded_answers(path: str) -> dict[str, Any]:
    data = json.loads((REPO_DIR / path).read_text())
    return {rid: a.get("llm") for rid, a in data["assessments"].items()}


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
    if name == "recorded":
        return RecordedProvider()
    return OffProvider()


# ---------------------------------------------------------------- embeddings (always local)


def embed(texts: list[str]) -> list[list[float]]:
    """Text embeddings from the local embedding model. Raises LLMUnavailable if Ollama is down."""
    if not settings.embeddings:
        raise LLMUnavailable("embeddings are switched off (EMBEDDINGS=0)")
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
