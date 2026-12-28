# ProxPulse

Monitoraggio centralizzato di **Proxmox VE** e **Proxmox Backup Server** installati in **sedi diverse**, da un unico pannello web.

- 🏢 **Server raggruppati per sede**: in ogni sede più Proxmox VE (cluster o singoli) e più Backup Server
- 🟢 **Server e nodi attivi/inattivi**: se un server smette di inviare dati (spento o internet della sede assente) lo vedi subito
- 🚨 **Riepilogo delle sole sedi con problemi** in panoramica: per ognuna lo stato e i problemi principali, dal più grave; la griglia dei server si può filtrare su "Con problemi"
- 💽 **Salute dei dischi**: stato SMART (PASSED / FAILED) di ogni disco, modello, seriale, temperatura, contatori SMART pre-guasto e usura di SSD/NVMe
- 🧱 **RAID ZFS**: stato di ogni pool (ONLINE / DEGRADED / FAULTED / resilvering) e di **ogni singolo disco**, con errori read/write/checksum. Se un disco si rompe vedi esattamente quale (nome e seriale)
- 🎛️ **RAID hardware e mdadm**: Dell PERC, Broadcom/LSI MegaRAID, HPE Smart Array (con modello, seriale, temperatura e usura SSD), Adaptec/Microchip, RAID software Linux (collegato ai dati SMART dei dischi fisici). Stato di controller, batteria/cache, array (Ottimale / Degradato / In ricostruzione) e di ogni disco con slot e seriale
- 🗺️ **Mappe topologiche interattive e vista Bay dischi**: vista **Lista / Mappa** in Panoramica (ProxPulse → Sedi → Server → Nodi/Dischi), vista **Mappa RAID** (Storage → Pool/Controller → Array RAID → Dischi fisici con focus sul percorso guasto) e **Bay dischi** stile frontale rack con ispettore *Disco selezionato* e copia rapida del seriale; tema **Scuro** (Deep Obsidian + Blu elettrico) predefinito con passaggio immediato al tema **Chiaro**
- ⚡ **Agent a bassissimo impatto**: raccolta a due velocità (stato online, ZFS e mdadm ogni minuto; SMART e controller RAID in cache locale ogni 10 minuti), priorità CPU/I/O minime (`IOSchedulingClass=idle`, `CPUQuota=15%`, `MemoryMax=128M`), protezione contro sovrapposizioni (`flock`) e nessun log residuo su disco
- 🧭 **Comando unico per sede & profilo Essenziale**: un solo comando copia-incolla per collegare tutti i Proxmox VE (singoli o cluster) e PBS di una sede, con opzione di monitoraggio *Essenziale* (solo online, dischi e RAID) oppure *Completo*
- 📦 Storage e datastore PBS con soglie di riempimento, VM/CT attivi, Ceph, quorum del cluster
- ⚠️ Backup, verify, sync e GC falliti nelle ultime 24 ore
- 🗂️ **Backup mancanti delle VM/CT**: VM senza backup da più di 48 ore, VM non incluse in nessun job di backup, datastore PBS che non ricevono più backup
- 📈 **Andamento e previsioni**: grafici dello spazio usato e dell'usura degli SSD, con la stima di quando uno storage sarà pieno ("pieno tra circa 20 giorni")
- 🔔 **Notifiche via email, Telegram o webhook** quando un server va offline, un disco si guasta o un RAID si degrada: si configurano dal pannello, con invio di prova e promemoria
- 🔧 **Manutenzione e presa in carico**: silenzi un server mentre ci lavori, fermi i promemoria di un problema che stai già risolvendo
- 💓 **Controllo esterno**: se si ferma ProxPulse stesso (VPS spenta o bloccata) ti avvisa un servizio esterno come healthchecks.io
- 💾 **Backup cifrati e cambio server** senza ricollegare le sedi, con **copia automatica fuori dalla VPS** (Hetzner Storage Box, Nextcloud o email)

![Panoramica](docs/dashboard.png)
![Dischi e RAID](docs/dischi-raid.png)
![Aggiungere un server a una sede](docs/aggiungi-sede.png)

## Come funziona

