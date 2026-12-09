#!/usr/bin/env bash
# ProxPulse agent
#
# Raccoglie lo stato di questo server e lo invia a ProxPulse (HTTPS, solo in uscita):
#  - Proxmox VE (pvesh) o Proxmox Backup Server (proxmox-backup-debug): nodi, dischi SMART,
#    pool ZFS, storage/datastore, VM/CT, task falliti
#  - RAID hardware (Dell PERC, Broadcom/LSI MegaRAID, HPE Smart Array, Adaptec) e mdadm
#
# Esegue SOLO letture: nessuna modifica a VM, storage, controller o dischi.
#
# Uso:  proxpulse-agent            invia un report (lo fa il timer systemd ogni minuto)
#       proxpulse-agent test       invia un report e mostra cosa è stato rilevato
#       proxpulse-agent uninstall  rimuove l'agent
set -uo pipefail

AGENT_VERSION=2
CONF="${PROXPULSE_CONF:-/etc/proxpulse-agent.conf}"
WORKDIR="${PROXPULSE_WORKDIR:-/var/lib/proxpulse-agent}"
VERBOSE=0

case "${1:-}" in
  uninstall)
    systemctl disable --now proxpulse-agent.timer 2>/dev/null
    rm -f /etc/systemd/system/proxpulse-agent.service /etc/systemd/system/proxpulse-agent.timer
    systemctl daemon-reload 2>/dev/null
    rm -rf "$CONF" "$WORKDIR" /usr/local/bin/proxpulse-agent
    echo "Agent ProxPulse rimosso."
    exit 0 ;;
  test|-v) VERBOSE=1 ;;
  "") ;;
  *) echo "Uso: proxpulse-agent [test|uninstall]" >&2; exit 2 ;;
esac

[ -r "$CONF" ] || { echo "Configurazione $CONF mancante: reinstalla l'agent dal pannello ProxPulse." >&2; exit 1; }
# shellcheck disable=SC1090
. "$CONF"

mkdir -p "$WORKDIR" && cd "$WORKDIR" || exit 1   # storcli/perccli scrivono il loro log nella cartella corrente
OUT=$(mktemp)
trap 'rm -f "$OUT" "$OUT.gz"' EXIT

log() { if [ "$VERBOSE" = 1 ]; then echo "$@"; fi; }
section() { printf '===PP:%s===\n' "$1" >> "$OUT"; }
run() { local name=$1; shift; section "$name"; timeout 120 "$@" >> "$OUT" 2>&1; echo >> "$OUT"; }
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

PRODUCT=""
if command -v pvesh >/dev/null; then PRODUCT=pve
elif command -v proxmox-backup-debug >/dev/null; then PRODUCT=pbs
fi

# Nome del nodo secondo Proxmox (può differire dall'hostname): voce "local" di /cluster/status
NODE=""
if [ "$PRODUCT" = pve ]; then
  NODE=$(pvesh get /cluster/status --output-format json 2>/dev/null |
    perl -MJSON::PP -0ne 'for (@{ decode_json($_) }) { print $_->{name} if $_->{type} eq "node" && $_->{local} }' 2>/dev/null)
fi
[ -n "$NODE" ] || NODE=$(hostname -s 2>/dev/null || hostname)

section meta
{
  echo "agent_version=$AGENT_VERSION"
  echo "hostname=$NODE"
  echo "product=$PRODUCT"
  echo "kernel=$(uname -r)"
  [ "$PRODUCT" = pve ] && echo "pve=$(pveversion 2>/dev/null | head -1)"
  [ "$PRODUCT" = pbs ] && echo "pbs=$(proxmox-backup-manager version 2>/dev/null | head -1)"
} >> "$OUT"

# ---------------- Dati Proxmox (letti in locale, senza token) ----------------
api() {
  local p=$1; shift
  if [ "$PRODUCT" = pve ]; then run "api $p" pvesh get "$p" --output-format json "$@"
  else run "api $p" proxmox-backup-debug api get "$p" --output-format json "$@"
  fi
}
zpools() { command -v zpool >/dev/null && zpool list -H -o name 2>/dev/null; }

if [ "$PRODUCT" = pve ]; then
  log "• Proxmox VE, nodo $NODE"
  for p in /version /cluster/status /nodes /cluster/resources /cluster/tasks \
           "/nodes/$NODE/disks/list" "/nodes/$NODE/disks/zfs" "/nodes/$NODE/storage"; do
    api "$p"
  done
  [ -e /etc/pve/ceph.conf ] && api /cluster/ceph/status
  for pool in $(zpools); do api "/nodes/$NODE/disks/zfs/$pool"; done
elif [ "$PRODUCT" = pbs ]; then
  log "• Proxmox Backup Server, nodo $NODE"
  for p in /version /nodes/localhost/status /nodes/localhost/disks/list /nodes/localhost/disks/zfs /status/datastore-usage; do
    api "$p"
  done
  api /nodes/localhost/tasks --errors true --limit 50
  for pool in $(zpools); do api "/nodes/localhost/disks/zfs/$pool"; done
else
  log "• Proxmox non rilevato: invio solo lo stato RAID"
fi

# ---------------- RAID hardware e mdadm ----------------
if command -v lspci >/dev/null; then
  section lspci
  lspci -nn 2>/dev/null | grep -Ei 'raid|serial attached scsi|smart array' >> "$OUT"
fi
TOOLS=""
if STORCLI=$(find_tool storcli64 storcli perccli64 perccli /opt/MegaRAID/storcli/storcli64 /opt/MegaRAID/perccli/perccli64 /opt/MegaRAID/storcli/storcli /opt/lsi/storcli/storcli64); then
  TOOLS="$TOOLS $(basename "$STORCLI")"; log "• Trovato $STORCLI"
  run storcli_ctrl "$STORCLI" /call show all J
  run storcli_pd "$STORCLI" /call/eall/sall show all J
fi
if SSACLI=$(find_tool ssacli hpssacli /opt/smartstorageadmin/ssacli/bin/ssacli); then
  TOOLS="$TOOLS $(basename "$SSACLI")"; log "• Trovato $SSACLI"
  run ssacli_status "$SSACLI" ctrl all show status
  run ssacli_config "$SSACLI" ctrl all show config
fi
if ARCCONF=$(find_tool arcconf /usr/Arcconf/arcconf /usr/StorMan/arcconf); then
  TOOLS="$TOOLS $(basename "$ARCCONF")"; log "• Trovato $ARCCONF"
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

# ---------------- Invio ----------------
CURL_OPTS=(-sS --max-time 60 -X POST -H "Authorization: Bearer $PROXPULSE_TOKEN" -H "Content-Type: text/plain" -w '\n%{http_code}')
if command -v gzip >/dev/null && gzip -c "$OUT" > "$OUT.gz"; then
  CURL_OPTS+=(-H "Content-Encoding: gzip" --data-binary "@$OUT.gz")
else
  CURL_OPTS+=(--data-binary "@$OUT")
fi
if [ "${PROXPULSE_INSECURE:-0}" = 1 ]; then CURL_OPTS+=(-k); fi

RESP=$(curl "${CURL_OPTS[@]}" "$PROXPULSE_URL/api/agent/report" 2>&1)
CODE=$(printf '%s' "$RESP" | tail -n1)
BODY=$(printf '%s' "$RESP" | sed '$d')
case "$CODE" in
  200) log "$BODY"; exit 0 ;;
  429) log "Report ignorato: troppo ravvicinato al precedente."; exit 0 ;;
  *) echo "✗ Invio a $PROXPULSE_URL fallito (HTTP ${CODE:-?}): $BODY" >&2; exit 1 ;;
esac
