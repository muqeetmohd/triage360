"""Mask secrets and employee personal data before text is stored, sent to a model or exported.

Attacker indicators (their phone numbers, domains, accounts) are deliberately *not* masked:
they are what the analyst needs. Employees' own data and anything that works as a secret is.
"""

from __future__ import annotations

import re

from ..org import load_org

_PATTERNS: list[tuple[str, re.Pattern[str], str]] = [
    # "password is Winter2026!" / "password: hunter2"
    ("password", re.compile(r"(?i)(\bpassword\s*(?:is|:|=)\s*)(\S+)"), r"\1[PASSWORD]"),
    # one-time codes: a 6-8 digit number shortly after code/otp/passcode
    (
        "mfa_code",
        re.compile(r"(?i)(\b(?:code|otp|passcode|pin)\b[^\n.]{0,25}?)\b(\d{6,8})\b"),
        r"\1[MFA-CODE]",
    ),
    ("ssn", re.compile(r"\b\d{3}-\d{2}-\d{4}\b"), "[SSN]"),
    ("card_number", re.compile(r"\b(?:\d[ -]?){13,16}\d\b"), "[CARD-NUMBER]"),
    (
        "account_number",
        re.compile(r"(?i)(\b(?:account|acct|routing)\s*(?:number|no\.?|#)?\s*[:#]?\s*)(\d{6,17})\b"),
        r"\1[ACCOUNT-NUMBER]",
    ),
]

_PHONE = re.compile(r"(?<![\w-])\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\w-])")


def normalize_phone(raw: str) -> str | None:
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 10:
        digits = "1" + digits
    if len(digits) != 11 or not digits.startswith("1"):
        return None
    return "+" + digits


def find_phones(text: str) -> list[str]:
    out: list[str] = []
    for m in _PHONE.finditer(text):
        p = normalize_phone(m.group(0))
        if p and p not in out:
            out.append(p)
    return out


def redact(text: str) -> tuple[str, list[str]]:
    """Return the masked text and the kinds of data that were masked."""
    kinds: list[str] = []
    for kind, pat, repl in _PATTERNS:
        text, n = pat.subn(repl, text)
        if n:
            kinds.append(kind)

    employee_phones = load_org().employee_phones

    def _mask_employee_phone(m: re.Match[str]) -> str:
        if normalize_phone(m.group(0)) in employee_phones:
            if "employee_phone" not in kinds:
                kinds.append("employee_phone")
            return "[EMPLOYEE-PHONE]"
        return m.group(0)

    text = _PHONE.sub(_mask_employee_phone, text)
    return text, kinds
