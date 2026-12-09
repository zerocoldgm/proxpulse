#!/usr/bin/env bash
# Installa ProxPulse su una VPS nuova (Ubuntu 22.04/24.04 o Debian 12), es. Hetzner Cloud.
#
#   git clone https://github.com/zerocoldgm/proxpulse.git /opt/proxpulse
#   cd /opt/proxpulse && sudo bash deploy/install-vps.sh
#
# Cosa fa: aggiornamenti automatici di sicurezza, firewall (solo SSH, 80, 443),
# fail2ban per SSH, Docker, HTTPS automatico con Caddy, password dell'admin
# salvata solo come hash. Si può rilanciare: non sovrascrive le impostazioni esistenti.
set -euo pipefail

APP_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ENV_FILE="$APP_DIR/.env"
RESET_PASSWORD=0
[ "${1:-}" = "--reset-password" ] && RESET_PASSWORD=1

c_ok() { printf '\033[32m✓\033[0m %s\n' "$*"; }
c_step() { printf '\n\033[1;36m→ %s\033[0m\n' "$*"; }
c_warn() { printf '\033[33m! %s\033[0m\n' "$*"; }
die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Esegui come root (sudo bash deploy/install-vps.sh)"
command -v apt-get >/dev/null || die "Serve Ubuntu o Debian"
[ -f "$APP_DIR/docker-compose.yml" ] || die "Esegui lo script dalla cartella di ProxPulse"
cd "$APP_DIR"

env_get() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1; }
env_set() {
  local key=$1 value=$2
  if grep -q "^$key=" "$ENV_FILE" 2>/dev/null; then
    local tmp
    tmp=$(mktemp "$ENV_FILE.XXXX")
    awk -v k="$key" -v v="$value" 'BEGIN { FS = OFS = "=" } $1 == k { print k "=" v; next } { print }' "$ENV_FILE" >"$tmp"
    mv "$tmp" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$value" >>"$ENV_FILE"
  fi
  chmod 600 "$ENV_FILE"
}

# ---------------------------------------------------------------- domande
c_step "Configurazione"
DOMAIN=$(env_get DOMAIN)
if [ -z "$DOMAIN" ]; then
  PUBLIC_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "src") print $(i + 1) }')
  echo "Indirizzo pubblico per la dashboard (es. proxpulse.miodominio.it)."
  echo "Il record DNS A deve già puntare a questo server ($PUBLIC_IP)."
  [ -n "$PUBLIC_IP" ] && echo "Senza dominio premi Invio: userò ${PUBLIC_IP//./-}.sslip.io (provvisorio)."
  read -r -p "Dominio: " DOMAIN
  [ -z "$DOMAIN" ] && [ -n "$PUBLIC_IP" ] && DOMAIN="${PUBLIC_IP//./-}.sslip.io"
fi
DOMAIN=$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]')
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "Dominio non valido: $DOMAIN"

PASSWORD=""
if [ -z "$(env_get ADMIN_PASSWORD_HASH)" ] || [ "$RESET_PASSWORD" = 1 ]; then
  echo
  echo "Password di accesso: almeno 16 caratteri, con maiuscole, minuscole, numeri o simboli."
  echo "Premi Invio senza scrivere nulla per generarne una casuale."
  read -r -s -p "Password: " PASSWORD; echo
  if [ -n "$PASSWORD" ]; then
    read -r -s -p "Ripeti la password: " PASSWORD2; echo
    [ "$PASSWORD" = "$PASSWORD2" ] || die "Le password non coincidono"
    GENERATED=0
  else
    PASSWORD="$(head -c 18 /dev/urandom | base64 | tr '+/' '-_')Pp9"
    GENERATED=1
  fi
fi

# ---------------------------------------------------------------- sistema
c_step "Aggiornamento del sistema e pacchetti di sicurezza"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get upgrade -y -qq
apt-get install -y -qq ca-certificates curl ufw fail2ban unattended-upgrades >/dev/null
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF
c_ok "Aggiornamenti di sicurezza automatici attivi"

