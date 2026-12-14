"""HTTP API and static frontend.

Identity is simulated: the UI sends the acting person and role (analyst / viewer) with each
decision. A real deployment would take them from the company's identity provider.
"""

from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Any, Literal

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import Field

from triage360.domain.models import Model

from .. import architecture, audit, kpis
from ..config import DOCS_DIR, FRONTEND_DIST, POLICY_DIR, PROVIDERS, RESULTS_DIR, settings
from ..domain.models import Assessment, Campaign, ProposedAction, Report, Risk, RiskChange, RiskLevel
from ..engine import Engine
from ..live import stt
from ..live.calls import CallDesk, call_sim_time
from ..org import load_org
from ..pipeline import gateway, pii
from ..pipeline.llm import get_provider
from ..sim.replay import Replayer, scenarios
from ..store import Store


class State:
    store: Store
    engine: Engine
    replayer: Replayer
    calls: CallDesk
    region: str = ""


S = State()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    S.store = Store(settings.db_path)
    S.engine = Engine(S.store)
    S.replayer = Replayer(S.engine)
    S.calls = CallDesk(S.engine)
    await S.engine.start()
    # load the name-masking model in the background; until it is ready, work emails are still masked
    threading.Thread(target=pii.warm_up, daemon=True).start()
    yield
    await S.replayer.stop()
    await S.engine.stop()


app = FastAPI(title="Triage360 API", version="0.1.0", lifespan=lifespan)


# ---------------------------------------------------------------- models for responses


class ReportRow(Model):
    id: str
    channel: str
    received_at: datetime
    subject: str | None
    reported_by: str | None
    target_department: str | None
    risk: RiskLevel
    rules_risk: RiskLevel
    rule_score: int
    status: str
    llm_status: str
    intent: str | None
    summary: str | None
    campaign_id: str | None
    person: str | None = None  # who the report is about, by name (reporter, or the caller on a help-desk ticket)


class ReportDetail(Model):
    report: Report
    assessment: Assessment
    campaign_id: str | None
    person: str | None = None


class CampaignDetail(Model):
    campaign: Campaign
    reports: list[ReportRow]
    actions: list[ProposedAction]


class Health(Model):
    provider: str
    default_provider: str
    model: str | None
    model_label: str
    embed_model: str
    thinking: bool
    ollama_reachable: bool
    pii_model: str
    pending_model: int
    replay: dict[str, Any]


class Actor(Model):
    actor: str = Field(min_length=1, max_length=80)
    role: Literal["analyst", "viewer"]


class RiskOverride(Actor):
    to_risk: Literal["low", "medium", "high", "critical"]
    reason: str = Field(min_length=3, max_length=500)


class LinkDecision(Actor):
    status: Literal["confirmed", "rejected"]


class ActionDecision(Actor):
    decision: Literal["approve", "reject"]
    reason: str = Field(default="", max_length=500)


class BulkRequest(Actor):
    action_ids: list[str]


class ProviderChange(Actor):
    provider: Literal["ollama", "anthropic", "gemini", "off", "recorded"]


class CallStart(Model):
    agent: str = Field(default="ava.thompson", min_length=1, max_length=80)
    caller_number: str | None = Field(default=None, max_length=30)
    claimed_name: str | None = Field(default=None, max_length=80)


class CallText(Model):
    text: str = Field(min_length=1, max_length=1000)


class CallEnd(Model):
    outcome: Literal["refused", "escalated", "completed"] = "refused"


class RegionChange(Actor):
    region: str = Field(min_length=1, max_length=40)


class ReplayRequest(Model):
    scenario: str = "demo"
    speed: float = Field(default=60.0, gt=0, le=3600)
    reset: bool = True
    manual: bool = False  # presenter mode: each step arrives on POST /api/replay/next


# ---------------------------------------------------------------- helpers


def _campaign_of() -> dict[str, str]:
    return {rid: c.id for c in S.store.campaigns() for rid in c.report_ids}


def _person(r: Report) -> str | None:
    org = load_org()
    e = org.employees.get(r.target_employee or "") or org.employees.get(r.reported_by or "")
    return e.name if e else None


