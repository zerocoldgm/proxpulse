# ProxPulse

Dashboard web per monitorare **Proxmox VE** e **Proxmox Backup Server** da un unico pannello:

- 🟢 **Server e nodi attivi/inattivi**: raggiungibilità API, latenza, nodi del cluster online/offline, quorum
- 💽 **Salute dei dischi**: stato SMART (PASSED / FAILED) per ogni disco, modello, seriale, usura degli SSD/NVMe
- 🧱 **RAID ZFS**: stato di ogni pool (ONLINE / DEGRADED / FAULTED) e di **ogni singolo disco** del mirror/RAIDZ, con errori read/write/checksum. Se un disco si rompe vedi esattamente quale (nome e seriale)
- 📦 Storage e datastore PBS con soglie di riempimento, VM/CT attivi, Ceph health
- ⚠️ Backup, verify, sync e GC falliti nelle ultime 24 ore
- 🔔 Avvisi con storico e notifiche opzionali (Telegram o webhook) quando un problema compare o si risolve

![Panoramica](docs/dashboard.png)
![Dischi e RAID](docs/dischi-raid.png)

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

## RAID hardware

Le API Proxmox espongono lo stato di **ZFS** (mirror, RAIDZ1/2/3) e di **Ceph**, ma **non** quello dei controller RAID hardware
(PERC, MegaRAID, HP Smart Array…): in quel caso Proxmox vede solo il disco virtuale e lo SMART dei singoli dischi fisici non è visibile.
Per quei server servirà un piccolo agent opzionale (storcli/perccli/ssacli), previsto nella roadmap.

## Sviluppo

```bash
npm install
npm run dev:demo   # dati simulati, nessun server reale necessario → http://localhost:5173
npm run dev        # richiede ADMIN_PASSWORD; API su :8080, frontend su :5173
npm test           # test (include un finto server Proxmox HTTPS)
npm run build && ADMIN_PASSWORD=... npm start
```

Stack: Node.js 22 + Express 5 (backend e poller), React 19 + Vite + Tailwind CSS 4 (frontend). Nessun database: configurazione in `data/servers.json`.

### Variabili d'ambiente

Vedi [`.env.example`](.env.example): `ADMIN_PASSWORD`, `APP_SECRET`, `POLL_INTERVAL`, soglie (`STORAGE_WARN_PCT`, `WEAROUT_WARN_PCT`, …) e notifiche (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `NOTIFY_WEBHOOK_URL`).

## Roadmap

- [ ] Agent opzionale per RAID hardware (MegaRAID/PERC/HP) e mdadm
- [ ] Storico metriche e grafici
- [ ] Notifiche email
- [ ] Azioni (avvio/arresto VM) con token dedicati
- [ ] Multi-utente

## Licenza

MIT
