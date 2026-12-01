"""Campaign linking: group reports that are part of the same attack.

Two kinds of link:
- indicator: the reports share an exact attacker indicator (domain, URL, phone, account, sender).
  Certain, so linked automatically.
- story: the model's description of the cover story and the request are similar, the reports
  are close in time and target the same department. Probable, so it is a *suggested* link that
  an analyst confirms or rejects. Rejected links are remembered and never re-suggested.

Raw report text was tested first and failed: unrelated cross-channel pairs scored higher than
related ones (see docs/process-log.md, 2026-12-01). The model-extracted story works far better.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import timedelta
from itertools import combinations

import numpy as np

from ..domain.models import Assessment, Campaign, Channel, Link, Report, Risk
from ..org import load_org
from .llm import LLMUnavailable, embed

STORY_THRESHOLD = 0.80
STORY_WINDOW = timedelta(hours=4)
MIN_RISK = Risk.medium

INTENT_LABEL = {
    "credential_harvest": "credential harvest",
    "mfa_reset_fraud": "MFA reset fraud",
    "payment_fraud": "payment fraud",
    "callback_phishing": "callback phishing",
    "malware_delivery": "malware delivery",
    "impersonation": "impersonation",
    "benign": "campaign",
    "unclear": "campaign",
}

Embedder = Callable[[list[str]], list[list[float]]]
_cache: dict[str, np.ndarray] = {}


def story_text(a: Assessment) -> str | None:
    o = a.llm
    if o is None or o.intent == "benign":
        return None
    # claimed identity is left out on purpose: in help-desk tickets it is often the reporting
    # employee, not the attacker, which adds noise rather than signal
    parts = [p for p in (o.pretext, o.requested_action) if p]
    return "clustering: " + "; ".join(parts) if parts else None


def _vectors(texts: list[str], embedder: Embedder) -> dict[str, np.ndarray]:
    missing = [t for t in dict.fromkeys(texts) if t not in _cache]
    if missing:
        for t, v in zip(missing, embedder(missing), strict=True):
            arr = np.asarray(v, dtype=float)
            _cache[t] = arr / (np.linalg.norm(arr) or 1.0)
    return {t: _cache[t] for t in texts}


def _indicator_keys(r: Report) -> set[str]:
    org = load_org()
    i = r.indicators
    keys = {f"domain:{d}" for d in i.domains if not org.is_trusted(d)}
    keys |= {f"phone:{p}" for p in i.phone_numbers}
    keys |= {f"account:{a}" for a in i.accounts}
    if i.sender_address and not org.is_trusted(i.sender_domain):
        keys.add(f"sender:{i.sender_address}")
    return keys


def _dept(r: Report, a: Assessment) -> str | None:
    g = (a.llm.targeted_group if a.llm else None) or r.target_department
    return g.lower().strip() if g else None


def find_links(
    reports: list[Report],
    assessments: dict[str, Assessment],
    decisions: dict[tuple[str, str], str] | None = None,
    embedder: Embedder = embed,
) -> list[Link]:
    decisions = decisions or {}
    cands = [r for r in reports if r.id in assessments and assessments[r.id].final_risk >= MIN_RISK]
    keys = {r.id: _indicator_keys(r) for r in cands}

    stories = {r.id: s for r in cands if (s := story_text(assessments[r.id]))}
    try:
        vecs = _vectors(list(stories.values()), embedder) if stories else {}
    except LLMUnavailable:
        vecs = {}  # embeddings down: indicator links still work

    links: list[Link] = []
    for ra, rb in combinations(cands, 2):
        a, b = sorted((ra.id, rb.id))
        decided = decisions.get((a, b))
        shared = sorted(keys[ra.id] & keys[rb.id])
        if shared:
            links.append(Link(a=a, b=b, kind="indicator", basis=", ".join(shared), status="auto"))
            continue
        sa, sb = stories.get(ra.id), stories.get(rb.id)
        if not (sa and sb and sa in vecs and sb in vecs):
            continue
        if abs(ra.received_at - rb.received_at) > STORY_WINDOW:
            continue
        da, db = _dept(ra, assessments[ra.id]), _dept(rb, assessments[rb.id])
        if da and db and da != db:
            continue
        score = float(vecs[sa] @ vecs[sb])
        if score >= STORY_THRESHOLD:
            oa, ob = assessments[ra.id].llm, assessments[rb.id].llm
            basis = f"similar story: '{oa.pretext or oa.requested_action}' / '{ob.pretext or ob.requested_action}'"
            links.append(
                Link(a=a, b=b, kind="story", basis=basis, score=round(score, 3), status=decided or "suggested")
            )
    return links


def build_campaigns(reports: list[Report], assessments: dict[str, Assessment], links: list[Link]) -> list[Campaign]:
    by_id = {r.id: r for r in reports}
    parent: dict[str, str] = {}

    def find(x: str) -> str:
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for link in links:
        if link.status != "rejected":
            parent[find(link.a)] = find(link.b)

    groups: dict[str, list[str]] = {}
    for rid in parent:
        groups.setdefault(find(rid), []).append(rid)

    campaigns: list[Campaign] = []
    for members in groups.values():
        if len(members) < 2:
            continue
        members.sort(key=lambda rid: by_id[rid].received_at)
        member_reports = [by_id[m] for m in members]
        member_assess = [assessments[m] for m in members]
        channels = list(dict.fromkeys(r.channel for r in member_reports))

        # the moment the second channel joined is when the campaign became visible across channels
        linked_at = None
        seen: set[Channel] = set()
        for r in member_reports:
            seen.add(r.channel)
            if len(seen) == 2:
                linked_at = r.received_at
                break

        risk = max(a.final_risk for a in member_assess)
        reason = f"highest member risk is {risk.name}"
        if len(channels) >= 2 and risk < Risk.critical:
            risk = Risk.critical
            reason = f"same attack seen on {len(channels)} channels ({', '.join(c.value for c in channels)})"

        intents = [a.llm.intent for a in member_assess if a.llm and a.llm.intent not in ("benign", "unclear")]
        intent = max(set(intents), key=intents.count) if intents else "unclear"
        groups_seen = [g for r, a in zip(member_reports, member_assess, strict=True) if (g := _dept(r, a))]
        group = max(set(groups_seen), key=groups_seen.count) if groups_seen else None
        label = {"hr": "HR", "it": "IT"}.get(group or "", (group or "").title())
        name = f"{label} {INTENT_LABEL[intent]}".strip()
        name = name[0].upper() + name[1:]

        member_set = set(members)
        campaigns.append(
            Campaign(
                id=f"CMP-{members[0]}",
                name=name,
                report_ids=members,
                channels=channels,
                target_group=group,
                risk=risk,
                risk_reason=reason,
                first_seen=member_reports[0].received_at,
                linked_at=linked_at,
                links=[lk for lk in links if lk.a in member_set and lk.b in member_set],
            )
        )
    campaigns.sort(key=lambda c: c.first_seen)
    return campaigns