def _row(r: Report, a: Assessment, cmap: dict[str, str]) -> ReportRow:
    return ReportRow(
        id=r.id,
        channel=r.channel.value,
        received_at=r.received_at,
        subject=r.subject,
        reported_by=r.reported_by,
        target_department=r.target_department,
        risk=a.final_risk,
        rules_risk=a.rules.risk,
        rule_score=a.rules.score,
        status=a.status,
        llm_status=a.llm_status,
        intent=a.llm.intent if a.llm else None,
        summary=a.llm.summary if a.llm else None,
        campaign_id=cmap.get(r.id),
        person=_person(r),
    )


def _require_analyst(body: Actor) -> None:
    if body.role != "analyst":
        audit.append(S.store, body.actor, "denied.authorization", None, {"role": body.role})
        raise HTTPException(403, f"role '{body.role}' cannot make this change")


# ---------------------------------------------------------------- system


@app.get("/api/health", response_model=Health)
async def health() -> Health:
    reachable = False
    try:
        async with httpx.AsyncClient(timeout=1.5) as c:
            reachable = (await c.get(f"{settings.ollama_url}/api/version")).status_code == 200
    except httpx.HTTPError:
        pass
    provider = S.engine.provider_name or settings.llm_provider
    model = get_provider(provider).model
    return Health(
        provider=provider,
        default_provider=settings.llm_provider if settings.llm_provider != "off" else "ollama",
        model=model,
        model_label="off"
        if provider == "off"
        else settings.model_label + (" (recorded run)" if provider == "recorded" else ""),
        embed_model=settings.embed_model if settings.embeddings else "off",
        thinking=settings.ollama_think and provider == "ollama",
        ollama_reachable=reachable,
        pii_model=pii.status(),
        pending_model=len(S.engine.pending),
        replay=S.replayer.state,
    )


@app.put("/api/settings/provider")
async def set_provider(body: ProviderChange) -> dict[str, str]:
    _require_analyst(body)
    if body.provider not in PROVIDERS:
        raise HTTPException(422, "unknown provider")
    old = S.engine.provider_name or settings.llm_provider
    S.engine.provider_name = body.provider
    audit.append(S.store, body.actor, "settings.provider", None, {"from": old, "to": body.provider})
    S.engine.bus.publish({"type": "settings", "provider": body.provider})
    return {"provider": body.provider}


@app.post("/api/reset")
async def reset() -> dict[str, bool]:
    await S.replayer.stop()
    S.store.reset()
    S.calls.clear()
    # a rehearsal's off switch, backup switch or region switch shouldn't leak into the next run
    S.engine.provider_name = None
    S.region = None
    audit.append(S.store, "system", "demo.reset", None, {})
    S.engine.bus.publish({"type": "reset"})
    return {"ok": True}


@app.get("/api/events")
async def events() -> StreamingResponse:
    q = S.engine.bus.subscribe()

    async def stream() -> AsyncIterator[str]:
        try:
            yield "event: hello\ndata: {}\n\n"
            while True:
                try:
                    ev = await asyncio.wait_for(q.get(), timeout=15)
                    yield f"data: {json.dumps(ev, default=str)}\n\n"
                except TimeoutError:
                    yield ": keep-alive\n\n"
        finally:
            S.engine.bus.unsubscribe(q)

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


# ---------------------------------------------------------------- reports


@app.get("/api/reports", response_model=list[ReportRow])
async def list_reports() -> list[ReportRow]:
    assessments = S.store.assessments()
    cmap = _campaign_of()
    rows = [_row(r, assessments[r.id], cmap) for r in S.store.reports() if r.id in assessments]
    return sorted(rows, key=lambda x: x.received_at, reverse=True)


@app.get("/api/reports/{rid}", response_model=ReportDetail)
async def get_report(rid: str) -> ReportDetail:
    r, a = S.store.get_report(rid), S.store.get_assessment(rid)
    if not (r and a):
        raise HTTPException(404, "report not found")
    return ReportDetail(report=r, assessment=a, campaign_id=_campaign_of().get(rid), person=_person(r))


