"""Live help-desk calls: transcript in, warning out, while the caller is still on the line.

Every new transcript line re-runs the same deterministic rules and the same help-desk check
that typed tickets use. The real-time path never waits for the language model (ADR-005).
When the call ends, the transcript becomes an ordinary help-desk ticket and goes through the
full pipeline: model reading, campaign linking and the audit log.

Privacy: audio is never stored (see stt.py). The transcript lives in memory during the call;
afterwards only the redacted ticket text is kept, like any other ticket.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from .. import audit
from ..adapters.helpdesk import to_report
from ..engine import Engine, helpdesk_check
from ..org import Employee, load_org
from ..pipeline.assess import fast_assess

DEFAULT_CALLER_NUMBER = "+16175550199"  # fictional (555) number shown as caller ID


@dataclass
class Line:
    seq: int
    text: str
    source: str  # "speech" or "typed"
    at: str
    stt_ms: float | None = None


@dataclass
class Call:
    id: str
    agent: str
    caller_number: str
    sim_time: datetime
    started_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    claimed: Employee | None = None
    lines: list[Line] = field(default_factory=list)
    hits: list[dict[str, Any]] = field(default_factory=list)
    risk: str = "low"
    alert: dict[str, Any] | None = None
    outcome: str | None = None
    ended_at: datetime | None = None

    @property
    def transcript(self) -> str:
        return " ".join(line.text for line in self.lines)

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "agent": self.agent,
            "caller_number": self.caller_number,
            "claimed": {"id": self.claimed.id, "name": self.claimed.name, "dept": self.claimed.dept}
            if self.claimed
            else None,
            "sim_time": self.sim_time.isoformat(),
            "started_at": self.started_at.isoformat(),
            "lines": [line.__dict__ for line in self.lines],
            "hits": self.hits,
            "risk": self.risk,
            "alert": self.alert,
            "outcome": self.outcome,
            "ended_at": self.ended_at.isoformat() if self.ended_at else None,
        }


def find_claimed(text: str) -> Employee | None:
    """Who the caller says they are: a full name first, then a first name if only one employee has it."""
    org = load_org()
    low = text.lower()
    for e in org.employees.values():
        if e.name.lower() in low:
            return e
    firsts: dict[str, list[Employee]] = {}
    for e in org.employees.values():
        firsts.setdefault(e.name.split()[0].lower(), []).append(e)
    for first, people in firsts.items():
        if len(people) == 1 and re.search(rf"\b{re.escape(first)}\b", low):
            return people[0]
    return None


class CallDesk:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine
        self.current: Call | None = None
        self._n = 0

    # ------------------------------------------------------------ lifecycle

    def start(self, agent: str, caller_number: str | None, claimed_name: str | None, sim_time: datetime) -> Call:
        if self.current and not self.current.ended_at:
            raise RuntimeError("a call is already in progress")
        # "H-" routes the finished call to the help-desk adapter like any ticket
        taken = {r.id for r in self.engine.store.reports()}
        self._n += 1
        while f"H-LIVE-{self._n}" in taken:
            self._n += 1
        call = Call(
            id=f"H-LIVE-{self._n}",
            agent=agent,
            caller_number=caller_number or DEFAULT_CALLER_NUMBER,
            sim_time=sim_time,
            claimed=load_org().find_by_name(claimed_name) if claimed_name else None,
        )
        self.current = call
        audit.append(self.engine.store, agent, "call.started", call.id, {"caller_number": call.caller_number})
        self.engine.bus.publish({"type": "call", "event": "started", "call": call.public()})
        return call

    def get(self, call_id: str) -> Call:
        if not self.current or self.current.id != call_id:
            raise KeyError(call_id)
        return self.current

    def clear(self) -> None:
        self.current = None

    # ------------------------------------------------------------ transcript -> rules -> warning

    def raw_ticket(self, call: Call) -> dict[str, Any]:
        c = call.claimed
        return {
            "id": call.id,
            "created_at": call.sim_time.isoformat(),
            "agent": call.agent,
            "contact_type": "phone",
            "caller_name": c.name if c else None,
            "caller_department": c.dept if c else None,
            "caller_number": call.caller_number,
            "verified": False,
            "verification": "not verified (live call)",
            "category": "live call",
            "summary": f"Live call{f' from someone saying they are {c.name}' if c else ''}",
            "notes": call.transcript,
        }

    def add_line(
        self, call: Call, text: str, source: str, stt_ms: float | None, client_chunk_end: float | None
    ) -> dict:
        received = time.perf_counter()
        line = Line(
            seq=len(call.lines) + 1, text=text.strip(), source=source, at=datetime.now(UTC).isoformat(), stt_ms=stt_ms
        )
        call.lines.append(line)
        if call.claimed is None:
            call.claimed = find_claimed(call.transcript)

        report = to_report(self.raw_ticket(call))
        fast = fast_assess(report)
        call.hits = [h.model_dump() for h in fast.rules.hits]
        call.risk = fast.final_risk.name

        new_alert = None
        if call.alert is None:
            reports = {r.id: r for r in self.engine.store.reports()}
            alert = helpdesk_check(report, fast, self.engine.store.campaigns(), reports)
            if alert:
                check_ms = round((time.perf_counter() - received) * 1000, 1)
                alert.update(
                    {
                        "call_id": call.id,
                        "line_seq": line.seq,
                        "stt_ms": stt_ms,
                        "check_ms": check_ms,
                        "client_chunk_end": client_chunk_end,
                        "seconds_into_call": round((datetime.now(UTC) - call.started_at).total_seconds(), 1),
                    }
                )
                call.alert = new_alert = alert
                self.engine.store.put_alert(alert["id"], alert["ts"], alert)
                audit.append(
                    self.engine.store,
                    "system",
                    "helpdesk.alert",
                    call.id,
                    {k: alert[k] for k in ("campaign_id", "matched_on", "severity", "stt_ms", "check_ms")},
                )

        self.engine.bus.publish(
            {
                "type": "call",
                "event": "line",
                "call_id": call.id,
                "line": line.__dict__,
                "hits": call.hits,
                "risk": call.risk,
                "claimed": call.public()["claimed"],
            }
        )
        if new_alert:
            self.engine.bus.publish({"type": "helpdesk_alert", **new_alert})
        return {"line": line.__dict__, "hits": call.hits, "risk": call.risk, "alert": new_alert}

    async def end(self, call: Call, outcome: str) -> Call:
        call.outcome = outcome
        call.ended_at = datetime.now(UTC)
        seconds = round((call.ended_at - call.started_at).total_seconds(), 1)
        audit.append(
            self.engine.store,
            call.agent,
            "call.ended",
            call.id,
            {"outcome": outcome, "warned": call.alert is not None, "seconds": seconds, "lines": len(call.lines)},
        )
        self.engine.bus.publish({"type": "call", "event": "ended", "call": call.public()})
        if call.lines:
            # the transcript becomes a normal ticket; the live check already ran, so don't alert twice
            await self.engine.ingest(self.raw_ticket(call), live_checked=True)
        return call


def call_sim_time(store_reports: list, scenario: dict[str, Any] | None) -> datetime:
    """Where a call sits on the demo clock.

    The scenario plans one time per call (the normal call, then the attack at 9:41). Beyond the
    plan, or with no plan, a call lands just after the latest report, so two calls never overlap.
    """
    latest = max((r.received_at for r in store_reports), default=None)
    planned = [datetime.fromisoformat(t) for t in (scenario or {}).get("live_call_times", [])]
    done = sum(1 for r in store_reports if r.id.startswith("H-LIVE-"))
    if done < len(planned) and (latest is None or planned[done] > latest):
        return planned[done]
    if latest is not None:
        return latest + timedelta(minutes=1)
    return datetime.now(UTC).astimezone()
