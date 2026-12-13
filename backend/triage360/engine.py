"""The running system: ingest reports, run both triage paths, keep campaigns current, push events.

ingest (real-time, ms):   adapter -> redact -> rules -> store -> help-desk live check -> relink -> event
worker (near-real-time):  model -> schema -> grounding -> raise-only policy -> store -> relink -> event
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import threading
from datetime import UTC, datetime
from typing import Any

from . import audit
from .adapters import to_report
from .domain.models import Assessment, Campaign, Channel, Report
from .pipeline import linker, responder
from .pipeline.assess import enrich, fast_assess
from .pipeline.llm import get_provider
from .store import Store

log = logging.getLogger("triage360")


class EventBus:
    """In-process publish/subscribe feeding the browser over Server-Sent Events."""

    def __init__(self) -> None:
        self._subs: set[asyncio.Queue[dict[str, Any]]] = set()
        self._loop: asyncio.AbstractEventLoop | None = None

    def bind(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=500)
        self._subs.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._subs.discard(q)

    def publish(self, event: dict[str, Any]) -> None:
        event = {"at": datetime.now(UTC).isoformat(), **event}
        if self._loop is None:
            return
        for q in list(self._subs):
            self._loop.call_soon_threadsafe(_put_nowait, q, event)


def _put_nowait(q: asyncio.Queue[dict[str, Any]], event: dict[str, Any]) -> None:
    with contextlib.suppress(asyncio.QueueFull):
        q.put_nowait(event)


def helpdesk_check(
    report: Report, fast: Assessment, campaigns: list[Campaign], reports: dict[str, Report]
) -> dict | None:
    """Real-time check on a new help-desk ticket against active campaigns. Rules and indicators only."""
    if report.channel != Channel.helpdesk:
        return None
    if report.indicators.caller_verified:
        # a verified employee reporting a call is evidence for the linker, not a live caller to warn about
        return None
    # every unverified call trips R07, so on its own that proves nothing: the caller must also *ask*
    # for something risky (a code, an MFA move, skipping a check). That is the moment to warn.
    triggers = [h for h in fast.rules.hits if h.rule_id in ("R05", "R06", "R14")]
    risky_call = bool(triggers)
    for c in campaigns:
        if c.status != "active":
            continue
        campaign_phones = {p for rid in c.report_ids if rid in reports for p in reports[rid].indicators.phone_numbers}
        shared = sorted(set(report.indicators.phone_numbers) & campaign_phones)
        same_group = bool(c.target_group and report.target_department == c.target_group)
        if shared or (same_group and risky_call):
            matched = (
                f"caller number {shared[0]}"
                if shared
                else f"{c.target_group} staff + "
                + ", ".join(h.name.lower() for h in fast.rules.hits if h.rule_id in ("R05", "R06", "R07", "R14"))
            )
            who = report.target_employee or "this employee"
            return {
                "id": f"ALERT-{report.id}",
                "report_id": report.id,
                "campaign_id": c.id,
                "campaign_name": c.name,
                "matched_on": matched,
                "severity": "critical" if shared or fast.final_risk.value >= 3 else "high",
                "guidance": (
                    f"Matches active campaign '{c.name}'. Do not reset MFA or passwords on this call. "
                    f"Verify by calling back the number on file for {who}, and escalate to the SOC."
                ),
                "ts": report.received_at.isoformat(),
                "evidence": [h.evidence for h in triggers],
            }
    return None


class Engine:
    def __init__(self, store: Store, bus: EventBus | None = None) -> None:
        self.store = store
        self.bus = bus or EventBus()
        self.provider_name: str | None = None  # None = use settings
        self._queue: asyncio.Queue[str] | None = None
        self._worker: asyncio.Task | None = None
        self.pending: set[str] = set()
        self._relink_lock = threading.Lock()  # ingest and the model worker both relink, from different threads

    # ------------------------------------------------------------ lifecycle

    async def start(self) -> None:
        self.bus.bind(asyncio.get_running_loop())
        self._queue = asyncio.Queue()
        self._worker = asyncio.create_task(self._run_worker())
        # anything left half-done by a previous run gets enriched again
        for rid, a in self.store.assessments().items():
            if a.status == "pending_model":
                await self._enqueue(rid)

    async def stop(self) -> None:
        if self._worker:
            self._worker.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._worker

    # ------------------------------------------------------------ ingest (real-time path)

    async def ingest(self, raw: dict[str, Any], live_checked: bool = False) -> Report:
        """Real-time path. `live_checked`: a live call already ran the help-desk check line by line."""
        report = to_report(raw)
        fast = fast_assess(report)
        self.store.put_report(report)
        self.store.put_assessment(fast)
        audit.append(
            self.store,
            "system",
            "report.received",
            report.id,
            {"channel": report.channel.value, "risk": fast.final_risk.name, "rules": fast.rules.score},
        )
        self.bus.publish(
            {
                "type": "report",
                "id": report.id,
                "channel": report.channel.value,
                "risk": fast.final_risk.name,
                "status": fast.status,
            }
        )

        reports = {r.id: r for r in self.store.reports()}
        alert = None if live_checked else helpdesk_check(report, fast, self.store.campaigns(), reports)
        if alert:
            self.store.put_alert(alert["id"], alert["ts"], alert)
            audit.append(self.store, "system", "helpdesk.alert", report.id, alert)
            self.bus.publish({"type": "helpdesk_alert", **alert})

        await asyncio.to_thread(self.relink)
        await self._enqueue(report.id)
        return report

    async def _enqueue(self, rid: str) -> None:
        if self._queue is not None and rid not in self.pending:
            self.pending.add(rid)
            await self._queue.put(rid)

    # ------------------------------------------------------------ worker (near-real-time path)

    async def _run_worker(self) -> None:
        assert self._queue is not None
        while True:
            rid = await self._queue.get()
            try:
                await asyncio.to_thread(self.enrich_one, rid)
            except Exception:  # keep the worker alive; the report stays in the manual queue
                log.exception("enrichment failed for %s", rid)
            finally:
                self.pending.discard(rid)
                self._queue.task_done()

    def enrich_one(self, rid: str) -> None:
        report, fast = self.store.get_report(rid), self.store.get_assessment(rid)
        if report is None or fast is None:
            return
        self.bus.publish({"type": "model_started", "id": rid})
        a = enrich(report, fast, get_provider(self.provider_name))
        if self.store.get_report(rid) is None:  # demo was reset while the model was thinking
            return
        self.store.put_assessment(a)
        audit.append(
            self.store,
            a.model or "rules-only",
            "report.assessed",
            rid,
            {
                "risk": a.final_risk.name,
                "status": a.status,
                "llm": a.llm_status,
                "intent": a.llm.intent if a.llm else None,
                "dropped_quotes": len(a.dropped_flags),
            },
        )
        self.bus.publish(
            {"type": "assessment", "id": rid, "risk": a.final_risk.name, "status": a.status, "llm_status": a.llm_status}
        )
        self.relink()

    async def drain(self) -> None:
        """Wait until every queued report has been through the model (used by tests and eval)."""
        if self._queue is not None:
            await self._queue.join()

    # ------------------------------------------------------------ campaigns

    def relink(self) -> list[Campaign]:
        with self._relink_lock:
            return self._relink()

    def _relink(self) -> list[Campaign]:
        reports = self.store.reports()
        assessments = self.store.assessments()
        links = linker.find_links(reports, assessments, self.store.link_decisions())
        new = linker.build_campaigns(reports, assessments, links)
        old = {c.id: c for c in self.store.campaigns()}
        by_id = {r.id: r for r in reports}
        for c in new:
            prev = old.get(c.id)
            if prev:
                c.status = prev.status  # analyst-set status survives relinking
            if prev is None:
                audit.append(
                    self.store,
                    "linker",
                    "campaign.created",
                    c.id,
                    {"reports": c.report_ids, "risk": c.risk.name, "channels": [x.value for x in c.channels]},
                )
                self.bus.publish({"type": "campaign", "id": c.id, "name": c.name, "risk": c.risk.name, "new": True})
            elif prev.risk != c.risk or prev.report_ids != c.report_ids:
                if c.risk > prev.risk:
                    audit.append(
                        self.store,
                        "linker",
                        "campaign.raised",
                        c.id,
                        {"from": prev.risk.name, "to": c.risk.name, "reason": c.risk_reason},
                    )
                self.bus.publish({"type": "campaign", "id": c.id, "name": c.name, "risk": c.risk.name, "new": False})
        self.store.replace_campaigns(new)
        existing = {a.id: a for a in self.store.actions()}
        for c in new:
            for a in responder.draft_actions(c, by_id, assessments):
                if a.id not in existing:
                    self.store.put_action(a)
                elif existing[a.id].status == "proposed" and existing[a.id].message != a.message:
                    self.store.put_action(a)  # refresh wording until someone decides
        return new
