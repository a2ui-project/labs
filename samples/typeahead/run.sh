#!/usr/bin/env bash
# Copyright 2024 Google LLC
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     https://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# One-command launcher for the Typeahead decision-model demo.
#
# Usage:
#   ./run.sh          # Builds client if needed and serves on http://127.0.0.1:8010
#   ./run.sh --dev    # Runs FastAPI (127.0.0.1:8010) + Vite HMR (127.0.0.1:5173)
#
# Defaults to DECISION_BACKEND=standin so no API keys are required.
# Switch backends with:
#   DECISION_BACKEND=gemini ./run.sh
#   DECISION_BACKEND=jev ./run.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8010}"
export DECISION_BACKEND="${DECISION_BACKEND:-standin}"

cd "$SCRIPT_DIR"
uv sync

if [[ "${1:-}" == "--dev" ]]; then
  (
    cd "$SCRIPT_DIR/client"
    if [[ ! -d node_modules ]]; then
      npm ci
    fi
    npm run dev
  ) &
  VITE_PID=$!
  trap 'kill "$VITE_PID" 2>/dev/null || true' EXIT
  echo "Starting FastAPI on http://127.0.0.1:${PORT} (Vite dev on http://127.0.0.1:5173) [backend=${DECISION_BACKEND}]"
  exec uv run uvicorn server.app:app --reload --host 127.0.0.1 --port "$PORT"
fi

if [[ ! -f "$SCRIPT_DIR/client/dist/index.html" ]]; then
  echo "Building client bundle..."
  (
    cd "$SCRIPT_DIR/client"
    if [[ ! -d node_modules ]]; then
      npm ci
    fi
    npm run build
  )
fi

echo "Serving Typeahead demo at http://127.0.0.1:${PORT} [backend=${DECISION_BACKEND}]"
exec uv run uvicorn server.app:app --host 127.0.0.1 --port "$PORT"
