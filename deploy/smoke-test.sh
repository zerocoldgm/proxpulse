#!/usr/bin/env bash
# Prova che un container ProxPulse appena avviato funzioni davvero: risponde, gira senza privilegi,
# accetta l'accesso, salva i dati e si ferma in modo pulito. Usata dalla CI sull'immagine Docker.
#   bash deploy/smoke-test.sh http://127.0.0.1:8080 NOME_CONTAINER
# Servono PROVA_PASSWORD (la ADMIN_PASSWORD del container) e PROVA_URL (la sua PUBLIC_URL).
set -euo pipefail

BASE=${1:?indirizzo del container, es. http://127.0.0.1:8080}
NAME=${2:?nome del container}
: "${PROVA_PASSWORD:?manca PROVA_PASSWORD}" "${PROVA_URL:?manca PROVA_URL}"

ok() { printf '✓ %s\n' "$1"; }
fail() {
  printf '✗ %s\n' "$1" >&2
  exit 1
}

# il controllo di salute dell'immagine parte dopo 30 secondi
for _ in $(seq 1 45); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ] && break
  [ "$(docker inspect -f '{{.State.Running}}' "$NAME")" = true ] || fail "il container si è fermato"
  sleep 2
done
[ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ] || fail "controllo di salute non superato"
ok "controllo di salute superato"

[ "$(docker exec "$NAME" id -u)" != 0 ] || fail "il processo gira come root"
ok "processo senza privilegi di root"

curl -fsS "$BASE/healthz" | grep -q '"ok":true' || fail "/healthz non risponde come previsto"
curl -fsS "$BASE/api/me" | grep -q '"authenticated":false' || fail "/api/me non risponde come previsto"
curl -fsS "$BASE/" | grep -q '<div id="root">' || fail "l'interfaccia non viene servita"
curl -fsS "$BASE/agent/install.sh" | head -1 | grep -q '^#!' || fail "lo script dell'agent non viene servito"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/overview")" = 401 ] || fail "le API non sono protette"
ok "interfaccia, script dell'agent e API protette"

json() { curl -fsS -H 'Content-Type: application/json' -H "Origin: $PROVA_URL" "$@"; }

cookie=$(json -D - -o /dev/null -d "{\"password\":\"$PROVA_PASSWORD\"}" "$BASE/api/login" |
  tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: \([^;]*\).*/\1/p')
[ -n "$cookie" ] || fail "accesso non riuscito"
ok "accesso con password"

id=$(json -H "Cookie: $cookie" -d '{"mode":"agent","type":"pve","site":"Prova","name":"CI"}' "$BASE/api/servers" |
  sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
[ -n "$id" ] || fail "creazione del server non riuscita"
token=$(curl -fsS -H "Cookie: $cookie" "$BASE/api/servers/$id/agent" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
[ -n "$token" ] || fail "token dell'agent non disponibile"
ok "server creato con il suo token"

# un report minimo, come lo invierebbe un agent
report=$(printf '===PP:meta===\nagent_version=7\nhostname=ci-node\nproduct=pve\n')
code=$(printf '%s' "$report" | curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $token" \
  -H 'Content-Type: text/plain' --data-binary @- "$BASE/api/agent/report")
[ "$code" = 200 ] || fail "report dell'agent rifiutato (HTTP $code)"
curl -fsS -H "Cookie: $cookie" "$BASE/api/servers/$id/agent" | grep -q '"node":"ci-node"' ||
  fail "il nodo dell'agent non compare"
ok "report di un agent ricevuto"

# arresto pulito: i dati devono essere sul disco, scritti dall'utente del container
docker stop "$NAME" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$NAME")" = 0 ] || fail "arresto non pulito"
docker run --rm -v "$(docker inspect -f '{{range .Mounts}}{{.Source}}{{end}}' "$NAME"):/data:ro" --entrypoint sh \
  "$(docker inspect -f '{{.Config.Image}}' "$NAME")" -c 'test -s /data/servers.json' ||
  fail "i dati non sono stati salvati"
ok "arresto pulito e dati salvati"
