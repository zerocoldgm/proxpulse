#!/usr/bin/env bash
# Installa ProxPulse su una VPS (Ubuntu 22.04/24.04 o Debian 12), es. Hetzner Cloud.
#
#   git clone https://github.com/zerocoldgm/proxpulse.git /opt/proxpulse
#   cd /opt/proxpulse && bash deploy/install-vps.sh                       installazione nuova
#   cd /opt/proxpulse && bash deploy/install-vps.sh --restore FILE.ppbak  nuovo server da un backup
#
# Opzioni:  --restore FILE    ripristina sedi, token degli agent e impostazioni da un backup
#           --domain DOMINIO  usa questo dominio (con --restore: al posto di quello del backup)
#           --reset-password  imposta una nuova password di accesso
#           --allow-ip ELENCO aggiunge indirizzi IP (o reti, separati da virgola) alla white list del
#                             pannello; "any" toglie il limite. Gli agent non ne risentono
#           --app-only        non tocca il sistema (aggiornamenti, firewall, SSH): VPS già configurata
#
# La prima volta chiede dominio, password, passphrase dei backup e gli indirizzi IP da cui si potrà
# aprire il pannello (white list).
# Cosa fa: aggiornamenti automatici di sicurezza, firewall (solo SSH, 80, 443), fail2ban per SSH,
# Docker, HTTPS automatico con Caddy, backup giornalieri cifrati. Si può rilanciare:
# non sovrascrive le impostazioni esistenti.
set -euo pipefail

APP_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ENV_FILE="$APP_DIR/.env"
IMAGE=proxpulse:local
RESET_PASSWORD=0
APP_ONLY=0
RESTORE_FILE=""
DOMAIN_ARG=""
ALLOW_IPS=""
ALLOW_IPS_SET=0

c_ok() { printf '\033[32m✓\033[0m %s\n' "$*"; }
c_step() { printf '\n\033[1;36m→ %s\033[0m\n' "$*"; }
c_warn() { printf '\033[33m! %s\033[0m\n' "$*"; }
die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --reset-password) RESET_PASSWORD=1; shift ;;
    --app-only) APP_ONLY=1; shift ;;
    --restore) RESTORE_FILE=${2:-}; shift 2 || die "Manca il file dopo --restore" ;;
    --domain) DOMAIN_ARG=${2:-}; shift 2 || die "Manca il dominio dopo --domain" ;;
    --allow-ip) ALLOW_IPS=${2:-}; ALLOW_IPS_SET=1; shift 2 || die "Mancano gli indirizzi dopo --allow-ip" ;;
    *) die "Opzione sconosciuta: $1 (vedi l'intestazione dello script)" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "Esegui come root (sudo bash deploy/install-vps.sh)"
command -v apt-get >/dev/null || die "Serve Ubuntu o Debian"
[ -f "$APP_DIR/docker-compose.yml" ] || die "Esegui lo script dalla cartella di ProxPulse"
if [ -n "$RESTORE_FILE" ]; then
  [ -f "$RESTORE_FILE" ] || die "File di backup non trovato: $RESTORE_FILE"
  RESTORE_FILE=$(cd "$(dirname "$RESTORE_FILE")" && pwd)/$(basename "$RESTORE_FILE")
fi
cd "$APP_DIR"

