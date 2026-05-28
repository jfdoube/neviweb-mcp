#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -f dist/index.js ]]; then
  echo "Run npm run build first" >&2
  exit 1
fi

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

init='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke","version":"1.0.0"}}}'
list='{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'

printf '%s\n' "$init" "$list" | node dist/index.js | head -20

if [[ -n "${NEVIWEB_EMAIL:-}" && -n "${NEVIWEB_PASSWORD:-}" ]]; then
  call='{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"neviweb_get_locations","arguments":{}}}'
  printf '%s\n' "$init" "$call" | node dist/index.js | tail -5
else
  echo "Skipping live API call (set NEVIWEB_EMAIL and NEVIWEB_PASSWORD in .env to test)"
fi
