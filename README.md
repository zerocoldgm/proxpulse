# ProxPulse

Dashboard web per monitorare **Proxmox VE** e **Proxmox Backup Server** da un unico pannello:

- 🟢 **Server e nodi attivi/inattivi**: raggiungibilità API, latenza, nodi del cluster online/offline, quorum
- 💽 **Salute dei dischi**: stato SMART (PASSED / FAILED) per ogni disco, modello, seriale, usura degli SSD/NVMe
- 🧱 **RAID ZFS**: stato di ogni pool (ONLINE / DEGRADED / FAULTED) e di **ogni singolo disco** del mirror/RAIDZ, con errori read/write/checksum. Se un disco si rompe vedi esattamente quale (nome e seriale)
- 🎛️ **RAID hardware e mdadm** tramite un agent che si installa con **un solo comando**: Dell PERC, Broadcom/LSI MegaRAID, HPE Smart Array, Adaptec/Microchip, RAID software Linux (mdadm). Stato di controller, batteria/cache, array (Ottimale / Degradato / In ricostruzione) e di ogni disco con slot e seriale
- 📦 Storage e datastore PBS con soglie di riempimento, VM/CT attivi, Ceph health
- ⚠️ Backup, verify, sync e GC falliti nelle ultime 24 ore
- 🔔 Avvisi con storico e notifiche opzionali (Telegram o webhook) quando un problema compare o si risolve

![Panoramica](docs/dashboard.png)
![Dischi e RAID](docs/dischi-raid.png)
![Collegamento agent RAID](docs/agent-raid.png)

## Come funziona

ProxPulse interroga periodicamente (default ogni 30 s) le API ufficiali di Proxmox usando **token API in sola lettura**
(`PVEAuditor` su PVE, `Audit` su PBS). Non serve installare nulla sui server Proxmox.
I secret dei token sono salvati **cifrati** (AES-256-GCM) sul server di ProxPulse e non vengono mai inviati al browser.

| Dato | API Proxmox VE | API Proxmox Backup Server |
|---|---|---|
| Online / versione | `/version`, `/nodes`, `/cluster/status` | `/version`, `/nodes/localhost/status` |
| Dischi + SMART + usura | `/nodes/{node}/disks/list` | `/nodes/localhost/disks/list` |
| Pool ZFS e stato dei dischi | `/nodes/{node}/disks/zfs/{pool}` | `/nodes/localhost/disks/zfs/{pool}` |
| Storage / datastore | `/nodes/{node}/storage` | `/status/datastore-usage` |
| Task falliti | `/cluster/tasks` | `/nodes/localhost/tasks?errors=true` |

## Installazione rapida (Docker)

```bash
git clone https://github.com/<tuo-utente>/proxpulse.git
cd proxpulse
cp .env.example .env        # imposta almeno ADMIN_PASSWORD
docker compose up -d --build
```

Apri `http://IP-DEL-SERVER:8080`, accedi con la password e vai su **Gestione server → Aggiungi server**.

> Consiglio: esponi ProxPulse solo in LAN/VPN, oppure dietro un reverse proxy HTTPS (in quel caso imposta `SECURE_COOKIES=1`).
> Fai il backup della cartella `data/`: contiene i server configurati e la chiave di cifratura.

## Creare i token in sola lettura

**Proxmox VE** (su un nodo qualsiasi del cluster, come root):

```bash
pveum user add monitor@pve --comment "ProxPulse"
pveum acl modify / --users monitor@pve --roles PVEAuditor
pveum user token add monitor@pve proxpulse --privsep 0
```

Token ID: `monitor@pve!proxpulse`, Secret: il campo `value` mostrato (una sola volta). Porta 8006.
Per un cluster basta aggiungere **un solo nodo**: ProxPulse vede automaticamente tutti i nodi.

**Proxmox Backup Server** (come root):

```bash
proxmox-backup-manager user create monitor@pbs --comment "ProxPulse"
proxmox-backup-manager user generate-token monitor@pbs proxpulse
proxmox-backup-manager acl update / Audit --auth-id 'monitor@pbs!proxpulse'
```

Token ID: `monitor@pbs!proxpulse`. Porta 8007.

### Certificati

