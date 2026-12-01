"""Tamper-evident audit log.

Every entry stores the hash of the previous entry, so changing or removing any past entry
breaks the chain from that point on. SQLite triggers also refuse UPDATE and DELETE.
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from typing import Any

from triage360.domain.models import Model

from .store import Store

GENESIS = "0" * 64


class AuditEntry(Model):
    seq: int
    ts: str
    actor: str
    event: str
    ref: str | None
    payload: dict[str, Any]
    prev_hash: str
    hash: str


def _digest(prev_hash: str, ts: str, actor: str, event: str, ref: str | None, payload_json: str) -> str:
    material = json.dumps([prev_hash, ts, actor, event, ref, payload_json], separators=(",", ":"))
    return hashlib.sha256(material.encode()).hexdigest()


def append(store: Store, actor: str, event: str, ref: str | None = None, payload: dict | None = None) -> str:
    payload_json = json.dumps(payload or {}, sort_keys=True, default=str)
    ts = datetime.now(UTC).isoformat()
    with store.tx() as db:
        row = db.execute("SELECT hash FROM audit ORDER BY seq DESC LIMIT 1").fetchone()
        prev = row["hash"] if row else GENESIS
        h = _digest(prev, ts, actor, event, ref, payload_json)
        db.execute(
            "INSERT INTO audit (ts, actor, event, ref, payload, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (ts, actor, event, ref, payload_json, prev, h),
        )
    return h


def entries(store: Store, limit: int = 500) -> list[AuditEntry]:
    rows = store.query("SELECT * FROM audit ORDER BY seq DESC LIMIT ?", (limit,))
    return [
        AuditEntry(
            seq=r["seq"],
            ts=r["ts"],
            actor=r["actor"],
            event=r["event"],
            ref=r["ref"],
            payload=json.loads(r["payload"]),
            prev_hash=r["prev_hash"],
            hash=r["hash"],
        )
        for r in rows
    ]


class ChainCheck(Model):
    ok: bool
    checked: int
    first_bad_seq: int | None = None
    reason: str | None = None


def verify(store: Store) -> ChainCheck:
    prev = GENESIS
    n = 0
    for r in store.query("SELECT * FROM audit ORDER BY seq"):
        n += 1
        if r["prev_hash"] != prev:
            return ChainCheck(ok=False, checked=n, first_bad_seq=r["seq"], reason="link to previous entry is broken")
        if _digest(prev, r["ts"], r["actor"], r["event"], r["ref"], r["payload"]) != r["hash"]:
            return ChainCheck(ok=False, checked=n, first_bad_seq=r["seq"], reason="entry content was changed")
        prev = r["hash"]
    return ChainCheck(ok=True, checked=n)
