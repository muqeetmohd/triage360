"""The fictional organisation: employees, internal domains, known vendors and the blocklist."""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache

from .config import SEED_DIR


@dataclass(frozen=True)
class Employee:
    id: str
    name: str
    dept: str
    title: str
    phone: str


@dataclass(frozen=True)
class Org:
    company: str
    internal_domains: frozenset[str]
    tenant: str
    employees: dict[str, Employee]
    vendor_domains: dict[str, str]  # domain -> vendor name
    brand_tokens: tuple[str, ...]  # names an attacker would put in a fake domain
    blocklist_domains: frozenset[str]
    blocklist_phones: frozenset[str]
    blocklist_accounts: frozenset[str]

    @property
    def protected_domains(self) -> frozenset[str]:
        """Domains an attacker would imitate: ours and our vendors'."""
        return self.internal_domains | frozenset(self.vendor_domains)

    @property
    def employee_phones(self) -> frozenset[str]:
        return frozenset(e.phone for e in self.employees.values())

    @staticmethod
    def _under(domain: str | None, parents: frozenset[str]) -> bool:
        """True for the domain itself or any subdomain of it (benefits.example.com -> example.com)."""
        if not domain:
            return False
        d = domain.lower()
        return any(d == p or d.endswith("." + p) for p in parents)

    def is_internal(self, domain: str | None) -> bool:
        return self._under(domain, self.internal_domains)

    def is_trusted(self, domain: str | None) -> bool:
        """Internal or a known vendor: never used as a campaign-linking indicator."""
        return self._under(domain, self.protected_domains)

    def dept_of(self, employee_id: str | None) -> str | None:
        e = self.employees.get(employee_id or "")
        return e.dept if e else None

    def find_by_name(self, name: str | None) -> Employee | None:
        if not name:
            return None
        n = name.strip().lower()
        return next((e for e in self.employees.values() if e.name.lower() == n), None)


@lru_cache(maxsize=1)
def load_org() -> Org:
    raw = json.loads((SEED_DIR / "org.json").read_text())
    emps = {e["id"]: Employee(**e) for e in raw["employees"]}
    bl = raw.get("blocklist", {})
    return Org(
        company=raw["company"],
        internal_domains=frozenset(d.lower() for d in raw["domains"]),
        tenant=raw["tenant"],
        employees=emps,
        vendor_domains={v["domain"].lower(): v["name"] for v in raw["vendors"]},
        brand_tokens=tuple(t.lower() for t in raw.get("brand_tokens", [])),
        blocklist_domains=frozenset(d.lower() for d in bl.get("domains", [])),
        blocklist_phones=frozenset(bl.get("phones", [])),
        blocklist_accounts=frozenset(a.lower() for a in bl.get("accounts", [])),
    )