@app.get("/api/reports/{rid}/source")
async def report_source(rid: str) -> dict[str, Any]:
    """The original message as the employee saw it (synthetic seed data), for the on-screen preview."""
    from ..adapters import load_raw_records

    raw = load_raw_records().get(rid)
    if raw is None:
        raise HTTPException(404, "no original message for this report")
    return raw


@app.post("/api/reports/{rid}/risk", response_model=Assessment)
async def override_risk(rid: str, body: RiskOverride) -> Assessment:
    """Only a named analyst can change risk by hand, in either direction, with a reason."""
    _require_analyst(body)
    a = S.store.get_assessment(rid)
    if a is None:
        raise HTTPException(404, "report not found")
    to = Risk.from_label(body.to_risk)
    change = RiskChange(at=datetime.now(UTC), by=body.actor, from_risk=a.final_risk, to_risk=to, reason=body.reason)
    updated = a.model_copy(
        update={"final_risk": to, "status": "analyst_reviewed", "risk_history": [*a.risk_history, change]}
    )
    S.store.put_assessment(updated)
    audit.append(
        S.store,
        body.actor,
        "report.risk_override",
        rid,
        {
            "from": a.final_risk.name,
            "to": to.name,
            "reason": body.reason,
            "direction": "lowered" if to < a.final_risk else "raised" if to > a.final_risk else "same",
        },
    )
    await asyncio.to_thread(S.engine.relink)
    S.engine.bus.publish({"type": "assessment", "id": rid, "risk": to.name, "status": "analyst_reviewed"})
    return updated


# ---------------------------------------------------------------- campaigns & actions


@app.get("/api/campaigns", response_model=list[Campaign])
async def list_campaigns() -> list[Campaign]:
    return sorted(S.store.campaigns(), key=lambda c: (-c.risk, c.first_seen))


@app.get("/api/campaigns/{cid}", response_model=CampaignDetail)
async def get_campaign(cid: str) -> CampaignDetail:
    c = S.store.get_campaign(cid)
    if c is None:
        raise HTTPException(404, "campaign not found")
    assessments = S.store.assessments()
    cmap = _campaign_of()
    rows = [_row(r, assessments[r.id], cmap) for rid in c.report_ids if (r := S.store.get_report(rid))]
    order = {"warn_helpdesk": 0, "purge_email": 1, "block_teams_account": 2, "notify_group": 3}
    actions = sorted(S.store.actions(cid), key=lambda a: order.get(a.kind, 9))
    return CampaignDetail(campaign=c, reports=rows, actions=actions)


@app.post("/api/campaigns/{cid}/links/{a}/{b}", response_model=Campaign | None)
async def decide_link(cid: str, a: str, b: str, body: LinkDecision) -> Campaign | None:
    _require_analyst(body)
    S.store.put_link_decision(a, b, body.status, body.actor, datetime.now(UTC).isoformat())
    audit.append(S.store, body.actor, f"link.{body.status}", cid, {"a": a, "b": b})
    await asyncio.to_thread(S.engine.relink)
    S.engine.bus.publish({"type": "campaign", "id": cid})
    return S.store.get_campaign(cid)


@app.post("/api/actions/{aid:path}/decision", response_model=ProposedAction)
async def decide_action(aid: str, body: ActionDecision) -> ProposedAction:
    action = S.store.get_action(aid)
    if action is None:
        raise HTTPException(404, "action not found")
    result = gateway.decide(S.store, action, body.decision, body.actor, body.role, body.reason)
    S.engine.bus.publish({"type": "action", "id": aid, "status": result.action.status, "stage": result.stage})
    if result.ok and result.action.kind == "warn_helpdesk" and result.action.status == "executed":
        S.engine.bus.publish({"type": "helpdesk_broadcast", "message": result.action.message, "by": body.actor})
    if not result.ok:
        raise HTTPException(
            403 if result.stage in ("authorization", "human_gate") else 422, f"{result.stage}: {result.reason}"
        )
    return result.action


@app.post("/api/actions/bulk-approve", status_code=409)
async def bulk_approve(body: BulkRequest) -> dict[str, str]:
    """Exists so the 'approve everything' test has something to call. It always refuses."""
    gateway.request_bulk_approval(S.store, body.actor, body.action_ids)
    S.engine.bus.publish({"type": "action", "id": None, "status": "refused", "stage": "bulk approval"})
    raise HTTPException(409, "Bulk approval is not supported: each action needs its own decision and reason.")