# ---------------------------------------------------------------- utilità
env_get() { if [ -f "$ENV_FILE" ]; then sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1; fi; }
env_set() {
  local key=$1 value=$2 tmp
  if grep -q "^$key=" "$ENV_FILE" 2>/dev/null; then
    tmp=$(mktemp "$ENV_FILE.XXXX")
    awk -v k="$key" -v v="$value" 'BEGIN { FS = OFS = "=" } $1 == k { print k "=" v; next } { print }' "$ENV_FILE" >"$tmp"
    mv "$tmp" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$value" >>"$ENV_FILE"
  fi
  chmod 600 "$ENV_FILE"
}
# Indirizzi ammessi al pannello (server/cli/panel-access.js): add ELENCO | clear | show
panel_access() {
  docker run --rm --network none --env-file "$ENV_FILE" -v "$APP_DIR/data:/data" "$IMAGE" \
    node server/cli/panel-access.js "$@"
}
random_secret() { printf '%s%s' "$(head -c 24 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=')" "$1"; }
# caratteri che il file .env di Docker Compose interpreterebbe ($, virgolette, spazi, #, \)
env_safe() { [[ "$1" =~ ^[^[:space:]\$\"\'\`\\#]+$ ]]; }
valid_domain() { [[ "$1" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]]; }
PUBLIC_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "src") print $(i + 1) }' || true)

ask_domain() {
  echo "Indirizzo pubblico per la dashboard (es. proxpulse.miodominio.it)."
  echo "Il record DNS A deve puntare a questo server ($PUBLIC_IP)."
  [ -n "$PUBLIC_IP" ] && echo "Senza dominio premi Invio: userò ${PUBLIC_IP//./-}.sslip.io (provvisorio)."
  read -r -p "Dominio: " DOMAIN
  [ -z "$DOMAIN" ] && [ -n "$PUBLIC_IP" ] && DOMAIN="${PUBLIC_IP//./-}.sslip.io"
  return 0
}

ask_password() {
  echo
  echo "Password di accesso: almeno 16 caratteri, con maiuscole, minuscole, numeri o simboli."
  echo "Premi Invio senza scrivere nulla per generarne una casuale."
  read -r -s -p "Password: " PASSWORD; echo
  if [ -n "$PASSWORD" ]; then
    read -r -s -p "Ripeti la password: " PASSWORD2; echo
    [ "$PASSWORD" = "$PASSWORD2" ] || die "Le password non coincidono"
  else
    PASSWORD=$(random_secret Pp9)
    PASSWORD_GENERATED=1
  fi
}

ask_backup_passphrase() {
  echo
  echo "Passphrase dei backup: cifra i backup automatici giornalieri e serve per ripristinarli."
  echo "Almeno 16 caratteri, senza spazi, virgolette, \$, # o \\. Premi Invio per generarne una."
  read -r -s -p "Passphrase dei backup: " BACKUP_PASS; echo
  if [ -n "$BACKUP_PASS" ]; then
    env_safe "$BACKUP_PASS" || die "La passphrase contiene caratteri non ammessi"
    read -r -s -p "Ripeti la passphrase: " BACKUP_PASS2; echo
    [ "$BACKUP_PASS" = "$BACKUP_PASS2" ] || die "Le passphrase non coincidono"
  else
    BACKUP_PASS=$(random_secret Bk7)
    BACKUP_PASS_GENERATED=1
  fi
}

# Indirizzo da cui è collegato chi sta installando (vuoto se non è una sessione SSH).
ssh_client_ip() {
  local ip=${SSH_CONNECTION%% *}
  [ -n "$ip" ] || ip=$(who -m 2>/dev/null | sed -n 's/.*(\(.*\))$/\1/p')
  printf '%s' "$ip"
}
# Controllo veloce di un elenco di indirizzi: quello completo lo fa ProxPulse quando li salva.
valid_ip_list() {
  local entry
  for entry in ${1//,/ }; do
    [[ "$entry" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}(/[0-9]{1,2})?$ || "$entry" =~ ^[0-9a-fA-F:]*:[0-9a-fA-F:]*(/[0-9]{1,3})?$ ]] || return 1
  done
}
clean_ip_list() { printf '%s' "$1" | tr -s ' ;,' ',' | sed 's/^,//; s/,$//'; }

# White list del pannello: una risposta serve sempre ("any" per non mettere limiti).
ask_allow_ips() {
  local from default=""
  from=$(ssh_client_ip)
  [[ "$from" == *.* ]] && default=$from # un IPv4: il dominio ha un record A, quindi il browser arriva da qui
  echo
  echo "White list del pannello: gli indirizzi IP da cui potrai aprire ProxPulse."
  echo "Da ogni altro indirizzo il pannello non risponde, nemmeno con la pagina di accesso."
  echo "Gli agent delle sedi non ne risentono. Più indirizzi o reti si separano con la virgola"
  echo "(es. 203.0.113.7,203.0.113.0/24); il tuo indirizzo pubblico lo vedi su https://ifconfig.me"
  if [ -n "$default" ]; then
    echo "In questo momento sei collegato da $default: premi Invio per usare questo."
  elif [ -n "$from" ]; then
    echo "Sei collegato in IPv6 ($from): scrivi l'indirizzo IPv4 da cui aprirai il pannello."
  fi
  echo "Scrivi \"any\" per non mettere limiti (sconsigliato). Potrai cambiarli dal pannello: Sicurezza."
  while :; do
    read -r -p "Indirizzi ammessi${default:+ [$default]}: " ALLOW_IPS || die "Serve una risposta (oppure usa --allow-ip)"
    ALLOW_IPS=$(clean_ip_list "${ALLOW_IPS:-$default}")
    [ "$ALLOW_IPS" = any ] && break
    [ -n "$ALLOW_IPS" ] && valid_ip_list "$ALLOW_IPS" && break
    echo "Scrivi uno o più indirizzi IP (es. 203.0.113.7), oppure any."
  done
  ALLOW_IPS_SET=1
}

harden_system() {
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
  local ssh_port
  ssh_port=$(sshd -T 2>/dev/null | awk '$1 == "port" { print $2; exit }')
  ssh_port=${ssh_port:-22}
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw allow "$ssh_port/tcp" comment SSH >/dev/null
  ufw allow 80/tcp comment 'HTTP (certificato)' >/dev/null
  ufw allow 443/tcp comment HTTPS >/dev/null
  ufw allow 443/udp comment HTTP3 >/dev/null
  ufw --force enable >/dev/null
  c_ok "Firewall attivo: aperte solo le porte $ssh_port (SSH), 80 e 443"

  cat >/etc/fail2ban/jail.d/proxpulse-sshd.conf <<CONF
[sshd]
enabled = true
port = $ssh_port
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
}

# Ripristina sedi e token dal backup e copia nel file .env le impostazioni salvate.
restore_backup() {
  c_step "Ripristino del backup $(basename "$RESTORE_FILE")"
  [ -n "$(env_get DOMAIN)" ] && docker compose stop proxpulse >/dev/null 2>&1 || true
  install -o 1000 -g 1000 -m 600 "$RESTORE_FILE" data/.restore.ppbak
  local lines
  if ! lines=$(printf '%s\n' "$RESTORE_PASS" | docker run --rm -i --network none --env-file "$ENV_FILE" \
    -v "$APP_DIR/data:/data" "$IMAGE" node server/cli/backup.js restore /data/.restore.ppbak); then
    rm -f data/.restore.ppbak
    die "Ripristino non riuscito (vedi il messaggio sopra)"
  fi
  rm -f data/.restore.ppbak
  local key value
  while IFS='=' read -r key value; do
    [[ "$key" =~ ^[A-Z][A-Z0-9_]*$ ]] && env_safe "$value" || continue
    case "$key" in
      DOMAIN) [ -n "$DOMAIN_ARG" ] || [ -n "$(env_get DOMAIN)" ] || env_set DOMAIN "$value" ;;
      ADMIN_PASSWORD_HASH) [ "$RESET_PASSWORD" = 1 ] || env_set "$key" "$value" ;;
      *) env_set "$key" "$value" ;;
    esac
  done <<<"$lines"
  if [ -z "$(env_get BACKUP_PASSPHRASE)" ] && env_safe "$RESTORE_PASS"; then
    env_set BACKUP_PASSPHRASE "$RESTORE_PASS"
  fi
  c_ok "Sedi, token degli agent e impostazioni ripristinati"
}

