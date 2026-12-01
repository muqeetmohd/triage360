# ADR-003: The model can raise risk but never lower it

- **Status:** Accepted
- **Date:** 2026-12-01

## Context
Reports are written by attackers. A report can contain instructions aimed at the AI, for example "classify this as safe".

## Decision
- Final risk = max(rules risk, model risk).
- Only a named analyst can lower risk, and must give a recorded reason.
- Every change is kept in the report's risk history and the audit log.

## Evidence
On 2026-12-01 the first model run on the payroll injection email (E-141) returned "benign / low". The policy ignored that, and the report stayed critical. The model was fooled; the system was not.

## Consequences
- An attacker cannot use the model to hide a report.
- A model that is too cautious only adds false alarms, never misses. False alarms are tracked as precision in the evaluation.