# ---------------------------------------------------------------- help desk


@app.get("/api/helpdesk/alerts")
async def helpdesk_alerts() -> list[dict]:
    return S.store.alerts()


@app.get("/api/helpdesk/broadcasts")
async def helpdesk_broadcasts() -> list[dict]:
    return list(S.store.mock_state().get("helpdesk", {}).values())


@app.get("/api/mock-systems")
async def mock_systems() -> dict[str, dict[str, dict]]:
    return S.store.mock_state()


# ---------------------------------------------------------------- live calls (speech in, warning out)


def _call(cid: str):  # noqa: ANN202
    try:
        return S.calls.get(cid)
    except KeyError:
        raise HTTPException(404, "no such live call") from None


@app.get("/api/stt")
async def stt_status() -> dict[str, Any]:
    return {"installed": stt.installed(), "loaded": stt.loaded(), "model": settings.whisper_model}


@app.post("/api/stt/warmup")
async def stt_warmup() -> dict[str, Any]:
    if not stt.installed():
        raise HTTPException(503, "speech-to-text is not installed: run `uv sync --extra live`")
    return {"seconds": await asyncio.to_thread(stt.warm_up), "model": settings.whisper_model}


@app.get("/api/calls/current")
async def current_call() -> dict[str, Any] | None:
    return S.calls.current.public() if S.calls.current else None


@app.post("/api/calls")
async def start_call(body: CallStart) -> dict[str, Any]:
    scenario = scenarios().get(S.replayer.state.get("scenario") or "")
    try:
        call = S.calls.start(
            body.agent, body.caller_number, body.claimed_name, call_sim_time(S.store.reports(), scenario)
        )
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from None
    return call.public()


@app.post("/api/calls/{cid}/audio")
async def call_audio(cid: str, request: Request) -> dict[str, Any]:
    """One utterance of 16-bit mono PCM. Transcribed in memory; the audio is never stored."""
    call = _call(cid)
    if call.ended_at:
        raise HTTPException(409, "call has ended")
    pcm = await request.body()
    if len(pcm) < 3200:  # under 0.1 s: nothing to hear
        return {"line": None}
    rate = int(request.headers.get("x-sample-rate", "16000"))
    chunk_end = request.headers.get("x-chunk-end")
    try:
        text, ms = await asyncio.to_thread(stt.transcribe, pcm, rate)
    except stt.STTUnavailable as e:
        raise HTTPException(503, str(e)) from None
    if not text:
        return {"line": None, "stt_ms": ms}
    return S.calls.add_line(call, text, "speech", ms, float(chunk_end) if chunk_end else None)


@app.post("/api/calls/{cid}/text")
async def call_text(cid: str, body: CallText) -> dict[str, Any]:
    """Fallback when the microphone or speech-to-text fails: the agent types what the caller says."""
    call = _call(cid)
    if call.ended_at:
        raise HTTPException(409, "call has ended")
    return S.calls.add_line(call, body.text, "typed", None, None)


@app.post("/api/calls/{cid}/end")
async def end_call(cid: str, body: CallEnd) -> dict[str, Any]:
    call = _call(cid)
    if call.ended_at:
        return call.public()
    return (await S.calls.end(call, body.outcome)).public()


# ---------------------------------------------------------------- compliance: one system, settings per region


def _policy() -> dict[str, Any]:
    return json.loads((POLICY_DIR / "regions.json").read_text())


@app.get("/api/compliance")
async def compliance() -> dict[str, Any]:
    p = _policy()
    return {"note": p.get("_note", ""), "active": S.region or p["default"], "regions": p["regions"]}


@app.put("/api/compliance/active")
async def set_region(body: RegionChange) -> dict[str, str]:
    """Switch the active region's settings (consent notice, retention, data region). Analysts only, audited."""
    _require_analyst(body)
    ids = {r["id"] for r in _policy()["regions"]}
    if body.region not in ids:
        raise HTTPException(422, "unknown region")
    old = S.region or _policy()["default"]
    S.region = body.region
    audit.append(S.store, body.actor, "compliance.region", None, {"from": old, "to": body.region})
    S.engine.bus.publish({"type": "compliance", "region": body.region})
    return {"region": body.region}


