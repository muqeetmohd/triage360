"""The name-masking pass for the AI model: names and work emails go, attacker clues stay."""

import pytest

from triage360.pipeline import pii


@pytest.fixture(scope="module", autouse=True)
def model():
    pii.warm_up()
    if not pii.active():
        pytest.skip("PII model not available on this machine")


def test_names_and_work_emails_are_masked():
    text = "Hi Priya, contact marcus.bell@northwindlogistics.com. This is Jonas Becker from Finance."
    out = pii.mask(text)
    assert "Priya" not in out and "Jonas" not in out and "Becker" not in out
    assert "[EMPLOYEE-EMAIL]" in out


def test_attacker_clues_and_company_names_stay():
    text = "Northwind AP Portal <ap-portal@nw-invoicecenter.com> asks you to call +1 888 555 0172 about FleetTrack Pro."
    out = pii.mask(text)
    for clue in ("Northwind AP Portal", "ap-portal@nw-invoicecenter.com", "+1 888 555 0172", "FleetTrack Pro"):
        assert clue in out