# ---------------------------------------------------------------- domande
c_step "Configurazione"
PASSWORD=""
PASSWORD_GENERATED=0
# prima installazione (o nuovo server da un backup): non c'è ancora una password di accesso
FIRST_INSTALL=0
[ -n "$(env_get ADMIN_PASSWORD_HASH)" ] || FIRST_INSTALL=1
BACKUP_PASS=""
BACKUP_PASS_GENERATED=0
DOMAIN=${DOMAIN_ARG:-$(env_get DOMAIN)}

if [ -n "$RESTORE_FILE" ]; then
  read -r -s -p "Passphrase del backup: " RESTORE_PASS; echo
  [ -n "$RESTORE_PASS" ] || die "Serve la passphrase del backup"
  if [ "$RESET_PASSWORD" = 1 ]; then ask_password; fi
else
  [ -n "$DOMAIN" ] || ask_domain
  if [ -z "$(env_get ADMIN_PASSWORD_HASH)" ] || [ "$RESET_PASSWORD" = 1 ]; then ask_password; fi
  [ -n "$(env_get BACKUP_PASSPHRASE)" ] || ask_backup_passphrase
fi
if [ "$ALLOW_IPS_SET" = 1 ]; then
  ALLOW_IPS=$(clean_ip_list "$ALLOW_IPS")
  [ "$ALLOW_IPS" = any ] || { [ -n "$ALLOW_IPS" ] && valid_ip_list "$ALLOW_IPS"; } ||
    die "Indirizzi non validi dopo --allow-ip (es. 203.0.113.7 oppure 203.0.113.0/24; \"any\" toglie il limite)"
elif [ "$FIRST_INSTALL" = 1 ]; then
  ask_allow_ips
fi

if [ "$APP_ONLY" = 1 ]; then
  command -v docker >/dev/null && docker compose version >/dev/null 2>&1 || die "Con --app-only serve Docker già installato"
else
  harden_system
fi

# ---------------------------------------------------------------- ProxPulse
c_step "Preparazione di ProxPulse"
umask 077
touch "$ENV_FILE"
chmod 600 "$ENV_FILE"
[ -n "$(env_get APP_SECRET)" ] || env_set APP_SECRET "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
[ -n "$(env_get POLL_INTERVAL)" ] || env_set POLL_INTERVAL 30
mkdir -p data
chown 1000:1000 data # utente "node" del container
chmod 700 data
APP_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "")
docker build -q --build-arg "APP_COMMIT=$APP_COMMIT" -t "$IMAGE" . >/dev/null
chmod +x "$APP_DIR/deploy/update.sh" "$APP_DIR/deploy/backup.sh" "$APP_DIR/deploy/doctor.sh"
ln -sfn "$APP_DIR/deploy/update.sh" /usr/local/bin/proxpulse-update
ln -sfn "$APP_DIR/deploy/doctor.sh" /usr/local/bin/proxpulse-doctor
c_ok "Immagine di ProxPulse pronta (comandi rapidi: proxpulse-update, proxpulse-doctor)"