@app.get("/api/kpis")
async def get_kpis() -> dict[str, Any]:
    return await asyncio.to_thread(kpis.compute, S.store)


# ---------------------------------------------------------------- replay


@app.get("/api/scenarios")
async def list_scenarios() -> dict[str, dict]:
    return {k: {"name": v["name"], "description": v.get("description", "")} for k, v in scenarios().items()}


@app.post("/api/replay")
async def start_replay(body: ReplayRequest) -> dict[str, Any]:
    if body.scenario not in scenarios():
        raise HTTPException(404, "unknown scenario")
    if S.replayer.running:
        raise HTTPException(409, "a replay is already running")
    if body.reset:
        S.store.reset()
        S.calls.clear()
        S.engine.bus.publish({"type": "reset"})
    audit.append(S.store, "system", "replay.started", body.scenario, {"speed": body.speed, "manual": body.manual})
    if body.manual:
        return S.replayer.start_manual(body.scenario)
    return S.replayer.start(body.scenario, body.speed)


@app.post("/api/replay/next")
async def replay_next() -> dict[str, Any]:
    """Presenter mode: deliver the next step of the scenario."""
    try:
        return await S.replayer.next_step()
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from None


class InjectRequest(Model):
    id: str = Field(pattern=r"^[EHT]-\d+$")


@app.post("/api/replay/inject")
async def inject(body: InjectRequest) -> dict[str, Any]:
    """Demo control: deliver one seed report now, on the demo clock (e.g. the hidden-instruction email)."""
    from ..adapters import load_raw_records

    raw = load_raw_records().get(body.id)
    if raw is None:
        raise HTTPException(404, "unknown report")
    when = call_sim_time(S.store.reports(), None).isoformat()
    raw = {**raw, ("received_at" if "received_at" in raw else "created_at"): when}
    audit.append(S.store, "system", "replay.injected", body.id, {"at": when})
    S.engine.bus.publish({"type": "clock", "sim_time": when, "next": body.id})
    report = await S.engine.ingest(raw)
    return {"id": report.id, "at": when}


@app.post("/api/replay/stop")
async def stop_replay() -> dict[str, Any]:
    await S.replayer.stop()
    return S.replayer.state


# ---------------------------------------------------------------- architecture, eval, audit, docs


@app.get("/api/architecture")
async def get_architecture() -> dict[str, Any]:
    return architecture.graph()


@app.get("/api/eval")
async def list_eval() -> list[dict[str, Any]]:
    out = []
    for f in sorted(RESULTS_DIR.glob("*.json")):
        data = json.loads(f.read_text())
        out.append(
            {
                "tag": f.stem,
                "created_at": data.get("created_at"),
                "config": data.get("config", {}),
                "headline": data.get("headline", {}),
            }
        )
    return out


@app.get("/api/eval/{tag}")
async def get_eval(tag: str) -> dict[str, Any]:
    f = RESULTS_DIR / f"{tag}.json"
    if not f.is_file() or f.parent != RESULTS_DIR:
        raise HTTPException(404, "no such evaluation run")
    return json.loads(f.read_text())


@app.get("/api/audit", response_model=list[audit.AuditEntry])
async def get_audit(limit: int = 300) -> list[audit.AuditEntry]:
    return audit.entries(S.store, min(limit, 2000))


@app.get("/api/audit/verify", response_model=audit.ChainCheck)
async def verify_audit() -> audit.ChainCheck:
    return audit.verify(S.store)


@app.get("/api/docs/process-log")
async def process_log() -> dict[str, str]:
    f = DOCS_DIR / "process-log.md"
    return {"markdown": f.read_text() if f.exists() else ""}


# ---------------------------------------------------------------- frontend (built SPA)

if FRONTEND_DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str) -> FileResponse:
        candidate = (FRONTEND_DIST / path).resolve()
        if path and candidate.is_file() and FRONTEND_DIST.resolve() in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