Proxmox usa di default certificati self-signed. Tre opzioni per ogni server:
1. **Verifica TLS disattivata** (default): accetta qualunque certificato. Semplice, adatto a una LAN fidata.
2. **Fingerprint SHA-256** (consigliato): accetta solo quel certificato. Lo trovi in *Sistema → Certificati* (PVE) o nella dashboard di PBS (*Mostra fingerprint*).
3. **Verifica TLS attiva**: per certificati emessi da una CA valida (es. Let's Encrypt/ACME).

## RAID hardware (agent)

Le API Proxmox espongono lo stato di ZFS e Ceph, ma **non** quello dei controller RAID hardware né di mdadm.
Per questi c'è l'**agent ProxPulse**: uno script bash che legge lo stato **in sola lettura** e lo invia a ProxPulse ogni minuto.
I nodi *inviano* i dati: non serve aprire porte sui server Proxmox, basta che raggiungano ProxPulse (porta 8080).

### Collegare un nodo (un solo comando)

1. In ProxPulse apri il server e clicca **Agent RAID** (oppure l'icona del chip in *Gestione server*).
2. Copia il comando mostrato e incollalo nella **Shell** del nodo Proxmox (come root):
   ```bash
   curl -fsSL http://IP-PROXPULSE:8080/agent/install.sh | bash -s -- --url http://IP-PROXPULSE:8080 --token ppa_...
   ```
3. Il terminale mostra subito cosa è stato rilevato (controller, array, dischi) e il nodo compare in ProxPulse.

In un cluster ripeti lo stesso comando su ogni nodo: il token vale per tutto il server. Lo stesso comando serve anche ad aggiornare l'agent.

L'installazione crea solo: `/usr/local/bin/proxpulse-agent`, `/etc/proxpulse-agent.conf` (permessi 600) e un timer systemd.
Sul nodo:

```bash
proxpulse-agent test        # invia subito un report e mostra cosa è stato rilevato
proxpulse-agent uninstall   # rimuove tutto
```

Se l'agent smette di inviare dati per più di 5 minuti (`AGENT_STALE_MIN`) ProxPulse mostra un avviso.
Se rigeneri il token dal pannello, i vecchi agent vengono rifiutati finché non riesegui il nuovo comando.

### Strumenti del produttore

L'agent usa gli strumenti ufficiali del produttore del controller. Se rileva un controller ma lo strumento manca, lo segnala sia durante l'installazione sia in ProxPulse.

| Controller | Strumento | Come installarlo |
|---|---|---|
| Dell PERC | `perccli` | Scaricalo dal sito di supporto Dell (cerca "PERCCLI"), estrai e installa il `.deb` con `dpkg -i` |
| Broadcom / LSI MegaRAID | `storcli` | Scaricalo da broadcom.com (cerca "StorCLI"), estrai e installa il `.deb` con `dpkg -i` |
| HPE Smart Array | `ssacli` | Dal repository HPE "MCP" (vedi sotto) |
| Adaptec / Microchip | `arcconf` | Scaricalo dal sito Microchip (cerca "ARCCONF") |
| RAID software Linux | — | `mdadm` è letto direttamente da `/proc/mdstat` |

Esempio per HPE `ssacli` (verifica sul sito HPE il nome della release Debian supportata: Proxmox VE 8 / PBS 3 = `bookworm`):

```bash
curl -fsSL https://downloads.linux.hpe.com/SDR/hpePublicKey2048_key1.pub | gpg --dearmor -o /usr/share/keyrings/hpe-mcp.gpg
echo "deb [signed-by=/usr/share/keyrings/hpe-mcp.gpg] http://downloads.linux.hpe.com/SDR/repo/mcp bookworm/current non-free" > /etc/apt/sources.list.d/hpe-mcp.list
apt update && apt install ssacli
```

Cosa viene segnalato:
- **Critico**: array degradato/offline, disco guasto o mancante, mdadm con disco `(F)`
- **Attenzione**: disco in ricostruzione, *predictive failure*, allarme SMART, errori media, batteria/cache del controller non ottimale, strumento mancante, agent che non risponde

## Sviluppo

```bash
npm install
npm run dev:demo   # dati simulati, nessun server reale necessario → http://localhost:5173
npm run dev        # richiede ADMIN_PASSWORD; API su :8080, frontend su :5173
npm test           # test (include un finto server Proxmox HTTPS)
npm run build && ADMIN_PASSWORD=... npm start
```

Stack: Node.js 22 + Express 5 (backend e poller), React 19 + Vite + Tailwind CSS 4 (frontend), agent in bash. Nessun database: configurazione in `data/servers.json`, ultimo stato degli agent in `data/agent-state.json`.

### Variabili d'ambiente

Vedi [`.env.example`](.env.example): `ADMIN_PASSWORD`, `APP_SECRET`, `POLL_INTERVAL`, soglie (`STORAGE_WARN_PCT`, `WEAROUT_WARN_PCT`, …) e notifiche (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `NOTIFY_WEBHOOK_URL`).

## Roadmap

- [x] Agent per RAID hardware (MegaRAID/PERC/HPE/Adaptec) e mdadm
- [ ] Storico metriche e grafici
- [ ] Notifiche email
- [ ] Azioni (avvio/arresto VM) con token dedicati
- [ ] Multi-utente

## Licenza

MIT
