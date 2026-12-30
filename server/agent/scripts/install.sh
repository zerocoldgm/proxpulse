#!/usr/bin/env bash
# Installa (o aggiorna) l'agent ProxPulse su un server Proxmox VE / Proxmox Backup Server.
# Il comando completo si copia dal pannello ProxPulse ("Collega una sede" oppure "Comando agent").
#
#   --url URL --token TOKEN        indirizzo di ProxPulse e token del singolo server; senza,
#                                  restano quelli già salvati su questo nodo (aggiornamento)
#   --url URL --site-token TOKEN   comando unico di registrazione per una sede: ProxPulse riconosce
#                                  automaticamente PVE/cluster/PBS e assegna al nodo il suo token definitivo
#   --insecure, -k                 ProxPulse usa un certificato self-signed
#   --update-key CHIAVE            attiva su questo nodo l'aggiornamento dal pannello: l'agent installerà
#                                  solo versioni firmate con questa chiave pubblica (parte AAAA… del
#                                  file .pub). Senza l'opzione l'aggiornamento resta solo manuale
#   --all-nodes                    cluster Proxmox VE: installa anche sugli altri nodi, con il
#                                  collegamento SSH che i nodi di un cluster hanno già tra loro
#   --uninstall                    rimuove l'agent da questo nodo
set -euo pipefail
export LC_ALL=C
export PATH="${PATH:-/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin}:/usr/local/sbin:/usr/sbin:/sbin"

ROOT="${PROXPULSE_ROOT:-}" # cartella usata al posto di / : serve solo alle prove automatiche
BIN="$ROOT/usr/local/bin/proxpulse-agent"
CONF="$ROOT/etc/proxpulse-agent.conf"
UNIT="$ROOT/etc/systemd/system/proxpulse-agent"
# i file dell'agent, relativi a / : sono quelli copiati sugli altri nodi del cluster
FILES=(
  usr/local/bin/proxpulse-agent
  etc/proxpulse-agent.conf
  etc/systemd/system/proxpulse-agent.service
  etc/systemd/system/proxpulse-agent.timer
)

URL=""
TOKEN=""
SITE_TOKEN=""
INSECURE=""
UPDATE_KEY=""
ALL_NODES=0

red() { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
die() {
  red "$*" >&2
  exit 1
}

# Scarica l'agent e scrive configurazione e timer su questo nodo.
install_files() {
  echo "→ Scarico l'agent da $URL"
  local fetch=(curl -fsSL --connect-timeout 10 --max-time 30 --max-filesize 1000000)
  [ "$INSECURE" = 1 ] && fetch+=(-k)
  "${fetch[@]}" "$URL/agent/proxpulse-agent.sh" -o "$BIN.new"
  # una pagina di errore o un download interrotto non devono prendere il posto dell'agent
  if ! bash -n "$BIN.new" 2>/dev/null || ! grep -q '^AGENT_VERSION=[0-9]' "$BIN.new"; then
    rm -f "$BIN.new"
    die "Il file scaricato da $URL non è l'agent ProxPulse: controlla l'indirizzo."
  fi
  chmod 755 "$BIN.new"
  local new_ver check_ver
  new_ver=$(sed -n 's/^AGENT_VERSION=\([0-9]\{1,4\}\)$/\1/p' "$BIN.new" | head -n1)
  check_ver=$(bash "$BIN.new" version 2>/dev/null || true)
  if [ "$check_ver" != "$new_ver" ]; then
    rm -f "$BIN.new"
    die "Verifica dell'agent scaricato non superata: l'installazione precedente non è stata toccata."
  fi
  [ -f "$BIN" ] && cp -p "$BIN" "$BIN.prev" 2>/dev/null || true
  mv "$BIN.new" "$BIN"

  echo "→ Salvo la configurazione in /etc/proxpulse-agent.conf"
  (
    umask 077
    printf 'PROXPULSE_URL="%s"\n' "$URL" > "$CONF.new"
    if [ -n "$TOKEN" ]; then
      printf 'PROXPULSE_TOKEN="%s"\n' "$TOKEN" >> "$CONF.new"
    else
      printf 'PROXPULSE_SITE_TOKEN="%s"\n' "$SITE_TOKEN" >> "$CONF.new"
    fi
    printf 'PROXPULSE_INSECURE=%s\n' "$INSECURE" >> "$CONF.new"
    [ -z "$UPDATE_KEY" ] || printf 'PROXPULSE_UPDATE_KEY="%s"\n' "$UPDATE_KEY" >> "$CONF.new"
  )
  mv "$CONF.new" "$CONF"

  echo "→ Attivo il timer systemd (un controllo al minuto, isolamento massimo per non impattare Proxmox)"
  cat > "$UNIT.service" <<'UNIT'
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
  cat > "$UNIT.timer" <<'UNIT'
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
  systemctl daemon-reload
}

# Altri nodi del cluster Proxmox VE, uno per riga: "nome indirizzo acceso(0/1)".
other_nodes() {
  command -v pvesh > /dev/null || return 0
  timeout 15 pvesh get /cluster/status --output-format json 2> /dev/null |
    perl -MJSON::PP -0ne 'for (@{ decode_json($_) }) {
      next unless $_->{type} eq "node" && !$_->{local};
      printf "%s %s %d\n", $_->{name}, $_->{ip} // "-", $_->{online} ? 1 : 0 }' 2> /dev/null || true
}

# Collegamento a un altro nodo, con le stesse opzioni che Proxmox VE usa tra i nodi di un cluster:
# chiavi e identità dei nodi sono quelle già note al cluster, senza password e senza domande.
node_ssh() {
  local name=$1 ip=$2
  shift 2
  local known="/etc/pve/nodes/$name/ssh_known_hosts"
  local opts=(-e none -o BatchMode=yes -o ConnectTimeout=10 -o "HostKeyAlias=$name")
  [ -f "$known" ] && opts+=(-o "UserKnownHostsFile=$known" -o GlobalKnownHostsFile=none)
  ssh "${opts[@]}" "root@$ip" "$@"
}

# Eseguito sull'altro nodo: riceve i file dell'agent (tar dallo standard input con --unlink-first per
# non corrompere mai un'esecuzione in corso), attiva il timer e fa un invio di prova.
# Il token viaggia dentro il collegamento SSH, mai su una riga di comando.
# shellcheck disable=SC2016
REMOTE_INSTALL='set -e
export LC_ALL=C
root="${PROXPULSE_ROOT:-}"
tar -C "$root/" --unlink-first -xpf -
command -v curl >/dev/null || { (apt-get update -qq || true) && apt-get install -y -qq curl; } </dev/null
systemctl daemon-reload
sent=0
"$root/usr/local/bin/proxpulse-agent" test </dev/null || sent=1
systemctl enable --now proxpulse-agent.timer >/dev/null 2>&1
exit $sent'

# Copia l'agent appena installato sugli altri nodi del cluster. Restituisce 1 se ne manca qualcuno.
install_on_cluster() {
  local name ip online updated="" failed=""
  while read -r name ip online <&3; do
    [[ "$name" =~ ^[A-Za-z0-9._-]+$ && "$ip" =~ ^[0-9A-Fa-f:.]+$ ]] || continue
    if [ "$online" != 1 ]; then
      failed="${failed:+$failed, }$name (spento o non raggiungibile)"
      continue
    fi
    echo
    echo "→ Nodo $name ($ip)"
    if tar -C "$ROOT/" -cf - "${FILES[@]}" | node_ssh "$name" "$ip" "$REMOTE_INSTALL" 2>&1 | sed 's/^/    /'; then
      updated="${updated:+$updated, }$name"
    else
      failed="${failed:+$failed, }$name"
    fi
  done 3< <(other_nodes)

  [ -z "$updated$failed" ] || echo
  [ -z "$updated" ] || green "✓ Agent installato anche sugli altri nodi del cluster: $updated"
  [ -n "$failed" ] || return 0
  red "✗ Agent non installato su: $failed"
  echo "  Quando il nodo è raggiungibile esegui di nuovo da qui: proxpulse-agent update"
  return 1
}

main() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --url)
        URL="${2%/}"
        shift 2
        ;;
      --token)
        TOKEN="$2"
        shift 2
        ;;
      --site-token)
        SITE_TOKEN="$2"
        shift 2
        ;;
      --insecure | -k)
        INSECURE=1
        shift
        ;;
      --update-key)
        UPDATE_KEY="$2"
        shift 2
        ;;
      --all-nodes)
        ALL_NODES=1
        shift
        ;;
      --uninstall) exec "$BIN" uninstall ;;
      *) die "Opzione sconosciuta: $1" ;;
    esac
  done

  [ "$(id -u)" -eq 0 ] || die "Esegui come root (sul nodo Proxmox)."
  # aggiornamento: indirizzo, token e chiave di firma restano quelli già salvati su questo nodo
  if [ -z "$URL$TOKEN$SITE_TOKEN" ] && [ -r "$CONF" ]; then
    # shellcheck disable=SC1090
    . "$CONF"
    URL=${PROXPULSE_URL:-}
    TOKEN=${PROXPULSE_TOKEN:-}
    SITE_TOKEN=${PROXPULSE_SITE_TOKEN:-}
    INSECURE=${INSECURE:-${PROXPULSE_INSECURE:-0}}
    UPDATE_KEY=${UPDATE_KEY:-${PROXPULSE_UPDATE_KEY:-}}
  fi
  INSECURE=${INSECURE:-0}
  if [ -z "$URL" ] || [ -z "$TOKEN$SITE_TOKEN" ]; then
    die "Mancano --url e --token (oppure --site-token): copia il comando completo dal pannello ProxPulse."
  fi
  local url_re='^https?://[][A-Za-z0-9._:-]+(/[A-Za-z0-9._/-]*)?$'
  [[ "$URL" =~ $url_re ]] || die "URL di ProxPulse non valido: '$URL'"
  if [ -n "$TOKEN" ]; then
    [[ "$TOKEN" =~ ^ppa_[a-f0-9]{40}$ ]] || die "Token non valido: copia di nuovo il comando dal pannello ProxPulse."
  else
    [[ "$SITE_TOKEN" =~ ^pps_[a-f0-9]{40}$ ]] || die "Token della sede non valido: copia di nuovo il comando dal pannello ProxPulse."
  fi
  # chiave pubblica Ed25519 nel formato di OpenSSH: sempre 68 caratteri con questo inizio
  if [ -n "$UPDATE_KEY" ]; then
    [[ "$UPDATE_KEY" =~ ^AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$ ]] ||
      die "Chiave di firma non valida: copia di nuovo il comando dal pannello ProxPulse."
    local ssh_help=""
    if command -v ssh-keygen > /dev/null; then
      ssh_help=$(ssh-keygen -? 2>&1 || true)
    fi
    if [[ "$ssh_help" != *"-Y "* ]]; then
      echo "! OpenSSH < 8.0 su questo nodo (es. Proxmox 6): installo l'agent normalmente senza aggiornamento remoto dal pannello."
      echo "  Per aggiornare in futuro da questo nodo usa: proxpulse-agent update"
      UPDATE_KEY=""
    fi
  fi
  command -v curl > /dev/null || {
    echo "Installo curl..."
    (apt-get update -qq || true) && apt-get install -y -qq curl
  }
  command -v systemctl > /dev/null || die "systemd non trovato: questo script è pensato per Proxmox VE / PBS."

  install_files

  echo "→ Primo invio di prova"
  echo
  local sent=1
  "$BIN" test || sent=0
  systemctl enable --now proxpulse-agent.timer > /dev/null 2>&1
  echo
  if [ "$sent" = 0 ]; then
    red "✗ L'agent è installato ma non riesce a contattare ProxPulse."
    echo "  Verifica che questo server raggiunga $URL (connessione internet, DNS, firewall in uscita)"
    echo "  e riprova con: proxpulse-agent test"
    exit 1
  fi
  green "✓ Agent installato: invierà i dati ogni minuto."
  if [ -n "$UPDATE_KEY" ]; then
    echo "  Aggiornamento dal pannello: attivo, solo per versioni firmate con la tua chiave."
  else
    echo "  Aggiornamento dal pannello: non attivo, si aggiorna solo da questo nodo."
  fi
  echo "  Comandi utili:  proxpulse-agent status | doctor | test | update | rollback | uninstall"

  if [ "$ALL_NODES" = 1 ]; then install_on_cluster; fi
}

# tutto dentro main: se il download dello script si interrompe a metà non viene eseguito nulla
main "$@"
