# Triage360

**Cross-channel social-engineering triage.** Employees report suspicious emails, help-desk calls and Teams messages. Triage360 links those separate reports into one campaign while it is still happening, then drafts a response that a SOC analyst approves action by action.

INFO 7375 *Architecting Enterprise AI Systems*, Fall 2026. Team: Abdul Muqeet Mohammed, Pradyumna Reddy Cherla, Swathi Jinka Radhakrishna.

> Prototype. Fictional company (Northwind Logistics), synthetic data only. Nothing connects to a real mailbox, phone system or Teams tenant. Every action is simulated.

## What it does

1. **Normalises** each report (email, help-desk ticket, Teams message) into one format and **masks** codes, passwords and employee phone numbers.
2. **Scores** it with 17 explainable rules in milliseconds (the real-time path).
3. **Reads** it with a local language model (the near-real-time path). The model's output is untrusted until it passes three checks:
   - a schema check;
   - a grounding check: every quoted piece of evidence must appear in the report;
   - a **raise-only** policy: the model can never lower risk.
4. **Links** reports into campaigns:
   - shared indicators link automatically;
   - similar stories are suggested links that an analyst confirms.
5. **Warns the help desk live** when a new call matches an active campaign.
6. **Drafts a response** (purge, block, help-desk warning, team heads-up). Each action passes an action gateway: allow-list, policy, role, then a named person with a reason.
7. **Logs** everything in a hash-chained, append-only audit log.

## Run it

Requirements:
- Python 3.12 with [uv](https://docs.astral.sh/uv/). For live calls: `cd backend && uv sync --extra live` (local Whisper speech-to-text; the ~150 MB model downloads on first use)
- Node 20+
- [Ollama](https://ollama.com) with these models pulled:

```bash
ollama pull qwen3:8b && ollama pull nomic-embed-text
./scripts/run.sh            # builds the UI once, serves everything on http://127.0.0.1:8000
```

Development (hot reload): `./scripts/dev.sh`, then open http://127.0.0.1:5173.

Settings (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `LLM_PROVIDER` | `ollama` | `ollama`, `anthropic` (needs instructor approval) or `off` (rules only) |
| `OLLAMA_MODEL` | `qwen3:8b` | Local model |
| `OLLAMA_THINK` | `1` | Thinking on: much better on help-desk tickets, about 5× slower |
| `LLM_PROVIDER=recorded` | | Replays the model's saved answers from `RECORDED_RESULTS` (default `results/v1.json`). Use it for demos on a machine that can't run the model, or as a fallback on the day. Clearly labelled in the UI. |
| `EMBEDDINGS` | `1` | `0` turns off story-link embeddings (exact-indicator links only) |

## Showcase: the Command Center (`/command`)

One projector screen with four parts: the **live call** (transcript, call signals, the warning), **one attack across three channels** (reports on a timeline, joined into campaigns), **architecture, live** (each layer lights up as a report passes through it), and **live numbers** along the bottom.

1. **Play morning** replays scenario *Demo (live call)*: the emails, Marcus's call and Elena's Teams message, stopping before 9:41.
2. **Answer a call**, then a teammate calls on speakerphone as "Priya": *"I lost my phone at the airport, please move my MFA to my new number… I can't do a callback."* The warning appears about half a second after the sentence ends (speech-to-text + rules; no AI model on this path).
3. **Refuse, verify by callback**: the call becomes an ordinary ticket and the numbers update.
4. **Send trick email** delivers E-141 (a hidden instruction for the AI): watch *AI may only raise risk* turn **BLOCKED**.
5. Flip **AI on/off** (the off switch) and approve one action from the campaign page.

Fallbacks: if the microphone fails, type the caller's words into the box under the transcript (same path, minus speech-to-text). `LLM_PROVIDER=recorded` replays a real evaluation run's model answers *and* story-link vectors, so the whole demo runs on a laptop with no model.

| Variable | Default | Meaning |
|---|---|---|
| `WHISPER_MODEL` | `base.en` | Speech-to-text model (`small.en` is more accurate, slower) |
| `HOST` | `127.0.0.1` | `0.0.0.0` to show the Command Center on a second laptop |

## Demo (about 3 minutes)

1. **Overview** → **Start replay** (scenario *Demo: Finance MFA harvest*, 60×).
2. Watch three finance reports arrive by email, then a help-desk ticket and a Teams message. They link into one campaign, which goes **critical** once two channels are involved.
3. At 9:41 a caller asks the help desk to move "Priya's" MFA to a new phone. The **Help-desk console** flags it instantly: *don't reset, verify by callback*.
4. Open the campaign. Confirm the suggested story links, then approve the help-desk warning with a reason. Click **Approve all** to show that bulk approval is refused.
5. **Architecture** → trace `E-141`. The model was talked into "low" by a hidden instruction, and the raise-only policy kept the report critical.
6. **Overview** → turn the model off (kill switch). New reports go to the manual queue.

## Test and evaluate

```bash
cd backend
uv run pytest                                              # 37 unit tests, no model needed
uv run python -m triage360.eval.run --tag v1               # full evaluation with the model (~15 min)
uv run python -m triage360.eval.run --tag v1-rules-only --provider off   # baseline
```

Results go to `results/<tag>.json` and appear on the **Evaluation** page. Every percentage shows its denominator.

## Repository

```
backend/triage360/   adapters, pipeline (redact, rules, llm, assess, linker, responder, gateway), engine, api
backend/tests/       unit tests
frontend/            React + shadcn/ui analyst console and architecture page
data/seed/           synthetic Northwind data and replay scenarios
data/testset/        labels (the pipeline never reads these)
docs/process-log.md  dated record of decisions, experiments and team syncs
docs/adr/            architecture decision records
results/             evaluation runs
```
