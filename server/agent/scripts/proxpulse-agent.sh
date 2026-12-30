#!/usr/bin/env bash
# ProxPulse agent
#
# Raccoglie lo stato di questo server e lo invia a ProxPulse (HTTPS, solo in uscita):
#  - Proxmox VE (pvesh) o Proxmox Backup Server (proxmox-backup-debug): nodi, dischi SMART,
#    pool ZFS, storage/datastore, VM/CT, task falliti, data dell'ultimo backup di ogni VM/CT
#  - RAID hardware (Dell PERC, Broadcom/LSI MegaRAID, HPE Smart Array, Adaptec) e mdadm
#
# GARANZIE DI SICUREZZA SU PROXMOX:
#  - 100% sola lettura: nessuna modifica a VM, storage, LVM (`lvs --readonly`), controller o dischi
#  - Locale neutro (`LC_ALL=C`): immune a impostazioni lingua italiane/europee (virgole/date)
#  - Isolamento systemd (Nice=19, I/O idle, CPU 15%, RAM soft 160M / max 256M, Tasks 128, OOM +1000)
#  - Budget temporale globale (65s) + timeout brevi per comando: uno storage NFS/RAID appeso non
#    blocca mai il servizio né impedisce l'invio del battito vitale
#  - Salvavita carico (Load Circuit Breaker) + cache a due velocità + backoff errori (5 min)
#  - Aggiornamento remoto solo se abilitato all'installazione, con verifica firma Ed25519 + auto-rollback
#
# Uso:  proxpulse-agent            invia un report (lo fa il timer systemd ogni minuto)
#       proxpulse-agent test       invia un report fresco (senza cache) e mostra cosa è stato rilevato
#       proxpulse-agent status     mostra versione, configurazione e stato del timer systemd
#       proxpulse-agent doctor     esegue una diagnosi completa (permessi, isolamento, tool, rete)
#       proxpulse-agent update     aggiorna l'agent all'ultima versione, su tutti i nodi del cluster
#       proxpulse-agent rollback   ripristina la versione precedente salvata prima dell'ultimo aggiornamento
#       proxpulse-agent version    stampa il numero di versione dell'agent
#       proxpulse-agent uninstall  rimuove l'agent senza lasciare residui
set -uo pipefail
umask 077   # report, cache e file temporanei leggibili solo da root
export LC_ALL=C
export PATH="${PATH:-/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin}:/usr/local/sbin:/usr/sbin:/sbin"

AGENT_VERSION=17
ROOT="${PROXPULSE_ROOT:-}"   # cartella usata al posto di / : serve solo alle prove automatiche
BIN="$ROOT/usr/local/bin/proxpulse-agent"
CONF="$ROOT/etc/proxpulse-agent.conf"
UNIT="$ROOT/etc/systemd/system/proxpulse-agent"
WORKDIR="$ROOT/var/lib/proxpulse-agent"
VERBOSE=0
UPDATE=0
START_S=$(date +%s)
START_MS=$(date +%s%3N 2>/dev/null || true)
[[ "$START_MS" =~ ^[0-9]{13,}$ ]] || START_MS=$(( START_S * 1000 ))

is_fully_isolated() {
  [ -r "$UNIT.service" ] &&
    grep -q '^OOMScoreAdjust=1000' "$UNIT.service" 2>/dev/null &&
    grep -q '^ProtectHome=yes' "$UNIT.service" 2>/dev/null &&
    grep -q '^MemoryMax=256M' "$UNIT.service" 2>/dev/null &&
    grep -q '^TasksMax=128' "$UNIT.service" 2>/dev/null &&
    grep -q '^KillMode=control-group' "$UNIT.service" 2>/dev/null
}

case "${1:-}" in
  version | --version | -V)
    printf '%s\n' "$AGENT_VERSION"
    exit 0 ;;
  rollback)
    if [ ! -f "$BIN.prev" ]; then
      echo "✗ Nessuna versione precedente disponibile per il rollback ($BIN.prev mancante)." >&2
      exit 1
    fi
    if ! bash -n "$BIN.prev" 2>/dev/null || ! grep -q '^AGENT_VERSION=[0-9]' "$BIN.prev"; then
      echo "✗ La copia precedente in $BIN.prev non è valida: rollback annullato." >&2
      exit 1
    fi
    prev_ver=$(sed -n 's/^AGENT_VERSION=\([0-9]\{1,4\}\)$/\1/p' "$BIN.prev" | head -n1)
    cp "$BIN.prev" "$BIN.restore" && chmod 755 "$BIN.restore" && mv "$BIN.restore" "$BIN" || { rm -f "$BIN.restore"; exit 1; }
    rm -f "$WORKDIR/update-failed" "$WORKDIR/update-pending"
    echo "✓ Agent ripristinato alla versione precedente (v${prev_ver:-?})."
    exit 0 ;;
  status)
    echo "ProxPulse agent v$AGENT_VERSION"
    if [ -r "$CONF" ]; then
      # shellcheck disable=SC1090
      . "$CONF"
      echo "  Server:        ${PROXPULSE_URL:-non configurato}"
      if [ -n "${PROXPULSE_TOKEN:-}" ]; then
        echo "  Token:         definitivo (ppa_…)"
      elif [ -n "${PROXPULSE_SITE_TOKEN:-}" ]; then
        echo "  Token:         registrazione sede (in attesa primo invio)"
      else
        echo "  Token:         mancante"
      fi
      if [ -n "${PROXPULSE_UPDATE_KEY:-}" ]; then
        echo "  Update remoto: attivo (firma Ed25519 verificata)"
      else
        echo "  Update remoto: non attivo (solo aggiornamento manuale)"
      fi
    else
      echo "  Config:        mancante ($CONF)"
    fi
    if [ -s "$WORKDIR/last-ok" ]; then
      echo "  Ultimo invio:  $(head -c 32 "$WORKDIR/last-ok" | tr -cd '0-9T:+-')"
    fi
    if [ -s "$WORKDIR/last-run-ms" ]; then
      echo "  Durata invio:  $(head -c 12 "$WORKDIR/last-run-ms" | tr -cd '0-9') ms"
    fi
    if [ -s "$WORKDIR/last-error" ]; then
      echo "  Errore invio:  $(head -n1 "$WORKDIR/last-error" | cut -c1-120)"
    fi
    if [ -f "$BIN.prev" ]; then
      prev_v=$(sed -n 's/^AGENT_VERSION=\([0-9]\{1,4\}\)$/\1/p' "$BIN.prev" | head -n1)
      echo "  Rollback:      disponibile (v${prev_v:-?})$([ -f "$WORKDIR/update-pending" ] && echo ' · auto-rollback armato')"
    fi
    if [ -s "$WORKDIR/update-failed" ]; then
      echo "  Errore update: $(head -c 20 "$WORKDIR/update-failed" | tr -cd 'a-z')"
    fi
    if [ -r "$UNIT.service" ]; then
      if is_fully_isolated; then
        echo "  Isolamento:    protetto (Nice=19, I/O idle, CPU 15%, RAM 160M/256M, Tasks 128, OOM +1000)"
      else
        echo "  Isolamento:    base (esegui 'proxpulse-agent update' per i limiti aggiornati)"
      fi
    fi
    if command -v systemctl >/dev/null; then
      tstate=$(systemctl is-active proxpulse-agent.timer 2>/dev/null || echo "non attivo")
      echo "  Timer systemd: $tstate"
    fi
    exit 0 ;;
  doctor)
    echo "=== ProxPulse Agent Doctor (v$AGENT_VERSION) ==="
    if [ -r "$CONF" ]; then
      perm=$(stat -c '%a' "$CONF" 2>/dev/null || echo "?")
      echo "✓ Configurazione presente ($CONF, permessi $perm)"
      # shellcheck disable=SC1090
      . "$CONF"
    else
      echo "✗ Configurazione mancante ($CONF)"
    fi
    if command -v pvesh >/dev/null; then
      echo "✓ Prodotto rilevato: Proxmox VE ($(pveversion 2>/dev/null | head -1 || echo 'PVE'))"
    elif command -v proxmox-backup-debug >/dev/null; then
      echo "✓ Prodotto rilevato: Proxmox Backup Server ($(proxmox-backup-manager version 2>/dev/null | head -1 || echo 'PBS'))"
    else
      echo "! Proxmox VE/PBS non rilevato (modalità solo RAID)"
    fi
    if is_fully_isolated; then
      echo "✓ Isolamento systemd completo (Nice=19, I/O idle, CPU 15%, RAM 160M/256M, Tasks 128, ProtectHome, OOM +1000)"
    else
      echo "! Isolamento systemd non aggiornato (esegui 'proxpulse-agent update')"
    fi
    if [ -r /proc/loadavg ]; then
      echo "• Carico nodo (1m): $(awk '{print $1}' /proc/loadavg 2>/dev/null || echo '?') ($(nproc 2>/dev/null || echo '?') core)"
    fi
    if [ -d "$WORKDIR" ]; then
      wsize=$(du -sh "$WORKDIR" 2>/dev/null | awk '{print $1}' || echo '?')
      echo "• Cache locale ($WORKDIR): $wsize"
    fi
    if command -v systemctl >/dev/null; then
      echo "• Timer systemd: $(systemctl is-active proxpulse-agent.timer 2>/dev/null || echo 'non attivo')"
    fi
    found_tools=""
    for tool in curl gzip flock timeout openssl smartctl zpool lvs perl timedatectl chronyc upsc apcaccess storcli64 storcli perccli64 perccli ssacli hpssacli arcconf; do
      command -v "$tool" >/dev/null 2>&1 && found_tools="${found_tools:+$found_tools, }$tool"
    done
    echo "• Strumenti trovati: ${found_tools:-nessuno}"
    if perl -MJSON::PP -e 1 2>/dev/null; then
      echo "✓ Perl JSON::PP disponibile"
    else
      echo "• Perl JSON::PP assente (attivo fallback integrato per PBS/SMART)"
    fi
    if [ -n "${PROXPULSE_URL:-}" ] && command -v curl >/dev/null; then
      probe=(curl -fsS --connect-timeout 5 --max-time 10 -o /dev/null -w '%{http_code} %{time_total}s')
      [ "${PROXPULSE_INSECURE:-0}" = 1 ] && probe+=(-k)
      res=$("${probe[@]}" "${PROXPULSE_URL%/}/agent/install.sh" 2>&1 || true)
      if [[ "$res" == 200* ]]; then
        echo "✓ Server ProxPulse raggiungibile (${PROXPULSE_URL%/} → HTTP $res)"
      else
        echo "✗ Server ProxPulse non raggiungibile (${PROXPULSE_URL%/} → $res)"
      fi
    fi
    [ -s "$WORKDIR/last-ok" ] && echo "• Ultimo invio riuscito: $(head -c 32 "$WORKDIR/last-ok" | tr -cd '0-9T:+-')"
    [ -s "$WORKDIR/last-run-ms" ] && echo "• Durata ultimo invio:   $(head -c 12 "$WORKDIR/last-run-ms" | tr -cd '0-9') ms"
    [ -s "$WORKDIR/last-error" ] && echo "! Ultimo errore invio:   $(head -n1 "$WORKDIR/last-error" | cut -c1-120)"
    exit 0 ;;
  uninstall)
    systemctl disable --now proxpulse-agent.timer 2>/dev/null || true
    systemctl stop proxpulse-agent.service 2>/dev/null || true
    rm -f "$UNIT.service" "$UNIT.service.new" "$UNIT.timer" "$UNIT.timer.new" "$BIN.prev" "$BIN.new" "$BIN.restore"
    systemctl daemon-reload 2>/dev/null || true
    rm -rf "$CONF" "$CONF".* "$WORKDIR" "$BIN"
    echo "Agent ProxPulse rimosso completamente."
    exit 0 ;;
  update) UPDATE=1 ;;
  test|-v) VERBOSE=1 ;;
  "") ;;
  *) echo "Uso: proxpulse-agent [test|status|doctor|update|rollback|version|uninstall]" >&2; exit 2 ;;
