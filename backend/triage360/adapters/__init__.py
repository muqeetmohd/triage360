"""Channel adapters: each turns one raw channel record into the common `Report` format.

Indicators are extracted from the raw text first; the text is then redacted, so masking
never hides an attacker's indicator from the linker.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from typing import Any

from ..config import SEED_DIR
from ..domain.models import Channel, Report
from . import email, helpdesk, teams

ADAPTERS: dict[Channel, Callable[[dict[str, Any]], Report]] = {
    Channel.email: email.to_report,
    Channel.helpdesk: helpdesk.to_report,
    Channel.teams: teams.to_report,
}

_SEED_FILES = {Channel.email: "emails.json", Channel.helpdesk: "tickets.json", Channel.teams: "teams.json"}


def channel_of(record_id: str) -> Channel:
    prefix = record_id.split("-")[0]
    return {"E": Channel.email, "H": Channel.helpdesk, "T": Channel.teams}[prefix]


def to_report(raw: dict[str, Any], channel: Channel | None = None) -> Report:
    return ADAPTERS[channel or channel_of(raw["id"])](raw)


def load_raw_records() -> dict[str, dict[str, Any]]:
    """All seed records by id, across the three channels."""
    out: dict[str, dict[str, Any]] = {}
    for fname in _SEED_FILES.values():
        for rec in json.loads((SEED_DIR / fname).read_text()):
            out[rec["id"]] = rec
    return out


def sort_key(record_id: str) -> tuple[str, int]:
    m = re.match(r"([A-Z])-(\d+)", record_id)
    return (m.group(1), int(m.group(2))) if m else (record_id, 0)
