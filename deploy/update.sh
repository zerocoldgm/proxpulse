#!/usr/bin/env bash
# Aggiorna ProxPulse in modo sicuro con backup preventivo, immagine pre-compilata (o build locale),
# verifica di salute e rollback automatico.
#
# Uso:
#   proxpulse-update                  aggiorna all'ultima versione disponibile (branch main)
#   proxpulse-update v1.2.0           installa uno specifico tag/release
#   proxpulse-update --check          controlla se ci sono aggiornamenti senza modificare nulla
#   proxpulse-update --rollback       torna subito alla versione funzionante precedente
#   proxpulse-update --build          forza la compilazione locale saltando il download da GHCR
#   proxpulse-update --force          ricostruisce l'immagine anche se il codice è già aggiornato
set -euo pipefail

APP_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)
IMAGE="proxpulse:local"
ROLLBACK_IMAGE="proxpulse:rollback"
GHCR_IMAGE="ghcr.io/zerocoldgm/proxpulse"
STATE_COMMIT="$APP_DIR/.last-good-commit"
CHECK_ONLY=0
DO_ROLLBACK=0
FORCE=0
FORCE_BUILD=0
TARGET_REF=""

c_ok() { printf '\033[32m✓\033[0m %s\n' "$*"; }
c_step() { printf '\n\033[1;36m→ %s\033[0m\n' "$*"; }
c_warn() { printf '\033[33m!\033[0m %s\n' "$*"; }
die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --check) CHECK_ONLY=1; shift ;;
    --rollback) DO_ROLLBACK=1; shift ;;
    --force) FORCE=1; shift ;;
    --build) FORCE_BUILD=1; shift ;;
    -h | --help)
      sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    -*) die "Opzione sconosciuta: $1 (usa --help)" ;;
    *)
      [ -z "$TARGET_REF" ] || die "Troppi argomenti: '$1'"
      TARGET_REF="$1"
      shift
      ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "Esegui come root (es. sudo proxpulse-update)"
[ -f "$APP_DIR/docker-compose.yml" ] || die "Cartella di ProxPulse non trovata in $APP_DIR"
command -v git >/dev/null || die "git non trovato"
command -v docker >/dev/null || die "Docker non trovato"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 non trovato"

cd "$APP_DIR"

wait_healthy() {
  local cid="" status=""
  for _ in $(seq 1 30); do
    cid=$(docker compose ps -q proxpulse 2>/dev/null || true)
    if [ -n "$cid" ]; then
      status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || true)
      if [ "$status" = "healthy" ]; then
        return 0
      fi
      if [ "$status" = "exited" ] || [ "$status" = "dead" ]; then
        return 1
      fi
    fi
    sleep 2
  done
  return 1
}

rollback_now() {
  local prev_commit=${1:-}
  c_step "Ripristino della versione precedente (rollback)"
  if [ -n "$prev_commit" ]; then
    git checkout -q main 2>/dev/null || true
    git reset --hard "$prev_commit" >/dev/null 2>&1 || true
  fi
  if docker image inspect "$ROLLBACK_IMAGE" >/dev/null 2>&1; then
    docker tag "$ROLLBACK_IMAGE" "$IMAGE"
    docker compose up -d --no-build --remove-orphans
    if wait_healthy; then
      c_ok "Versione precedente ripristinata e verificata ($(git rev-parse --short=7 HEAD 2>/dev/null || echo '?'))."
      return 0
    fi
  fi
  die "Rollback non riuscito automaticamente: controlla 'docker compose logs proxpulse'."
}

if [ "$DO_ROLLBACK" = 1 ]; then
  [ -f "$STATE_COMMIT" ] || die "Nessun aggiornamento precedente registrato (.last-good-commit mancante)."
  docker image inspect "$ROLLBACK_IMAGE" >/dev/null 2>&1 || die "Immagine di rollback ($ROLLBACK_IMAGE) non presente."
  PREV=$(tr -d '[:space:]' < "$STATE_COMMIT")
  rollback_now "$PREV"
  exit 0
fi

# Non sovrascrive modifiche locali inattese sul repository
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  die "Ci sono modifiche locali non committate in $APP_DIR: salvale o ripristinale prima di aggiornare."
fi

c_step "Controllo aggiornamenti su GitHub"
git fetch --tags --prune origin

CURRENT_SHA=$(git rev-parse HEAD)
CURRENT_SHORT=$(git rev-parse --short=7 HEAD)
if [ -n "$TARGET_REF" ]; then
  git rev-parse --verify "${TARGET_REF}^{commit}" >/dev/null 2>&1 || die "Versione o tag non trovato: $TARGET_REF"
  TARGET_SHA=$(git rev-parse "${TARGET_REF}^{commit}")
  TARGET_LABEL="$TARGET_REF ($(git rev-parse --short=7 "$TARGET_SHA"))"
else
  TARGET_SHA=$(git rev-parse origin/main)
  TARGET_LABEL="origin/main ($(git rev-parse --short=7 "$TARGET_SHA"))"
fi

if [ "$CURRENT_SHA" = "$TARGET_SHA" ] && [ "$FORCE" = 0 ]; then
  c_ok "ProxPulse è già aggiornato all'ultima versione ($CURRENT_SHORT)."
  exit 0
