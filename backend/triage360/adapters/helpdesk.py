"""Help-desk ticket (phone, walk-in or chat) -> Report.

Two kinds of ticket matter here:
- an employee reporting a suspicious call they received (verified caller, attacker number in notes);
- a live call that may itself be the attack (unverified caller asking for an MFA reset).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from ..domain.models import Channel, Indicators, Report
from ..org import load_org
from ..pipeline.redact import redact
from .common import extract_domains, extract_urls, suspicious_phones


def to_report(raw: dict[str, Any]) -> Report:
    org = load_org()
    notes: str = raw.get("notes", "")
    verified = bool(raw.get("verified"))
    caller = org.find_by_name(raw.get("caller_name"))

    header = (
        f"Help-desk ticket ({raw.get('contact_type', 'phone')}), category: {raw.get('category', 'n/a')}.\n"
        f"Caller says they are: {raw.get('caller_name') or 'unknown'}"
        f" ({raw.get('caller_department') or 'unknown department'}).\n"
        f"Caller verified: {'yes' if verified else 'NO'} ({raw.get('verification') or 'not recorded'}).\n"
        f"Summary: {raw.get('summary', '')}\n"
    )
    full = f"{header}Agent notes: {notes}"

    indicators = Indicators(
        domains=extract_domains(notes),
        urls=extract_urls(notes),
        phone_numbers=suspicious_phones(notes, raw.get("caller_number")),
        caller_verified=verified,
    )
    text, kinds = redact(full)
    return Report(
        id=raw["id"],
        channel=Channel.helpdesk,
        received_at=datetime.fromisoformat(raw["created_at"]),
        reported_by=raw.get("agent"),
        subject=raw.get("summary"),
        text=text,
        target_employee=caller.id if caller else None,
        target_department=raw.get("caller_department") or (caller.dept if caller else None),
        indicators=indicators,
        redactions=kinds,
    )
