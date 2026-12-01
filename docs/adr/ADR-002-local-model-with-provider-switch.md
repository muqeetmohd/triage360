# ADR-002: Local model by default, behind a one-line provider switch

- **Status:** Accepted
- **Date:** 2026-12-01

## Context
Reports contain employee names and message content. The handbook requires instructor approval before using an external model or service.

## Decision
- `LLM_PROVIDER=ollama|anthropic|off` selects the model. The rest of the code calls one interface.
- The default is `qwen3:8b` running locally through Ollama, with structured JSON output.
- Embeddings always come from the local `nomic-embed-text` model.
- The Claude API option stays disabled until the instructor approves an external model.

## Alternatives considered
- **Claude API from day one.** Better judgement and lower latency, but we would be building on an unapproved external service.
- **The smaller local model already installed (`llama3.2:1b`).** Too weak for judging help-desk tickets.

## Consequences
- "No report content leaves the company" is a true statement for the security pitch.
- The local model is slow with thinking on (about 20–55 s per report on a laptop). ADR-005 handles this.
- `off` is also the kill switch: rules only, and every report goes to the manual queue.