fi

BEHIND=$(git rev-list --count "${CURRENT_SHA}..${TARGET_SHA}" 2>/dev/null || echo 0)
if [ "$CHECK_ONLY" = 1 ]; then
  if [ "$CURRENT_SHA" != "$TARGET_SHA" ]; then
    c_warn "Aggiornamento disponibile: $CURRENT_SHORT → $TARGET_LABEL ($BEHIND nuovi commit)."
    echo "  Per aggiornare in sicurezza esegui: proxpulse-update"
  fi
  exit 0
fi

OLD_AGENT_VER=$(sed -n 's/^AGENT_VERSION=\([0-9]*\)$/\1/p' server/agent/scripts/proxpulse-agent.sh 2>/dev/null | head -n1 || echo 0)

c_step "Backup preventivo e punto di ripristino"
printf '%s\n' "$CURRENT_SHA" > "$STATE_COMMIT"
if docker image inspect "$IMAGE" >/dev/null 2>&1; then
  docker tag "$IMAGE" "$ROLLBACK_IMAGE"
  c_ok "Immagine attuale salvata come punto di rollback ($CURRENT_SHORT)"
fi
if [ -f "$APP_DIR/.env" ] && grep -q '^BACKUP_PASSPHRASE=.' "$APP_DIR/.env" 2>/dev/null && [ -x "$APP_DIR/deploy/backup.sh" ]; then
  if bash "$APP_DIR/deploy/backup.sh" >/dev/null 2>&1; then
    c_ok "Backup cifrato pre-aggiornamento creato in data/backups"
  else
    c_warn "Backup cifrato non riuscito (proseguo: i dati in ./data non vengono toccati)"
  fi
fi

c_step "Preparazione nuova versione $TARGET_LABEL"
if [ -n "$TARGET_REF" ]; then
  git checkout -q "$TARGET_REF"
else
  git checkout -q main
  if ! git merge --ff-only origin/main >/dev/null; then
    rollback_now "$CURRENT_SHA"
    die "Impossibile avanzare il branch main in fast-forward."
  fi
fi

NEW_SHORT=$(git rev-parse --short=7 HEAD)
NEW_AGENT_VER=$(sed -n 's/^AGENT_VERSION=\([0-9]*\)$/\1/p' server/agent/scripts/proxpulse-agent.sh 2>/dev/null | head -n1 || echo 0)

# Aggiorna anche gli strumenti CLI di deploy se introdotti da questa release
if [ -f "$APP_DIR/deploy/doctor.sh" ]; then
  chmod +x "$APP_DIR/deploy/doctor.sh"
  ln -sfn "$APP_DIR/deploy/doctor.sh" /usr/local/bin/proxpulse-doctor
fi

PULLED_PREBUILT=0
if [ "$FORCE_BUILD" = 0 ] && [ "$FORCE" = 0 ]; then
  GHCR_TAG="${GHCR_IMAGE}:sha-${NEW_SHORT}"
  if docker pull -q "$GHCR_TAG" >/dev/null 2>&1; then
    docker tag "$GHCR_TAG" "$IMAGE"
    PULLED_PREBUILT=1
    c_ok "Immagine pre-compilata scaricata rapidamente da GHCR ($NEW_SHORT)"
  else
    c_warn "Immagine pre-compilata non disponibile su GHCR per $NEW_SHORT: compilo localmente…"
  fi
fi

if [ "$PULLED_PREBUILT" = 0 ]; then
  if ! APP_COMMIT="$NEW_SHORT" docker compose build --pull proxpulse; then
    c_warn "Compilazione fallita: mantengo intatta la versione precedente ($CURRENT_SHORT)."
    git checkout -q main 2>/dev/null || true
    git reset --hard "$CURRENT_SHA" >/dev/null 2>&1 || true
    exit 1
  fi
fi

c_step "Riavvio e verifica di salute"
docker compose pull -q caddy || true
docker compose up -d --no-build --remove-orphans

if ! wait_healthy; then
  c_warn "La nuova versione non ha superato il controllo di salute entro 60s!"
  echo "--- Ultimi log del container ---"
  docker compose logs --tail 40 proxpulse || true
  echo "--------------------------------"
  rollback_now "$CURRENT_SHA"
  die "Aggiornamento annullato automaticamente: ProxPulse è tornato alla versione funzionante ($CURRENT_SHORT)."
fi

docker image prune -f >/dev/null 2>&1 || true
docker compose ps
echo
c_ok "ProxPulse aggiornato e verificato: $CURRENT_SHORT → $NEW_SHORT"
if [ "${NEW_AGENT_VER:-0}" -gt "${OLD_AGENT_VER:-0}" ]; then
  echo "  Nota: è inclusa la nuova versione dell'agent (v$OLD_AGENT_VER → v$NEW_AGENT_VER)."
  echo "  Apri il pannello su Impostazioni → Agent per aggiornare i nodi delle sedi."
fi
echo "  Diagnostica VPS: proxpulse-doctor"
echo "  Rollback rapido: proxpulse-update --rollback"
