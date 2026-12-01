"""Core data types shared by every stage of the pipeline.

Every channel adapter converts its raw input into a `Report`. Everything downstream
(rules, model, linking, response) only ever sees `Report`s, never raw channel data.
"""

from __future__ import annotations

from datetime import datetime
from enum import IntEnum, StrEnum
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, PlainSerializer, WithJsonSchema


class Model(BaseModel):
    """Fields with defaults are always present in responses; say so in the API schema."""

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class Channel(StrEnum):
    email = "email"
    helpdesk = "helpdesk"
    teams = "teams"


class Risk(IntEnum):
    """Ordered so that `max()` picks the more severe level (the raise-only rule relies on this)."""

    low = 1
    medium = 2
    high = 3
    critical = 4

    @property
    def label(self) -> str:
        return self.name

    @classmethod
    def from_label(cls, label: str) -> Risk:
        return cls[label.lower()]


def _risk_in(v: Any) -> Any:
    if isinstance(v, str):
        return Risk.from_label(v)
    return v


# Compared as numbers in Python, written as names ("high") in JSON and the API.
RiskLevel = Annotated[
    Risk,
    BeforeValidator(_risk_in),
    PlainSerializer(lambda r: r.name, return_type=str),
    WithJsonSchema({"type": "string", "enum": ["low", "medium", "high", "critical"]}),
]


# ---------------------------------------------------------------- reports


class Indicators(Model):
    """Exact, machine-checkable facts pulled out of a report by its adapter."""

    sender_address: str | None = None
    sender_domain: str | None = None
    display_name: str | None = None
    external_sender: bool = False
    domains: list[str] = Field(default_factory=list)
    urls: list[str] = Field(default_factory=list)  # always stored defanged (hxxp, [.])
    phone_numbers: list[str] = Field(default_factory=list)
    accounts: list[str] = Field(default_factory=list)  # e.g. outside Teams accounts
    attachments: list[str] = Field(default_factory=list)
    auth: dict[str, str] = Field(default_factory=dict)  # email: spf / dkim / dmarc -> pass|fail|none
    caller_verified: bool | None = None  # help desk: did the agent verify the caller?


class Report(Model):
    id: str
    channel: Channel
    received_at: datetime
    reported_by: str | None = None  # employee who reported it (or the help-desk agent)
    subject: str | None = None
    text: str  # redacted before storage
    target_employee: str | None = None
    target_department: str | None = None
    indicators: Indicators = Field(default_factory=Indicators)
    redactions: list[str] = Field(default_factory=list)  # what kinds of data were masked


# ---------------------------------------------------------------- rules


class RuleHit(Model):
    rule_id: str
    name: str
    weight: int
    evidence: str


class RuleResult(Model):
    score: int
    risk: RiskLevel
    hits: list[RuleHit]


# ---------------------------------------------------------------- model output

Intent = Literal[
    "credential_harvest",
    "mfa_reset_fraud",
    "payment_fraud",
    "callback_phishing",
    "malware_delivery",
    "impersonation",
    "benign",
    "unclear",
]


class RedFlag(Model):
    label: str = Field(description="Short name of the warning sign")
    quote: str = Field(description="Exact words copied from the report that show this sign")


_NONE_WORDS = {"", "none", "unknown", "n/a", "na", "null", "not applicable", "not specified", "not stated"}


def _none_words(v: Any) -> Any:
    if v is None:
        return None
    s = str(v).strip()
    return None if s.lower().strip(".") in _NONE_WORDS else s


def _required_text(description: str) -> Any:
    """Required in the schema the model sees (so it must write something), None in Python if it wrote 'none'.

    With constrained decoding, an optional field is almost always left null: the model takes the
    shortest valid path. Making it a required string fixed that (v1 evaluation, 2026-12-01).
    """
    return Annotated[
        str | None,
        BeforeValidator(_none_words),
        WithJsonSchema({"type": "string", "description": description}, mode="validation"),
    ]


class LLMAssessment(Model):
    """The only shape the language model is allowed to return. Anything else is rejected.

    Field order matters: the model writes the evidence first and the verdict last, so the
    verdict is conditioned on the evidence rather than the other way round.
    """

    summary: str = Field(max_length=400, description="What the report describes, in one or two sentences")
    claimed_identity: _required_text("Who the sender or caller claims to be, or 'none'")
    requested_action: _required_text("What the target is asked to do, in a few words, or 'none'")
    pretext: _required_text("The cover story used, at most 8 words (e.g. 'new invoice portal rollout'), or 'none'")
    targeted_group: _required_text(
        "Department being targeted: finance, hr, operations, sales, it, executive, or 'none'"
    )
    red_flags: list[RedFlag] = Field(default_factory=list, max_length=8)
    insufficient_evidence: bool = Field(False, description="True when the report lacks the details needed to judge it")
    intent: Intent
    suggested_risk: Literal["low", "medium", "high", "critical"]


# ---------------------------------------------------------------- trace

TraceStatus = Literal["pass", "raised", "blocked", "fallback", "skipped"]


class TraceStep(Model):
    node: str  # matches a node id on the architecture page
    status: TraceStatus
    detail: str
    ms: float = 0.0


# ---------------------------------------------------------------- assessment

LLMStatus = Literal["pending", "ok", "retried_ok", "schema_failed", "disabled", "error"]
TriageStatus = Literal["pending_model", "auto_triaged", "manual_queue", "analyst_reviewed"]


class RiskChange(Model):
    at: datetime
    by: str  # "rules", "model", "campaign", or an analyst name
    from_risk: RiskLevel | None
    to_risk: RiskLevel
    reason: str


class Assessment(Model):
    report_id: str
    rules: RuleResult
    llm: LLMAssessment | None = None
    llm_status: LLMStatus
    model: str | None = None
    dropped_flags: list[RedFlag] = Field(default_factory=list)  # model quotes not found in the report
    final_risk: RiskLevel
    status: TriageStatus
    risk_history: list[RiskChange] = Field(default_factory=list)
    trace: list[TraceStep] = Field(default_factory=list)


# ---------------------------------------------------------------- campaigns and actions

LinkKind = Literal["indicator", "story"]
LinkStatus = Literal["auto", "suggested", "confirmed", "rejected"]


class Link(Model):
    a: str
    b: str
    kind: LinkKind
    basis: str  # the shared indicator, or why the stories match
    score: float = 1.0
    status: LinkStatus


ActionKind = Literal["purge_email", "block_teams_account", "warn_helpdesk", "notify_group"]
ActionStatus = Literal["proposed", "approved", "rejected", "executed", "blocked"]


class ProposedAction(Model):
    id: str
    campaign_id: str
    kind: str  # validated by the gateway against the allow-list, so kept as str here on purpose
    target: str
    message: str
    rationale: str
    status: ActionStatus = "proposed"
    decided_by: str | None = None
    decided_at: datetime | None = None
    decision_reason: str | None = None


class Campaign(Model):
    id: str
    name: str
    report_ids: list[str]
    channels: list[Channel]
    target_group: str | None = None
    risk: RiskLevel
    risk_reason: str
    first_seen: datetime
    linked_at: datetime | None = None
    status: Literal["active", "contained", "closed"] = "active"
    links: list[Link] = Field(default_factory=list)
