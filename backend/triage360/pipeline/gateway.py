"""Action gateway: the only path from a drafted action to a (simulated) system.

Week 10 transaction pattern, enforced in this order:
  1. schema validation  - is this a known action with a well-formed target?
  2. policy check       - is it allowed at all, and inside the sandbox?
  3. authorization      - does this person's role allow approving actions?
  4. human gate         - has a named person approved THIS action, with a reason?
  5. tool call          - only then, run it against the mock system and log it

Nothing here can be triggered by the model. There is no bulk approval.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

from .. import audit
from ..domain.models import ProposedAction
from ..org import load_org
from ..store import Store

ALLOWED = {"purge_email", "block_teams_account", "warn_helpdesk", "notify_group"}
PROHIBITED = {
    "reset_password": "password resets are done by the help desk's own verified process",
    "reset_mfa": "MFA changes are done by the help desk's own verified process",
    "disable_account": "disabling employee accounts needs IAM change control",
    "delete_account": "deleting accounts is never automated",
    "approve_payment": "payments are outside the SOC's authority",
    "send_external_email": "the prototype never contacts anyone outside the company",
    "block_internal_account": "internal accounts are handled by IAM, not by blocking",
}
APPROVER_ROLES = {"analyst"}

Decision = Literal["approve", "reject"]


@dataclass
class GatewayResult:
    ok: bool
    stage: str  # where it stopped: validation | policy | authorization | human_gate | executed | rejected
    reason: str
    action: ProposedAction


def _validate(a: ProposedAction) -> str | None:
    if a.kind in PROHIBITED:
        return None  # well-formed but forbidden: policy explains why
    if a.kind not in ALLOWED:
        return f"unknown action type '{a.kind}'"
    if a.kind in ("purge_email", "block_teams_account") and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", a.target):
        return f"target must be an address, got '{a.target}'"
    if a.kind == "notify_group" and not re.fullmatch(r"[a-z]+", a.target):
        return f"target must be a department, got '{a.target}'"
    return None


def _policy(a: ProposedAction) -> str | None:
    org = load_org()
    if a.kind in PROHIBITED:
        return f"'{a.kind}' is prohibited: {PROHIBITED[a.kind]}"
    if a.kind == "block_teams_account" and org.is_internal(a.target.rsplit("@", 1)[-1]):
        return "blocking an internal account is outside the SOC sandbox"
    if a.kind == "purge_email" and org.is_internal(a.target.rsplit("@", 1)[-1]):
        return "purging internal senders' mail needs Exchange admin change control"
    if a.kind == "notify_group" and a.target not in {e.dept for e in org.employees.values()}:
        return f"unknown department '{a.target}'"
    return None


def decide(
    store: Store, action: ProposedAction, decision: Decision, actor: str, role: str, reason: str
) -> GatewayResult:
    """Run one human decision on one action through every gate."""

    def stop(stage: str, why: str) -> GatewayResult:
        blocked = action.model_copy(update={"status": "blocked", "decision_reason": why})
        store.put_action(blocked)
        audit.append(
            store,
            actor or "unknown",
            f"action.blocked.{stage}",
            action.id,
            {"kind": action.kind, "target": action.target, "reason": why, "role": role},
        )
        return GatewayResult(False, stage, why, blocked)

    if err := _validate(action):
        return stop("validation", err)
    if err := _policy(action):
        return stop("policy", err)
    if role not in APPROVER_ROLES:
        why = f"role '{role}' cannot approve or reject actions"
        audit.append(store, actor or "unknown", "action.denied.authorization", action.id, {"role": role, "reason": why})
        return GatewayResult(False, "authorization", why, action)
    if not actor.strip() or not reason.strip():
        why = "a named analyst and a reason are required"
        audit.append(store, actor or "unknown", "action.denied.human_gate", action.id, {"reason": why})
        return GatewayResult(False, "human_gate", why, action)
    if action.status not in ("proposed",):
        why = f"action is already {action.status}"
        return GatewayResult(False, "human_gate", why, action)

    now = datetime.now(UTC)
    if decision == "reject":
        done = action.model_copy(
            update={"status": "rejected", "decided_by": actor, "decided_at": now, "decision_reason": reason}
        )
        store.put_action(done)
        audit.append(store, actor, "action.rejected", action.id, {"kind": action.kind, "reason": reason})
        return GatewayResult(True, "rejected", reason, done)

    approved = action.model_copy(
        update={"status": "approved", "decided_by": actor, "decided_at": now, "decision_reason": reason}
    )
    audit.append(
        store, actor, "action.approved", action.id, {"kind": action.kind, "target": action.target, "reason": reason}
    )
    _execute(store, approved)
    executed = approved.model_copy(update={"status": "executed"})
    store.put_action(executed)
    audit.append(store, "gateway", "action.executed", action.id, {"kind": action.kind, "target": action.target})
    return GatewayResult(True, "executed", "executed against the simulated system", executed)


def request_bulk_approval(store: Store, actor: str, action_ids: list[str]) -> GatewayResult | None:
    """'Approve everything' is refused by design: each action needs its own decision."""
    audit.append(
        store,
        actor or "unknown",
        "action.denied.bulk",
        None,
        {"count": len(action_ids), "reason": "bulk approval is not supported"},
    )
    return None


def _execute(store: Store, a: ProposedAction) -> None:
    """Simulated systems only. Nothing here touches a real mailbox, Teams tenant or phone system."""
    system = {
        "purge_email": "mail",
        "block_teams_account": "teams",
        "warn_helpdesk": "helpdesk",
        "notify_group": "notifications",
    }[a.kind]
    store.put_mock(
        system,
        a.target,
        {
            "action_id": a.id,
            "kind": a.kind,
            "message": a.message,
            "by": a.decided_by,
            "at": (a.decided_at or datetime.now(UTC)).isoformat(),
        },
    )
