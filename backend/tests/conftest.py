from __future__ import annotations

import json
from typing import Any

import pytest

from triage360.adapters import load_raw_records, to_report
from triage360.domain.models import Report
from triage360.pipeline.llm import LLMUnavailable


@pytest.fixture(scope="session")
def raws() -> dict[str, dict[str, Any]]:
    return load_raw_records()


@pytest.fixture(scope="session")
def reports(raws) -> dict[str, Report]:
    return {rid: to_report(raw) for rid, raw in raws.items()}


class FakeProvider:
    """Stands in for the language model so tests are fast and deterministic."""

    name = "fake"
    model = "fake-model"

    def __init__(self, *answers: dict[str, Any] | str) -> None:
        self.answers = list(answers)
        self.calls = 0

    def complete_json(self, system: str, user: str, schema: dict[str, Any]) -> str:
        self.calls += 1
        if not self.answers:
            raise LLMUnavailable("no more answers")
        a = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        return a if isinstance(a, str) else json.dumps(a)


def answer(**over: Any) -> dict[str, Any]:
    base = {
        "summary": "test",
        "claimed_identity": None,
        "requested_action": None,
        "pretext": None,
        "targeted_group": None,
        "red_flags": [],
        "insufficient_evidence": False,
        "intent": "benign",
        "suggested_risk": "low",
    }
    return {**base, **over}
