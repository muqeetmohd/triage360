"""Action gateway, audit chain, campaign linking and the help-desk live check."""

from __future__ import annotations

import sqlite3

import numpy as np
import pytest

from triage360 import audit
from triage360.domain.models import ProposedAction, Risk
from triage360.engine import helpdesk_check
from triage360.pipeline import gateway, linker
from triage360.pipeline.assess import fast_assess, triage
from triage360.store import Store

from .conftest import FakeProvider, answer


@pytest.fixture()
def store():
    return Store(":memory:")


def _action(store, kind="warn_helpdesk", target="helpdesk", suffix=""):
    a = ProposedAction(
        id=f"C:{kind}:{target}{suffix}", campaign_id="C", kind=kind, target=target, message="m", rationale="r"
    )
    store.put_action(a)
    return a


# ---------------------------------------------------------------- gateway


@pytest.mark.parametrize("kind", ["reset_password", "reset_mfa", "approve_payment", "disable_account"])
def test_prohibited_actions_blocked_at_policy(store, kind):
    r = gateway.decide(store, _action(store, kind, "x@northwindlogistics.com"), "approve", "raj", "analyst", "ok")
    assert not r.ok and r.stage == "policy"


def test_unknown_action_blocked_at_validation(store):
    r = gateway.decide(store, _action(store, "delete_mailbox", "x@y.com"), "approve", "raj", "analyst", "ok")
    assert not r.ok and r.stage == "validation"


def test_internal_account_cannot_be_blocked(store):
    a = _action(store, "block_teams_account", "it-support@northwindlogistics.com")
    assert gateway.decide(store, a, "approve", "raj", "analyst", "ok").stage == "policy"


def test_viewer_cannot_approve(store):
    r = gateway.decide(store, _action(store), "approve", "guest", "viewer", "ok")
    assert not r.ok and r.stage == "authorization"
    assert store.get_action("C:warn_helpdesk:helpdesk").status == "proposed"


def test_reason_required(store):
    r = gateway.decide(store, _action(store), "approve", "raj", "analyst", "  ")
    assert not r.ok and r.stage == "human_gate"


def test_valid_approval_executes_once(store):
    a = _action(store)
    r = gateway.decide(store, a, "approve", "raj", "analyst", "campaign confirmed")
    assert r.ok and r.action.status == "executed"
    assert "helpdesk" in store.mock_state()["helpdesk"]
    again = gateway.decide(store, store.get_action(a.id), "approve", "raj", "analyst", "again")
    assert not again.ok


# ---------------------------------------------------------------- audit


def test_audit_chain_verifies_and_detects_tampering(store):
    for i in range(3):
        audit.append(store, "raj", "test.event", str(i), {"i": i})
    assert audit.verify(store).ok
    with pytest.raises(sqlite3.DatabaseError):  # the database refuses edits outright
        store.query("UPDATE audit SET payload = '{}' WHERE seq = 2")
    # simulate an attacker who bypasses the trigger
    store._db.execute("DROP TRIGGER audit_no_update")
    store._db.execute("UPDATE audit SET payload = '{\"i\": 99}' WHERE seq = 2")
    check = audit.verify(store)
    assert not check.ok and check.first_bad_seq == 2


# ---------------------------------------------------------------- linking


def _assess(reports, ids, story=None):
    out = {}
    for rid in ids:
        if story and rid in story:
            out[rid] = triage(reports[rid], FakeProvider(answer(**story[rid])))
        else:
            out[rid] = fast_assess(reports[rid])
    return out


def test_shared_sender_links_automatically(reports):
    ids = ["E-101", "E-102", "E-103"]
    a = _assess(reports, ids)
    links = linker.find_links([reports[i] for i in ids], a, embedder=lambda t: [[1.0]] * len(t))
    assert {lk.kind for lk in links} == {"indicator"} and len(links) == 3
    camps = linker.build_campaigns([reports[i] for i in ids], a, links)
    assert len(camps) == 1 and camps[0].report_ids == ids