esac

[ -r "$CONF" ] || { echo "Configurazione $CONF mancante: reinstalla l'agent dal pannello ProxPulse." >&2; exit 1; }
# shellcheck disable=SC1090
. "$CONF"
PROXPULSE_URL="${PROXPULSE_URL:-}"
PROXPULSE_URL="${PROXPULSE_URL%/}"

SLOW_CACHE_SEC="${PROXPULSE_SLOW_CACHE:-600}"
BACKUP_CACHE_SEC="${PROXPULSE_BACKUP_CACHE:-1800}"
CERT_CACHE_SEC="${PROXPULSE_CERT_CACHE:-21600}"
FAST_TIMEOUT="${PROXPULSE_FAST_TIMEOUT:-15}"
CMD_TIMEOUT="${PROXPULSE_TIMEOUT:-25}"
MAX_WALL_SEC="${PROXPULSE_MAX_WALL:-65}"
AUTH_TOKEN="${PROXPULSE_TOKEN:-${PROXPULSE_SITE_TOKEN:-}}"
[ -n "$PROXPULSE_URL" ] || { echo "Indirizzo ProxPulse mancante in $CONF: reinstalla l'agent." >&2; exit 1; }
[ -n "$AUTH_TOKEN" ] || { echo "Token mancante in $CONF: reinstalla l'agent dal pannello ProxPulse." >&2; exit 1; }

# Aggiornamento manuale: scarica install.sh, ne verifica sintassi e integrità, poi aggiorna il cluster.
if [ "$UPDATE" = 1 ]; then
  FETCH=(curl -fsSL --connect-timeout 10 --max-time 30 --max-filesize 500000)
  [ "${PROXPULSE_INSECURE:-0}" = 1 ] && FETCH+=(-k)
  if ! mkdir -p "$WORKDIR" || ! "${FETCH[@]}" "$PROXPULSE_URL/agent/install.sh" -o "$WORKDIR/install.sh.new"; then
    rm -f "$WORKDIR/install.sh.new"
    echo "✗ Non riesco a scaricare l'aggiornamento da $PROXPULSE_URL" >&2
    exit 1
  fi
  if ! bash -n "$WORKDIR/install.sh.new" 2>/dev/null || ! grep -q 'proxpulse-agent' "$WORKDIR/install.sh.new"; then
    rm -f "$WORKDIR/install.sh.new"
    echo "✗ Il file di aggiornamento scaricato da $PROXPULSE_URL non è valido: l'agent attuale non è stato toccato." >&2
    exit 1
  fi
  mv "$WORKDIR/install.sh.new" "$WORKDIR/install.sh"
  exec bash "$WORKDIR/install.sh" --all-nodes
fi

mkdir -p "$WORKDIR" && cd "$WORKDIR" || exit 1   # storcli/perccli possono scrivere log nella cartella corrente

# Evita esecuzioni sovrapposte sugli stessi controller RAID o file di cache (timer vs "test" manuale)
if command -v flock >/dev/null; then
  exec 9>"$WORKDIR/agent.lock"
  if [ "$VERBOSE" = 1 ]; then
    flock -w 30 9 || { echo "Un altro invio dell'agent è già in corso: riprova tra qualche secondo." >&2; exit 1; }
  else
    flock -n 9 || exit 0
  fi
fi

# Pulisce eventuali file temporanei orfani lasciati da esecuzioni interrotte (es. riavvio improvviso)
find "$WORKDIR" -maxdepth 1 \( -name 'cache-*.tmp.*' -o -name 'out.*' \) -mmin +10 -delete 2>/dev/null || true

# Salvavita carico (Load Circuit Breaker): se il nodo è sotto stress estremo (es. backup/resilver/picco CPU),
# salta le sonde lente (SMART/RAID/backup) e invia solo il battito leggero usando la cache esistente.
LOAD1=""
LOAD_SHED=0
if [ -r "$ROOT/proc/loadavg" ]; then
  LOAD1=$(awk '{print $1}' "$ROOT/proc/loadavg" 2>/dev/null || true)
elif [ -z "$ROOT" ] && [ -r /proc/loadavg ]; then
  LOAD1=$(awk '{print $1}' /proc/loadavg 2>/dev/null || true)
fi
CPU_CORES=$(nproc 2>/dev/null || echo 4)
[[ "$CPU_CORES" =~ ^[0-9]+$ ]] && [ "$CPU_CORES" -gt 0 ] || CPU_CORES=4
MAX_LOAD="${PROXPULSE_MAX_LOAD:-$(( CPU_CORES * 5 / 2 ))}"
if [ -z "${PROXPULSE_MAX_LOAD:-}" ] && [ "$MAX_LOAD" -lt 8 ]; then MAX_LOAD=8; fi
if [ "$VERBOSE" = 0 ] && [ -n "$LOAD1" ] && awk -v l="$LOAD1" -v m="$MAX_LOAD" 'BEGIN { exit !(l+0 >= m+0) }' 2>/dev/null; then
  LOAD_SHED=1
fi

# Budget temporale globale: se una sonda lenta (es. NFS appeso) consuma troppo tempo,
# salta le sonde restanti e invia comunque il battito vitale ben prima di TimeoutStartSec=120.
BUDGET_CUT=0
over_budget() {
  if [ "$VERBOSE" = 0 ] && [ "$(( $(date +%s) - START_S ))" -ge "$MAX_WALL_SEC" ]; then
    BUDGET_CUT=1
    return 0
  fi
  return 1
}