```
  Sede Milano                    Sede Roma
  ┌───────────────────────┐      ┌───────────────────────┐
  │ Cluster: pve01  pve02 │      │ pve-roma   pbs-roma   │
  │ Backup:  pbs-milano   │      │                       │
  └──────┬────────────────┘      └──────┬────────────────┘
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
- Non servono utenti o token Proxmox: l'agent si autentica a ProxPulse con un token per server.
- L'agent invia soltanto: ProxPulse non può fargli eseguire comandi. L'unica cosa che può proporgli, e solo sui nodi
  dove lo hai consentito tu, è una nuova versione dell'agent **firmata con una chiave che sta sul tuo computer**, non sulla VPS.
- Se un server smette di inviare per più di 3 minuti risulta **offline**.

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
Senza dominio lo script propone un indirizzo provvisorio `IP.sslip.io`. Funziona, ma contiene l'IP della VPS: se un giorno
cambi server cambia anche l'indirizzo. Con un dominio tuo invece basta aggiornare il DNS (vedi [Backup e cambio server](#backup-e-cambio-server)).

### 3. Installa

Collegati alla VPS (`ssh root@IP-DELLA-VPS`) ed esegui:

```bash
git clone https://github.com/zerocoldgm/proxpulse.git /opt/proxpulse
```

```bash
cd /opt/proxpulse && bash deploy/install-vps.sh
```

Lo script chiede il dominio, la password di accesso e la passphrase dei backup (minimo 16 caratteri; premendo Invio le genera lui)
e la **white list del pannello**: gli indirizzi IP da cui potrai aprirlo. Propone quello da cui sei collegato in quel momento
(basta Invio); da ogni altro indirizzo il pannello non risponderà. Poi la gestisci dal pannello: vedi
[Pannello solo dai tuoi indirizzi](#pannello-solo-dai-tuoi-indirizzi). Fatto questo, lo script:

- aggiorna il sistema e attiva gli **aggiornamenti di sicurezza automatici**
- attiva il **firewall** (aperte solo SSH, 80 e 443) e **fail2ban** contro gli attacchi SSH
- se trova una chiave SSH, disattiva l'accesso SSH con password (chiede conferma)
- installa Docker e avvia ProxPulse dietro **Caddy**, che ottiene e rinnova da solo il certificato **Let's Encrypt**
- attiva i **backup automatici** giornalieri cifrati

Alla fine apri `https://tuodominio` e accedi.

| Operazione | Comando (nella cartella `/opt/proxpulse`) |
|---|---|
| Aggiornare ProxPulse (sicuro, con backup e rollback automatico) | `proxpulse-update` (oppure `bash deploy/update.sh`, `--check` per controllare, `--rollback` per tornare indietro) |
| Cambiare password | `bash deploy/install-vps.sh --reset-password` |
| Indirizzi ammessi al pannello | dal pannello: **Sicurezza** (dal server: `bash deploy/install-vps.sh --app-only --allow-ip …`) |
| Backup adesso | `bash deploy/backup.sh` (oppure dal pannello: **Backup**) |
| Nuovo server da un backup | `bash deploy/install-vps.sh --restore FILE.ppbak` |
| Vedere i log | `docker compose logs -f` |

## Aggiungere sedi e server

Una **sede** (es. "Milano") raggruppa i server che hai in quel luogo. Ogni **server** in ProxPulse è un cluster
Proxmox VE, un Proxmox VE singolo oppure un Proxmox Backup Server, e ha il suo comando:

| Nella sede hai | In ProxPulse aggiungi |
|---|---|
| Un cluster Proxmox VE (più nodi) | **un server**: il comando, lanciato su un nodo, installa l'agent su tutto il cluster |
| Più Proxmox VE separati (non in cluster) | **un server per ognuno** |
| Uno o più Proxmox Backup Server | **un server per ognuno** |

### Metodo rapido: un solo comando per tutta la sede (consigliato)

Se in una sede hai più server Proxmox VE e/o Backup Server, non devi creare un comando per ciascuno:

1. In ProxPulse: **Sedi e server → Collega una sede** (oppure **Comando sede** su una sede esistente).
2. Scegli la **sede**, il profilo di monitoraggio (**Essenziale**: solo online, dischi e RAID, oppure **Completo**) e la durata del comando (es. 24 ore), poi copia il comando generato (`--site-token pps_...`).
3. Incolla **lo stesso identico comando** nella shell di ogni Proxmox VE (in un cluster basta un solo nodo) e di ogni Proxmox Backup Server della sede.
4. Al primo invio ProxPulse riconosce automaticamente tipo (PVE/PBS), cluster e hostname, crea il server nella sede e salva sul nodo il suo token individuale definitivo (`ppa_...`). Quando hai finito puoi disattivare il comando di sede: i server già collegati continuano a funzionare.

### Metodo manuale (un server alla volta)

1. In ProxPulse: **Sedi e server → Aggiungi server**. Scrivi la **sede** (es. "Milano": se esiste già la trovi
   nei suggerimenti, altrimenti viene creata) e il **nome del server** (es. "Cluster produzione", "Backup"),
   poi premi **Crea e mostra il comando**. Per aggiungere un altro server a una sede c'è anche il pulsante **+ Server** sulla sede.
