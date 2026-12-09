#!/usr/bin/env bash
# Installa (o aggiorna) l'agent ProxPulse su un server Proxmox VE / Proxmox Backup Server.
# Copia il comando completo dal pannello ProxPulse (pulsante "Collega" del server).
set -euo pipefail

URL=""; TOKEN=""; INSECURE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --url) URL="${2%/}"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    --insecure|-k) INSECURE=1; shift ;;
    --uninstall) exec /usr/local/bin/proxpulse-agent uninstall ;;
    *) echo "Opzione sconosciuta: $1" >&2; exit 1 ;;
  esac
done

red() { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { red "Esegui come root (sul nodo Proxmox)."; exit 1; }
URL_RE='^https?://[][A-Za-z0-9._:-]+(/[A-Za-z0-9._/-]*)?$'
[[ "$URL" =~ $URL_RE ]] || { red "URL di ProxPulse non valido: '$URL'"; exit 1; }
[[ "$TOKEN" =~ ^ppa_[a-f0-9]{40}$ ]] || { red "Token non valido: copia di nuovo il comando dal pannello ProxPulse."; exit 1; }
command -v curl >/dev/null || { echo "Installo curl..."; apt-get update -qq && apt-get install -y -qq curl; }
command -v systemctl >/dev/null || { red "systemd non trovato: questo script è pensato per Proxmox VE / PBS."; exit 1; }

echo "→ Scarico l'agent da $URL"
CURL=(curl -fsSL --max-time 30)
[ "$INSECURE" = 1 ] && CURL+=(-k)
"${CURL[@]}" "$URL/agent/proxpulse-agent.sh" -o /usr/local/bin/proxpulse-agent.new
chmod 755 /usr/local/bin/proxpulse-agent.new
mv /usr/local/bin/proxpulse-agent.new /usr/local/bin/proxpulse-agent

echo "→ Salvo la configurazione in /etc/proxpulse-agent.conf"
( umask 077; printf 'PROXPULSE_URL="%s"\nPROXPULSE_TOKEN="%s"\nPROXPULSE_INSECURE=%s\n' "$URL" "$TOKEN" "$INSECURE" > /etc/proxpulse-agent.conf )

echo "→ Attivo il timer systemd (un controllo al minuto)"
cat > /etc/systemd/system/proxpulse-agent.service <<'UNIT'
[Unit]
Description=ProxPulse agent - invio stato del server
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/proxpulse-agent
Nice=10
TimeoutStartSec=300
UNIT
cat > /etc/systemd/system/proxpulse-agent.timer <<'UNIT'
[Unit]
Description=ProxPulse agent - invio ogni minuto

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=10s

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload

echo "→ Primo invio di prova"
echo
if /usr/local/bin/proxpulse-agent test; then
  systemctl enable --now proxpulse-agent.timer >/dev/null 2>&1
  echo
  green "✓ Agent installato: invierà i dati ogni minuto."
  echo "  Comandi utili:  proxpulse-agent test  |  proxpulse-agent uninstall"
else
  systemctl enable --now proxpulse-agent.timer >/dev/null 2>&1
  echo
  red "✗ L'agent è installato ma non riesce a contattare ProxPulse."
  echo "  Verifica che questo server raggiunga $URL (connessione internet, DNS, firewall in uscita)"
  echo "  e riprova con: proxpulse-agent test"
  exit 1
fi
