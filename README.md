# ProxPulse

Monitoraggio centralizzato di **Proxmox VE** e **Proxmox Backup Server** installati in **sedi diverse**, da un unico pannello web.

- 🟢 **Sedi e nodi attivi/inattivi**: se una sede smette di inviare dati (server spento o internet assente) lo vedi subito
- 💽 **Salute dei dischi**: stato SMART (PASSED / FAILED) di ogni disco, modello, seriale, usura di SSD/NVMe
- 🧱 **RAID ZFS**: stato di ogni pool (ONLINE / DEGRADED / FAULTED) e di **ogni singolo disco**, con errori read/write/checksum. Se un disco si rompe vedi esattamente quale (nome e seriale)
- 🎛️ **RAID hardware e mdadm**: Dell PERC, Broadcom/LSI MegaRAID, HPE Smart Array, Adaptec/Microchip, RAID software Linux. Stato di controller, batteria/cache, array (Ottimale / Degradato / In ricostruzione) e di ogni disco con slot e seriale
- 📦 Storage e datastore PBS con soglie di riempimento, VM/CT attivi, Ceph, quorum del cluster
- ⚠️ Backup, verify, sync e GC falliti nelle ultime 24 ore
- 🔔 Avvisi con storico e notifiche opzionali (Telegram o webhook) quando un problema compare o si risolve

![Panoramica](docs/dashboard.png)
![Dischi e RAID](docs/dischi-raid.png)
![Aggiungere una sede](docs/aggiungi-sede.png)

## Come funziona

```
  Sede Milano                    Sede Roma
  ┌───────────────┐              ┌───────────────┐
  │ pve01  pve02  │              │ pve-roma  pbs │
  │ (agent)       │              │ (agent)       │
  └──────┬────────┘              └──────┬────────┘
         │  HTTPS in uscita, ogni minuto │
         └──────────────┬────────────────┘
                        ▼
          ┌─────────────────────────────┐
          │ VPS (es. Hetzner)           │
          │ Caddy (HTTPS) → ProxPulse   │◄── tu, dal browser
          └─────────────────────────────┘
```

Su ogni nodo Proxmox gira l'**agent ProxPulse**, uno script bash che legge i dati **in locale e in sola lettura**
(`pvesh` su Proxmox VE, `proxmox-backup-debug` su PBS, più gli strumenti del controller RAID) e li invia ogni minuto
alla VPS con una connessione HTTPS **in uscita**.

- Nelle sedi **non serve aprire porte**, né VPN, né IP pubblici.
- Non servono utenti o token Proxmox: l'agent si autentica a ProxPulse con un token per sede.
- Se una sede smette di inviare per più di 3 minuti risulta **offline**.

