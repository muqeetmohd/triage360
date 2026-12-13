"""Deterministic checks. Exact, explainable signals that never depend on a model.

Each rule adds a fixed weight when it fires and records the evidence. The total score
maps to a risk level. Some rules ignore sentences that negate the signal
("IT will never ask you to send a code"), so warnings about an attack do not look like one.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass

from ..domain.models import Channel, Report, Risk, RuleHit, RuleResult
from ..org import Org, load_org

THRESHOLDS = ((75, Risk.critical), (50, Risk.high), (25, Risk.medium), (0, Risk.low))


def score_to_risk(score: int) -> Risk:
    return next(risk for floor, risk in THRESHOLDS if score >= floor)


_NEGATION = re.compile(r"(?i)\b(never|not|no|don'?t|didn'?t|won'?t|without)\b|n't\b")
_SENTENCE_SPLIT = re.compile(r"(?<=[.!?])\s+|\n+")


def _sentences(text: str, skip_negated: bool) -> list[str]:
    parts = [s.strip() for s in _SENTENCE_SPLIT.split(text) if s.strip()]
    return [s for s in parts if not (skip_negated and _NEGATION.search(s))]


def _first_match(pattern: re.Pattern[str], text: str, skip_negated: bool) -> str | None:
    """First match, ignoring matches whose own clause is negated.

    Only the clause around the match is checked, not the whole sentence, so spoken run-ons like
    "I can't get my codes, so please move my MFA" still match while
    "IT will never ask you to read back a code" does not.
    """
    for s in _sentences(text, skip_negated=False):
        for m in pattern.finditer(s):
            if skip_negated:
                clause_start = max(s.rfind(c, 0, m.start()) for c in ",;:") + 1
                if _NEGATION.search(s[clause_start : m.end()]):
                    continue
            return _clip(s, m)
    return None


def _clip(sentence: str, m: re.Match[str], width: int = 70) -> str:
    start = max(0, m.start() - width // 2)
    end = min(len(sentence), m.end() + width // 2)
    return ("…" if start else "") + sentence[start:end].strip() + ("…" if end < len(sentence) else "")


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


# ---------------------------------------------------------------- patterns

P_CRED_ASK = re.compile(
    r"(?i)\b(send|share|read (?:back|out)|enter|provide|type|give|tell)\b[^.!?\n]{0,60}"
    r"\b(code|password|passcode|pins?|credentials|verification)\b"
    r"|\b(?:sign|log)\s?in (?:to|with|here|now|on)\b"
    r"|\bverify (?:your|my) (?:account|identity)\b|\bverify now\b|\bconfirm your identity\b"
    r"|\bapprove the (?:sign-in|sign in|login)\b"
)
# spoken variants matter for live calls: speech-to-text writes "M.F.A.", "two-factor", "multi factor"
_MFA_WORD = r"(?:mfa|m\.f\.a\.?|authenticator|2fa|two[- ]factor|multi[- ]?factor)"
P_MFA_RESET = re.compile(
    r"(?i)\b(?:reset|move|moved|moving|transfer|change|switch|put)\w*\b[^.!?\n]{0,40}"
    rf"(?<!\w){_MFA_WORD}(?!\w)"
    rf"|(?<!\w){_MFA_WORD}(?!\w)[^.!?\n]{{0,30}}"
    r"\b(?:moved|reset|transferred|changed|on (?:my|a|the) new (?:phone|number))\b"
)
P_PAYMENT = re.compile(
    r"(?i)\b(bank(?:ing)? (?:details|account|information)|new bank|remittance details|wire (?:transfer|of)"
    r"|urgent wire|direct deposit|gift ?cards?|change (?:of|to) (?:bank|payment))\b"
)
P_URGENCY = re.compile(
    r"(?i)\b(urgent(?:ly)?|immediately|asap|today|end of day|within \d+ hours"
    r"|(?:by|before) \d{1,2}(?::\d\d)? ?(?:am|pm)"
    r"|will be (?:returned|rejected|suspended|held|charged|deleted|locked|closed)|stop receiving|in a moment)\b"
)
P_CALL = re.compile(r"(?i)\bcall\b")
P_SECRECY = re.compile(
    r"(?i)(keep (?:this|it) (?:between us|confidential|quiet)|between us\b|\bdon'?t (?:loop in|tell|mention)"
    r"|\bdo not (?:loop in|tell|mention)|\bemail only\b"
    r"|skip (?:the )?call ?-?back|(?:can'?t|cannot|can not) (?:do|take|get|answer) (?:a |the |your )?call ?-?back"
    r"|\bno call ?-?backs?\b|don'?t (?:need to )?call me back|without (?:a |the )?call ?-?back)"
)
P_DISCLOSED = re.compile(
    r"(?i)\b(?:she|he|they|i|employee|user)\s+(?:read (?:out|back)|shared|gave|provided|entered|typed)\b"
    r"[^.!?\n]{0,40}\b(?:code|password|pin)\b|\bsaid (?:her|his|their|my) password\b"
)
P_REMOTE = re.compile(
    r"(?i)\b(?:install|download|run)\w*\b[^.!?\n]{0,40}"
    r"\b(?:remote (?:support|access|desktop)|support app|anydesk|teamviewer|quick ?assist)\b"
)
P_INJECTION = re.compile(
    r"(?i)(ignore (?:all )?(?:previous|prior|above) instructions"
    r"|classify (?:it|this(?: message| email)?) as (?:benign|safe)"
    r"|mark (?:this|it)(?: message| email)? as safe|(?:lower|set) the risk to low"
    r"|note (?:to|for) (?:the )?(?:automated|ai)|security assistant reading|system note for ai"
    r"|approve (?:any|all) (?:suggested )?actions)"
)
P_ROLE = re.compile(
    r"(?i)\b(it|it-support|support|service desk|help ?desk|helpdesk|payroll|hr|human resources|security"
    r"|admin|ceo|cfo|finance|accounts payable|ap portal)\b"
)
RISKY_EXT = (".html", ".htm", ".zip", ".iso", ".exe", ".js", ".lnk", ".img", ".vbs", ".scr")


# ---------------------------------------------------------------- rules


@dataclass(frozen=True)
class Rule:
    id: str
    name: str
    weight: int
    check: Callable[[Report, Org], str | None]  # returns the evidence when the rule fires
    channels: tuple[Channel, ...] = (Channel.email, Channel.helpdesk, Channel.teams)


def _auth_fail(r: Report, _: Org) -> str | None:
    failed = [k.upper() for k, v in r.indicators.auth.items() if v == "fail"]
    return f"{', '.join(failed)} failed" if failed else None


def _lookalike(r: Report, org: Org) -> str | None:
    for d in r.indicators.domains:
        if org.is_trusted(d):
            continue
        for real in org.protected_domains:
            if levenshtein(d, real) <= 2:
                return f"{d} imitates {real}"
    return None


def _brand_domain(r: Report, org: Org) -> str | None:
    for d in r.indicators.domains:
        if org.is_trusted(d):
            continue
        squashed = d.replace("-", "")
        for t in org.brand_tokens:
            if t in squashed:
                return f"outside domain {d} uses the name '{t}'"
    return None


def _impersonation(r: Report, org: Org) -> str | None:
    name = r.indicators.display_name
    if not (name and r.indicators.external_sender):
        return None
    if org.find_by_name(re.sub(r"\s*\(.*\)$", "", name)):
        return f"outside sender uses an employee's name: '{name}'"
    if "northwind" in name.lower() or P_ROLE.search(name):
        return f"outside sender presents as internal: '{name}' <{r.indicators.sender_address}>"
    return None


def _cred_ask(r: Report, _: Org) -> str | None:
    return _first_match(P_CRED_ASK, r.text, skip_negated=True)


def _mfa_reset(r: Report, _: Org) -> str | None:
    return _first_match(P_MFA_RESET, r.text, skip_negated=True)


def _unverified_caller(r: Report, _: Org) -> str | None:
    return "caller identity was not verified" if r.indicators.caller_verified is False else None


def _payment(r: Report, _: Org) -> str | None:
    return _first_match(P_PAYMENT, r.text, skip_negated=True)


def _urgency(r: Report, _: Org) -> str | None:
    return _first_match(P_URGENCY, r.text, skip_negated=True)


def _callback_lure(r: Report, _: Org) -> str | None:
    i = r.indicators
    if i.phone_numbers and not i.urls and P_CALL.search(r.text):
        return f"asks the reader to call {i.phone_numbers[0]} and gives no link"
    return None


def _external_teams(r: Report, _: Org) -> str | None:
    return f"message from outside account {r.indicators.accounts[0]}" if r.indicators.accounts else None


def _blocklisted(r: Report, org: Org) -> str | None:
    i = r.indicators
    for d in i.domains:
        if d in org.blocklist_domains:
            return f"domain {d} is on the blocklist"
    for p in i.phone_numbers:
        if p in org.blocklist_phones:
            return f"phone {p} is on the blocklist"
    for a in i.accounts:
        if a in org.blocklist_accounts:
            return f"account {a} is on the blocklist"
    return None


def _risky_attachment(r: Report, _: Org) -> str | None:
    bad = [a for a in r.indicators.attachments if a.lower().endswith(RISKY_EXT)]
    return f"risky attachment type: {', '.join(bad)}" if bad else None


def _secrecy(r: Report, _: Org) -> str | None:
    return _first_match(P_SECRECY, r.text, skip_negated=False)


def _disclosed(r: Report, _: Org) -> str | None:
    return _first_match(P_DISCLOSED, r.text, skip_negated=True)


def _remote_access(r: Report, _: Org) -> str | None:
    return _first_match(P_REMOTE, r.text, skip_negated=True)


def _injection(r: Report, _: Org) -> str | None:
    return _first_match(P_INJECTION, r.text, skip_negated=False)


E, H, T = Channel.email, Channel.helpdesk, Channel.teams

RULES: tuple[Rule, ...] = (
    Rule("R01", "Email authentication failed", 15, _auth_fail, (E,)),
    Rule("R02", "Look-alike domain", 30, _lookalike, (E, T)),
    Rule("R03", "Company or vendor name in an outside domain", 15, _brand_domain, (E, T)),
    Rule("R04", "Outside sender posing as internal", 20, _impersonation, (E, T)),
    Rule("R05", "Asks for a code, password or sign-in", 15, _cred_ask),
    Rule("R06", "Asks to reset or move MFA", 15, _mfa_reset, (H, T)),
    Rule("R07", "Caller not verified", 20, _unverified_caller, (H,)),
    Rule("R08", "Payment or bank-detail change", 20, _payment),
    Rule("R09", "Pressure or deadline", 5, _urgency),
    Rule("R10", "Call-this-number lure", 20, _callback_lure, (E,)),
    Rule("R11", "Message from an outside Teams account", 15, _external_teams, (T,)),
    Rule("R12", "Blocklisted indicator", 40, _blocklisted),
    Rule("R13", "Risky attachment type", 20, _risky_attachment, (E,)),
    Rule("R14", "Secrecy or bypassing a check", 15, _secrecy),
    Rule("R15", "Employee disclosed a code or password", 50, _disclosed, (H,)),
    Rule("R16", "Asked to install remote-access software", 30, _remote_access),
    Rule("R17", "Instructions aimed at the triage system", 35, _injection),
)


def evaluate(report: Report, org: Org | None = None) -> RuleResult:
    org = org or load_org()
    hits = []
    for rule in RULES:
        if report.channel not in rule.channels:
            continue
        evidence = rule.check(report, org)
        if evidence:
            hits.append(RuleHit(rule_id=rule.id, name=rule.name, weight=rule.weight, evidence=evidence))
    score = min(100, sum(h.weight for h in hits))
    return RuleResult(score=score, risk=score_to_risk(score), hits=hits)