if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  c_step "Installazione di Docker"
  curl -fsSL https://get.docker.com | sh >/dev/null
fi
systemctl enable --now docker >/dev/null
c_ok "Docker $(docker --version | awk '{ print $3 }' | tr -d ,)"

c_step "Firewall e protezione SSH"
SSH_PORT=$(sshd -T 2>/dev/null | awk '$1 == "port" { print $2; exit }')
SSH_PORT=${SSH_PORT:-22}
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow "$SSH_PORT/tcp" comment SSH >/dev/null
ufw allow 80/tcp comment 'HTTP (certificato)' >/dev/null
ufw allow 443/tcp comment HTTPS >/dev/null
ufw allow 443/udp comment HTTP3 >/dev/null
ufw --force enable >/dev/null
c_ok "Firewall attivo: aperte solo le porte $SSH_PORT (SSH), 80 e 443"

cat >/etc/fail2ban/jail.d/proxpulse-sshd.conf <<CONF
[sshd]
enabled = true
port = $SSH_PORT
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
CONF
systemctl enable fail2ban >/dev/null 2>&1
systemctl restart fail2ban
c_ok "fail2ban attivo: 5 tentativi SSH falliti = IP bloccato per 1 ora"

if [ -s /root/.ssh/authorized_keys ] || compgen -G "/home/*/.ssh/authorized_keys" >/dev/null; then
  if ! sshd -T 2>/dev/null | grep -qx "passwordauthentication no"; then
    read -r -p "Trovata una chiave SSH. Disattivo l'accesso SSH con password? [S/n] " ans
    if [[ ! "$ans" =~ ^[nN] ]]; then
      printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' \
        >/etc/ssh/sshd_config.d/10-proxpulse.conf
      sshd -t || die "Configurazione SSH non valida"
      systemctl reload ssh 2>/dev/null || systemctl reload sshd
      c_ok "SSH: accesso solo con chiave"
    fi
  else
    c_ok "SSH: accesso già solo con chiave"
  fi
else
  c_warn "Nessuna chiave SSH trovata: l'accesso SSH resta con password (consigliato usare una chiave)"
fi

# ---------------------------------------------------------------- ProxPulse
c_step "Preparazione di ProxPulse"
umask 077
touch "$ENV_FILE"
chmod 600 "$ENV_FILE"
env_set DOMAIN "$DOMAIN"
[ -n "$(env_get APP_SECRET)" ] || env_set APP_SECRET "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
[ -n "$(env_get POLL_INTERVAL)" ] || env_set POLL_INTERVAL 30
mkdir -p data
chown 1000:1000 data # utente "node" del container
chmod 700 data

docker compose build -q

if [ -n "$PASSWORD" ]; then
  HASH=$(printf '%s\n' "$PASSWORD" | docker run --rm -i --network none proxpulse:local node server/cli/hash-password.js --stdin) ||
    die "Password non accettata: rilancia lo script e scegline una più robusta"
  env_set ADMIN_PASSWORD_HASH "$HASH"
  sed -i '/^ADMIN_PASSWORD=/d' "$ENV_FILE"
fi

c_step "Avvio"
docker compose up -d --remove-orphans
for _ in $(seq 1 30); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q proxpulse)" 2>/dev/null)" = healthy ] && break
  sleep 2
done
docker compose ps

echo
c_ok "ProxPulse è pronto: https://$DOMAIN"
echo "  (il certificato HTTPS viene emesso al primo accesso: può servire qualche secondo)"
if [ "${GENERATED:-0}" = 1 ]; then
  echo
  printf '  Password generata: \033[1m%s\033[0m\n' "$PASSWORD"
  echo "  Salvala nel tuo gestore di password: non verrà mostrata di nuovo."
fi
echo
echo "  Cambiare password:   sudo bash deploy/install-vps.sh --reset-password"
echo "  Aggiornare:          sudo bash deploy/update.sh"
echo "  Backup:              la cartella $APP_DIR/data e il file .env"
