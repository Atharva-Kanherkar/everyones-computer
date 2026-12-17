#!/usr/bin/env bash
# Usage: scripts/admin.sh pause|resume|skip
set -euo pipefail
cd "$(dirname "$0")/.."
TOKEN=$(grep -E '^ADMIN_TOKEN=' .env | cut -d= -f2-)
PORT=$(grep -E '^PORT=' .env | cut -d= -f2- || true)
curl -fsS -X POST -H "x-admin-token: $TOKEN" "http://localhost:${PORT:-3000}/admin/$1" && echo