2. Sul server (in un cluster, su **un nodo qualsiasi**) apri la **Shell** (in Proxmox: seleziona il nodo → *Shell*) e incolla il comando, del tipo:
   ```bash
   curl -fsSL https://proxpulse.tuodominio.it/agent/install.sh | bash -s -- --url https://proxpulse.tuodominio.it --token ppa_... --all-nodes
   ```
3. Il terminale mostra subito cosa è stato rilevato (nodo, dischi, pool ZFS, controller RAID) e il server compare nella sua sede.

Con `--all-nodes` (già nel comando che il pannello propone per un Proxmox VE) l'agent viene installato anche sugli
**altri nodi del cluster**: i file vengono copiati con il collegamento SSH che i nodi di un cluster Proxmox hanno già
tra loro, lo stesso che Proxmox usa per le migrazioni. Non si aprono porte, non servono password e il token non passa
da nessuna riga di comando. Alla fine il terminale elenca i nodi fatti e quelli non raggiunti (per esempio spenti): per
questi basta rieseguire il comando quando tornano. Togliendo la spunta **Installa su tutti i nodi del cluster** il
comando installa solo sul nodo su cui lo lanci.

Il tipo (Proxmox VE o Backup Server) viene riconosciuto da solo.
Se usi per sbaglio il comando di un server su un altro (un Backup Server con il comando del cluster, o un Proxmox VE
che non fa parte di quel cluster), ProxPulse **rifiuta i dati** e il terminale spiega cosa fare, invece di mescolare
i dati dei due server.

Le sedi si rinominano con **Rinomina** nella pagina Sedi e server (dando il nome di un'altra sede, le due si uniscono);
un server si sposta in un'altra sede con **Modifica**. In Panoramica i server sono raggruppati per sede, e il riquadro
**Sedi con problemi** mostra solo le sedi, e i loro server, che hanno qualcosa che non va.

L'installazione crea solo `/usr/local/bin/proxpulse-agent`, `/etc/proxpulse-agent.conf` (permessi 600) e un timer systemd.
Comandi utili sul nodo:

```bash
proxpulse-agent test        # invia subito i dati e mostra cosa è stato rilevato (e la versione dell'agent)
proxpulse-agent update      # aggiorna l'agent all'ultima versione, su tutti i nodi del cluster
proxpulse-agent uninstall   # rimuove tutto
```

### Stato e aggiornamento degli agent

La pagina **Agent** del pannello elenca, sede per sede, ogni nodo con lo stato del suo agent, la versione installata
e quella disponibile, l'ultimo invio e la versione di Proxmox:

| Stato | Significato |
|---|---|
| Aggiornato | l'agent invia dati con l'ultima versione |
| Da aggiornare | invia dati, ma con una versione precedente (accanto: versione installata → disponibile) |
| Non risponde | l'agent c'è ma non invia più dati (nodo spento o senza connessione) |
| Non installato | nodo del cluster su cui l'agent manca: i suoi dischi non vengono controllati |

Accanto a ogni server c'è scritto come sistemarlo. Gli agent si aggiornano in due modi: dal nodo, con un comando, oppure
dal pannello, con un clic, se hai impostato una chiave di firma (vedi sotto).

#### Dal nodo

Nella shell di un nodo:

```bash
proxpulse-agent update
```

Scarica l'ultima versione da ProxPulse e la installa su tutti i nodi del cluster, con l'indirizzo e il token già
salvati sul nodo. Il comando esiste dalla versione 6 dell'agent: dove c'è una versione precedente, o l'agent manca,
si usa una volta il comando completo (pulsante **Comando** accanto al server).

#### Dal pannello, con firma (facoltativo)

Senza una chiave di firma l'aggiornamento parte solo dal nodo, lanciato da te. Se vuoi aggiornare con un clic, i nodi
devono poter distinguere una versione **approvata da te** da una qualsiasi cosa arrivi dalla VPS: per questo ogni
versione dell'agent va firmata con una chiave che resta **sul tuo computer**. La VPS conosce solo la parte pubblica
della chiave: anche se qualcuno entrasse nel pannello o nella VPS, non potrebbe far installare ai nodi uno script suo.

**Una volta sola**

1. Sul tuo computer (Windows 10 aggiornato, Windows 11, macOS e Linux hanno già `ssh-keygen`; serve OpenSSH 8.1 o
   successivo, si vede con `ssh -V`) crea la chiave. Alla domanda scegli una
   passphrase: protegge la chiave se qualcuno copia il file.
   ```bash
   ssh-keygen -t ed25519 -C proxpulse-firma -f "$HOME/proxpulse-firma"
   ```
   Nascono due file nella tua cartella personale: `proxpulse-firma` (la chiave privata: **non va mai copiata sulla VPS**,
   tienine una copia al sicuro) e `proxpulse-firma.pub` (la parte pubblica).
2. Nel pannello, pagina **Agent → Aggiornamento dal pannello**: incolla il contenuto di `proxpulse-firma.pub` e conferma
   con la password di accesso.
3. Attiva l'aggiornamento sui nodi: da quel momento il comando di installazione (pulsante **Comando**) contiene anche
   `--update-key …` con la tua chiave pubblica. Lancialo una volta su ogni server, come per una normale installazione:
   con `--all-nodes` la chiave arriva a tutti i nodi del cluster. Nella colonna **Dal pannello** della pagina Agent i
   nodi passano ad **Attivo**. Togliendo la spunta **Consenti l'aggiornamento dal pannello** il comando lascia il nodo
   com'è oggi: si aggiorna solo a mano.

**A ogni nuova versione dell'agent** (la pagina Agent mostra *Versione N da firmare*, con i comandi pronti da copiare
per Windows e per Mac/Linux)