> Per server raggiungibili direttamente (es. nella stessa rete di ProxPulse) è disponibile anche la
> [connessione diretta via API](#connessione-diretta-via-api-avanzato).

## Installazione su una VPS Hetzner

### 1. Crea il server

In [Hetzner Cloud Console](https://console.hetzner.cloud): *Add Server*

- **Image**: Ubuntu 24.04
- **Type**: il più piccolo va benissimo (es. CX22, 2 vCPU / 4 GB)
- **SSH key**: aggiungi la tua chiave pubblica (molto consigliato: lo script disattiverà l'accesso SSH con password)
- **Firewall** (opzionale, in aggiunta a quello che configura lo script): consenti in ingresso solo TCP 22, 80, 443 e UDP 443

### 2. Dominio

Crea un record DNS **A** (es. `proxpulse.tuodominio.it`) che punta all'IP della VPS.
Senza dominio lo script propone un indirizzo provvisorio `IP.sslip.io` (funziona, ma conviene un dominio tuo appena possibile).

### 3. Installa

Collegati alla VPS (`ssh root@IP-DELLA-VPS`) ed esegui:

```bash
git clone https://github.com/zerocoldgm/proxpulse.git /opt/proxpulse
```

```bash
cd /opt/proxpulse && bash deploy/install-vps.sh
```

Lo script chiede il dominio e la password di accesso (minimo 16 caratteri; premendo Invio ne genera una casuale), poi:

- aggiorna il sistema e attiva gli **aggiornamenti di sicurezza automatici**
- attiva il **firewall** (aperte solo SSH, 80 e 443) e **fail2ban** contro gli attacchi SSH
- se trova una chiave SSH, disattiva l'accesso SSH con password (chiede conferma)
- installa Docker e avvia ProxPulse dietro **Caddy**, che ottiene e rinnova da solo il certificato **Let's Encrypt**

Alla fine apri `https://tuodominio` e accedi.

| Operazione | Comando (nella cartella `/opt/proxpulse`) |
|---|---|
| Aggiornare ProxPulse | `bash deploy/update.sh` |
| Cambiare password | `bash deploy/install-vps.sh --reset-password` |
| Vedere i log | `docker compose logs -f` |
| Backup | copia la cartella `data/` e il file `.env` |

## Aggiungere una sede

1. In ProxPulse: **Sedi e server → Aggiungi sede**, scrivi un nome (es. "Sede Milano") e premi **Crea e mostra il comando**.
2. Su **ogni nodo** della sede apri la **Shell** (in Proxmox: seleziona il nodo → *Shell*) e incolla il comando, del tipo:
   ```bash
   curl -fsSL https://proxpulse.tuodominio.it/agent/install.sh | bash -s -- --url https://proxpulse.tuodominio.it --token ppa_...
   ```
3. Il terminale mostra subito cosa è stato rilevato (nodo, dischi, pool ZFS, controller RAID) e la sede compare in ProxPulse.

Lo stesso comando vale per Proxmox VE e Proxmox Backup Server (il tipo viene riconosciuto da solo),
per tutti i nodi di un cluster e anche per aggiornare l'agent.

L'installazione crea solo `/usr/local/bin/proxpulse-agent`, `/etc/proxpulse-agent.conf` (permessi 600) e un timer systemd.
Comandi utili sul nodo:

```bash
proxpulse-agent test        # invia subito i dati e mostra cosa è stato rilevato
proxpulse-agent uninstall   # rimuove tutto
```

Se rigeneri il token della sede dal pannello, i vecchi agent vengono rifiutati finché non riesegui il nuovo comando.

### RAID hardware: strumenti del produttore

ZFS e mdadm vengono letti automaticamente. Per i controller RAID hardware l'agent usa gli strumenti ufficiali del produttore:
se rileva un controller ma lo strumento manca, lo segnala durante l'installazione e in ProxPulse.

| Controller | Strumento | Come installarlo |
|---|---|---|
| Dell PERC | `perccli` | Scaricalo dal sito di supporto Dell (cerca "PERCCLI"), estrai e installa il `.deb` con `dpkg -i` |
| Broadcom / LSI MegaRAID | `storcli` | Scaricalo da broadcom.com (cerca "StorCLI"), estrai e installa il `.deb` con `dpkg -i` |
| HPE Smart Array | `ssacli` | Dal repository HPE "MCP" (vedi sotto) |
| Adaptec / Microchip | `arcconf` | Scaricalo dal sito Microchip (cerca "ARCCONF") |
| RAID software Linux | — | letto direttamente da `/proc/mdstat` |

Esempio per HPE `ssacli` (verifica sul sito HPE la release Debian supportata: Proxmox VE 8 / PBS 3 = `bookworm`):

```bash
curl -fsSL https://downloads.linux.hpe.com/SDR/hpePublicKey2048_key1.pub | gpg --dearmor -o /usr/share/keyrings/hpe-mcp.gpg
echo "deb [signed-by=/usr/share/keyrings/hpe-mcp.gpg] http://downloads.linux.hpe.com/SDR/repo/mcp bookworm/current non-free" > /etc/apt/sources.list.d/hpe-mcp.list
apt update && apt install ssacli
```

### Cosa viene segnalato

- **Offline**: la sede non invia dati da più di 3 minuti
- **Critico**: nodo offline, disco SMART FAILED, pool ZFS o array RAID degradato/guasto, disco mancante, mdadm con disco `(F)`, storage oltre il 95%
- **Attenzione**: disco in ricostruzione, *predictive failure*, errori media, SSD quasi consumato, batteria/cache del controller non ottimale, backup fallito, storage oltre l'85%, strumento RAID mancante

## Sicurezza

- **Password** salvata solo come hash scrypt (`ADMIN_PASSWORD_HASH`), minimo 16 caratteri con almeno 3 tipi di carattere
- **Blocco dei tentativi**: dopo 5 password errate l'IP è bloccato per 15 minuti; ogni errore viene ritardato
- **Sessioni** lato server con cookie `__Host-` `HttpOnly`, `Secure`, `SameSite=Strict`, scadenza per inattività (2 ore) e assoluta (12 ore)
- **Protezione CSRF** (controllo dell'origine + solo JSON) e intestazioni di sicurezza (CSP restrittiva, HSTS, `X-Frame-Options`, …)
- **Token degli agent** diversi per ogni sede, salvati cifrati e confrontati in tempo costante; token sbagliati ripetuti bloccano l'IP
- Eventuali token API Proxmox (connessione diretta) cifrati con AES-256-GCM, mai inviati al browser
- **Container** senza privilegi: utente non root, filesystem in sola lettura, nessuna capability, l'app non è esposta direttamente (solo tramite Caddy)
- **VPS**: firewall, fail2ban, aggiornamenti automatici, SSH solo con chiave
- I tentativi di accesso falliti finiscono nei log (`docker compose logs proxpulse | grep SEC`)

## Connessione diretta via API (avanzato)

Se ProxPulse può raggiungere direttamente un server (stessa rete o VPN), puoi collegarlo senza agent: *Aggiungi sede → Connessione diretta*.
Serve un token API in sola lettura.

**Proxmox VE** (su un nodo qualsiasi del cluster, come root):

```bash
pveum user add monitor@pve --comment "ProxPulse"
pveum acl modify / --users monitor@pve --roles PVEAuditor
pveum user token add monitor@pve proxpulse --privsep 0
```

**Proxmox Backup Server** (come root):

```bash
proxmox-backup-manager user create monitor@pbs --comment "ProxPulse"
proxmox-backup-manager user generate-token monitor@pbs proxpulse
proxmox-backup-manager acl update / Audit --auth-id 'monitor@pbs!proxpulse'
```

Per i certificati self-signed è consigliato impostare la **fingerprint SHA-256** (Proxmox → *Sistema → Certificati*):
così ProxPulse accetta solo quel certificato. In questa modalità l'agent si può comunque installare per il solo RAID hardware.

### Installazione in rete locale

Per provare ProxPulse in LAN senza dominio: `cp .env.example .env`, imposta `ADMIN_PASSWORD`, poi
`docker compose -f docker-compose.dev.yml up -d` e apri `http://IP:8080`. Non esporlo su internet in questo modo.

## Sviluppo

```bash
npm install
npm run dev:demo   # dati simulati, nessun server reale necessario → http://localhost:5173
npm test           # test (agent, parser RAID, sicurezza, finto server Proxmox HTTPS)
npm run lint       # ESLint + Prettier
```

Stack: Node.js 22 + Express 5, React 19 + Vite + Tailwind CSS 4, agent in bash. Nessun database: i dati stanno in `data/`.

```
server/
  agent/        ricezione e lettura dei dati inviati dagli agent, parser RAID, script dell'agent
  collectors/   lettura dei dati Proxmox (dalle API o dai report degli agent)
  core/         elenco sedi, ciclo di controllo, valutazione della salute, notifiche
  security/     password, sessioni, limiti tentativi, intestazioni HTTP, cifratura
  routes/       API HTTP
web/src/        interfaccia React
deploy/         installazione e aggiornamento su VPS, configurazione Caddy
```

Variabili d'ambiente: vedi [`.env.example`](.env.example).

## Roadmap

- [x] Agent per sedi remote, senza porte aperte
- [x] RAID hardware (MegaRAID/PERC/HPE/Adaptec) e mdadm
- [ ] Storico metriche e grafici
- [ ] Notifiche email
- [ ] Multi-utente

## Licenza

MIT
