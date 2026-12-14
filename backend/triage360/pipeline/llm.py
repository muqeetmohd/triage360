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


def claude_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """A Pydantic schema in the shape Claude's structured outputs accept.

    Flat (no $ref), every object closed (`additionalProperties: false`) with every property
    required, and length/size limits removed: Pydantic still enforces those after the call.
    """
    drop = {"title", "default", "maxLength", "minLength", "maxItems", "minItems"}

    def walk(node: Any) -> Any:
        if isinstance(node, list):
            return [walk(v) for v in node]
        if not isinstance(node, dict):
            return node
        out = {k: walk(v) for k, v in node.items() if k not in drop}
        if out.get("type") == "object" and "properties" in out:
            out["additionalProperties"] = False
            out["required"] = list(out["properties"])
        return out

    return walk(inline_refs(schema))


_claude_client: Any = None


def _claude() -> Any:
    global _claude_client
    if _claude_client is None:
        try:
            import anthropic
        except ImportError as e:
            raise LLMUnavailable("the Claude SDK is not installed: run `uv sync --extra anthropic`") from e
        _claude_client = anthropic.Anthropic(timeout=settings.llm_timeout_s, max_retries=2)
    return _claude_client


class AnthropicProvider:
    """Claude API (approved by the instructor for this project).

    Only masked report text is sent: redaction runs in the adapters, before any model sees a
    report (trust boundary TB4: data leaving Northwind). The answer is constrained to the JSON
    schema by structured outputs and then validated again by Pydantic like any other model's.
    If Claude declines a request, the server falls back to another Claude model; if everything
    fails, the report falls back to the rules, exactly like a model outage.
    """

    name = "anthropic"

    def __init__(self, model: str | None = None) -> None:
        self.model = model or settings.anthropic_model

    def complete_json(self, system: str, user: str, schema: dict[str, Any]) -> str:
        import anthropic

        try:
            r = _claude().beta.messages.create(
                model=self.model,
                max_tokens=16000,
                system=system,
                messages=[{"role": "user", "content": user}],
                output_config={
                    "effort": settings.anthropic_effort,
                    "format": {"type": "json_schema", "schema": claude_schema(schema)},
                },
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            )
        except anthropic.AuthenticationError as e:
            raise LLMUnavailable("Claude API key missing or invalid (set ANTHROPIC_API_KEY)") from e
        except anthropic.RateLimitError as e:
            raise LLMUnavailable("Claude API rate limit reached") from e
        except anthropic.APIStatusError as e:
            raise LLMUnavailable(f"Claude API error {e.status_code}: {e.message}") from e
        except anthropic.APIConnectionError as e:
            raise LLMUnavailable(f"Claude API unreachable: {e}") from e
        except TypeError as e:  # the SDK raises this when no credentials are configured at all
            if "authentication" not in str(e):
                raise
            raise LLMUnavailable("Claude API key not set: add ANTHROPIC_API_KEY to the .env file") from e

        if r.stop_reason == "refusal":
            category = getattr(r.stop_details, "category", None) if r.stop_details else None
            raise LLMUnavailable(f"Claude declined this report ({category or 'no category'})")
        if r.stop_reason == "max_tokens":
            raise LLMUnavailable("Claude's answer was cut off (max_tokens)")
        text = next((b.text for b in r.content if b.type == "text"), None)
        if not text:
            raise LLMUnavailable("Claude returned no text")
        return text


class GeminiProvider:
    """Google Gemini API. Same contract as every provider: masked text in, schema-checked JSON out.

    The answer is constrained by a JSON schema and then validated again by Pydantic. Any failure
    (no key, rate limit, block, outage) raises LLMUnavailable, so the report falls back to the rules.
    """

    name = "gemini"
    URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

    def __init__(self, model: str | None = None) -> None:
        self.model = model or settings.gemini_model

    def complete_json(self, system: str, user: str, schema: dict[str, Any]) -> str:
        if not settings.gemini_api_key:
            raise LLMUnavailable("Gemini API key not set: add GEMINI_API_KEY to the .env file")
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {
                "responseMimeType": "application/json",
                "responseJsonSchema": claude_schema(schema),
                "temperature": 0,
            },
        }
        # busy (503) or rate-limited (429): wait briefly, then try the backup model
        # busy (503), rate-limited (429) or hanging: retry once, then move on to the backup models
        models = [self.model, *(m for m in settings.gemini_fallback_models if m != self.model)]
        attempts = [(m, wait) for m in models for wait in (0.0, 2.0)]
        r = None
        skip: set[str] = set()
        for model, wait in attempts:
            if model in skip:
                continue
            time.sleep(wait)
            try:
                r = httpx.post(
                    self.URL.format(model=model),
                    headers={"x-goog-api-key": settings.gemini_api_key},
                    json=body,
                    timeout=settings.gemini_timeout_s,
                )
            except httpx.TimeoutException:
                skip.add(model)  # a hung model gets no second wait: go straight to the next one
                r = None
                continue
            except httpx.HTTPError as e:
                raise LLMUnavailable(f"Gemini API unreachable: {e}") from e
            if r.status_code not in (429, 503):
                break
        if r is None:
            raise LLMUnavailable("Gemini timed out on every model")
        if r.status_code >= 400:
            try:
                err = r.json().get("error", {})
                detail = f"{err.get('status', r.status_code)}: {err.get('message', '')}"
            except ValueError:
                detail = str(r.status_code)
            raise LLMUnavailable(f"Gemini API error {detail}"[:300])
        data = r.json()
        if data.get("promptFeedback", {}).get("blockReason"):
            raise LLMUnavailable(f"Gemini blocked the request ({data['promptFeedback']['blockReason']})")
        cands = data.get("candidates") or []
        if not cands:
            raise LLMUnavailable("Gemini returned no answer")
        parts = cands[0].get("content", {}).get("parts", [])
        text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
        if not text:
            raise LLMUnavailable(f"Gemini returned no text (finish reason {cands[0].get('finishReason')})")
        return text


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
    if name == "gemini":
        return GeminiProvider()
    if name == "recorded":
        return RecordedProvider()
    return OffProvider()


# ---------------------------------------------------------------- embeddings (always local)


# every text embedded in this process; an evaluation run saves it so recorded mode can replay
# story links on a machine with no embedding model (the vectors are of masked model output only)
EMBED_LOG: dict[str, list[float]] = {}


@lru_cache(maxsize=4)
def _recorded_embeddings(path: str) -> dict[str, list[float]]:
    try:
        return json.loads((REPO_DIR / path).read_text()).get("embeddings", {})
    except (OSError, ValueError):
        return {}


def embed(texts: list[str]) -> list[list[float]]:
    """Text embeddings from the local embedding model. Raises LLMUnavailable if Ollama is down.

    Vectors saved by the evaluation run are replayed first: they are this same model's output for
    the same text, so story links still work if Ollama is down or the backup recorded run is on.
    A text that was never recorded needs the live embedding model.
    """
    rec = _recorded_embeddings(settings.recorded_results) if settings.recorded_results else {}
    if rec and all(t in rec for t in texts):
        return [rec[t] for t in texts]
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
    vectors = r.json()["embeddings"]
    EMBED_LOG.update(zip(texts, vectors, strict=True))
    return vectors