1. Scarica lo script dell'agent **da GitHub**, non dalla VPS: così firmi il codice pubblicato, che puoi leggere e
   confrontare, e non quello che la VPS dice di avere.
   ```bash
   curl -fsSLo "$HOME/proxpulse-agent.sh" https://raw.githubusercontent.com/zerocoldgm/proxpulse/main/server/agent/scripts/proxpulse-agent.sh
   ```
   In PowerShell su Windows il comando è `curl.exe` invece di `curl`.
2. Firmalo:
   ```bash
   ssh-keygen -Y sign -n proxpulse-agent -f "$HOME/proxpulse-firma" "$HOME/proxpulse-agent.sh"
   ```
3. Incolla nel pannello il contenuto di `proxpulse-agent.sh.sig` e premi **Carica la firma**. ProxPulse controlla che
   la firma corrisponda allo script che distribuisce: se la VPS non è aggiornata all'ultima versione, o il file è
   diverso, la rifiuta e lo dice.
4. Accanto ai server con nodi da aggiornare compare il pulsante **Aggiorna**. I nodi ricevono la proposta al primo
   invio (entro un minuto) e la pagina mostra il risultato nodo per nodo.

Cosa controlla **il nodo**, prima di sostituire l'agent (è qui che sta la sicurezza, non sulla VPS):

- la firma deve essere valida per la chiave ricevuta con `--update-key`: uno script modificato, firmato con un'altra
  chiave o firmato per un altro scopo viene scartato;
- la versione deve essere **successiva** a quella installata: una vecchia versione, anche se firmata da te, non può
  essere rimessa;
- lo script deve essere sintatticamente valido.

Se uno di questi controlli fallisce l'agent resta quello di prima, continua a inviare i dati, riprova al massimo una
volta all'ora e la pagina Agent mostra **Aggiornamento rifiutato** con il motivo.

Da sapere:

- un nodo senza `--update-key` ignora del tutto le proposte: non scarica nulla;
- chi entrasse nella VPS potrebbe solo riproporre ai nodi una versione che hai già firmato tu;
- cambiare la chiave nel pannello richiede la password e **non cambia** quella dei nodi già installati (colonna
  *Altra chiave*): accettano la nuova solo dopo che hai rilanciato il comando sul nodo;
- sui nodi serve OpenSSH 8.1 o successivo (Proxmox VE 7 e Backup Server 2 in poi lo hanno);
- la funzione esiste dalla versione 7 dell'agent: la prima volta i nodi vanno portati alla 7 con il comando completo;
- se perdi la chiave privata, creane una nuova, impostala nel pannello e rilancia il comando sui nodi.

Se rigeneri il token di un server dal pannello, i vecchi agent vengono rifiutati finché non riesegui il nuovo comando.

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

- **Offline**: il server non invia dati da più di 3 minuti
- **Critico**: nodo offline, disco SMART FAILED, pool ZFS o array RAID degradato/guasto, disco mancante, mdadm con disco `(F)`, storage oltre il 95%
- **Attenzione**: disco in ricostruzione, *predictive failure*, errori media, SSD quasi consumato, batteria/cache del controller non ottimale, backup fallito, storage oltre l'85%, strumento RAID mancante, VM/CT senza backup recente, storage che si riempirà entro 14 giorni

### Backup delle VM/CT

Oltre ai backup **falliti**, ProxPulse controlla quelli che **mancano**. Per ogni VM e container legge l'ultimo backup
presente negli storage di backup del nodo (PBS, NFS, disco USB…) e i job di backup del cluster:

