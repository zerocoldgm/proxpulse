#!/usr/bin/env bash
# Aggiorna ProxPulse all'ultima versione: sudo bash deploy/update.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
git pull --ff-only
docker compose pull -q caddy
# --pull: anche l'immagine di base (Node.js e sistema) viene presa aggiornata
docker compose build --pull -q proxpulse
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
docker compose ps
