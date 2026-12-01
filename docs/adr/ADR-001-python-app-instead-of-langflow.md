# ADR-001: Build as a Python app with a React UI, not in Langflow and Orange

- **Status:** Accepted (provisional until the team confirms)
- **Date:** 2026-12-01

## Context
The project handbook suggests building mainly with Orange, Langflow and Ollama, with Python optional. Triage360 needs four things those tools handle poorly:
- a repeatable evaluation over a fixed labelled test set;
- campaign linking across reports;
- an action gateway with per-action human approval;
- a tamper-evident audit log.

## Decision
- Build the pipeline as a small Python package (FastAPI).
- Build the analyst UI with React and shadcn/ui.
- Keep the visual "flow" story with a read-only, Langflow-style architecture page. That page can also trace a single report through the system.

## Alternatives considered
- **Langflow flow plus Python glue.** It matches the handbook more closely. But testing, linking and gating would still be Python, and the logic would be split across two places.
- **Orange for risk scoring.** There is no real labelled cross-channel dataset to train on. Deterministic rules are more explainable and easier to test with 31 cases.

## Consequences
- We have to explain why code was needed, as the handbook asks. This ADR is that explanation.
- Every teammate must be able to read the pipeline. To make that possible, the code is small, commented and covered by tests.
- The architecture page and the trace view replace Langflow's visual canvas for the demo.