| Situazione | Avviso |
|---|---|
| VM/CT non inclusa in nessun job di backup | Attenzione |
| Nessun backup trovato | Attenzione |
| Ultimo backup più vecchio di 48 ore | Attenzione |
| Ultimo backup più vecchio di 7 giorni | Critico |
| Datastore PBS che non riceve backup da più di 48 ore | Attenzione |

Nella pagina del server, riquadro **Backup delle VM/CT**, vedi l'elenco con la data dell'ultimo backup. Le VM che non
vuoi salvare (test, template di lavoro…) si escludono con **Escludi**: non generano più avvisi.
Le soglie si cambiano nel file `.env` (`GUEST_BACKUP_WARN_HOURS`, `GUEST_BACKUP_CRIT_HOURS`).

> Serve l'agent versione 4 o successiva: la pagina **Agent** mostra la versione di ogni nodo e come aggiornarla.
> Finché non lo fai, il riquadro te lo ricorda e gli altri controlli continuano normalmente.

### Andamento e previsioni

ProxPulse conserva lo storico dello spazio usato (storage, pool ZFS, datastore PBS) e dell'usura degli SSD:
un valore all'ora per 14 giorni e uno al giorno per circa 13 mesi. Nella pagina del server, riquadro **Andamento e previsioni**,
vedi i grafici (14 giorni o 1 anno) con la proiezione tratteggiata; in **Panoramica** il riquadro
**Spazio in esaurimento** elenca gli storage che si riempiranno entro 30 giorni.

- la previsione compare dopo **2 giorni** di dati ed è calcolata sul ritmo di crescita degli ultimi 14 giorni
- se uno storage si riempirà entro **14 giorni** (`FORECAST_DAYS`) e la crescita è regolare, arriva un avviso "attenzione"
- per gli SSD viene stimato il consumo al mese dopo 30 giorni di dati

Lo storico non è incluso nei backup di ProxPulse: dopo un cambio server ricomincia da zero.

## Notifiche

Nel pannello, pagina **Notifiche**: attiva uno o più canali, premi **Invia prova** per verificare che il messaggio arrivi, poi **Salva**.

| Canale | Cosa serve |
|---|---|
| **Email** | I dati SMTP della tua casella (server, porta, utente, password). Gmail e Microsoft 365 vogliono una *password per le app* |
| **Telegram** | Un bot: in Telegram apri **@BotFather**, invia `/newbot` e copia il token. Scrivi un messaggio al bot, poi in ProxPulse premi **Trova le chat** e scegli la tua |
| **Webhook** | Un indirizzo che riceve una richiesta `POST` con JSON (`subject`, `text`, `events`): per n8n, Home Assistant, chat aziendali… |

Cosa arriva:
- **subito**: server o nodo offline, disco guasto, pool ZFS o RAID degradato, disco mancante, cluster senza quorum, storage pieno
- **se vuoi**: anche gli avvisi "attenzione" (disco in ricostruzione, SSD usurato, backup fallito…) e il messaggio quando un problema **si risolve**
- **promemoria**: se un problema critico resta aperto, ti viene ricordato (ogni giorno di default)

Gli eventi dello stesso controllo arrivano in **un unico messaggio**. Se un canale non risponde, ProxPulse riprova dopo
30 secondi e dopo 2 minuti; l'esito di ogni invio è nella pagina Notifiche.
Lo stato degli avvisi è salvato su disco: dopo un riavvio o un aggiornamento di ProxPulse non arrivano doppioni,
e mentre un server è offline i suoi problemi (es. un disco guasto) restano aperti invece di risultare "risolti".

### Manutenzione e presa in carico

- **Manutenzione**: nella pagina del server premi **Manutenzione** e scegli per quanto (da 30 minuti a 24 ore).
  Le notifiche di quel server si fermano, i problemi restano visibili nel pannello. Alla fine, i problemi nati durante
  la manutenzione **e ancora presenti** ti vengono notificati; quelli risolti nel frattempo (es. riavvio, disco sostituito) no.
- **Preso in carico**: nella pagina **Avvisi**, sul singolo problema. Resta aperto ma non manda più promemoria;
  quando si risolve ricevi comunque l'avviso.

### Controllo esterno (se si ferma ProxPulse)

Se la VPS si spegne, ProxPulse non può avvisarti. Per questo ogni minuto chiama un servizio esterno: se le chiamate
smettono, è quel servizio a mandarti un'email.