make_temp() {
  mktemp "${TMPDIR:-/tmp}/proxpulse-agent.XXXXXX" 2>/dev/null || mktemp "$WORKDIR/out.XXXXXX"
}

OUT=$(make_temp) || exit 1
CLUSTER_STATUS_TMP=""
STORAGE_TMP=""
cleanup() {
  rm -f "$OUT" "$OUT.gz" "$OUT.hdr"
  [ -n "$CLUSTER_STATUS_TMP" ] && rm -f "$CLUSTER_STATUS_TMP"
  [ -n "$STORAGE_TMP" ] && rm -f "$STORAGE_TMP"
  # rimuove eventuali log prodotti da storcli/perccli/arcconf anche su versioni che ignorano "nolog"
  rm -f "$WORKDIR/MegaSAS.log" "$WORKDIR/CmdTool.log" "$WORKDIR/storcli.log" "$WORKDIR/perccli.log" "$WORKDIR/UcliEvt.log"
}
trap cleanup EXIT

TIMEOUT_KILL=(-k 5)
if command -v timeout >/dev/null; then
  TIMEOUT_HELP=$(timeout --help 2>&1 || true)
  [[ "$TIMEOUT_HELP" == *"-k"* ]] || TIMEOUT_KILL=()
  tcmd() { local secs=$1; shift; timeout ${TIMEOUT_KILL[@]+"${TIMEOUT_KILL[@]}"} "$secs" "$@"; }
else
  tcmd() { shift; "$@"; }
fi

MAX_SECTION_BYTES=2097152
log() { if [ "$VERBOSE" = 1 ]; then echo "$@"; fi; }
section() { printf '===PP:%s===\n' "$1" >> "$OUT"; }
run() {
  local name=$1 secs=$FAST_TIMEOUT
  shift
  section "$name"
  tcmd "$secs" "$@" 2>&1 | head -c "$MAX_SECTION_BYTES" >> "$OUT" || true
  echo >> "$OUT"
}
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

cache_file() { printf '%s/cache-%s' "$WORKDIR" "$(printf '%s' "$1" | tr -c 'A-Za-z0-9._-' '_')"; }

# Sezione riletta al massimo ogni MAXAGE secondi (sempre riletta con "test" o se manca la cache).
# Se un comando lento fallisce (es. NAS backup spento o controller in errore), la cache di backoff
# evita di martellare Proxmox ogni minuto: riprova dopo 5 minuti invece che ogni 60 secondi.
# Se il salvavita carico (LOAD_SHED=1) o il budget temporale è attivo, riutilizza la cache senza avviare sonde lente.
# Ogni file di cache è limitato a 2 MiB per impedire crescita incontrollata di /var/lib.
FAIL_BACKOFF_SEC="${PROXPULSE_FAIL_BACKOFF:-300}"
cached() {
  local name=$1 maxage=$2 file failfile age fail_age tmp now_s rc
  shift 2
  file=$(cache_file "$name")
  failfile="$file.fail"
  now_s=$(date +%s)
  age=$(( now_s - $(stat -c %Y "$file" 2>/dev/null || echo 0) ))
  fail_age=$(( now_s - $(stat -c %Y "$failfile" 2>/dev/null || echo 0) ))
  section "$name"
  if [ "$VERBOSE" = 0 ] && { [ "$LOAD_SHED" = 1 ] || over_budget; }; then
    [ -s "$file" ] && cat "$file" >> "$OUT"
  elif [ -s "$file" ] && [ "$age" -lt "$maxage" ] && [ "$VERBOSE" = 0 ]; then
    cat "$file" >> "$OUT"
  elif [ -f "$failfile" ] && [ "$fail_age" -lt "$FAIL_BACKOFF_SEC" ] && [ "$VERBOSE" = 0 ]; then
    cat "$failfile" >> "$OUT"
  else
    tmp="$file.tmp.$$"
    rc=0
    "$@" > "$tmp.raw" 2>&1 || rc=$?
    head -c "$MAX_SECTION_BYTES" "$tmp.raw" > "$tmp" 2>/dev/null || true
    rm -f "$tmp.raw"
    if [ "$rc" -eq 0 ]; then
      rm -f "$failfile"
      mv "$tmp" "$file" && cat "$file" >> "$OUT"
    else
      cat "$tmp" >> "$OUT"
      if [ "$VERBOSE" = 0 ]; then mv "$tmp" "$failfile" 2>/dev/null || rm -f "$tmp"
      else rm -f "$tmp"; fi
    fi
  fi
  echo >> "$OUT"
}

run_cached() {
  local name=$1 maxage=$2
  shift 2
  cached "$name" "$maxage" tcmd "$CMD_TIMEOUT" "$@"
}

# Versione Proxmox: usata come battito vitale dal collector. Non entra mai in backoff errori
# di 5 minuti e non viene saltata se la cache manca, così un riavvio di 2s di pvedaemon non fa
# risultare il server offline per 5 minuti.
collect_version_cached() {
  local file age tmp now_s rc
  file=$(cache_file "api /version")
  now_s=$(date +%s)
  age=$(( now_s - $(stat -c %Y "$file" 2>/dev/null || echo 0) ))
  section "api /version"
  if [ -s "$file" ] && [ "$VERBOSE" = 0 ] && { [ "$age" -lt "$SLOW_CACHE_SEC" ] || [ "$LOAD_SHED" = 1 ]; }; then
    cat "$file" >> "$OUT"
  else
    tmp="$file.tmp.$$"
    rc=0
    if [ "$PRODUCT" = pve ]; then
      tcmd "$FAST_TIMEOUT" pvesh get /version --output-format json > "$tmp" 2>&1 || rc=$?
    else
      tcmd "$FAST_TIMEOUT" proxmox-backup-debug api get /version --output-format json > "$tmp" 2>&1 || rc=$?
    fi
    if [ "$rc" -eq 0 ] && [ -s "$tmp" ]; then
      mv "$tmp" "$file" && cat "$file" >> "$OUT"
    else
      [ -s "$tmp" ] && cat "$tmp" >> "$OUT"
      rm -f "$tmp"
    fi
  fi
  echo >> "$OUT"
}

PRODUCT=""
if command -v pvesh >/dev/null; then PRODUCT=pve
elif command -v proxmox-backup-debug >/dev/null; then PRODUCT=pbs
fi

# Nome del nodo secondo Proxmox (può differire dall'hostname): voce "local" di /cluster/status.
# Lo stesso output viene riutilizzato sotto per evitare una seconda chiamata a pvesh ogni minuto.
NODE=""
if [ "$PRODUCT" = pve ]; then
  CLUSTER_STATUS_TMP=$(make_temp) || exit 1
  tcmd "$FAST_TIMEOUT" pvesh get /cluster/status --output-format json > "$CLUSTER_STATUS_TMP" 2>&1 || true
  NODE=$(perl -MJSON::PP -0ne 'my $a = eval { decode_json($_) }; exit 0 unless ref($a) eq "ARRAY"; for (@$a) { print $_->{name} if ref($_) eq "HASH" && ($_->{type} // "") eq "node" && $_->{local} }' < "$CLUSTER_STATUS_TMP" 2>/dev/null || true)
fi
[ -n "$NODE" ] || NODE=$(hostname -s 2>/dev/null || hostname)

# Confronto kernel attivo vs ultimo kernel installato in /boot (pure file read, <1ms)
K_RUN=$(uname -r 2>/dev/null || true)
K_LATEST=""
K_REBOOT=0
if [ -n "$K_RUN" ] && [ -d "$ROOT/boot" ]; then
  K_LATEST=$(
    for k in "$ROOT/boot"/vmlinuz-*; do
      [ -e "$k" ] || continue
      basename "$k" | sed 's/^vmlinuz-//'
    done | sort -V 2>/dev/null | tail -n1 || true
  )
  if [ -n "$K_LATEST" ] && [ "$K_LATEST" != "$K_RUN" ]; then
    K_TOP=$(printf '%s\n%s\n' "$K_RUN" "$K_LATEST" | sort -V 2>/dev/null | tail -n1 || true)
    [ "$K_TOP" = "$K_LATEST" ] && K_REBOOT=1
  fi
fi

section meta
{
  echo "agent_version=$AGENT_VERSION"
  echo "hostname=$NODE"
  echo "product=$PRODUCT"
  echo "kernel=$K_RUN"
  [ -n "$K_LATEST" ] && echo "kernel_latest=$K_LATEST"
  [ "$K_REBOOT" = 1 ] && echo "reboot_required=1"
  [ -n "${PROXPULSE_UPDATE_KEY:-}" ] && echo "update_key=$PROXPULSE_UPDATE_KEY"
  [ -s "$WORKDIR/update-failed" ] && echo "update_error=$(head -c 20 "$WORKDIR/update-failed" | tr -cd 'a-z')"
  [ "$PRODUCT" = pve ] && echo "pve=$(tcmd 8 pveversion 2>/dev/null | head -1)"
  [ "$PRODUCT" = pbs ] && echo "pbs=$(tcmd 8 proxmox-backup-manager version 2>/dev/null | head -1)"
} >> "$OUT"

