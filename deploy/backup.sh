#!/usr/bin/env bash
# Crea subito un backup cifrato di ProxPulse (sedi, token degli agent, impostazioni):
#   bash deploy/backup.sh
# Il file finisce in backups/: copialo fuori dalla VPS (es. scp dal tuo PC).
# Per ripristinarlo su un nuovo server:  bash deploy/install-vps.sh --restore FILE
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
[ -f .env ] || die "ProxPulse non è installato in questa cartella"
[ -n "$(docker compose ps -q proxpulse 2>/dev/null)" ] || die "ProxPulse non è in esecuzione (docker compose up -d)"

echo "Passphrase per cifrare il backup (Invio = la stessa dei backup automatici)."
read -r -s -p "Passphrase: " PASS; echo
if [ -z "$PASS" ]; then
  PASS=$(sed -n 's/^BACKUP_PASSPHRASE=//p' .env | tail -n1)
  [ -n "$PASS" ] || die "Nessuna passphrase dei backup automatici in .env: scrivine una"
else
  read -r -s -p "Ripeti la passphrase: " PASS2; echo
  [ "$PASS" = "$PASS2" ] || die "Le passphrase non coincidono"
fi

umask 077
mkdir -p backups
OUT="backups/proxpulse-$(date +%Y-%m-%d-%H%M).ppbak"
if ! printf '%s\n' "$PASS" | docker compose exec -T proxpulse node server/cli/backup.js create >"$OUT.tmp"; then
  rm -f "$OUT.tmp"
  die "Backup non riuscito"
fi
mv "$OUT.tmp" "$OUT"

printf '\033[32m✓\033[0m Backup creato: %s\n' "$PWD/$OUT"
echo "  Copialo sul tuo PC, ad esempio:  scp root@IP-DELLA-VPS:$PWD/$OUT ."
