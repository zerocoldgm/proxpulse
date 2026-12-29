import { useState } from 'react';
import { Activity, Cpu, Download, HardDrive, Loader2, Radio, RefreshCw } from 'lucide-react';
import { api, errorText } from '../../api.js';
import { useApi } from '../../useApi.jsx';
import { Card, CardHeader, StatusBadge } from '../../components/ui.jsx';
import { ago, bytes } from '../../format.js';

/**
 * Scheda di autodiagnostica live della VPS ProxPulse + download in 1 clic del pacchetto
 * diagnostico sanitizzato (zero password, token, IP o credenziali).
 */
export function DiagnosticsCard() {
  const { data, error, reload } = useApi('/system/diagnostics');
  const [downloading, setDownloading] = useState(false);
  const [dlError, setDlError] = useState('');
  const [dlOk, setDlOk] = useState('');

  const downloadBundle = async () => {
    setDownloading(true);
    setDlError('');
    setDlOk('');
    try {
      const name = await api.download('/system/diagnostics/download', {});
      setDlOk(`Scaricato ${name} (100% sanitizzato: nessuna credenziale inclusa).`);
    } catch (err) {
      setDlError(errorText(err));
    } finally {
      setDownloading(false);
    }
  };

  if (error) {
    return (
      <Card>
        <CardHeader
          icon={Activity}
          title="Diagnostica live VPS & Supporto"
          subtitle="Stato runtime del server ProxPulse"
        />
        <p role="alert" className="p-5 text-sm text-crit">
          Impossibile caricare la diagnostica: {error}
        </p>
      </Card>
    );
  }

  const lag = data?.runtime?.eventLoopLagMs;
  const poller = data?.poller;
  const disk = data?.storage?.disk;

  return (
    <Card>
      <CardHeader
        icon={Activity}
        title="Diagnostica live VPS & Supporto"
        subtitle="Salute del processo Node, disco /data, tempi del poller e pacchetto diagnostico senza segreti"
        right={
          <div className="flex flex-wrap items-center gap-2">
            {data && (
              <StatusBadge
                status={data.status || 'ok'}
                label={data.status === 'ok' ? 'VPS in salute' : 'Attenzione VPS'}
              />
            )}
            <button type="button" className="btn-ghost py-1 text-xs" onClick={reload} disabled={!data}>
              <RefreshCw className="h-3.5 w-3.5" /> Aggiorna
            </button>
            <button
              type="button"
              className="btn-primary py-1 text-xs"
              onClick={downloadBundle}
              disabled={downloading || !data}
            >
              {downloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Scarica diagnostica
            </button>
          </div>
        }
      />

      <div className="space-y-4 p-5">
        {!data ? (
          <p className="text-xs text-muted">Raccolta metriche runtime in corso…</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                  <Cpu className="h-3.5 w-3.5 text-accent-text" /> Event Loop & RAM
                </div>
                <div className="mt-1.5 font-mono text-base font-semibold text-fg">
                  {lag ? `${lag.p95.toFixed(1)} ms` : '—'}
                  <span className="ml-1.5 text-xs font-normal text-muted">p95</span>
                </div>
                <div className="mt-0.5 text-[11px] text-faint">
                  RSS {bytes(data.runtime.rssBytes)} · Heap {bytes(data.runtime.heapUsedBytes)}
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                  <HardDrive className="h-3.5 w-3.5 text-accent-text" /> Disco /data VPS
                </div>
                <div className="mt-1.5 font-mono text-base font-semibold text-fg">
                  {disk ? `${disk.usedPct}%` : 'n/d'}
                </div>
                <div className="mt-0.5 text-[11px] text-faint">
                  {disk
                    ? `${bytes(disk.freeBytes)} liberi su ${bytes(disk.totalBytes)}`
                    : 'Spazio non leggibile'}
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                  <Activity className="h-3.5 w-3.5 text-accent-text" /> Ciclo Poller
                </div>
                <div className="mt-1.5 font-mono text-base font-semibold text-fg">
                  {poller?.lastPollDurationMs != null ? `${poller.lastPollDurationMs} ms` : '—'}
                </div>
                <div className="mt-0.5 text-[11px] text-faint">
                  {poller?.pollCount || 0} cicli ·{' '}
                  {poller?.lastPollAt ? `ultimo ${ago(poller.lastPollAt)}` : 'in avvio'}
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                  <Radio className="h-3.5 w-3.5 text-accent-text" /> Client Live & Flotta
                </div>
                <div className="mt-1.5 font-mono text-base font-semibold text-fg">
                  {data.sse?.connectedClients ?? 0} live
                </div>
                <div className="mt-0.5 text-[11px] text-faint">
                  {data.fleet.totalServers} server · {data.fleet.totalNodes} nodi · Node{' '}
                  {data.app.nodeVersion}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/30 px-4 py-2.5 text-xs text-muted">
              <span>
                Il file JSON scaricabile è <strong className="text-fg">100% sanitizzato</strong>: contiene
                solo contatori, tempi e stato delle funzioni (mai password, token, IP o nomi dei server).
              </span>
              <span className="font-mono text-[11px] text-faint">
                Log: {data.features.logFormat} ({data.features.logLevel}) · {data.app.platform}/
                {data.app.arch}
              </span>
            </div>
          </>
        )}

        {dlOk && <p className="rounded-lg border border-ok/30 bg-ok/10 px-3 py-2 text-xs text-ok">{dlOk}</p>}
        {dlError && (
          <p role="alert" className="rounded-lg border border-crit/30 bg-crit/10 px-3 py-2 text-xs text-crit">
            {dlError}
          </p>
        )}
      </div>
    </Card>
  );
}
