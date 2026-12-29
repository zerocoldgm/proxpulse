#!/usr/bin/env bash
# Diagnostica completa in sola lettura della VPS ProxPulse.
# Controlla Docker, salute dei container e /healthz, sicurezza .env, permessi e integrità JSON
# dei dati, ultimo backup cifrato, spazio disco, DNS e scadenza certificato HTTPS.
#
# Uso:
#   proxpulse-doctor
#   proxpulse-doctor --help
set -euo pipefail

APP_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)
ENV_FILE="$APP_DIR/.env"
DATA_DIR="$APP_DIR/data"
ERRORS=0
WARNINGS=0

case "${1:-}" in
  -h | --help)
    sed -n '2,8p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
  "") ;;
  *)
    printf '\033[31m✗ Opzione sconosciuta: %s (usa --help)\033[0m\n' "$1" >&2
    exit 1
    ;;
esac

ok() { printf '\033[32m  ✓\033[0m %s\n' "$*"; }
warn() {
  WARNINGS=$((WARNINGS + 1))
  printf '\033[33m  !\033[0m %s\n' "$*"
}
err() {
  ERRORS=$((ERRORS + 1))
  printf '\033[31m  ✗\033[0m %s\n' "$*"
}
info() { printf '  · %s\n' "$*"; }
section() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }

env_get() {
  if [ -f "$ENV_FILE" ]; then
    sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1
  fi
}

check_disk_usage() {
  local target=$1 label=$2 pct avail
  pct=$(df -P "$target" 2>/dev/null | awk 'NR==2 { gsub(/%/, "", $5); print $5 }')
  avail=$(df -hP "$target" 2>/dev/null | awk 'NR==2 { print $4 }')
  if [ -z "$pct" ]; then
    warn "Spazio disco su $label non determinabile"
    return
  fi
  if [ "$pct" -ge 90 ]; then
    err "Spazio disco critico su $label: ${pct}% occupato (liberi: ${avail})"
  elif [ "$pct" -ge 80 ]; then
    warn "Spazio disco elevato su $label: ${pct}% occupato (liberi: ${avail})"
  else
    ok "Spazio disco su $label: ${pct}% occupato (liberi: ${avail})"
  fi
}

