"""SQLite persistence. Small on purpose: each record is stored as validated JSON.

The audit log is the one table that is append-only and hash-chained (see audit.py).
"""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import TypeVar

from pydantic import BaseModel

from .domain.models import Assessment, Campaign, ProposedAction, Report

M = TypeVar("M", bound=BaseModel)

SCHEMA = """
CREATE TABLE IF NOT EXISTS reports     (id TEXT PRIMARY KEY, received_at TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS assessments (report_id TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS campaigns   (id TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS actions     (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS link_decisions (a TEXT NOT NULL, b TEXT NOT NULL, status TEXT NOT NULL,
                                           actor TEXT NOT NULL, ts TEXT NOT NULL, PRIMARY KEY (a, b));
CREATE TABLE IF NOT EXISTS alerts      (id TEXT PRIMARY KEY, ts TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mock_state  (system TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL,
                                        PRIMARY KEY (system, key));
CREATE TABLE IF NOT EXISTS audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL, actor TEXT NOT NULL, event TEXT NOT NULL, ref TEXT,
  payload TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit
  BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit
  BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
"""


class Store:
    def __init__(self, path: Path | str = ":memory:") -> None:
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        self._db.executescript(SCHEMA)

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                yield self._db
                self._db.execute("COMMIT")
            except BaseException:
                self._db.execute("ROLLBACK")
                raise

    def query(self, sql: str, args: tuple = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self._db.execute(sql, args).fetchall()

    def reset(self) -> None:
        """Clear working data for a fresh demo. The audit log is kept: it is append-only."""
        with self.tx() as db:
            for t in ("reports", "assessments", "campaigns", "actions", "mock_state", "link_decisions", "alerts"):
                db.execute(f"DELETE FROM {t}")

    # ------------------------------------------------------------ reports & assessments

    def put_report(self, r: Report) -> None:
        with self.tx() as db:
            db.execute(
                "INSERT OR REPLACE INTO reports VALUES (?, ?, ?)",
                (r.id, r.received_at.isoformat(), r.model_dump_json()),
            )

    def get_report(self, rid: str) -> Report | None:
        rows = self.query("SELECT body FROM reports WHERE id = ?", (rid,))
        return Report.model_validate_json(rows[0]["body"]) if rows else None

    def reports(self) -> list[Report]:
        return [
            Report.model_validate_json(r["body"]) for r in self.query("SELECT body FROM reports ORDER BY received_at")
        ]

    def put_assessment(self, a: Assessment) -> None:
        with self.tx() as db:
            db.execute("INSERT OR REPLACE INTO assessments VALUES (?, ?)", (a.report_id, a.model_dump_json()))

    def get_assessment(self, rid: str) -> Assessment | None:
        rows = self.query("SELECT body FROM assessments WHERE report_id = ?", (rid,))
        return Assessment.model_validate_json(rows[0]["body"]) if rows else None

    def assessments(self) -> dict[str, Assessment]:
        rows = self.query("SELECT report_id, body FROM assessments")
        return {r["report_id"]: Assessment.model_validate_json(r["body"]) for r in rows}

    # ------------------------------------------------------------ campaigns & actions

    def replace_campaigns(self, campaigns: list[Campaign]) -> None:
        with self.tx() as db:
            db.execute("DELETE FROM campaigns")
            db.executemany("INSERT INTO campaigns VALUES (?, ?)", [(c.id, c.model_dump_json()) for c in campaigns])

    def campaigns(self) -> list[Campaign]:
        return [Campaign.model_validate_json(r["body"]) for r in self.query("SELECT body FROM campaigns")]

    def get_campaign(self, cid: str) -> Campaign | None:
        rows = self.query("SELECT body FROM campaigns WHERE id = ?", (cid,))
        return Campaign.model_validate_json(rows[0]["body"]) if rows else None

    def put_action(self, a: ProposedAction) -> None:
        with self.tx() as db:
            db.execute("INSERT OR REPLACE INTO actions VALUES (?, ?, ?)", (a.id, a.campaign_id, a.model_dump_json()))

    def get_action(self, aid: str) -> ProposedAction | None:
        rows = self.query("SELECT body FROM actions WHERE id = ?", (aid,))
        return ProposedAction.model_validate_json(rows[0]["body"]) if rows else None

    def actions(self, campaign_id: str | None = None) -> list[ProposedAction]:
        rows = (
            self.query("SELECT body FROM actions WHERE campaign_id = ?", (campaign_id,))
            if campaign_id
            else self.query("SELECT body FROM actions")
        )
        return [ProposedAction.model_validate_json(r["body"]) for r in rows]

    # ------------------------------------------------------------ analyst link decisions

    def put_link_decision(self, a: str, b: str, status: str, actor: str, ts: str) -> None:
        a, b = sorted((a, b))
        with self.tx() as db:
            db.execute("INSERT OR REPLACE INTO link_decisions VALUES (?, ?, ?, ?, ?)", (a, b, status, actor, ts))

    def link_decisions(self) -> dict[tuple[str, str], str]:
        return {(r["a"], r["b"]): r["status"] for r in self.query("SELECT a, b, status FROM link_decisions")}

    # ------------------------------------------------------------ help-desk alerts

    def put_alert(self, alert_id: str, ts: str, body: dict) -> None:
        with self.tx() as db:
            db.execute("INSERT OR REPLACE INTO alerts VALUES (?, ?, ?)", (alert_id, ts, json.dumps(body)))

    def alerts(self) -> list[dict]:
        return [json.loads(r["body"]) for r in self.query("SELECT body FROM alerts ORDER BY ts DESC")]

    # ------------------------------------------------------------ simulated systems

    def put_mock(self, system: str, key: str, value: dict) -> None:
        with self.tx() as db:
            db.execute("INSERT OR REPLACE INTO mock_state VALUES (?, ?, ?)", (system, key, json.dumps(value)))

    def mock_state(self) -> dict[str, dict[str, dict]]:
        out: dict[str, dict[str, dict]] = {}
        for r in self.query("SELECT system, key, body FROM mock_state ORDER BY system, key"):
            out.setdefault(r["system"], {})[r["key"]] = json.loads(r["body"])
        return out
