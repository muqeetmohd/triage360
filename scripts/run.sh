#!/usr/bin/env bash
# One command for the demo: build the UI if needed, then serve UI + API on http://127.0.0.1:8000
set -euo pipefail
cd "$(dirname "$0")/.."
# secrets and settings (e.g. ANTHROPIC_API_KEY, LLM_PROVIDER) live in .env, which git ignores
# values set on the command line win over .env, e.g. LLM_PROVIDER=recorded scripts/run.sh
if [ -f .env ]; then pre="$(export -p)"; set -a; . ./.env; set +a; eval "$pre"; fi
if [ ! -f frontend/dist/index.html ] || [ -n "${REBUILD:-}" ]; then
  (cd frontend && npm install --silent && npm run build --silent)
fi
cd backend
# HOST=0.0.0.0 lets a second laptop on the same network open the Command Center (display only:
# browsers allow the microphone only on localhost or https, so the mic stays on this machine)
exec uv run uvicorn triage360.api.app:app --host "${HOST:-127.0.0.1}" --port "${PORT:-8000}"
