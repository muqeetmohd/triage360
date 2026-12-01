"""Reported-phishing mailbox -> Report."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from ..domain.models import Channel, Indicators, Report
from ..org import load_org
from ..pipeline.redact import redact
from .common import domain_of, extract_domains, extract_urls, suspicious_phones


def to_report(raw: dict[str, Any]) -> Report:
    org = load_org()
    body: str = raw["body"]
    attachments: list[str] = raw.get("attachments", [])
    sender = raw["from_address"].lower()
    sender_domain = domain_of(sender)

    indicators = Indicators(
        sender_address=sender,
        sender_domain=sender_domain,
        display_name=raw.get("from_name"),
        external_sender=not org.is_internal(sender_domain),
        domains=extract_domains(body, sender_domain),
        urls=extract_urls(body),
        phone_numbers=suspicious_phones(body),
        attachments=attachments,
        auth={k: str(v).lower() for k, v in raw.get("headers", {}).items()},
    )

    text = body + (f"\n\nAttachments: {', '.join(attachments)}" if attachments else "")
    text, kinds = redact(text)
    reporter = raw.get("reported_by")
    return Report(
        id=raw["id"],
        channel=Channel.email,
        received_at=datetime.fromisoformat(raw["received_at"]),
        reported_by=reporter,
        subject=raw.get("subject"),
        text=text,
        target_employee=reporter,
        target_department=org.dept_of(reporter),
        indicators=indicators,
        redactions=kinds,
    )
