#!/usr/bin/env bash
# Development: API with auto-reload on :8000 and the Vite dev server on :5173 (proxies /api)
set -euo pipefail
cd "$(dirname "$0")/.."
# secrets and settings (e.g. ANTHROPIC_API_KEY, LLM_PROVIDER) live in .env, which git ignores
if [ -f .env ]; then set -a; . ./.env; set +a; fi
(cd backend && uv run uvicorn triage360.api.app:app --reload --port 8000) &
API=$!
trap 'kill $API 2>/dev/null' EXIT
cd frontend && npm run dev
