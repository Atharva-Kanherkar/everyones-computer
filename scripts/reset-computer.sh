#!/usr/bin/env bash
# Throw away the shared computer and boot a clean one.
set -euo pipefail
cd "$(dirname "$0")/../infra"
docker compose up -d --force-recreate sandbox
