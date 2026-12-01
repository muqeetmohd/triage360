#!/usr/bin/env bash
# One command for the demo: build the UI if needed, then serve UI + API on http://127.0.0.1:8000
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -f frontend/dist/index.html ] || [ -n "${REBUILD:-}" ]; then
  (cd frontend && npm install --silent && npm run build --silent)
fi
cd backend
exec uv run uvicorn triage360.api.app:app --host 127.0.0.1 --port "${PORT:-8000}"
