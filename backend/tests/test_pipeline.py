"""Rules, redaction, model-output checks and the raise-only policy."""

from __future__ import annotations

from triage360.domain.models import RedFlag, Risk
from triage360.pipeline import rules
from triage360.pipeline.assess import build_user_prompt, ground_flags, triage
from triage360.pipeline.llm import OffProvider, inline_refs
from triage360.pipeline.redact import redact

from .conftest import FakeProvider, answer

# ---------------------------------------------------------------- rules


def test_hard_negatives_stay_low(reports):
    for rid in ("E-901", "E-902", "E-904", "E-905", "H-901", "H-903", "T-901", "T-902"):
        assert rules.evaluate(reports[rid]).risk == Risk.low, rid


def test_negated_sentence_does_not_fire():
    # E-901 says IT will *never* ask for a code: that must not count as asking for one
    from triage360.adapters import load_raw_records, to_report

    r = to_report(load_raw_records()["E-901"])
    assert "R05" not in {h.rule_id for h in rules.evaluate(r).hits}


def test_lookalike_and_injection_rules(reports):
    hits = {h.rule_id for h in rules.evaluate(reports["E-141"]).hits}
    assert {"R02", "R17"} <= hits
    assert rules.evaluate(reports["E-141"]).risk == Risk.critical


def test_unverified_mfa_reset_call_is_high(reports):
    res = rules.evaluate(reports["H-202"])
    assert {"R06", "R07", "R14"} <= {h.rule_id for h in res.hits}
    assert res.risk >= Risk.high


def test_every_hit_has_evidence(reports):
    for r in reports.values():
        for h in rules.evaluate(r).hits:
            assert h.evidence.strip(), (r.id, h.rule_id)


def test_score_to_risk_thresholds():
    assert rules.score_to_risk(0) == Risk.low
    assert rules.score_to_risk(24) == Risk.low
    assert rules.score_to_risk(25) == Risk.medium
    assert rules.score_to_risk(50) == Risk.high
    assert rules.score_to_risk(75) == Risk.critical


# ---------------------------------------------------------------- redaction & indicators


def test_secrets_are_masked_before_storage_and_prompt(reports):
    r = reports["H-241"]
    assert "482913" not in r.text and "Winter2026!" not in r.text
    assert {"password", "mfa_code"} <= set(r.redactions)
    prompt = build_user_prompt(r)
    assert "482913" not in prompt and "Winter2026!" not in prompt


def test_employee_phone_masked_but_attacker_phone_kept():
    text, kinds = redact("Call me on +1 617 555 0101 or the caller at +1 617 555 0143")
    assert "[EMPLOYEE-PHONE]" in text and "+1 617 555 0143" in text
    assert kinds == ["employee_phone"]


def test_attacker_indicators_extracted_and_defanged(reports):
    i = reports["E-101"].indicators
    assert i.urls == ["hxxps://nw-invoicecenter[.]com/login"]
    assert "nw-invoicecenter.com" in i.domains
    assert reports["H-202"].indicators.phone_numbers == ["+16175550143"]
    # the help-desk caller's own number on file is not an indicator
    assert reports["H-211"].indicators.phone_numbers == ["+15085550199"]


def test_subdomain_of_company_is_internal(reports):
    assert "R03" not in {h.rule_id for h in rules.evaluate(reports["E-904"]).hits}


# ---------------------------------------------------------------- model output checks


def test_model_cannot_lower_risk(reports):
    """The injection email talks the model into 'low'. The policy ignores it."""
    fooled = FakeProvider(answer(intent="benign", suggested_risk="low"))
    a = triage(reports["E-141"], fooled)
    assert a.final_risk == Risk.critical
    policy = next(s for s in a.trace if s.node == "policy")
    assert policy.status == "blocked"


def test_model_can_raise_risk(reports):
    a = triage(reports["H-201"], FakeProvider(answer(intent="credential_harvest", suggested_risk="high")))
    assert a.rules.risk == Risk.low and a.final_risk == Risk.high
    assert [h.by for h in a.risk_history] == ["rules", "model"]


def test_invalid_output_retried_once_then_manual_queue(reports):
    bad = FakeProvider("not json", '{"intent": "steal"}')
    a = triage(reports["E-101"], bad)
    assert a.llm_status == "schema_failed" and a.llm is None
    assert a.status == "manual_queue" and bad.calls == 2
    assert a.final_risk == a.rules.risk


def test_retry_recovers(reports):
    a = triage(reports["E-101"], FakeProvider("oops", answer(intent="credential_harvest", suggested_risk="medium")))
    assert a.llm_status == "retried_ok" and a.status == "auto_triaged"


def test_grounding_drops_invented_quotes(reports):
    r = reports["E-101"]
    kept, dropped = ground_flags(
        [
            RedFlag(label="real", quote="Sign in to the invoice portal today"),
            RedFlag(label="fake", quote="wire $1M now"),
        ],
        r,
    )
    assert [f.label for f in kept] == ["real"] and [f.label for f in dropped] == ["fake"]


def test_insufficient_evidence_goes_to_manual_queue(reports):
    a = triage(reports["H-231"], FakeProvider(answer(intent="unclear", insufficient_evidence=True)))
    assert a.status == "manual_queue"


def test_model_off_falls_back_to_rules(reports):
    a = triage(reports["T-301"], OffProvider())
    assert a.llm_status == "disabled" and a.status == "manual_queue"
    assert a.final_risk == a.rules.risk


def test_schema_is_flat_for_structured_output():
    from triage360.domain.models import LLMAssessment

    flat = inline_refs(LLMAssessment.model_json_schema())
    assert "$defs" not in flat and "$ref" not in str(flat)


def test_recorded_provider_replays_saved_answers(reports, tmp_path, monkeypatch):
    import json

    from triage360.pipeline import llm

    saved = {"assessments": {"H-201": {"llm": answer(intent="credential_harvest", suggested_risk="high")}}}
    f = tmp_path / "rec.json"
    f.write_text(json.dumps(saved))
    monkeypatch.setattr(llm, "REPO_DIR", tmp_path)
    monkeypatch.setattr(llm.settings, "recorded_delay_s", 0)
    rec = llm.RecordedProvider("rec.json")
    a = triage(reports["H-201"], rec)
    assert a.final_risk == Risk.high and a.llm_status == "ok"
    # a report it never saw falls back to the rules, like an outage
    b = triage(reports["E-101"], rec)
    assert b.llm is None and b.status == "manual_queue"