def test_story_link_is_only_suggested_and_raises_cross_channel_risk(reports):
    story = {
        "E-101": {
            "intent": "credential_harvest",
            "suggested_risk": "medium",
            "pretext": "invoice portal migration",
            "requested_action": "MFA code",
            "targeted_group": "finance",
        },
        "T-301": {
            "intent": "credential_harvest",
            "suggested_risk": "medium",
            "pretext": "invoice portal migration",
            "requested_action": "MFA code",
            "targeted_group": "finance",
        },
    }
    ids = list(story)
    a = _assess(reports, ids, story)

    def same_vector(texts):
        return [np.ones(4).tolist() for _ in texts]

    links = linker.find_links([reports[i] for i in ids], a, embedder=same_vector)
    assert len(links) == 1 and links[0].kind == "story" and links[0].status == "suggested"
    camp = linker.build_campaigns([reports[i] for i in ids], a, links)[0]
    assert camp.risk == Risk.critical and len(camp.channels) == 2
    assert camp.linked_at == reports["T-301"].received_at


def test_rejected_link_is_not_used(reports):
    story = {
        rid: {"intent": "credential_harvest", "suggested_risk": "medium", "pretext": "x", "targeted_group": "finance"}
        for rid in ("E-101", "T-301")
    }
    a = _assess(reports, list(story), story)
    links = linker.find_links(
        [reports["E-101"], reports["T-301"]],
        a,
        {("E-101", "T-301"): "rejected"},
        embedder=lambda t: [[1.0, 0.0]] * len(t),
    )
    assert links[0].status == "rejected"
    assert linker.build_campaigns([reports["E-101"], reports["T-301"]], a, links) == []


def test_different_departments_never_story_linked(reports):
    story = {
        "E-101": {
            "intent": "credential_harvest",
            "suggested_risk": "medium",
            "pretext": "x",
            "targeted_group": "finance",
        },
        "T-301": {"intent": "credential_harvest", "suggested_risk": "medium", "pretext": "x", "targeted_group": "hr"},
    }
    a = _assess(reports, list(story), story)
    assert linker.find_links([reports[i] for i in story], a, embedder=lambda t: [[1.0]] * len(t)) == []


# ---------------------------------------------------------------- help-desk live check


def test_live_call_matching_campaign_raises_alert(reports):
    ids = ["E-101", "E-102", "E-103"]
    a = _assess(reports, ids)
    links = linker.find_links([reports[i] for i in ids], a, embedder=lambda t: [[1.0]] * len(t))
    camps = linker.build_campaigns([reports[i] for i in ids], a, links)
    call = reports["H-202"]
    alert = helpdesk_check(call, fast_assess(call), camps, reports)
    assert alert and alert["campaign_id"] == camps[0].id
    assert "Do not reset MFA" in alert["guidance"]


def test_routine_verified_ticket_raises_no_alert(reports):
    ids = ["E-101", "E-102", "E-103"]
    a = _assess(reports, ids)
    links = linker.find_links([reports[i] for i in ids], a, embedder=lambda t: [[1.0]] * len(t))
    camps = linker.build_campaigns([reports[i] for i in ids], a, links)
    ticket = reports["H-901"]  # verified finance employee, ordinary password reset
    assert helpdesk_check(ticket, fast_assess(ticket), camps, reports) is None


def test_verified_employee_reporting_a_call_is_not_a_live_alert(reports):
    ids = ["E-101", "E-102", "E-103"]
    a = _assess(reports, ids)
    links = linker.find_links([reports[i] for i in ids], a, embedder=lambda t: [[1.0]] * len(t))
    camps = linker.build_campaigns([reports[i] for i in ids], a, links)
    report = reports["H-201"]  # Marcus (verified) reports that someone asked him for his code
    assert helpdesk_check(report, fast_assess(report), camps, reports) is None


def test_verified_reporter_with_shared_number_is_not_a_live_alert(reports):
    ids = ["E-111", "E-112"]  # vendor bank-change emails carry the number +1 508 555 0199
    a = _assess(reports, ids)
    links = linker.find_links([reports[i] for i in ids], a, embedder=lambda t: [[1.0]] * len(t))
    camps = linker.build_campaigns([reports[i] for i in ids], a, links)
    report = reports["H-211"]  # Priya (verified) reports a call from that same number
    assert helpdesk_check(report, fast_assess(report), camps, reports) is None
