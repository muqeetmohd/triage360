"""Live numbers for the Command Center: what the system did in this demo run.

Measured values come straight from the store and the audit log. Estimates (time saved) use
the assumptions below, are labelled as estimates in the UI, and are only as good as those
assumptions. The business case explains where each assumption comes from.
"""

from __future__ import annotations

from collections import Counter
from typing import Any

from . import audit
from .store import Store

ASSUMPTIONS: dict[str, dict[str, Any]] = {
    "analyst_minutes_per_report": {
        "value": 10,
        "label": "Analyst minutes to triage one reported message by hand",
        "basis": "assumption, to be replaced by Northwind's own ticket timings in the pilot",
    },
    "analyst_minutes_per_correlation": {
        "value": 20,
        "label": "Analyst minutes to spot and link a related report across tools by hand",
        "basis": "assumption",
    },
}


def _session_start(store: Store) -> int:
    """Audit sequence number where the current demo run began (last reset or replay start)."""
    rows = store.query(
        "SELECT MAX(seq) AS s FROM audit WHERE event IN ('demo.reset', 'replay.started')",
    )
    return int(rows[0]["s"] or 0) if rows else 0


def _minutes(a: Any, b: Any) -> float | None:
    if a is None or b is None:
        return None
    return round((b - a).total_seconds() / 60, 1)


def compute(store: Store) -> dict[str, Any]:
    reports = store.reports()
    assessments = store.assessments()
    campaigns = store.campaigns()
    by_id = {r.id: r for r in reports}

    statuses = Counter(a.status for a in assessments.values())
    channels = Counter(r.channel.value for r in reports)
    # an AI trick blocked: the message hides instructions for the AI (R17) AND the raise-only policy
    # stopped the model from lowering the risk. The policy also steps in when the model simply rates
    # a real attack a little lower; that is not a trick and is not counted here.
    injection_blocked = [
        rid
        for rid, a in assessments.items()
        if any(h.rule_id == "R17" for h in a.rules.hits)
        and any(t.node == "policy" and t.status == "blocked" for t in a.trace)
    ]

    camp_rows = []
    for c in campaigns:
        members = sorted((by_id[m] for m in c.report_ids if m in by_id), key=lambda r: r.received_at)
        camp_rows.append(
            {
                "id": c.id,
                "name": c.name,
                "risk": c.risk.name,
                "reports": len(c.report_ids),
                "channels": [ch.value for ch in c.channels],
                # how long after the first report the second one joined: the campaign became visible
                "minutes_to_campaign": _minutes(members[0].received_at, members[1].received_at)
                if len(members) > 1
                else None,
                "minutes_to_cross_channel": _minutes(c.first_seen, c.linked_at),
            }
        )

    start = _session_start(store)
    events = [e for e in audit.entries(store, 5000) if e.seq > start]
    ev = Counter(e.event for e in events)
    calls = [e.payload for e in events if e.event == "call.ended"]
    started = sum(1 for e in events if e.event == "call.started")
    alerts = store.alerts()
    live_alerts = [a for a in alerts if a.get("call_id")]
    latest_live = max(live_alerts, key=lambda a: a.get("seconds_into_call") or 0, default=None)

    refused = ev["action.denied.authorization"] + ev["action.denied.human_gate"] + ev["action.denied.bulk"]
    refused += sum(n for k, n in ev.items() if k.startswith("action.blocked."))

    linked_reports = sum(len(c.report_ids) for c in campaigns)
    minutes_saved = (
        statuses["auto_triaged"] * ASSUMPTIONS["analyst_minutes_per_report"]["value"]
        + max(0, linked_reports - len(campaigns)) * ASSUMPTIONS["analyst_minutes_per_correlation"]["value"]
    )
    chain = audit.verify(store)

    return {
        "reports": {"total": len(reports), "by_channel": dict(channels), "by_status": dict(statuses)},
        "campaigns": {
            "total": len(campaigns),
            "critical": sum(1 for c in campaigns if c.risk.name == "critical"),
            "cross_channel": sum(1 for c in campaigns if len(c.channels) >= 2),
            "rows": camp_rows,
        },
        "helpdesk": {
            "alerts": len(alerts),
            "live_calls": started,  # includes a call still in progress
            "live_calls_warned": len({a["call_id"] for a in live_alerts}),
            "live_calls_refused": sum(1 for c in calls if c.get("outcome") == "refused"),
            "latest_live_alert": {
                k: latest_live.get(k) for k in ("call_id", "stt_ms", "check_ms", "seconds_into_call", "matched_on")
            }
            if latest_live
            else None,
        },
        "humans": {
            "actions_approved": ev["action.approved"],
            "actions_rejected": ev["action.rejected"],
            "unsafe_requests_refused": refused,
            "risk_overrides": ev["report.risk_override"],
            "links_confirmed": ev["link.confirmed"],
            "links_rejected": ev["link.rejected"],
        },
        "safety": {"injection_blocked": injection_blocked},
        "audit": {"ok": chain.ok, "entries": chain.checked},
        "estimates": {
            "analyst_minutes_saved": minutes_saved,
            "assumptions": ASSUMPTIONS,
        },
    }
