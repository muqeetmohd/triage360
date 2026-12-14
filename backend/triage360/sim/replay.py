"""Replay a scenario as if the reports were arriving live (Week 12: event-driven input).

The simulated clock follows each report's own timestamp. Gaps are compressed by `speed`
(simulated seconds per real second) and capped, so a morning plays in a minute or two.
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime
from typing import Any

from ..adapters import load_raw_records
from ..config import SEED_DIR
from ..engine import Engine

MAX_GAP_S = 12.0


def scenarios() -> dict[str, dict[str, Any]]:
    out = {}
    for f in sorted((SEED_DIR / "scenarios").glob("*.json")):
        out[f.stem] = json.loads(f.read_text())
    return out


def _timestamp(raw: dict[str, Any]) -> datetime:
    return datetime.fromisoformat(raw.get("received_at") or raw["created_at"])


def _retimed(sc: dict[str, Any], raw: dict[str, Any]) -> dict[str, Any]:
    """A scenario may move a report to another time of day (`retime`), e.g. to fit a later attack
    into the demo morning. Only this replay sees the new time; the seed data is unchanged."""
    when = (sc.get("retime") or {}).get(raw["id"])
    if not when:
        return raw
    return {**raw, ("received_at" if "received_at" in raw else "created_at"): when}


def events_for(name: str) -> list[dict[str, Any]]:
    sc = scenarios()[name]
    raws = load_raw_records()
    ids = list(raws) if sc["events"] == "all" else sc["events"]
    return sorted((_retimed(sc, raws[i]) for i in ids), key=_timestamp)


class Replayer:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine
        self.task: asyncio.Task | None = None
        self.state: dict[str, Any] = {"running": False}
        self._groups: list[list[dict[str, Any]]] = []

    @property
    def running(self) -> bool:
        return bool(self.task and not self.task.done())

    def start(self, name: str, speed: float = 60.0) -> dict[str, Any]:
        if self.running:
            raise RuntimeError("a replay is already running")
        events = events_for(name)
        self.state = {"running": True, "scenario": name, "total": len(events), "done": 0, "sim_time": None}
        self.task = asyncio.create_task(self._run(events, speed))
        return self.state

    # ------------------------------------------------------------ presenter mode: one step per key press

    def start_manual(self, name: str) -> dict[str, Any]:
        """The scenario's `steps` arrive one group at a time, when the presenter asks (`next_step`)."""
        if self.running:
            raise RuntimeError("a replay is already running")
        sc = scenarios()[name]
        raws = load_raw_records()
        groups = sc.get("steps") or [[raw["id"]] for raw in events_for(name)]
        self._groups = [[_retimed(sc, raws[i]) for i in g] for g in groups]
        self.state = {
            "running": False,
            "manual": True,
            "scenario": name,
            "step": 0,
            "steps": len(self._groups),
            "spotlight": sc.get("spotlight", []),
            "total": sum(len(g) for g in self._groups),
            "done": 0,
            "sim_time": None,
        }
        self.engine.bus.publish({"type": "replay", **self.state})
        return self.state

    async def next_step(self) -> dict[str, Any]:
        if not self.state.get("manual") or self.state["step"] >= self.state["steps"]:
            raise RuntimeError("no more steps")
        if self.state.get("busy"):
            raise RuntimeError("still delivering the last step")
        self.state["busy"] = True
        group = self._groups[self.state["step"]]
        bus = self.engine.bus
        try:
            for i, raw in enumerate(group):
                if i:
                    await asyncio.sleep(0.9)  # a beat between reports so each one registers
                ts = _timestamp(raw)
                self.state["sim_time"] = ts.isoformat()
                bus.publish({"type": "clock", "sim_time": ts.isoformat(), "next": raw["id"]})
                await self.engine.ingest(raw)
                self.state["done"] += 1
            self.state["step"] += 1
        finally:
            self.state["busy"] = False
            bus.publish({"type": "replay", **self.state})
        return self.state

    async def stop(self) -> None:
        if self.task and not self.task.done():
            self.task.cancel()
        self.state["running"] = False
        self.engine.bus.publish({"type": "replay", **self.state})

    async def _run(self, events: list[dict[str, Any]], speed: float) -> None:
        bus = self.engine.bus
        try:
            prev: datetime | None = None
            for raw in events:
                ts = _timestamp(raw)
                if prev is not None:
                    await asyncio.sleep(min(MAX_GAP_S, max(0.0, (ts - prev).total_seconds() / speed)))
                prev = ts
                self.state["sim_time"] = ts.isoformat()
                bus.publish({"type": "clock", "sim_time": ts.isoformat(), "next": raw["id"]})
                await self.engine.ingest(raw)
                self.state["done"] += 1
                bus.publish({"type": "replay", **self.state})
        finally:
            self.state["running"] = False
            bus.publish({"type": "replay", **self.state})
