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

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLIENT_DIR="$ROOT_DIR/client"
PORT="${PORT:-8010}"
FORCE_BUILD=false

if [[ "${1:-}" == "--build" ]]; then
  FORCE_BUILD=true
fi

if [[ "$FORCE_BUILD" == true || ! -f "$CLIENT_DIR/dist/index.html" ]]; then
  echo "Building Card Dealer client..."
  (
    cd "$CLIENT_DIR"
    yarn install --immutable
    yarn build
  )
fi

cd "$ROOT_DIR"
echo "Starting Card Dealer on http://127.0.0.1:${PORT} (DECISION_BACKEND=${DECISION_BACKEND:-standin})"
if [[ -d ".venv" && "${UV_NO_SYNC:-1}" == "1" ]]; then
  exec uv run --no-sync uvicorn server.app:app --host 127.0.0.1 --port "$PORT"
fi
exec uv run uvicorn server.app:app --host 127.0.0.1 --port "$PORT"
