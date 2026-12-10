#!/usr/bin/env bash
# ProxPulse agent
#
# Raccoglie lo stato di questo server e lo invia a ProxPulse (HTTPS, solo in uscita):
#  - Proxmox VE (pvesh) o Proxmox Backup Server (proxmox-backup-debug): nodi, dischi SMART,
#    pool ZFS, storage/datastore, VM/CT, task falliti, data dell'ultimo backup di ogni VM/CT
#  - RAID hardware (Dell PERC, Broadcom/LSI MegaRAID, HPE Smart Array, Adaptec) e mdadm
#
# Esegue SOLO letture: nessuna modifica a VM, storage, controller o dischi.
# Da ProxPulse accetta soltanto, e solo se attivato all'installazione, una nuova versione di questo
# script firmata con la chiave salvata sul nodo (vedi self_update).
#
# Uso:  proxpulse-agent            invia un report (lo fa il timer systemd ogni minuto)
#       proxpulse-agent test       invia un report e mostra cosa è stato rilevato
#       proxpulse-agent update     aggiorna l'agent all'ultima versione, su tutti i nodi del cluster
#       proxpulse-agent uninstall  rimuove l'agent
set -uo pipefail
umask 077   # report, cache e file temporanei leggibili solo da root

AGENT_VERSION=7
ROOT="${PROXPULSE_ROOT:-}"   # cartella usata al posto di / : serve solo alle prove automatiche
BIN="$ROOT/usr/local/bin/proxpulse-agent"
CONF="$ROOT/etc/proxpulse-agent.conf"
UNIT="$ROOT/etc/systemd/system/proxpulse-agent"
WORKDIR="$ROOT/var/lib/proxpulse-agent"
VERBOSE=0
UPDATE=0

case "${1:-}" in
  uninstall)
    systemctl disable --now proxpulse-agent.timer 2>/dev/null
    rm -f "$UNIT.service" "$UNIT.timer"
    systemctl daemon-reload 2>/dev/null
    rm -rf "$CONF" "$WORKDIR" "$BIN"
    echo "Agent ProxPulse rimosso."
    exit 0 ;;
  update) UPDATE=1 ;;
  test|-v) VERBOSE=1 ;;
  "") ;;
  *) echo "Uso: proxpulse-agent [test|update|uninstall]" >&2; exit 2 ;;
esac

[ -r "$CONF" ] || { echo "Configurazione $CONF mancante: reinstalla l'agent dal pannello ProxPulse." >&2; exit 1; }
# shellcheck disable=SC1090
. "$CONF"

# Aggiornamento: scarica da ProxPulse l'installazione e la esegue con l'indirizzo e il token già
# salvati qui, su tutti i nodi del cluster. Parte solo a mano, da root su questo nodo: l'agent non
# esegue mai nulla su richiesta del server.
if [ "$UPDATE" = 1 ]; then
  FETCH=(curl -fsSL --max-time 30)
  [ "${PROXPULSE_INSECURE:-0}" = 1 ] && FETCH+=(-k)
  if ! mkdir -p "$WORKDIR" || ! "${FETCH[@]}" "$PROXPULSE_URL/agent/install.sh" -o "$WORKDIR/install.sh"; then
    echo "✗ Non riesco a scaricare l'aggiornamento da $PROXPULSE_URL" >&2
    exit 1
  fi
  exec bash "$WORKDIR/install.sh" --all-nodes
fi

mkdir -p "$WORKDIR" && cd "$WORKDIR" || exit 1   # storcli/perccli scrivono il loro log nella cartella corrente
OUT=$(mktemp)
trap 'rm -f "$OUT" "$OUT.gz" "$OUT.hdr"' EXIT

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
  [ -n "${PROXPULSE_UPDATE_KEY:-}" ] && echo "update_key=$PROXPULSE_UPDATE_KEY"
  [ -s "$WORKDIR/update-failed" ] && echo "update_error=$(head -c 20 "$WORKDIR/update-failed" | tr -cd 'a-z')"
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

# Sezione riletta al massimo ogni MAXAGE secondi: l'elenco dei backup cambia di rado e leggerlo
# ogni minuto peserebbe sugli storage (es. un PBS remoto). Con "test" viene sempre riletta.
cached() {
  local name=$1 maxage=$2 file age
  shift 2
  file="$WORKDIR/cache-$(printf '%s' "$name" | tr -c 'A-Za-z0-9._-' '_')"
  age=$(( $(date +%s) - $(stat -c %Y "$file" 2>/dev/null || echo 0) ))
  section "$name"
  if [ -s "$file" ] && [ "$age" -lt "$maxage" ] && [ "$VERBOSE" = 0 ]; then
    cat "$file" >> "$OUT"
  elif "$@" > "$file.tmp" 2>&1; then
    mv "$file.tmp" "$file" && cat "$file" >> "$OUT"
  else
    cat "$file.tmp" >> "$OUT"; rm -f "$file.tmp"   # errore: inviato com'è, non salvato
  fi
  echo >> "$OUT"
}
# Stampa il campo $1 degli elementi di un array JSON che soddisfano la condizione perl $2
json_names() { perl -MJSON::PP -0ne "print \"\$_->{$1}\n\" for grep { $2 } @{ decode_json(\$_) }" 2>/dev/null; }

