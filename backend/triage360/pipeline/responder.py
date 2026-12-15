"""Draft the cross-channel response for a campaign.

Drafts only. Every action goes through the action gateway and needs an analyst's approval.
The wording is template-based on purpose: predictable, reviewable, no model in the loop.
"""

from __future__ import annotations

from ..domain.models import Assessment, Campaign, Channel, ProposedAction, Report

ASK_WORDS = {
    "credential_harvest": "passwords, sign-in approvals or MFA codes",
    "mfa_reset_fraud": "MFA resets or verification codes",
    "payment_fraud": "bank-detail changes or urgent payments",
    "callback_phishing": "callbacks to a 'billing' number or remote-support installs",
    "malware_delivery": "opening attachments or links",
    "impersonation": "urgent favours from someone posing as a colleague",
}


def _plural(n: int, word: str) -> str:
    return f"{n} {word}" + ("" if n == 1 else "s")


def _received(n: int) -> str:
    return f"{_plural(n, 'employee')} received emails from this sender."


def draft_actions(
    campaign: Campaign, reports: dict[str, Report], assessments: dict[str, Assessment]
) -> list[ProposedAction]:
    members = [reports[r] for r in campaign.report_ids if r in reports]
    intents = [assessments[r.id].llm.intent for r in members if assessments.get(r.id) and assessments[r.id].llm]
    intent = max(set(intents), key=intents.count) if intents else None
    ask = ASK_WORDS.get(intent or "", "unusual requests")
    group = campaign.target_group or "affected"
    actions: list[ProposedAction] = []

    def add(kind: str, target: str, message: str, rationale: str) -> None:
        aid = f"{campaign.id}:{kind}:{target}"
        actions.append(
            ProposedAction(
                id=aid, campaign_id=campaign.id, kind=kind, target=target, message=message, rationale=rationale
            )
        )

    emails = [r for r in members if r.channel == Channel.email and r.indicators.sender_address]
    for sender in dict.fromkeys(r.indicators.sender_address for r in emails):
        subjects = sorted({r.subject for r in emails if r.indicators.sender_address == sender and r.subject})
        add(
            "purge_email",
            sender,
            f"Remove every message from {sender}"
            + (f" with subject '{subjects[0]}'" if subjects else "")
            + " from all mailboxes.",
            _received(sum(r.indicators.sender_address == sender for r in emails)),
        )

    for acct in dict.fromkeys(a for r in members if r.channel == Channel.teams for a in r.indicators.accounts):
        add(
            "block_teams_account",
            acct,
            f"Block the outside account {acct} from contacting Northwind users in Teams.",
            "Outside account posing as internal staff in this attack.",
        )

    add(
        "warn_helpdesk",
        "helpdesk",
        f"Expect calls about {group} staff asking for {ask}. Verify every caller by calling back the number "
        "on file. Do not reset MFA or passwords over the phone for these staff until the SOC clears this.",
        f"The '{campaign.name}' attack targets {group} staff across {_plural(len(campaign.channels), 'channel')}.",
    )
    if campaign.target_group:
        add(
            "notify_group",
            campaign.target_group,
            f"Heads-up for the {group} team: we are seeing messages and calls asking for {ask}. Northwind IT will "
            "never ask for a code. Report anything similar with the Report button or call the help desk.",
            "Warn the targeted team directly so they recognise the next attempt.",
        )
    return actions
