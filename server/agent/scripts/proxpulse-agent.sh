#!/usr/bin/env bash
# ProxPulse agent
# Legge lo stato dei controller RAID hardware (Broadcom/LSI MegaRAID, Dell PERC,
# HPE Smart Array, Adaptec/Microchip) e del RAID software mdadm, e lo invia a ProxPulse.
# Esegue SOLO comandi di lettura: non modifica nulla su controller e dischi.
#
# Uso:  proxpulse-agent            invia un report (lo fa il timer systemd ogni minuto)
#       proxpulse-agent test       invia un report e mostra cosa è stato rilevato
#       proxpulse-agent uninstall  rimuove l'agent
AGENT_VERSION=1
CONF="${PROXPULSE_CONF:-/etc/proxpulse-agent.conf}"
WORKDIR="${PROXPULSE_WORKDIR:-/var/lib/proxpulse-agent}"

if [ "${1:-}" = "uninstall" ]; then
  systemctl disable --now proxpulse-agent.timer 2>/dev/null
  rm -f /etc/systemd/system/proxpulse-agent.service /etc/systemd/system/proxpulse-agent.timer
  systemctl daemon-reload 2>/dev/null
  rm -rf "$CONF" "$WORKDIR" /usr/local/bin/proxpulse-agent
  echo "Agent ProxPulse rimosso."
  exit 0
fi
VERBOSE=0
[ "${1:-}" = "test" ] || [ "${1:-}" = "-v" ] && VERBOSE=1

[ -r "$CONF" ] || { echo "Configurazione $CONF mancante: reinstalla l'agent dal pannello ProxPulse." >&2; exit 1; }
# shellcheck disable=SC1090
. "$CONF"

mkdir -p "$WORKDIR" && cd "$WORKDIR" || exit 1   # storcli/perccli scrivono il loro log nella cartella corrente
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT

find_tool() {
  local t p
  for t in "$@"; do
    if [[ "$t" == /* ]]; then
      [ -x "$t" ] && { echo "$t"; return 0; }
    else
      p=$(command -v "$t" 2>/dev/null) && { echo "$p"; return 0; }
    fi
  done
  return 1
}
section() { printf '===PP:%s===\n' "$1" >> "$OUT"; }
run() { local name=$1; shift; section "$name"; timeout 120 "$@" >> "$OUT" 2>&1; echo >> "$OUT"; }
log() { [ "$VERBOSE" = 1 ] && echo "$@"; }

section meta
{
  echo "agent_version=$AGENT_VERSION"
  echo "hostname=$(hostname -s 2>/dev/null || hostname)"
  echo "kernel=$(uname -r)"
  command -v pveversion >/dev/null && echo "pve=$(pveversion 2>/dev/null | head -1)"
  command -v proxmox-backup-manager >/dev/null && echo "pbs=$(proxmox-backup-manager version 2>/dev/null | head -1)"
} >> "$OUT"

if command -v lspci >/dev/null; then
  section lspci
  lspci -nn 2>/dev/null | grep -Ei 'raid|serial attached scsi|smart array' >> "$OUT"
fi

TOOLS=""
if STORCLI=$(find_tool storcli64 storcli perccli64 perccli /opt/MegaRAID/storcli/storcli64 /opt/MegaRAID/perccli/perccli64 /opt/MegaRAID/storcli/storcli /opt/lsi/storcli/storcli64); then
  TOOLS="$TOOLS $(basename "$STORCLI")"
  log "• Trovato $STORCLI"
  run storcli_ctrl "$STORCLI" /call show all J
  run storcli_pd "$STORCLI" /call/eall/sall show all J
fi
if SSACLI=$(find_tool ssacli hpssacli /opt/smartstorageadmin/ssacli/bin/ssacli); then
  TOOLS="$TOOLS $(basename "$SSACLI")"
  log "• Trovato $SSACLI"
  run ssacli_status "$SSACLI" ctrl all show status
  run ssacli_config "$SSACLI" ctrl all show config
fi
if ARCCONF=$(find_tool arcconf /usr/Arcconf/arcconf /usr/StorMan/arcconf); then
  TOOLS="$TOOLS $(basename "$ARCCONF")"
  log "• Trovato $ARCCONF"
  n=$("$ARCCONF" LIST 2>/dev/null | awk -F: '/Controllers found/ {gsub(/[^0-9]/,"",$2); print $2}')
  for i in $(seq 1 "${n:-0}"); do run "arcconf_$i" "$ARCCONF" GETCONFIG "$i" AL; done
fi
if [ -r /proc/mdstat ] && grep -q '^md' /proc/mdstat; then
  log "• Trovato RAID software mdadm"
  section mdstat
  cat /proc/mdstat >> "$OUT"
fi
section tools
echo "$TOOLS" >> "$OUT"

CURL_OPTS=(-sS --max-time 30 -X POST -H "Authorization: Bearer $PROXPULSE_TOKEN" -H "Content-Type: text/plain" --data-binary "@$OUT" -w '\n%{http_code}')
[ "${PROXPULSE_INSECURE:-0}" = 1 ] && CURL_OPTS+=(-k)
RESP=$(curl "${CURL_OPTS[@]}" "$PROXPULSE_URL/api/agent/report" 2>&1)
CODE=$(printf '%s' "$RESP" | tail -n1)
BODY=$(printf '%s' "$RESP" | sed '$d')
if [ "$CODE" != "200" ]; then
  echo "✗ Invio a $PROXPULSE_URL fallito (HTTP ${CODE:-?}): $BODY" >&2
  exit 1
fi
log "$BODY"
exit 0
