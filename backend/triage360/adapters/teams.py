"""Reported Teams message -> Report."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from ..domain.models import Channel, Indicators, Report
from ..org import load_org
from ..pipeline.redact import redact
from .common import domain_of, extract_domains, extract_urls, suspicious_phones


def to_report(raw: dict[str, Any]) -> Report:
    org = load_org()
    message: str = raw["message"]
    upn = raw["sender_upn"].lower()
    sender_domain = domain_of(upn)
    external = raw.get("sender_tenant") == "external" or not org.is_internal(sender_domain)

    indicators = Indicators(
        sender_address=upn,
        sender_domain=sender_domain,
        display_name=raw.get("sender_display"),
        external_sender=external,
        domains=extract_domains(message, sender_domain),
        urls=extract_urls(message),
        phone_numbers=suspicious_phones(message),
        accounts=[upn] if external else [],
    )
    text, kinds = redact(message)
    recipient = raw.get("recipient")
    return Report(
        id=raw["id"],
        channel=Channel.teams,
        received_at=datetime.fromisoformat(raw["received_at"]),
        reported_by=raw.get("reported_by"),
        subject=f"Teams message from {raw.get('sender_display')}",
        text=text,
        target_employee=recipient,
        target_department=org.dept_of(recipient),
        indicators=indicators,
        redactions=kinds,
    )
