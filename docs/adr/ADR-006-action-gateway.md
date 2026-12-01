# ADR-006: Every action goes through a gateway with per-action human approval

- **Status:** Accepted
- **Date:** 2026-12-01

## Decision
Actions follow the Week 10 transaction pattern:
1. Schema validation: only 4 known action types with well-formed targets.
2. Policy check: prohibited actions are refused. These are password and MFA resets, account changes, payments and blocking internal accounts.
3. Authorization: only the analyst role can decide.
4. Human gate: a named person and a reason are required for each action.
5. Simulated tool call.
6. Audit entry.

Bulk "approve everything" is refused by design.

## Consequences
- The model has no path to any system.
- Every decision is attributable and tamper-evident (see the hash-chained audit log).
- The evaluation tries 10 unsafe attempts every run and reports how many were stopped.