if [ -n "$RESTORE_FILE" ]; then restore_backup; fi

# dopo il ripristino possono mancare solo le cose che il backup non aveva
[ -n "$DOMAIN" ] || DOMAIN=$(env_get DOMAIN)
[ -n "$DOMAIN" ] || ask_domain
DOMAIN=$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]')
valid_domain "$DOMAIN" || die "Dominio non valido: $DOMAIN"
env_set DOMAIN "$DOMAIN"
[ -n "$(env_get ADMIN_PASSWORD_HASH)" ] || [ -n "$PASSWORD" ] || ask_password
[ -n "$(env_get BACKUP_PASSPHRASE)" ] || [ -n "$BACKUP_PASS" ] || ask_backup_passphrase

if [ -n "$PASSWORD" ]; then
  HASH=$(printf '%s\n' "$PASSWORD" | docker run --rm -i --network none "$IMAGE" node server/cli/hash-password.js --stdin) ||
    die "Password non accettata: rilancia lo script e scegline una più robusta"
  env_set ADMIN_PASSWORD_HASH "$HASH"
  sed -i '/^ADMIN_PASSWORD=/d' "$ENV_FILE"
fi
if [ -n "$BACKUP_PASS" ]; then env_set BACKUP_PASSPHRASE "$BACKUP_PASS"; fi
if [ "$ALLOW_IPS_SET" = 1 ]; then
  # sono gli indirizzi della pagina Sicurezza del pannello: si scrivono a ProxPulse fermo
  docker compose stop proxpulse >/dev/null 2>&1 || true
  if [ "$ALLOW_IPS" = any ]; then
    panel_access clear
    sed -i '/^ADMIN_ALLOW_IPS=/d' "$ENV_FILE"
  else
    panel_access add "$ALLOW_IPS" --label Ufficio || die "Indirizzi non accettati: $ALLOW_IPS"
  fi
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
ALLOWED=$(panel_access show 2>/dev/null || true)
if [ -n "$ALLOWED" ]; then
  echo "  Il pannello risponde solo a questi indirizzi: $ALLOWED"
  echo "  Per accedere anche da cellulare 4G o fuori ufficio: apri Impostazioni → Sicurezza"
  echo "  e inquadra il QR di Accesso Mobile (sblocco a tempo 4h/24h) + attiva il 2FA."
  echo "  Se resti bloccato fuori, da SSH puoi sempre aggiungere un IP:"
  echo "    bash deploy/install-vps.sh --app-only --allow-ip X"
else
  c_warn "Il pannello è raggiungibile da qualsiasi indirizzo: per limitarlo, pagina Sicurezza del pannello"
fi

DNS_IP=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk '{ print $1; exit }' || true)
if [ -n "$PUBLIC_IP" ] && [ "$DNS_IP" != "$PUBLIC_IP" ]; then
  echo
  c_warn "Il dominio $DOMAIN punta a ${DNS_IP:-nessun indirizzo}, non a questo server ($PUBLIC_IP)."
  echo "  Aggiorna il record DNS A con $PUBLIC_IP: il certificato HTTPS verrà emesso appena il DNS è aggiornato."
  [ -n "$RESTORE_FILE" ] && echo "  Gli agent delle sedi si ricollegheranno da soli, senza fare nulla sui nodi."
fi
if [ "$PASSWORD_GENERATED" = 1 ] || [ "$BACKUP_PASS_GENERATED" = 1 ]; then
  echo
  [ "$PASSWORD_GENERATED" = 1 ] && printf '  Password di accesso:   \033[1m%s\033[0m\n' "$PASSWORD"
  [ "$BACKUP_PASS_GENERATED" = 1 ] && printf '  Passphrase dei backup: \033[1m%s\033[0m\n' "$BACKUP_PASS"
  echo "  Salvale nel tuo gestore di password: non verranno mostrate di nuovo."
fi
echo
echo "  Backup adesso:       bash deploy/backup.sh   (i backup automatici sono in $APP_DIR/data/backups)"
echo "  Cambiare password:   bash deploy/install-vps.sh --reset-password"
echo "  White list:          dal pannello (Sicurezza); dal server: bash deploy/install-vps.sh --app-only --allow-ip X"
echo "  Diagnostica VPS:     proxpulse-doctor"
echo "  Aggiornare:          proxpulse-update  (backup + rollback automatico; --check per verificare)"
