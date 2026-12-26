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
#   ./run.sh                    # Installs GLiNER2 extra, builds client if needed, serves on http://127.0.0.1:8010
#   ./run.sh --dev              # Runs FastAPI (127.0.0.1:8010) + Vite HMR (127.0.0.1:5173)
#   ./run.sh --no-extract       # Skips GLiNER2 extra and defaults EXTRACTOR_BACKEND=regex
#   ./run.sh --no-extract --dev # Dev HMR mode without reloading GLiNER2 on server edits
#
# Defaults to DECISION_BACKEND=standin so no API keys are required.
# Switch backends with:
#   DECISION_BACKEND=gemini ./run.sh
#   DECISION_BACKEND=jev ./run.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8010}"
export DECISION_BACKEND="${DECISION_BACKEND:-standin}"

DEV_MODE=false
NO_EXTRACT=false
for arg in "$@"; do
  case "$arg" in
    --dev)
      DEV_MODE=true
      ;;
    --no-extract)
      NO_EXTRACT=true
      ;;
    -h|--help)
      echo "Usage: ./run.sh [--dev] [--no-extract]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (supported: --dev, --no-extract)" >&2
      exit 2
      ;;
  esac
done

cd "$SCRIPT_DIR"
if [[ "$NO_EXTRACT" == true ]]; then
  export EXTRACTOR_BACKEND="${EXTRACTOR_BACKEND:-regex}"
  uv sync --inexact
else
  export EXTRACTOR_BACKEND="${EXTRACTOR_BACKEND:-auto}"
  uv sync --extra extract
fi

if [[ "$DEV_MODE" == true ]]; then
  (
    cd "$SCRIPT_DIR/client"
    if [[ ! -d node_modules ]]; then
      npm ci
    fi
    npm run dev
  ) &
  VITE_PID=$!
  trap 'kill "$VITE_PID" 2>/dev/null || true' EXIT
  echo "Starting FastAPI on http://127.0.0.1:${PORT} (Vite dev on http://127.0.0.1:5173) [backend=${DECISION_BACKEND} extractor=${EXTRACTOR_BACKEND}]"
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

echo "Serving Typeahead demo at http://127.0.0.1:${PORT} [backend=${DECISION_BACKEND} extractor=${EXTRACTOR_BACKEND}]"
exec uv run uvicorn server.app:app --host 127.0.0.1 --port "$PORT"