# ---------------- Dati Proxmox (letti in locale, senza token) ----------------
api() {
  local p=$1; shift
  if [ "$PRODUCT" = pve ]; then run "api $p" pvesh get "$p" --output-format json "$@"
  else run "api $p" proxmox-backup-debug api get "$p" --output-format json "$@"
  fi
}
api_cached() {
  local p=$1 maxage=$2; shift 2
  if [ "$PRODUCT" = pve ]; then run_cached "api $p" "$maxage" pvesh get "$p" --output-format json "$@"
  else run_cached "api $p" "$maxage" proxmox-backup-debug api get "$p" --output-format json "$@"
  fi
}
zpools() { command -v zpool >/dev/null && tcmd 10 zpool list -H -o name 2>/dev/null || true; }

# Stampa il campo $1 degli elementi di un array JSON che soddisfano la condizione perl $2
json_names() {
  perl -MJSON::PP -0ne "my \$a = eval { decode_json(\$_) }; exit 0 unless ref(\$a) eq 'ARRAY'; print \"\$_->{$1}\n\" for grep { ref(\$_) eq 'HASH' && ($2) } @\$a" 2>/dev/null || true
}

# Per ogni VM/CT solo il backup più recente: bastano vmid e data.
# Se lo storage backup è offline o lento, propaga l'errore così cached() attiva il backoff di 5 min.
latest_backups() {
  local raw=""
  if ! raw=$(tcmd "$CMD_TIMEOUT" pvesh get "/nodes/$NODE/storage/$1/content" --content backup --output-format json 2>&1); then
    printf '%s\n' "$raw"
    return 1
  fi
  printf '%s' "$raw" | perl -MJSON::PP -0ne '
    my $arr = eval { decode_json($_) };
    if (ref($arr) ne "ARRAY") { print $_; exit 0; }
    my %l;
    for (@$arr) {
      next unless ref($_) eq "HASH";
      my $v = $_->{vmid}; next unless defined $v && $_->{ctime};
      $l{$v} = $_->{ctime} if ($l{$v} // 0) < $_->{ctime};
    }
    print encode_json([map { { vmid => $_ + 0, ctime => $l{$_} } } sort keys %l]);
  ' 2>/dev/null || printf '%s\n' "$raw"
}

# Temperature e contatori SMART pre-guasto sui dischi reali (saltando i dischi virtuali di RAID hardware
# e senza mai svegliare dischi in standby grazie a "-n standby"). Sempre eseguito in cache lenta.
# Funziona anche su Proxmox VE 6 (smartmontools 6.x senza -j) e su PBS minimal senza perl JSON::PP.
collect_disk_smart() {
  local disks_cache=$1 dev devs
  command -v smartctl >/dev/null || { echo '[]'; return 0; }
  [ -s "$disks_cache" ] || { echo '[]'; return 0; }
  devs=$(perl -MJSON::PP -0ne '
    my $arr = eval { decode_json($_) };
    exit 0 unless ref($arr) eq "ARRAY";
    my %seen; my $n = 0;
    for my $d (@$arr) {
      next unless ref($d) eq "HASH";
      my $p = $d->{devpath} || ($d->{name} ? "/dev/$d->{name}" : "");
      my $h = uc($d->{health} // $d->{status} // "");
      next if !$p || $h eq "UNKNOWN" || $seen{$p}++;
      next unless $p =~ m{^/dev/(?:sd[a-z]+|nvme[0-9]+n[0-9]+)$};
      print "$p\n";
      last if ++$n >= 32;
    }
  ' < "$disks_cache" 2>/dev/null || true)
  if [ -z "$devs" ] && ! perl -MJSON::PP -e 1 2>/dev/null; then
    devs=$(grep -oE '/dev/(sd[a-z]+|nvme[0-9]+n[0-9]+)' "$disks_cache" 2>/dev/null | sort -u | head -n 32 || true)
  fi
  [ -n "$devs" ] || { echo '[]'; return 0; }
  local use_json=0 lines="" item
  if perl -MJSON::PP -e 1 2>/dev/null && smartctl --help 2>&1 | grep -q -- '--json'; then
    use_json=1
  fi
  while IFS= read -r dev; do
    over_budget && break
    [ -b "$dev" ] || continue
    item=""
    if [ "$use_json" = 1 ]; then
      item=$(tcmd 8 smartctl -n standby -A -j "$dev" 2>/dev/null | DEV="$dev" perl -MJSON::PP -0ne '
        my $d = eval { decode_json($_) };
        exit 0 unless ref($d) eq "HASH";
        my %r = (dev => $ENV{DEV});
        if (ref($d->{temperature}) eq "HASH" && defined $d->{temperature}{current}) {
          $r{temp} = int($d->{temperature}{current});
        }
        if (ref($d->{ata_smart_attributes}) eq "HASH" && ref($d->{ata_smart_attributes}{table}) eq "ARRAY") {
          for my $a (@{$d->{ata_smart_attributes}{table}}) {
            my $id = $a->{id} // 0;
            my $raw = $a->{raw}{string} // $a->{raw}{value} // next;
            my ($v) = ($raw =~ /^(\d+)/);
            next unless defined $v;
            $r{reallocated} = $v + 0 if $id == 5;
            $r{pending} = $v + 0 if $id == 197;
            $r{uncorrectable} = $v + 0 if $id == 198;
          }
        }
        if (ref($d->{nvme_smart_health_information_log}) eq "HASH") {
          my $n = $d->{nvme_smart_health_information_log};
          $r{mediaErrors} = $n->{media_errors} + 0 if defined $n->{media_errors};
          $r{temp} = int($n->{temperature}) if !defined $r{temp} && defined $n->{temperature};
        }
        if (defined $d->{scsi_grown_defect_list}) {
          $r{reallocated} = $d->{scsi_grown_defect_list} + 0;
        }
        print encode_json(\%r), "\n" if keys(%r) > 1;
      ' 2>/dev/null || true)
    else
      # Fallback testuale puro perl-base (zero moduli esterni): copre PVE 6 / smartmontools 6.x e PBS minimal
      item=$(tcmd 8 smartctl -n standby -A "$dev" 2>/dev/null | DEV="$dev" perl -0ne '
        my ($temp, $real, $pend, $unc, $media);
        for my $line (split /\n/) {
          if ($line =~ /^\s*(5|190|194|197|198)\s+\S+\s+\S+\s+\d+\s+\d+\s+\d+\s+\S+\s+\S+\s+\S+\s+(\d+)/) {
            my ($id, $v) = ($1 + 0, $2 + 0);
            $real = $v if $id == 5;
            $temp = $v if ($id == 194 || $id == 190) && !defined $temp;
            $pend = $v if $id == 197;
            $unc  = $v if $id == 198;
          } elsif ($line =~ /^Temperature:\s+(\d+)\s+Celsius/i) {
            $temp = $1 + 0 unless defined $temp;
          } elsif ($line =~ /^Current Drive Temperature:\s+(\d+)\s+C/i) {
            $temp = $1 + 0 unless defined $temp;
          } elsif ($line =~ /^Media and Data Integrity Errors:\s+(\d+)/i) {
            $media = $1 + 0;
          } elsif ($line =~ /^Elements in grown defect list:\s+(\d+)/i) {
            $real = $1 + 0;
          }
        }
        my @parts = ("\"dev\":\"$ENV{DEV}\"");
        push @parts, "\"temp\":$temp" if defined $temp;
        push @parts, "\"reallocated\":$real" if defined $real;
        push @parts, "\"pending\":$pend" if defined $pend;
        push @parts, "\"uncorrectable\":$unc" if defined $unc;
        push @parts, "\"mediaErrors\":$media" if defined $media;
        print "{", join(",", @parts), "}\n" if @parts > 1;
      ' 2>/dev/null || true)
    fi
    [ -n "$item" ] && lines="${lines}${lines:+,}${item}"
  done <<< "$devs"
  printf '[%s]\n' "$lines"
}

# Certificato TLS attivo del nodo (scadenza, emittente, fingerprint). Cache 6 ore, 100% sola lettura.
# Usa l'API nativa Proxmox e ripiega su openssl in sola lettura (PVE 6 o CLI minimali).
collect_tls_cert() {
  local raw="" f="" cand="" fname="" end_str="" start_str="" not_after="" not_before="" issuer="" subject="" fp=""
  if [ "$PRODUCT" = pve ]; then
    raw=$(tcmd "$FAST_TIMEOUT" pvesh get "/nodes/$NODE/certificates/info" --output-format json 2>/dev/null || true)
  elif [ "$PRODUCT" = pbs ]; then
    raw=$(tcmd "$FAST_TIMEOUT" proxmox-backup-debug api get /nodes/localhost/certificates/info --output-format json 2>/dev/null || true)
  fi
  if [[ "$raw" == *"\"notafter\""* ]]; then
    printf '%s\n' "$raw"
    return 0
  fi
  command -v openssl >/dev/null || { echo '[]'; return 0; }
  if [ "$PRODUCT" = pve ]; then
    for cand in "$ROOT/etc/pve/nodes/$NODE/pveproxy-ssl.pem" "$ROOT/etc/pve/nodes/$NODE/pve-ssl.pem" "$ROOT/etc/pve/local/pve-ssl.pem"; do
      if [ -r "$cand" ]; then f="$cand"; break; fi
    done
  elif [ "$PRODUCT" = pbs ]; then
    [ -r "$ROOT/etc/proxmox-backup/proxy.pem" ] && f="$ROOT/etc/proxmox-backup/proxy.pem"
  fi
  [ -n "$f" ] || { echo '[]'; return 0; }
  fname=$(basename "$f" | tr -d '"\\\000-\037')
  end_str=$(tcmd 5 openssl x509 -in "$f" -noout -enddate 2>/dev/null | sed 's/^notAfter=//' || true)
  start_str=$(tcmd 5 openssl x509 -in "$f" -noout -startdate 2>/dev/null | sed 's/^notBefore=//' || true)
  [ -n "$end_str" ] && not_after=$(date -d "$end_str" +%s 2>/dev/null || true)
  [ -n "$start_str" ] && not_before=$(date -d "$start_str" +%s 2>/dev/null || true)
  [[ "$not_after" =~ ^[0-9]+$ ]] || { echo '[]'; return 0; }
  [[ "$not_before" =~ ^[0-9]+$ ]] || not_before=0
  issuer=$(tcmd 5 openssl x509 -in "$f" -noout -issuer 2>/dev/null | sed 's/^issuer= *//' | tr -d '"\\\000-\037' || true)
  subject=$(tcmd 5 openssl x509 -in "$f" -noout -subject 2>/dev/null | sed 's/^subject= *//' | tr -d '"\\\000-\037' || true)
  fp=$(tcmd 5 openssl x509 -in "$f" -noout -fingerprint -sha256 2>/dev/null | sed 's/^.*=//' | tr -d '"\\\000-\037 ' || true)
  printf '[{"filename":"%s","notbefore":%s,"notafter":%s,"issuer":"%s","subject":"%s","fingerprint":"%s"}]\n' \
    "$fname" "$not_before" "$not_after" "$issuer" "$subject" "$fp"
}

# Passaporto hardware (marca, modello, Service Tag, BIOS): lettura sola lettura da /sys/class/dmi/id (<1ms).
collect_hw_passport() {
  local dmi="$ROOT/sys/class/dmi/id" v="" m="" s="" b=""
  [ -d "$dmi" ] || return 0
  [ -r "$dmi/sys_vendor" ] && v=$(head -n1 "$dmi/sys_vendor" 2>/dev/null | tr -d '\r' || true)
  [ -r "$dmi/product_name" ] && m=$(head -n1 "$dmi/product_name" 2>/dev/null | tr -d '\r' || true)
  [ -r "$dmi/product_serial" ] && s=$(head -n1 "$dmi/product_serial" 2>/dev/null | tr -d '\r' || true)
  [ -r "$dmi/bios_version" ] && b=$(head -n1 "$dmi/bios_version" 2>/dev/null | tr -d '\r' || true)
  [ -n "$v" ] && printf 'vendor=%s\n' "$v"
  [ -n "$m" ] && printf 'model=%s\n' "$m"
  [ -n "$s" ] && printf 'serial=%s\n' "$s"
  [ -n "$b" ] && printf 'bios=%s\n' "$b"
}

# Schede di rete fisiche (link & velocità) + Bond/LACP: lettura pura da /sys e /proc (<2ms, zero ethtool).
collect_net_status() {
  local d="" name="" state="" speed="" bfile="" bname=""
  if [ -d "$ROOT/sys/class/net" ]; then
    for d in "$ROOT/sys/class/net"/*; do
      [ -d "$d" ] || continue
      [ -e "$d/device" ] || continue   # solo interfacce fisiche reali (salta vmbr, veth, tap, lo)
      name=$(basename "$d")
      state=""
      [ -r "$d/operstate" ] && state=$(head -n1 "$d/operstate" 2>/dev/null | tr -d '\r' || true)
      [ -n "$state" ] || state="unknown"
      speed=""
      [ -r "$d/speed" ] && speed=$({ tr -d '\r' < "$d/speed"; } 2>/dev/null || true)
      if [[ "$speed" =~ ^[0-9]+$ ]] && [ "$speed" -gt 0 ] && [ "$speed" -le 400000 ]; then
        :
      else
        speed=""
      fi
      printf 'nic|%s|%s|%s\n' "$name" "$state" "$speed"
    done
  fi
  if [ -d "$ROOT/proc/net/bonding" ]; then
    for bfile in "$ROOT/proc/net/bonding"/*; do
      [ -r "$bfile" ] || continue
      bname=$(basename "$bfile")
      awk -v bn="$bname" '
        /^Bonding Mode:/ { sub(/^Bonding Mode:[[:space:]]*/, ""); mode=$0 }
        /^Slave Interface:/ { slave=$3; total++ }
        /^MII Status:/ && slave != "" {
          if ($3 == "up") up++;
          else down = (down ? down "," : "") slave;
          slave=""
        }
        END {
          if (total > 0) printf "bond|%s|%s|%d/%d|%s\n", bn, mode, up+0, total+0, down
        }
      ' "$bfile" 2>/dev/null || true
    done
  fi
}

# Sincronizzazione orologio NTP (chrony / systemd-timesyncd, sola lettura, timeout 3s).
collect_ntp_status() {
  local synced="" offset=""
  if command -v chronyc >/dev/null 2>&1; then
    local track=""
    track=$(tcmd 3 chronyc tracking 2>/dev/null || true)
    if [ -n "$track" ]; then
      if printf '%s\n' "$track" | grep -qi 'Leap status.*Normal'; then synced="yes"; else synced="no"; fi
      offset=$(printf '%s\n' "$track" | awk '/System time/ { print $4; exit }' || true)
      printf 'source=chrony\nsynced=%s\n' "$synced"
      [ -n "$offset" ] && printf 'offset_sec=%s\n' "$offset"
      return 0
    fi
  fi
  if command -v timedatectl >/dev/null 2>&1; then
    synced=$(tcmd 3 timedatectl show -p NTPSynchronized --value 2>/dev/null | tr -d '\r' || true)
    if [ "$synced" = "yes" ] || [ "$synced" = "no" ]; then
      printf 'source=timesyncd\nsynced=%s\n' "$synced"
    fi
  fi
}

# Pool LVM-Thin (es. local-lvm): `--readonly` garantisce zero lock LVM durante snapshot/migrazioni VM.
collect_lvm_thin() {
  command -v lvs >/dev/null 2>&1 || return 0
  tcmd 5 lvs --readonly --noheadings --nosuffix --units b --separator '|' \
    -o vg_name,lv_name,lv_size,data_percent,metadata_percent \
    --select 'lv_attr=~^t' 2>/dev/null |
    awk -F'|' '{
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", $1);
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", $2);
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", $3);
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", $4);
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", $5);
      if ($1 != "" && $2 != "") printf "thin|%s|%s|%s|%s|%s\n", $1, $2, $3, $4, $5
    }' || true
}

# Contatore OOM-Killer Linux da /proc/vmstat (<0.1ms, sola lettura): rileva VM terminate per RAM esaurita.
collect_oom_kills() {
  local vmfile=""
  if [ -r "$ROOT/proc/vmstat" ]; then vmfile="$ROOT/proc/vmstat"
  elif [ -z "$ROOT" ] && [ -r /proc/vmstat ]; then vmfile="/proc/vmstat"
  fi
  [ -n "$vmfile" ] || return 0
  awk '$1 == "oom_kill" && $2 ~ /^[0-9]+$/ { printf "oom_kill=%s\n", $2; exit }' "$vmfile" 2>/dev/null || true
}

# Stato dei servizi critici Proxmox (sola lettura, <3ms): rileva demoni crashati su nodi altrimenti vivi.
collect_core_services() {
  command -v systemctl >/dev/null 2>&1 || return 0
  local svcs=() svc="" st=""
  if [ "$PRODUCT" = pve ]; then
    svcs=(pveproxy pvedaemon pvestatd)
    [ -e "$ROOT/etc/pve/corosync.conf" ] && svcs+=(corosync)
  elif [ "$PRODUCT" = pbs ]; then
    svcs=(proxmox-backup-proxy proxmox-backup)
  else
    return 0
  fi
  for svc in "${svcs[@]}"; do
    st=$(tcmd 3 systemctl is-active "$svc" 2>/dev/null | head -n1 | tr -d '\r' || true)
    case "$st" in
      active | inactive | failed | activating | deactivating)
        printf 'svc|%s|%s\n' "$svc" "$st" ;;
    esac
  done
}

if [ "$PRODUCT" = pve ]; then
  log "• Agent versione $AGENT_VERSION su Proxmox VE, nodo $NODE"
  collect_version_cached
  cached "api /nodes/$NODE/certificates/info" "$CERT_CACHE_SEC" collect_tls_cert
  api_cached "/nodes/$NODE/apt/update" "$CERT_CACHE_SEC"
  section "api /cluster/status"
  head -c "$MAX_SECTION_BYTES" "$CLUSTER_STATUS_TMP" >> "$OUT"
  echo >> "$OUT"
  for p in /nodes /cluster/resources "/nodes/$NODE/disks/zfs"; do
    api "$p"
  done
  if [ "$LOAD_SHED" = 0 ] && ! over_budget; then
    api /cluster/tasks
  fi
  STORAGE_TMP=$(make_temp) || exit 1
  tcmd "$FAST_TIMEOUT" pvesh get "/nodes/$NODE/storage" --output-format json > "$STORAGE_TMP" 2>&1 || true
  section "api /nodes/$NODE/storage"
  head -c "$MAX_SECTION_BYTES" "$STORAGE_TMP" >> "$OUT"
  echo >> "$OUT"
  if [ -e "$ROOT/etc/pve/ceph.conf" ] && ! over_budget; then
    api /cluster/ceph/status
  fi
  for pool in $(zpools); do
    over_budget && break
    [[ "$pool" =~ ^[A-Za-z0-9._:-]+$ ]] || continue
    api "/nodes/$NODE/disks/zfs/$pool"
  done
  api_cached "/nodes/$NODE/disks/list" "$SLOW_CACHE_SEC"
  cached disk_smart "$SLOW_CACHE_SEC" collect_disk_smart "$(cache_file "api /nodes/$NODE/disks/list")"
  api_cached /cluster/backup-info/not-backed-up "$SLOW_CACHE_SEC"
  bk_count=0
  for st in $(json_names storage '$_->{active} && (!defined $_->{enabled} || $_->{enabled}) && (($_->{content} // "") =~ /(?:^|,)backup(?:,|$)/)' < "$STORAGE_TMP"); do
    [[ "$st" =~ ^[A-Za-z0-9._-]+$ ]] || continue
    bk_count=$(( bk_count + 1 ))
    [ "$bk_count" -le 8 ] || break
    cached "api /nodes/$NODE/storage/$st/content" "$BACKUP_CACHE_SEC" latest_backups "$st"
  done
elif [ "$PRODUCT" = pbs ]; then
  log "• Agent versione $AGENT_VERSION su Proxmox Backup Server, nodo $NODE"
  collect_version_cached
  cached "api /nodes/localhost/certificates/info" "$CERT_CACHE_SEC" collect_tls_cert
  api_cached /nodes/localhost/apt/update "$CERT_CACHE_SEC"
  cached "api /nodes/localhost/tasks-recent" "$SLOW_CACHE_SEC" \
    tcmd "$FAST_TIMEOUT" proxmox-backup-debug api get /nodes/localhost/tasks --limit 40 --output-format json
  for p in /nodes/localhost/status /nodes/localhost/disks/zfs; do
    api "$p"
  done
  STORAGE_TMP=$(make_temp) || exit 1
  tcmd "$FAST_TIMEOUT" proxmox-backup-debug api get /status/datastore-usage --output-format json > "$STORAGE_TMP" 2>&1 || true
  section "api /status/datastore-usage"
  head -c "$MAX_SECTION_BYTES" "$STORAGE_TMP" >> "$OUT"
  echo >> "$OUT"
  if [ "$LOAD_SHED" = 0 ] && ! over_budget; then
    api /nodes/localhost/tasks --errors true --limit 50
  fi
  for pool in $(zpools); do
    over_budget && break
    [[ "$pool" =~ ^[A-Za-z0-9._:-]+$ ]] || continue
    api "/nodes/localhost/disks/zfs/$pool"
  done
  api_cached /nodes/localhost/disks/list "$SLOW_CACHE_SEC"
  cached disk_smart "$SLOW_CACHE_SEC" collect_disk_smart "$(cache_file "api /nodes/localhost/disks/list")"
  PBS_STORES=$(json_names store 1 < "$STORAGE_TMP" || true)
  if [ -z "$PBS_STORES" ]; then
    PBS_STORES=$(grep -oE '"store"[[:space:]]*:[[:space:]]*"[^"]+"' "$STORAGE_TMP" 2>/dev/null | sed 's/.*"store"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/' | sort -u || true)
  fi
  if [ -z "$PBS_STORES" ] && ! over_budget; then
    PBS_ADMIN_DS=$(tcmd "$FAST_TIMEOUT" proxmox-backup-debug api get /admin/datastore --output-format json 2>/dev/null || true)
    PBS_STORES=$(printf '%s' "$PBS_ADMIN_DS" | json_names store 1 || true)
    if [ -z "$PBS_STORES" ] && [ -n "$PBS_ADMIN_DS" ]; then
      PBS_STORES=$(printf '%s' "$PBS_ADMIN_DS" | grep -oE '"store"[[:space:]]*:[[:space:]]*"[^"]+"' 2>/dev/null | sed 's/.*"store"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/' | sort -u || true)
    fi
  fi
  ds_count=0
  while IFS= read -r store; do
    [[ "$store" =~ ^[A-Za-z0-9._-]+$ ]] || continue
    ds_count=$(( ds_count + 1 ))
    [ "$ds_count" -le 12 ] || break
    cached "api /admin/datastore/$store/groups" "$SLOW_CACHE_SEC" \
      tcmd "$CMD_TIMEOUT" proxmox-backup-debug api get "/admin/datastore/$store/groups" --output-format json
    cached "api /admin/datastore/$store/status" "$SLOW_CACHE_SEC" \
      tcmd "$FAST_TIMEOUT" proxmox-backup-debug api get "/admin/datastore/$store/status" --output-format json
  done <<< "$PBS_STORES"
else
  log "• Agent versione $AGENT_VERSION, Proxmox non rilevato: invio solo lo stato RAID"
fi

# ---------------- RAID hardware (in cache lenta) e mdadm (leggero, ogni minuto) ----------------
collect_lspci() { tcmd 8 lspci -nn 2>/dev/null | grep -Ei 'raid|serial attached scsi|smart array' || true; }
if command -v lspci >/dev/null; then
  cached lspci 3600 collect_lspci
fi
TOOLS=""
if STORCLI=$(find_tool storcli64 storcli perccli64 perccli /opt/MegaRAID/storcli/storcli64 /opt/MegaRAID/perccli/perccli64 /opt/MegaRAID/storcli/storcli /opt/lsi/storcli/storcli64); then
  TOOLS="$TOOLS $(basename "$STORCLI")"; log "• Trovato $STORCLI"
  run_cached storcli_ctrl "$SLOW_CACHE_SEC" "$STORCLI" /call show all J nolog
  run_cached storcli_pd "$SLOW_CACHE_SEC" "$STORCLI" /call/eall/sall show all J nolog
fi
if SSACLI=$(find_tool ssacli hpssacli /opt/smartstorageadmin/ssacli/bin/ssacli); then
  TOOLS="$TOOLS $(basename "$SSACLI")"; log "• Trovato $SSACLI"
  run_cached ssacli_status "$SLOW_CACHE_SEC" "$SSACLI" ctrl all show status
  run_cached ssacli_detail "$SLOW_CACHE_SEC" "$SSACLI" ctrl all show config detail
fi
if ARCCONF=$(find_tool arcconf /usr/Arcconf/arcconf /usr/StorMan/arcconf); then
  TOOLS="$TOOLS $(basename "$ARCCONF")"; log "• Trovato $ARCCONF"
  arc_list_cache=$(cache_file arcconf_list)
  arc_age=$(( $(date +%s) - $(stat -c %Y "$arc_list_cache" 2>/dev/null || echo 0) ))
  n=""
  if [ "$VERBOSE" = 0 ] && { [ "$LOAD_SHED" = 1 ] || over_budget || { [ -s "$arc_list_cache" ] && [ "$arc_age" -lt "$SLOW_CACHE_SEC" ]; }; }; then
    [ -s "$arc_list_cache" ] && n=$(<"$arc_list_cache")
  else
    n=$(tcmd "$CMD_TIMEOUT" "$ARCCONF" LIST 2>/dev/null | awk -F: '/Controllers found/ {gsub(/[^0-9]/,"",$2); print $2}' || true)
    [[ "$n" =~ ^[0-9]+$ ]] && printf '%s\n' "$n" > "$arc_list_cache"
  fi
  if [[ "$n" =~ ^[0-9]+$ ]] && [ "$n" -gt 0 ]; then
    [ "$n" -gt 8 ] && n=8
    for (( i = 1; i <= n; i++ )); do run_cached "arcconf_$i" "$SLOW_CACHE_SEC" "$ARCCONF" GETCONFIG "$i" AL; done
  fi
fi
if [ -r /proc/mdstat ] && grep -q '^md' /proc/mdstat; then
  log "• Trovato RAID software mdadm"
  section mdstat
  cat /proc/mdstat >> "$OUT"
fi

# ---------------- UPS locale (NUT / apcupsd, 100% sola lettura, con backoff se demone fermo) ----------------
UPS_FAIL="$WORKDIR/cache-ups.fail"
UPS_FAIL_AGE=$(( $(date +%s) - $(stat -c %Y "$UPS_FAIL" 2>/dev/null || echo 0) ))
if [ "$VERBOSE" = 1 ] || { [ "$LOAD_SHED" = 0 ] && ! over_budget && { [ ! -f "$UPS_FAIL" ] || [ "$UPS_FAIL_AGE" -ge "$FAIL_BACKOFF_SEC" ]; }; }; then
  if command -v upsc >/dev/null 2>&1; then
    UPS_NAME=$(tcmd 4 upsc -l 2>/dev/null | head -n1 | tr -d '\r' || true)
    if [ -n "$UPS_NAME" ]; then
      UPS_OUT=$(tcmd 4 upsc "$UPS_NAME" 2>/dev/null || true)
      if [ -n "$UPS_OUT" ]; then
        rm -f "$UPS_FAIL"
        log "• Trovato UPS NUT ($UPS_NAME)"
        section ups
        printf 'driver=nut\n%s\n' "$UPS_OUT" >> "$OUT"
      else
        [ "$VERBOSE" = 0 ] && : > "$UPS_FAIL"
      fi
    else
      [ "$VERBOSE" = 0 ] && : > "$UPS_FAIL"
    fi
  elif command -v apcaccess >/dev/null 2>&1; then
    UPS_OUT=$(tcmd 4 apcaccess status 2>/dev/null || true)
    if [ -n "$UPS_OUT" ]; then
      rm -f "$UPS_FAIL"
      log "• Trovato UPS apcupsd"
      section ups
      printf 'driver=apcupsd\n%s\n' "$UPS_OUT" >> "$OUT"
    else
      [ "$VERBOSE" = 0 ] && : > "$UPS_FAIL"
    fi
  fi
fi

# ---------------- Passaporto hardware (DMI), Rete/Bond, NTP, LVM-Thin, OOM e Servizi (<5ms) ----------------
cached hw_passport "$CERT_CACHE_SEC" collect_hw_passport
section net_status
collect_net_status >> "$OUT"
echo >> "$OUT"
cached ntp_status "$SLOW_CACHE_SEC" collect_ntp_status
cached lvm_thin "$SLOW_CACHE_SEC" collect_lvm_thin
section oom_status
collect_oom_kills >> "$OUT"
echo >> "$OUT"
section core_services
collect_core_services >> "$OUT"
echo >> "$OUT"

section tools
echo "$TOOLS" >> "$OUT"

END_MS=$(date +%s%3N 2>/dev/null || true)
[[ "$END_MS" =~ ^[0-9]{13,}$ ]] || END_MS=$(( $(date +%s) * 1000 ))
RUN_MS=$(( END_MS - START_MS ))
[ "$RUN_MS" -lt 0 ] && RUN_MS=0
ISOLATED=0
is_fully_isolated && ISOLATED=1
section agent_perf
{
  printf 'run_ms=%s\n' "$RUN_MS"
  [ -n "$LOAD1" ] && printf 'load1=%s\n' "$LOAD1"
  printf 'load_shed=%s\n' "$LOAD_SHED"
  printf 'budget_cut=%s\n' "$BUDGET_CUT"
  printf 'isolated=%s\n' "$ISOLATED"
} >> "$OUT"

# ---------------- Invio ----------------
URL_RE='^https?://[][A-Za-z0-9._:-]+(/[A-Za-z0-9._/-]*)?$'
BODY_OPTS=(-H "Content-Type: text/plain")
if command -v gzip >/dev/null && gzip -c "$OUT" > "$OUT.gz"; then
  BODY_OPTS+=(-H "Content-Encoding: gzip" --data-binary "@$OUT.gz")
else
  BODY_OPTS+=(--data-binary "@$OUT")
fi

# Valore di un'intestazione nella risposta di ProxPulse (maiuscole e minuscole non contano).
header() { tr -d '\r' < "$OUT.hdr" | sed -n "s/^$1: *//Ip" | tail -n1; }

# send URL INSECURE: invia il report; imposta CODE, BODY, ASSIGNED_TOKEN (registrazione sede),
# MOVE_TO (nuovo indirizzo indicato dal server) e UPDATE_TO (versione proposta dal pannello).
# Il token passa a curl dallo standard input (-K -), non dalla riga di comando: non compare in "ps".
send() {
  local opts=(-sS --connect-timeout 8 --max-time 20 --max-redirs 3 -X POST -K - "${BODY_OPTS[@]}" -D "$OUT.hdr" -w '\n%{http_code}')
  if [[ "$1" == https://* ]]; then
    opts+=(--proto '=https,http' --proto-redir '=https' --tlsv1.2)
  else
    opts+=(--proto '=http,https')
  fi
  [ "$2" = 1 ] && opts+=(-k)
  : > "$OUT.hdr"
  local resp
  resp=$(printf 'header = "Authorization: Bearer %s"\n' "$AUTH_TOKEN" |
    curl "${opts[@]}" "$1/api/agent/report" 2>&1 || true)
  CODE=$(printf '%s' "$resp" | tail -n1)
  BODY=$(printf '%s' "$resp" | sed '$d')
  ASSIGNED_TOKEN=$(header X-ProxPulse-Token)
  MOVE_TO=$(header X-ProxPulse-Move-To)
  UPDATE_TO=$(header X-ProxPulse-Update)
}

# In modalità timer automatico riprova 1 volta dopo 3s su micro-cadute transitorie di rete/proxy (000/502/503/504).
send_resilient() {
  send "$1" "$2"
  if [ "$VERBOSE" = 0 ]; then
    case "${CODE:-000}" in
      "" | 000 | 502 | 503 | 504)
        sleep "${PROXPULSE_RETRY_DELAY:-3}"
        send "$1" "$2" ;;
    esac
  fi
}

# Primo invio con il token di registrazione della sede (--site-token): ProxPulse assegna a questo
# server il suo token definitivo (ppa_...) e l'agent lo salva al posto del token di sede.
# Non sovrascrive mai un token definitivo già salvato; pulisce sempre il temporaneo in caso d'errore.
save_enrolled_token() {
  local tok=$1 tmp
  if [ -n "${PROXPULSE_TOKEN:-}" ] || [ -z "${PROXPULSE_SITE_TOKEN:-}" ]; then return 0; fi
  [[ "$tok" =~ ^ppa_[a-f0-9]{40}$ ]] || return 0
  tmp=$(mktemp "$CONF.XXXX") || return 0
  if {
    grep -v -E '^PROXPULSE_(TOKEN|SITE_TOKEN)=' "$CONF" || true
    printf 'PROXPULSE_TOKEN="%s"\n' "$tok"
  } > "$tmp" && chmod 600 "$tmp" && mv "$tmp" "$CONF"; then
    PROXPULSE_TOKEN="$tok"
    PROXPULSE_SITE_TOKEN=""
    AUTH_TOKEN="$tok"
    log "• Token definitivo del server salvato in $CONF"
  else
    rm -f "$tmp"
  fi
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
  if {
    grep -v -E '^PROXPULSE_(URL|INSECURE)=' "$CONF" || true
    printf 'PROXPULSE_URL="%s"\nPROXPULSE_INSECURE=0\n' "$new"
  } > "$tmp" && chmod 600 "$tmp" && mv "$tmp" "$CONF"; then
    echo "Agent spostato sul nuovo indirizzo di ProxPulse: $new"
  else
    rm -f "$tmp"
  fi
}

# Aggiorna in modo sicuro i file systemd se il nodo proveniva da una versione precedente senza
# isolamento completo e calibrato per Proxmox VE / PBS multi-core e Ceph.
ensure_systemd_limits() {
  local changed=0
  if [ -f "$UNIT.service" ] && ! is_fully_isolated; then
    cat > "$UNIT.service.new" <<'UNIT'
[Unit]
Description=ProxPulse agent - invio stato del server
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/proxpulse-agent
Nice=19
IOSchedulingClass=idle
IOSchedulingPriority=7
CPUQuota=15%
MemoryHigh=160M
MemoryMax=256M
TasksMax=128
OOMScoreAdjust=1000
TimeoutStartSec=120
TimeoutStopSec=15
KillMode=control-group
PrivateTmp=yes
ProtectHome=yes
LockPersonality=yes
RestrictRealtime=yes
UNIT
    if mv "$UNIT.service.new" "$UNIT.service"; then changed=1; else rm -f "$UNIT.service.new"; fi
  fi
  if [ -f "$UNIT.timer" ] && ! grep -q '^RandomizedDelaySec=' "$UNIT.timer" 2>/dev/null; then
    cat > "$UNIT.timer.new" <<'UNIT'
[Unit]
Description=ProxPulse agent - invio ogni minuto

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
RandomizedDelaySec=10s
AccuracySec=10s

[Install]
WantedBy=timers.target
UNIT
    if mv "$UNIT.timer.new" "$UNIT.timer"; then changed=1; else rm -f "$UNIT.timer.new"; fi
  fi
  [ "$changed" = 1 ] && systemctl daemon-reload 2>/dev/null || true
}

# Aggiornamento proposto dal pannello ProxPulse. Vale solo se all'installazione su questo nodo è stata
# indicata una chiave di firma (PROXPULSE_UPDATE_KEY). Il nuovo script viene installato soltanto se è
# firmato con quella chiave, supera il controllo sintattico e risponde correttamente al self-check:
# prima della sostituzione atomica viene salvata una copia in $BIN.prev per eventuale rollback.
# Dopo un rifiuto si riprova al massimo una volta l'ora; il motivo viene comunicato a ProxPulse.
self_update() {
  local offered=$1 new="$WORKDIR/update" failed="$WORKDIR/update-failed" why="" version="" check_ver=""
  [ -n "${PROXPULSE_UPDATE_KEY:-}" ] || return 0
  [[ "$offered" =~ ^[0-9]{1,4}$ ]] || return 0
  [ "$offered" -gt "$AGENT_VERSION" ] || return 0
  if [ -e "$failed" ] && [ $(($(date +%s) - $(stat -c %Y "$failed"))) -lt 3600 ]; then return 0; fi

  local fetch=(curl -fsSL --connect-timeout 10 --max-time 30 --max-filesize 1000000)
  [ "${PROXPULSE_INSECURE:-0}" = 1 ] && fetch+=(-k)
  printf 'proxpulse ssh-ed25519 %s\n' "$PROXPULSE_UPDATE_KEY" > "$new.signers"
  if ! "${fetch[@]}" "$PROXPULSE_URL/agent/proxpulse-agent.sh" -o "$new" 2>/dev/null ||
    ! "${fetch[@]}" "$PROXPULSE_URL/agent/proxpulse-agent.sh.sig" -o "$new.sig" 2>/dev/null; then
    why=download
  elif ! command -v ssh-keygen >/dev/null ||
    ! ssh-keygen -Y verify -f "$new.signers" -I proxpulse -n proxpulse-agent -s "$new.sig" < "$new" >/dev/null 2>&1; then
    why=signature
  else
    version=$(sed -n 's/^AGENT_VERSION=\([0-9]\{1,4\}\)$/\1/p' "$new" | head -n1)
    if [ "${version:-0}" -le "$AGENT_VERSION" ] || ! bash -n "$new" 2>/dev/null; then
      why=version
    else
      chmod 755 "$new"
      check_ver=$(bash "$new" version 2>/dev/null || true)
      if [ "$check_ver" != "$version" ]; then why=version; fi
    fi
  fi

  if [ -z "$why" ]; then
    [ -f "$BIN" ] && cp -p "$BIN" "$BIN.prev" 2>/dev/null || true
    if cp "$new" "$BIN.new" && chmod 755 "$BIN.new" && mv "$BIN.new" "$BIN"; then
      ensure_systemd_limits
      rm -f "$failed"
      # Arma il guardiano di auto-rollback: se la nuova versione fallisce 3 invii consecutivi, torna a .prev
      printf 'prev=%s\nfails=0\n' "$AGENT_VERSION" > "$WORKDIR/update-pending" 2>/dev/null || true
      echo "Agent aggiornato dalla versione $AGENT_VERSION alla $version (firma verificata)."
    else
      rm -f "$BIN.new"
      echo "download" > "$failed"
      echo "✗ Aggiornamento proposto da ProxPulse non installato (download)." >&2
    fi
  else
    echo "$why" > "$failed"
    echo "✗ Aggiornamento proposto da ProxPulse non installato ($why)." >&2
  fi
  rm -f "$new" "$new.sig" "$new.signers"
}

# Guardiano auto-riparante: se una nuova versione appena installata fallisce 3 invii consecutivi,
# ripristina automaticamente la versione precedente funzionante salvata in $BIN.prev.
check_auto_rollback() {
  local pf="$WORKDIR/update-pending" fails=0 prev=""
  [ -f "$pf" ] && [ -f "$BIN.prev" ] || return 0
  fails=$(sed -n 's/^fails=\([0-9]*\)$/\1/p' "$pf" | head -n1)
  prev=$(sed -n 's/^prev=\([0-9]*\)$/\1/p' "$pf" | head -n1)
  fails=$(( ${fails:-0} + 1 ))
  if [ "$fails" -ge 3 ]; then
    if bash -n "$BIN.prev" 2>/dev/null && grep -q '^AGENT_VERSION=[0-9]' "$BIN.prev"; then
      if cp "$BIN.prev" "$BIN.restore" && chmod 755 "$BIN.restore" && mv "$BIN.restore" "$BIN"; then
        rm -f "$pf"
        echo "autorollback" > "$WORKDIR/update-failed" 2>/dev/null || true
        echo "⚠ Auto-rollback eseguito alla versione precedente (v${prev:-?}) dopo 3 invii falliti." >&2
      else
        rm -f "$BIN.restore"
      fi
    else
      rm -f "$pf"
    fi
  else
    printf 'prev=%s\nfails=%s\n' "${prev:-}" "$fails" > "$pf" 2>/dev/null || true
  fi
}

send_resilient "$PROXPULSE_URL" "${PROXPULSE_INSECURE:-0}"
OFFERED=$UPDATE_TO
case "$CODE" in
  200)
    date -Iseconds > "$WORKDIR/last-ok" 2>/dev/null || date '+%Y-%m-%dT%H:%M:%S' > "$WORKDIR/last-ok" 2>/dev/null || true
    printf '%s\n' "$RUN_MS" > "$WORKDIR/last-run-ms" 2>/dev/null || true
    rm -f "$WORKDIR/last-error" "$WORKDIR/update-pending"
    log "$BODY"
    [ -n "$ASSIGNED_TOKEN" ] && save_enrolled_token "$ASSIGNED_TOKEN"
    if [ -n "${PROXPULSE_UPDATE_KEY:-}" ]; then log "• Aggiornamento dal pannello: attivo, solo versioni firmate con la chiave di questo nodo"
    else log "• Aggiornamento dal pannello: non attivo su questo nodo"; fi
    [ -n "$MOVE_TO" ] && move_to "$MOVE_TO"
    [ -n "$OFFERED" ] && self_update "$OFFERED"
    exit 0 ;;
  429) log "Report ignorato: troppo ravvicinato al precedente."; exit 0 ;;
  *)
    ERR_MSG="HTTP ${CODE:-?}: $(printf '%s' "$BODY" | head -n1 | cut -c1-180)"
    PREV_ERR=$(cat "$WORKDIR/last-error" 2>/dev/null || true)
    printf '%s\n' "$ERR_MSG" > "$WORKDIR/last-error" 2>/dev/null || true
    check_auto_rollback
    if [ "$VERBOSE" = 1 ]; then
      echo "✗ Invio a $PROXPULSE_URL fallito ($ERR_MSG)" >&2
      exit 1
    fi
    # In esecuzione automatica (timer systemd): registra l'errore una sola volta senza sporcare
    # journald ogni minuto e senza segnare il servizio come FAILED su un semplice calo di rete.
    [ "$ERR_MSG" != "$PREV_ERR" ] && echo "✗ Invio a $PROXPULSE_URL fallito ($ERR_MSG)" >&2
    exit 0 ;;
esac