# Storage del nodo che contengono backup (attivi)
backup_storages() {
  pvesh get "/nodes/$NODE/storage" --content backup --enabled 1 --output-format json 2>/dev/null |
    json_names storage '$_->{active}'
}
# Per ogni VM/CT solo il backup più recente: bastano vmid e data
latest_backups() {
  timeout 120 pvesh get "/nodes/$NODE/storage/$1/content" --content backup --output-format json |
    perl -MJSON::PP -0ne 'my %l; for (@{ decode_json($_) }) { my $v = $_->{vmid}; next unless defined $v && $_->{ctime};
      $l{$v} = $_->{ctime} if ($l{$v} // 0) < $_->{ctime} }
      print encode_json([map { { vmid => $_ + 0, ctime => $l{$_} } } sort keys %l])'
}

if [ "$PRODUCT" = pve ]; then
  log "• Agent versione $AGENT_VERSION su Proxmox VE, nodo $NODE"
  for p in /version /cluster/status /nodes /cluster/resources /cluster/tasks \
           "/nodes/$NODE/disks/list" "/nodes/$NODE/disks/zfs" "/nodes/$NODE/storage"; do
    api "$p"
  done
  [ -e /etc/pve/ceph.conf ] && api /cluster/ceph/status
  for pool in $(zpools); do api "/nodes/$NODE/disks/zfs/$pool"; done
  api /cluster/backup-info/not-backed-up
  for st in $(backup_storages); do cached "api /nodes/$NODE/storage/$st/content" 1800 latest_backups "$st"; done
elif [ "$PRODUCT" = pbs ]; then
  log "• Agent versione $AGENT_VERSION su Proxmox Backup Server, nodo $NODE"
  for p in /version /nodes/localhost/status /nodes/localhost/disks/list /nodes/localhost/disks/zfs /status/datastore-usage; do
    api "$p"
  done
  api /nodes/localhost/tasks --errors true --limit 50
  for pool in $(zpools); do api "/nodes/localhost/disks/zfs/$pool"; done
  for store in $(proxmox-backup-debug api get /admin/datastore --output-format json 2>/dev/null | json_names store 1); do
    cached "api /admin/datastore/$store/groups" 600 \
      timeout 120 proxmox-backup-debug api get "/admin/datastore/$store/groups" --output-format json
  done
else
  log "• Agent versione $AGENT_VERSION, Proxmox non rilevato: invio solo lo stato RAID"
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
URL_RE='^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?$'
BODY_OPTS=(-H "Content-Type: text/plain")
if command -v gzip >/dev/null && gzip -c "$OUT" > "$OUT.gz"; then
  BODY_OPTS+=(-H "Content-Encoding: gzip" --data-binary "@$OUT.gz")
else
  BODY_OPTS+=(--data-binary "@$OUT")
fi

# Valore di un'intestazione nella risposta di ProxPulse (maiuscole e minuscole non contano).
header() { tr -d '\r' < "$OUT.hdr" | sed -n "s/^$1: *//Ip" | tail -n1; }

# send URL INSECURE: invia il report; imposta CODE, BODY, MOVE_TO (nuovo indirizzo indicato dal server)
# e UPDATE_TO (versione che il pannello propone di installare).
# Il token passa a curl dallo standard input (-K -), non dalla riga di comando: non compare in "ps".
send() {
  local opts=(-sS --max-time 60 -X POST -K - "${BODY_OPTS[@]}" -D "$OUT.hdr" -w '\n%{http_code}')
  [ "$2" = 1 ] && opts+=(-k)
  : > "$OUT.hdr"
  local resp
  resp=$(printf 'header = "Authorization: Bearer %s"\n' "$PROXPULSE_TOKEN" |
    curl "${opts[@]}" "$1/api/agent/report" 2>&1)
  CODE=$(printf '%s' "$resp" | tail -n1)
  BODY=$(printf '%s' "$resp" | sed '$d')
  MOVE_TO=$(header X-ProxPulse-Move-To)
  UPDATE_TO=$(header X-ProxPulse-Update)
}

# ProxPulse è stato spostato su un nuovo indirizzo: l'agent lo prova e, se il nuovo server
# accetta il suo token, lo salva nella configurazione. Mai da HTTPS verso HTTP.
move_to() {
  local new=${1%/}
  [[ "$new" =~ $URL_RE ]] && [ "$new" != "$PROXPULSE_URL" ] || return 0
  if [[ "$PROXPULSE_URL" == https://* && "$new" != https://* ]]; then return 0; fi
  send "$new" 0
  if [ "$CODE" != 200 ]; then
    echo "ProxPulse indica il nuovo indirizzo $new, ma non risponde ancora (HTTP ${CODE:-?}): riprovo al prossimo invio." >&2
    return 0
  fi
  local tmp
  tmp=$(mktemp "$CONF.XXXX") || return 0
  sed -e "s#^PROXPULSE_URL=.*#PROXPULSE_URL=\"$new\"#" -e 's#^PROXPULSE_INSECURE=.*#PROXPULSE_INSECURE=0#' "$CONF" > "$tmp" &&
    chmod 600 "$tmp" && mv "$tmp" "$CONF"
  echo "Agent spostato sul nuovo indirizzo di ProxPulse: $new"
}

# Aggiornamento proposto dal pannello ProxPulse. Vale solo se all'installazione su questo nodo è stata
# indicata una chiave di firma (PROXPULSE_UPDATE_KEY). Il nuovo script viene installato soltanto se è
# firmato con quella chiave ed è una versione successiva a questa: chi controlla ProxPulse può
# riproporre una versione che hai firmato tu, non far eseguire codice suo né tornare a una vecchia.
# Dopo un rifiuto si riprova al massimo una volta l'ora; il motivo viene comunicato a ProxPulse.
self_update() {
  local offered=$1 new="$WORKDIR/update" failed="$WORKDIR/update-failed" why="" version=""
  [ -n "${PROXPULSE_UPDATE_KEY:-}" ] || return 0
  [[ "$offered" =~ ^[0-9]{1,4}$ ]] || return 0
  [ "$offered" -gt "$AGENT_VERSION" ] || return 0
  if [ -e "$failed" ] && [ $(($(date +%s) - $(stat -c %Y "$failed"))) -lt 3600 ]; then return 0; fi

  local fetch=(curl -fsSL --max-time 30 --max-filesize 1000000)
  [ "${PROXPULSE_INSECURE:-0}" = 1 ] && fetch+=(-k)
  printf 'proxpulse ssh-ed25519 %s\n' "$PROXPULSE_UPDATE_KEY" > "$new.signers"
  if ! "${fetch[@]}" "$PROXPULSE_URL/agent/proxpulse-agent.sh" -o "$new" 2>/dev/null ||
    ! "${fetch[@]}" "$PROXPULSE_URL/agent/proxpulse-agent.sh.sig" -o "$new.sig" 2>/dev/null; then
    why=download
  elif ! ssh-keygen -Y verify -f "$new.signers" -I proxpulse -n proxpulse-agent -s "$new.sig" < "$new" >/dev/null 2>&1; then
    why=signature
  else
    version=$(sed -n 's/^AGENT_VERSION=\([0-9]\{1,4\}\)$/\1/p' "$new" | head -n1)
    if [ "${version:-0}" -le "$AGENT_VERSION" ] || ! bash -n "$new" 2>/dev/null; then why=version; fi
  fi

  if [ -z "$why" ] && cp "$new" "$BIN.new" && chmod 755 "$BIN.new" && mv "$BIN.new" "$BIN"; then
    rm -f "$failed"
    echo "Agent aggiornato dalla versione $AGENT_VERSION alla $version (firma verificata)."
  else
    echo "${why:-download}" > "$failed"
    echo "✗ Aggiornamento proposto da ProxPulse non installato (${why:-download})." >&2
  fi
  rm -f "$new" "$new.sig" "$new.signers"
}

send "$PROXPULSE_URL" "${PROXPULSE_INSECURE:-0}"
OFFERED=$UPDATE_TO
case "$CODE" in
  200)
    log "$BODY"
    if [ -n "${PROXPULSE_UPDATE_KEY:-}" ]; then log "• Aggiornamento dal pannello: attivo, solo versioni firmate con la chiave di questo nodo"
    else log "• Aggiornamento dal pannello: non attivo su questo nodo"; fi
    [ -n "$MOVE_TO" ] && move_to "$MOVE_TO"
    [ -n "$OFFERED" ] && self_update "$OFFERED"
    exit 0 ;;
  429) log "Report ignorato: troppo ravvicinato al precedente."; exit 0 ;;
  *) echo "✗ Invio a $PROXPULSE_URL fallito (HTTP ${CODE:-?}): $BODY" >&2; exit 1 ;;
esac