1. Crea un account gratuito su [healthchecks.io](https://healthchecks.io) e aggiungi un controllo (*Add Check*)
   con *Period* 5 minuti e *Grace* 5 minuti.
2. Copia l'indirizzo di ping (`https://hc-ping.com/…`) nella pagina **Notifiche → Controllo esterno**,
   premi **Invia ping di prova**, attiva e salva.

Va bene anche [Uptime Kuma](https://github.com/louislam/uptime-kuma) (monitor di tipo *Push*), se lo hai su un altro server.

## Backup e cambio server

Il backup contiene **sedi e server con i loro token**, le notifiche, la copia esterna, la chiave pubblica di firma degli agent, la password di accesso (come hash) e le impostazioni (dominio, soglie).
Ripristinandolo su un altro server gli agent continuano a funzionare: **sui nodi non si tocca nulla**.
Il file è cifrato (AES-256-GCM, chiave derivata dalla passphrase con scrypt): senza passphrase non si apre.

- **Automatici**: uno al giorno in `data/backups/` (ultimi 14, `BACKUP_KEEP`), cifrati con `BACKUP_PASSPHRASE`.
  Si scaricano anche dal pannello, pagina **Backup**.
- **Manuali**: dal pannello (**Backup → Scarica backup**, con una passphrase a scelta) oppure con `bash deploy/backup.sh`.
- **Copia esterna**: ogni backup automatico viene copiato anche **fuori dalla VPS** (pagina **Backup → Copia esterna**),
  così se perdi il server non perdi anche i backup. Se la copia non riesce ricevi un avviso.

  | Destinazione | Come |
  |---|---|
  | **WebDAV** (consigliata) | Una [Hetzner Storage Box](https://www.hetzner.com/storage/storage-box/): crea un *sub-account* con accesso a una sola cartella e WebDAV attivo, poi indica `https://u123456-sub1.your-storagebox.de/`, utente e password. Va bene anche Nextcloud o un NAS. ProxPulse tiene le ultime 30 copie (modificabile) |
  | **Email** | Il backup (pochi KB, cifrato) arriva in allegato ogni giorno o ogni settimana, con il server di posta configurato in **Notifiche** |

  Premi **Prova collegamento** e poi **Esegui un backup adesso** per verificare che tutto funzioni.
- Conserva la **passphrase dei backup** (`BACKUP_PASSPHRASE`) in un posto sicuro, separata dai file: senza non si ripristina.
  In più puoi attivare i *Backups* di Hetzner sulla VPS.

**Se un file dei dati si danneggia** (disco pieno, guasto della VPS) ProxPulse non riparte "vuoto" sovrascrivendolo:
si ferma e nel log (`docker compose logs proxpulse`) indica quale file non riesce a leggere. Ripristina l'ultimo backup
(`bash deploy/install-vps.sh --restore FILE.ppbak`) e riavvia. Dopo un aggiornamento che cambia il formato dei dati,
il file com'era prima resta accanto con estensione `.v<N>.bak`.

### Passare a un nuovo server

1. Scarica un backup dal pannello (o prendi l'ultimo automatico) e copialo sulla nuova VPS:
   ```bash
   scp proxpulse-2026-12-10-0300.ppbak root@NUOVO-IP:
   ```
2. Sulla nuova VPS:
   ```bash
   git clone https://github.com/zerocoldgm/proxpulse.git /opt/proxpulse
   ```
   ```bash
   cd /opt/proxpulse && bash deploy/install-vps.sh --restore /root/proxpulse-2026-12-10-0300.ppbak
   ```
   Lo script chiede solo la passphrase del backup: dominio, password e impostazioni arrivano dal backup.
3. Ricollega gli agent al nuovo server:
   - **stesso dominio**: aggiorna il record DNS A con l'IP della nuova VPS. Gli agent si ricollegano da soli entro pochi minuti;
   - **dominio diverso** (es. passi da `sslip.io` a un dominio tuo): installa con `--restore FILE --domain nuovo.dominio.it`,
     poi nel pannello del **vecchio** server apri **Backup → Sposta gli agent** e indica il nuovo indirizzo. Al prossimo invio
     ogni agent prova il nuovo server e, se risponde, lo usa da lì in poi.
4. Quando nel nuovo pannello tutti i server sono online, spegni il vecchio server.

> Se il vecchio server non è più raggiungibile **e** il dominio cambia, gli agent non possono sapere il nuovo indirizzo:
> in quel caso va rieseguito il comando di installazione sui nodi. Con un dominio tuo questo non succede mai:
> per questo conviene usare un dominio fin dall'inizio.

Il backup si può ripristinare anche dal pannello (**Backup → Ripristina**): sostituisce sedi e server, mentre password e
impostazioni del server restano quelle attuali.

## Sicurezza

- **Pannello solo dai tuoi indirizzi** (facoltativo, consigliato): da ogni altro indirizzo non risponde né il login né l'interfaccia;
  si imposta dal pannello, con un link di emergenza per rientrare se l'indirizzo cambia
- **Password** salvata solo come hash scrypt (`ADMIN_PASSWORD_HASH`), minimo 16 caratteri con almeno 3 tipi di carattere
- **Blocco dei tentativi**: dopo 5 password errate l'indirizzo è bloccato per 15 minuti (per IPv6 l'intera rete /64);
  ogni tentativo viene contato prima di controllare la password, quindi molti tentativi insieme non aggirano il limite
- **Operazioni delicate** (backup, ripristino, spostamento degli agent, chiave di firma degli agent) richiedono di nuovo la password
- **Sessioni** lato server con cookie `__Host-` `HttpOnly`, `Secure`, `SameSite=Strict`, scadenza per inattività (2 ore) e assoluta (12 ore)
- **Protezione CSRF** (controllo dell'origine e di `Sec-Fetch-Site` + solo JSON) e intestazioni di sicurezza (CSP restrittiva, HSTS, `X-Frame-Options`, …)
- **Token degli agent** diversi per ogni server, salvati cifrati e confrontati in tempo costante. Il token viene controllato
  prima di leggere i dati inviati; token sbagliati ripetuti bloccano l'indirizzo, mentre un agent con il token giusto non viene mai bloccato.
  Sui nodi il token sta in un file leggibile solo da root e non compare nell'elenco dei processi
- **Nessun comando verso i nodi**: ProxPulse non può far eseguire nulla agli agent. L'aggiornamento dal pannello è
  facoltativo, si attiva nodo per nodo e installa solo script firmati (Ed25519) con una chiave che sta sul tuo computer:
  la firma la controlla il nodo, quindi nemmeno chi avesse il controllo della VPS può far girare codice suo sui Proxmox
- **Dati ricevuti dall'esterno** (report degli agent, risposte delle API Proxmox, file di backup) trattati come non affidabili:
  dimensioni limitate, ogni campo controllato e ripulito prima dell'uso, un report malformato non può bloccare il server
- Eventuali token API Proxmox (connessione diretta) cifrati con AES-256-GCM, mai inviati al browser
- **Container** senza privilegi: utente non root, filesystem in sola lettura, nessuna capability, l'app non è esposta direttamente (solo tramite Caddy)
- **VPS**: firewall, fail2ban, aggiornamenti automatici, SSH solo con chiave
- I tentativi di accesso falliti finiscono nei log (`docker compose logs proxpulse | grep SEC`)
- **Aggiornamenti**: ogni mese GitHub controlla librerie, immagini Docker e azioni della CI e propone gli aggiornamenti;
  la CI, anche senza modifiche, ricontrolla le vulnerabilità note delle librerie e dell'immagine Docker. Nell'immagine che
  gira ci sono solo Node.js e l'app (niente npm o altri strumenti), e `deploy/update.sh` riprende ogni volta il sistema di base aggiornato

### Pannello solo dai tuoi indirizzi

Il pannello lo apri solo tu, mentre i nodi delle sedi devono poter inviare i dati da qualsiasi connessione. Con un elenco di
indirizzi ammessi ProxPulse tiene pubblici solo i due percorsi che servono agli agent (installazione e invio dei dati, protetto
dal token) e per tutto il resto risponde soltanto a te: chi arriva da un altro indirizzo riceve un rifiuto prima ancora che la
password venga guardata, quindi una password rubata da sola non basta.

La white list viene chiesta alla prima installazione; da lì in poi si gestisce dal pannello, pagina **Sicurezza**:

1. **Indirizzi ammessi** → *Aggiungi il mio indirizzo* → *Salva* (chiede di nuovo la password). Da quel momento il pannello
   risponde solo da lì. Puoi aggiungere altri indirizzi o reti (casa, ufficio: `203.0.113.7`, `203.0.113.0/24`); di una
   connessione IPv6 viene aggiunta l'intera rete `/64`. ProxPulse rifiuta un elenco che lascerebbe fuori te che lo stai salvando.
2. **Link di emergenza** → *Crea il link* e salvalo nel gestore di password. Serve il giorno in cui il tuo indirizzo cambia e
   il pannello ti risponde «Accesso non consentito dall'indirizzo …»: apri il link, inserisci la password e il nuovo indirizzo
   viene aggiunto da solo. Per usarlo servono sia il link sia la password; ProxPulse ne conserva solo un'impronta, quindi lo
   mostra una volta sola. Chi non ha il link riceve lo stesso rifiuto di qualsiasi altra pagina. Puoi disattivarlo o
   sostituirlo quando vuoi.

Togliendo tutti gli indirizzi dall'elenco il pannello torna raggiungibile da ovunque.

Senza link di emergenza (o se l'hai perso) resta la strada del server: entra nella VPS con SSH, o dalla console web di Hetzner, e
aggiungi il tuo indirizzo alla white list:

```bash
cd /opt/proxpulse
bash deploy/install-vps.sh --app-only --allow-ip 203.0.113.7    # più indirizzi separati da virgola; "any" toglie il limite
```

L'indirizzo aggiunto così compare nella pagina **Sicurezza** come gli altri. Chi usa Docker senza lo script può indicare
indirizzi sempre ammessi con `ADMIN_ALLOW_IPS` nel file `.env`.

## Connessione diretta via API (avanzato)

Se ProxPulse può raggiungere direttamente un server (stessa rete o VPN), puoi collegarlo senza agent: *Aggiungi server → Connessione diretta*.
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
npm test           # test (agent e suoi script su un finto cluster, aggiornamenti firmati e server ostile, parser RAID, sicurezza, regole di stato, finto server Proxmox HTTPS)
npm run lint       # ESLint + Prettier
npm run typecheck  # controllo dei tipi: tutta l'interfaccia, più server e regole comuni (file con // @ts-check)
npm run build && npm run e2e   # test dell'interfaccia nel browser (Playwright) sulla demo
```

Per i test dell'interfaccia serve Chromium: la prima volta `npx playwright install chromium`.
Oltre alle funzioni, controllano ogni pagina su computer e su telefono: accessibilità (regole WCAG 2 A/AA con axe),
nessun contenuto fuori dallo schermo, uso da tastiera, comportamento quando ProxPulse non risponde.
Partono da una copia nuova dei dati demo ogni volta e non toccano `data/`.

Il controllo dei tipi usa TypeScript sul codice JavaScript così com'è (tipi dedotti e commenti JSDoc, nessun file
da compilare): nell'interfaccia segnala, ad esempio, un componente usato senza un dato obbligatorio o con un nome
sbagliato. Le risposte dell'API non sono descritte campo per campo: lì il controllo non arriva.

La CI esegue tutto a ogni push e in più costruisce l'immagine Docker, la avvia con le stesse protezioni di
produzione e la prova (`deploy/smoke-test.sh`: accesso, nuova sede, invio dei dati da un agent, arresto pulito).

Stack: Node.js 22 + Express 5, React 19 + Vite + Tailwind CSS 4, agent in bash. Nessun database: i dati stanno in `data/`.

```
server/
  services.js   crea all'avvio tutti i servizi per la cartella dei dati (nessun dato in variabili globali)
  agent/        ricezione e lettura dei dati inviati dagli agent, parser RAID, script dell'agent
  collectors/   lettura dei dati Proxmox (dalle API o dai report degli agent)
  core/         sedi e server, ciclo di controllo, valutazione della salute, avvisi, backup;
                lifecycle.js: cosa ripulire quando un server viene eliminato o sostituito
  lib/          store.js: tutti i file di data/ (formato con versione, migrazioni, scrittura atomica);
                clean.js: pulizia dei valori che arrivano dall'esterno (agent, API Proxmox)
  notify/       notifiche: impostazioni, email, Telegram, webhook
  security/     password, sessioni, limiti tentativi, intestazioni HTTP, cifratura, firme degli aggiornamenti (sshsig.js)
  routes/       API HTTP
shared/         regole comuni a server e interfaccia: gravità e ordinamento, nomi, etichette, tipi;
                health.js: quando un disco, un pool, uno storage o un backup è un problema (il server
                ne ricava gli avvisi, l'interfaccia i colori: una regola sola, nessuna differenza)
web/src/        interfaccia React
  api.js        chiamate al server: tempo massimo di attesa, errori di rete distinti dagli errori del server
  useApi.jsx    caricamento dei dati di una pagina (attesa, errore, aggiornamento) in un solo posto
  pages/        una cartella per ogni pagina grande (index.jsx + i suoi componenti)
  components/   componenti comuni; ui.jsx: schede, stati, tabelle; Drawer.jsx: finestre laterali;
                feedback.jsx: esito delle azioni; ErrorBoundary.jsx: un errore non lascia lo schermo vuoto
e2e/            test dell'interfaccia (Playwright)
deploy/         installazione e aggiornamento su VPS, configurazione Caddy
```

Variabili d'ambiente: vedi [`.env.example`](.env.example).

## Roadmap

- [x] Agent per sedi remote, senza porte aperte
- [x] RAID hardware (MegaRAID/PERC/HPE/Adaptec) e mdadm
- [x] Backup cifrati e migrazione senza ricollegare le sedi
- [x] Notifiche email, Telegram e webhook
- [x] Backup mancanti delle VM/CT
- [x] Storico metriche, grafici e previsioni
- [x] Stato degli agent nodo per nodo e aggiornamento dal pannello con firma
- [ ] Multi-utente

## Licenza

MIT
