"""Helpers shared by the channel adapters."""

from __future__ import annotations

import re

from ..org import load_org
from ..pipeline.redact import find_phones

_URL = re.compile(r"(?i)\b(?:hxxps?|https?)://[^\s()\[\]<>\"']+(?:\[\.\][^\s()\[\]<>\"']+)*")
_BARE_DOMAIN = re.compile(r"(?i)\b(?:[a-z0-9-]+(?:\[\.\]|\.))+(?:com|net|org|io|co|us)\b")


def refang(s: str) -> str:
    return s.replace("[.]", ".").replace("hxxp", "http")


def defang(url: str) -> str:
    """hxxps://host[.]tld/path: unclickable, but still readable by an analyst."""
    m = re.match(r"(?i)^(https?|hxxps?)://([^/]+)(.*)$", url)
    if not m:
        return url
    scheme = m.group(1).lower().replace("http", "hxxp")
    host = m.group(2).replace("[.]", ".").replace(".", "[.]")
    return f"{scheme}://{host}{m.group(3)}"


def domain_of(address_or_url: str | None) -> str | None:
    if not address_or_url:
        return None
    s = refang(address_or_url.strip().lower())
    if "@" in s and "://" not in s:
        return s.rsplit("@", 1)[1]
    s = re.sub(r"^[a-z]+://", "", s)
    return s.split("/", 1)[0].split(":", 1)[0] or None


def extract_urls(text: str) -> list[str]:
    """URLs in the text, always returned defanged."""
    out: list[str] = []
    for m in _URL.finditer(text):
        u = m.group(0).rstrip(".,;")
        u = defang(refang(u))
        if u not in out:
            out.append(u)
    return out


def extract_domains(text: str, *extra: str | None) -> list[str]:
    out: list[str] = []
    for d in [*extra, *(domain_of(u) for u in extract_urls(text))]:
        if d and d not in out:
            out.append(d)
    for m in _BARE_DOMAIN.finditer(text):
        d = refang(m.group(0).lower())
        if "@" in text[max(0, m.start() - 1) : m.start()]:
            continue  # part of an email address, already captured as a sender domain
        if d not in out:
            out.append(d)
    return out


def suspicious_phones(text: str, *extra: str | None) -> list[str]:
    """Phone numbers in the text, minus our own employees' numbers (those are not indicators)."""
    employee_phones = load_org().employee_phones
    phones = find_phones(" ".join(filter(None, [*extra, text])))
    return [p for p in phones if p not in employee_phones]