printf '\033[1mProxPulse Doctor — Diagnostica VPS\033[0m\n'
info "Cartella installazione: $APP_DIR"
if command -v git >/dev/null 2>&1 && [ -d "$APP_DIR/.git" ]; then
  COMMIT=$(git -C "$APP_DIR" rev-parse --short=7 HEAD 2>/dev/null || echo '?')
  BRANCH=$(git -C "$APP_DIR" rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')
  info "Versione codice: $BRANCH ($COMMIT)"
fi

# ---------------------------------------------------------------- 1. Docker e Container
section "1. Docker e stato container"
PROXPULSE_CID=""
CADDY_CID=""

if ! [ -f "$APP_DIR/docker-compose.yml" ]; then
  err "docker-compose.yml non trovato in $APP_DIR"
elif ! command -v docker >/dev/null 2>&1; then
  err "Docker non installato"
elif ! docker info >/dev/null 2>&1; then
  err "Demone Docker non raggiungibile (esegui come root o avvia systemctl start docker)"
else
  DOCKER_VER=$(docker --version | awk '{ print $3 }' | tr -d ,)
  ok "Docker attivo (v$DOCKER_VER)"
  if docker compose version >/dev/null 2>&1; then
    ok "Docker Compose v2 disponibile"
    PROXPULSE_CID=$(docker compose -f "$APP_DIR/docker-compose.yml" ps -q proxpulse 2>/dev/null || true)
    CADDY_CID=$(docker compose -f "$APP_DIR/docker-compose.yml" ps -q caddy 2>/dev/null || true)
  else
    err "Docker Compose v2 non trovato"
  fi
fi

if [ -n "$PROXPULSE_CID" ]; then
  PP_STATE=$(docker inspect -f '{{.State.Status}}' "$PROXPULSE_CID" 2>/dev/null || echo '?')
  PP_HEALTH=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$PROXPULSE_CID" 2>/dev/null || echo '?')
  PP_RESTARTS=$(docker inspect -f '{{.RestartCount}}' "$PROXPULSE_CID" 2>/dev/null || echo 0)
  if [ "$PP_STATE" = "running" ] && [ "$PP_HEALTH" = "healthy" ]; then
    ok "Container proxpulse: running e healthy (riavvii: $PP_RESTARTS)"
  elif [ "$PP_STATE" = "running" ] && [ "$PP_HEALTH" = "starting" ]; then
    warn "Container proxpulse: avviato ma ancora in fase di avvio (starting)"
  else
    err "Container proxpulse: stato=$PP_STATE, health=$PP_HEALTH (riavvii: $PP_RESTARTS)"
  fi
  if docker exec "$PROXPULSE_CID" node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    ok "Endpoint interno /healthz risponde HTTP 200 OK"
  else
    err "Endpoint interno /healthz non risponde dal container proxpulse"
  fi
else
  err "Container proxpulse non trovato o fermo (avvia con: docker compose up -d)"
fi

if [ -n "$CADDY_CID" ]; then
  CADDY_STATE=$(docker inspect -f '{{.State.Status}}' "$CADDY_CID" 2>/dev/null || echo '?')
  if [ "$CADDY_STATE" = "running" ]; then
    ok "Container caddy (reverse proxy HTTPS): running"
  else
    err "Container caddy non in esecuzione (stato: $CADDY_STATE)"
  fi
else
  warn "Container caddy non trovato (se usi un altro reverse proxy, ignora questo avviso)"
fi

# ---------------------------------------------------------------- 2. Configurazione .env
section "2. Configurazione .env e sicurezza"
DOMAIN=""
if [ ! -f "$ENV_FILE" ]; then
  err "File .env mancante in $ENV_FILE"
else
  ENV_PERM=$(stat -c '%a' "$ENV_FILE" 2>/dev/null || echo '?')
  if [ "$ENV_PERM" = "600" ] || [ "$ENV_PERM" = "400" ]; then
    ok "Permessi .env sicuri ($ENV_PERM)"
  else
    warn "Permessi .env troppo larghi ($ENV_PERM): consigliato 'chmod 600 $ENV_FILE'"
  fi

  DOMAIN=$(env_get DOMAIN)
  if [ -n "$DOMAIN" ]; then
    ok "DOMAIN configurato: $DOMAIN"
  else
    err "DOMAIN mancante in .env"
  fi
  if [ -n "$(env_get ADMIN_PASSWORD_HASH)" ]; then
    ok "ADMIN_PASSWORD_HASH presente"
  else
    err "ADMIN_PASSWORD_HASH mancante in .env"
  fi
  if [ -n "$(env_get APP_SECRET)" ]; then
    ok "APP_SECRET presente"
  else
    err "APP_SECRET mancante in .env"
  fi
  if [ -n "$(env_get BACKUP_PASSPHRASE)" ]; then
    ok "BACKUP_PASSPHRASE presente (backup cifrati pronti)"
  else
    warn "BACKUP_PASSPHRASE non impostata: i backup cifrati automatici non possono girare"
  fi
  if [ -n "$(env_get ADMIN_PASSWORD)" ]; then
    warn "ADMIN_PASSWORD in chiaro ancora presente in .env: rimuovila ora che esiste ADMIN_PASSWORD_HASH"
  fi
fi

# ---------------------------------------------------------------- 3. Dati persistenti e backup
section "3. Cartella dati, integrità JSON e backup"
if [ ! -d "$DATA_DIR" ]; then
  err "Cartella dati mancante: $DATA_DIR"
else
  DATA_OWNER=$(stat -c '%u:%g' "$DATA_DIR" 2>/dev/null || echo '?')
  DATA_PERM=$(stat -c '%a' "$DATA_DIR" 2>/dev/null || echo '?')
  if [ "$DATA_OWNER" = "1000:1000" ]; then
    ok "Proprietario ./data corretto (1000:1000, utente node del container)"
  else
    err "Proprietario ./data errato ($DATA_OWNER, atteso 1000:1000): esegui 'chown -R 1000:1000 $DATA_DIR'"
  fi
  if [ "$DATA_PERM" = "700" ] || [ "$DATA_PERM" = "750" ]; then
    ok "Permessi ./data protetti ($DATA_PERM)"
  else
    warn "Permessi ./data aperti ($DATA_PERM): consigliato 'chmod 700 $DATA_DIR'"
  fi

  # Verifica sintattica di tutti i file JSON presenti in ./data
  shopt -s nullglob
  JSON_FILES=("$DATA_DIR"/*.json)
  shopt -u nullglob
  if [ "${#JSON_FILES[@]}" -eq 0 ]; then
    info "Nessun file .json in $DATA_DIR (normale prima del primo salvataggio)"
  else
    JSON_BAD=0
    JSON_CHECKED=0
    for jf in "${JSON_FILES[@]}"; do
      base=$(basename "$jf")
      if [ -n "$PROXPULSE_CID" ]; then
        JSON_CHECKED=$((JSON_CHECKED + 1))
        if ! docker exec "$PROXPULSE_CID" node -e "JSON.parse(require('fs').readFileSync('/data/' + process.argv[1], 'utf8'))" "$base" >/dev/null 2>&1; then
          err "File JSON corrotto o illeggibile: data/$base"
          JSON_BAD=$((JSON_BAD + 1))
        fi
      elif command -v python3 >/dev/null 2>&1; then
        JSON_CHECKED=$((JSON_CHECKED + 1))
        if ! python3 -m json.tool "$jf" >/dev/null 2>&1; then
          err "File JSON corrotto o illeggibile: data/$base"
          JSON_BAD=$((JSON_BAD + 1))
        fi
      elif command -v jq >/dev/null 2>&1; then
        JSON_CHECKED=$((JSON_CHECKED + 1))
        if ! jq empty "$jf" >/dev/null 2>&1; then
          err "File JSON corrotto o illeggibile: data/$base"
          JSON_BAD=$((JSON_BAD + 1))
        fi
      fi
    done
    if [ "$JSON_CHECKED" -eq 0 ]; then
      info "Verifica sintassi JSON saltata (container fermo e python3/jq non presenti)"
    elif [ "$JSON_BAD" -eq 0 ]; then
      ok "Tutti i $JSON_CHECKED file JSON in ./data sono validi e integri"
    fi
  fi

  # Ultimo backup cifrato (.ppbak)
  shopt -s nullglob
  BACKUPS=("$DATA_DIR"/backups/*.ppbak)
  shopt -u nullglob
  if [ "${#BACKUPS[@]}" -eq 0 ]; then
    warn "Nessun backup cifrato (.ppbak) in data/backups: esegui 'bash $APP_DIR/deploy/backup.sh'"
  else
    LATEST_BK=""
    LATEST_MTIME=0
    for bk in "${BACKUPS[@]}"; do
      mt=$(stat -c '%Y' "$bk" 2>/dev/null || echo 0)
      if [ "$mt" -gt "$LATEST_MTIME" ]; then
        LATEST_MTIME=$mt
        LATEST_BK=$bk
      fi
    done
    NOW_EPOCH=$(date +%s)
    AGE_DAYS=$(( (NOW_EPOCH - LATEST_MTIME) / 86400 ))
    BK_NAME=$(basename "$LATEST_BK")
    if [ "$AGE_DAYS" -le 3 ]; then
      ok "Ultimo backup cifrato: $BK_NAME (${AGE_DAYS} giorni fa · totale: ${#BACKUPS[@]})"
    else
      warn "Ultimo backup cifrato datato: $BK_NAME (${AGE_DAYS} giorni fa)"
    fi
  fi
fi

# ---------------------------------------------------------------- 4. Spazio disco VPS
section "4. Spazio disco"
check_disk_usage "/" "root (/)"
if [ -d "$DATA_DIR" ]; then
  ROOT_DEV=$(df -P "/" 2>/dev/null | awk 'NR==2 { print $1 }')
  DATA_DEV=$(df -P "$DATA_DIR" 2>/dev/null | awk 'NR==2 { print $1 }')
  if [ -n "$DATA_DEV" ] && [ "$DATA_DEV" != "$ROOT_DEV" ]; then
    check_disk_usage "$DATA_DIR" "cartella dati ($DATA_DIR)"
  fi
fi

# ---------------------------------------------------------------- 5. DNS e Certificato HTTPS
section "5. Rete, DNS e certificato HTTPS"
if [ -n "$DOMAIN" ]; then
  PUBLIC_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "src") print $(i + 1) }' || true)
  DNS_IP=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk '{ print $1; exit }' || true)
  if [ -n "$PUBLIC_IP" ] && [ -n "$DNS_IP" ]; then
    if [ "$DNS_IP" = "$PUBLIC_IP" ]; then
      ok "DNS $DOMAIN → $DNS_IP (coincide con questa VPS)"
    else
      warn "DNS $DOMAIN punta a $DNS_IP, mentre l'IP locale è $PUBLIC_IP (normale solo se dietro NAT/CDN)"
    fi
  else
    info "Verifica DNS saltata (IP pubblico: ${PUBLIC_IP:-n/d}, DNS: ${DNS_IP:-n/d})"
  fi

  if command -v openssl >/dev/null 2>&1; then
    END_LINE=$(timeout 5 openssl s_client -servername "$DOMAIN" -connect "${DOMAIN}:443" </dev/null 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null || true)
    if [ -n "$END_LINE" ]; then
      END_STR=${END_LINE#notAfter=}
      END_EPOCH=$(date -d "$END_STR" +%s 2>/dev/null || echo 0)
      NOW_EPOCH=$(date +%s)
      if [ "$END_EPOCH" -gt 0 ]; then
        DAYS_LEFT=$(( (END_EPOCH - NOW_EPOCH) / 86400 ))
        if [ "$DAYS_LEFT" -lt 7 ]; then
          err "Certificato HTTPS per $DOMAIN in scadenza critica: $DAYS_LEFT giorni ($END_STR)"
        elif [ "$DAYS_LEFT" -lt 21 ]; then
          warn "Certificato HTTPS per $DOMAIN scade tra $DAYS_LEFT giorni ($END_STR)"
        else
          ok "Certificato HTTPS valido per altri $DAYS_LEFT giorni (scade: $END_STR)"
        fi
      fi
    else
      warn "Impossibile leggere il certificato HTTPS su ${DOMAIN}:443 (porta bloccata o Caddy in fase di emissione)"
    fi
  else
    info "openssl non installato: controllo scadenza certificato HTTPS saltato"
  fi
fi

# ---------------------------------------------------------------- 6. Protezioni sistema (informativo)
section "6. Protezioni sistema host"
if command -v ufw >/dev/null 2>&1; then
  if ufw status 2>/dev/null | grep -qi 'Status: active'; then
    ok "Firewall UFW attivo"
  else
    warn "Firewall UFW non attivo"
  fi
else
  info "UFW non installato"
fi
if command -v fail2ban-client >/dev/null 2>&1; then
  if systemctl is-active --quiet fail2ban 2>/dev/null; then
    ok "fail2ban attivo"
  else
    warn "fail2ban installato ma non attivo"
  fi
else
  info "fail2ban non installato"
fi

# ---------------------------------------------------------------- Riepilogo
echo
if [ "$ERRORS" -eq 0 ] && [ "$WARNINGS" -eq 0 ]; then
  printf '\033[1;32m✓ TUTTO OK: nessun errore e nessun avviso rilevato.\033[0m\n'
  exit 0
elif [ "$ERRORS" -eq 0 ]; then
  printf '\033[1;33m! ATTENZIONE: 0 errori critici, %d avvisi da controllare.\033[0m\n' "$WARNINGS"
  exit 0
else
  printf '\033[1;31m✗ PROBLEMI RILEVATI: %d errori critici, %d avvisi.\033[0m\n' "$ERRORS" "$WARNINGS"
  exit 1
fi
