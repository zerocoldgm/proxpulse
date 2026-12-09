#!/usr/bin/env bash
# Aggiorna ProxPulse all'ultima versione: sudo bash deploy/update.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
git pull --ff-only
docker compose pull -q caddy
docker compose up -d --build --remove-orphans
docker image prune -f >/dev/null
docker compose ps
