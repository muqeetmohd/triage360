"""Live help-desk calls: spoken phrasing, when the warning fires, and what is kept afterwards."""

from __future__ import annotations

import asyncio

import pytest

from triage360 import kpis
from triage360.adapters.helpdesk import to_report
from triage360.engine import Engine
from triage360.live.calls import CallDesk, call_sim_time, find_claimed
from triage360.pipeline.assess import fast_assess
from triage360.sim.replay import events_for, scenarios
from triage360.store import Store


def _ticket(notes: str):
    raw = {
        "id": "H-T1",
        "created_at": "2026-12-08T09:41:00-05:00",
        "caller_name": "Priya Shah",
        "caller_department": "finance",
        "verified": False,
        "notes": notes,
    }
    return to_report(raw)


@pytest.mark.parametrize(
    ("text", "rule"),
    [
        ("I can't get my codes, so please move my MFA to my new phone.", "R06"),
        ("Can you reset my two-factor? I got a new phone.", "R06"),
        ("Put my authenticator on my new number please.", "R06"),
        ("I'm at the airport so I can't do a callback.", "R14"),
        ("Please skip the call back, I'm in a rush.", "R14"),
    ],
)
def test_spoken_requests_are_recognised(text, rule):
    hits = {h.rule_id for h in fast_assess(_ticket(text)).rules.hits}
    assert rule in hits


def test_negated_clause_is_still_ignored():
    hits = {
        h.rule_id for h in fast_assess(_ticket("IT will never ask you to move your MFA over the phone.")).rules.hits
    }
    assert "R06" not in hits


def test_claimed_identity_from_transcript():
    assert find_claimed("hi this is priya shah from finance").id == "priya.shah"
    assert find_claimed("nobody we know") is None


def _morning() -> Engine:
    engine = Engine(Store(":memory:"))

    async def replay() -> None:
        for raw in events_for("demo_live"):
            await engine.ingest(raw)

    asyncio.run(replay())
    return engine


def _call(engine: Engine):
    desk = CallDesk(engine)
    when = call_sim_time(engine.store.reports(), scenarios()["demo_live"])
    return desk, desk.start("ava.thompson", None, None, when)


def test_live_call_warns_when_the_caller_asks_and_only_once():
    engine = _morning()
    desk, call = _call(engine)

    first = desk.add_line(call, "Hi, this is Priya Shah from Finance.", "typed", None, None)
    assert first["alert"] is None  # an unverified caller alone is normal
    assert call.claimed and call.claimed.id == "priya.shah"

    ask = "I lost my phone at the airport and I can't get my codes, so please move my MFA to my new number."
    second = desk.add_line(call, ask, "typed", None, None)
    assert second["alert"] and second["alert"]["call_id"] == call.id
    assert second["alert"]["evidence"]

    third = desk.add_line(call, "And please skip the callback, I'm boarding.", "typed", None, None)
    assert third["alert"] is None  # one warning per call

    asyncio.run(desk.end(call, "refused"))
    assert engine.store.get_report(call.id) is not None  # the transcript became an ordinary ticket
    assert len([a for a in engine.store.alerts() if a.get("call_id")]) == 1

    k = kpis.compute(engine.store)
    assert k["helpdesk"]["live_calls_warned"] == 1
    assert k["helpdesk"]["live_calls_refused"] == 1
    assert k["audit"]["ok"]


def test_unverified_caller_with_ordinary_request_is_not_warned():
    engine = _morning()
    desk, call = _call(engine)
    desk.add_line(call, "Hi, this is Priya Shah from Finance.", "typed", None, None)
    out = desk.add_line(call, "The printer on the third floor is jammed again.", "typed", None, None)
    assert out["alert"] is None


def test_only_one_call_at_a_time():
    engine = _morning()
    desk, _ = _call(engine)
    with pytest.raises(RuntimeError):
        desk.start("ava.thompson", None, None, call_sim_time([], None))


def test_recorded_mode_replays_story_vectors_without_a_model(tmp_path, monkeypatch):
    import json as _json

    from triage360.config import settings
    from triage360.pipeline import llm

    f = tmp_path / "run.json"
    f.write_text(_json.dumps({"assessments": {}, "embeddings": {"clustering: invoice portal": [1.0, 0.0]}}))
    monkeypatch.setattr(settings, "llm_provider", "recorded")
    monkeypatch.setattr(settings, "recorded_results", str(f))
    monkeypatch.setattr(settings, "embeddings", False)  # no live model available
    llm._recorded_embeddings.cache_clear()
    assert llm.embed(["clustering: invoice portal"]) == [[1.0, 0.0]]
    with pytest.raises(llm.LLMUnavailable):
        llm.embed(["clustering: something never recorded"])


def test_claude_schema_is_closed_flat_and_fully_required():
    import json as _json

    from triage360.domain.models import LLMAssessment
    from triage360.pipeline.llm import claude_schema

    s = claude_schema(LLMAssessment.model_json_schema())
    text = _json.dumps(s)
    assert "$ref" not in text and "maxLength" not in text and '"default"' not in text
    assert s["additionalProperties"] is False and set(s["required"]) == set(s["properties"])
    flag = s["properties"]["red_flags"]["items"]
    assert flag["additionalProperties"] is False and set(flag["required"]) == {"label", "quote"}


def test_presenter_mode_delivers_one_step_per_press():
    from triage360.sim.replay import Replayer

    engine = Engine(Store(":memory:"))
    rp = Replayer(engine)
    state = rp.start_manual("demo_live")
    assert state["steps"] == 5 and state["spotlight"] == ["E-101", "H-201", "T-301", "E-121"]

    async def press(n: int) -> None:
        for _ in range(n):
            await rp.next_step()

    asyncio.run(press(2))
    assert {r.id for r in engine.store.reports()} == {"E-901", "H-901", "E-101", "E-102", "E-103"}
    asyncio.run(press(3))
    assert rp.state["step"] == 5
    # the Operations attack is moved into the demo morning; the seed data keeps its own time
    moved = next(r for r in engine.store.reports() if r.id == "H-221")
    assert moved.received_at.strftime("%H:%M") == "09:33"
    with pytest.raises(RuntimeError):
        asyncio.run(rp.next_step())
