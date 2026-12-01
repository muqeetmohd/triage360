# ADR-005: Two-speed triage: rules in real time, the model in near real time

- **Status:** Accepted
- **Date:** 2026-12-01

## Context
With thinking on, the local model takes about 20–55 s per report. A help-desk agent on a live call cannot wait that long.

## Decision
- **Real-time path (milliseconds):**
  1. The adapter normalises the report.
  2. Sensitive data is masked.
  3. The rules score it.
  4. The result is stored.
  5. The help-desk live check runs.
  6. Campaigns are re-linked.
  7. The UI is updated.
- **Near-real-time path (seconds):** a background worker runs the model, the schema check, the grounding check and the raise-only policy. It then re-links campaigns.
- The help-desk live check uses only rules, indicators and existing campaigns. It never waits for the model.

## Consequences
- Every report has a risk level within milliseconds. The model refines it later.
- The UI shows "Model reading…" while the worker is busy.
- This is the Week 12 batch vs near-real-time vs real-time distinction, applied to our own pipeline.
