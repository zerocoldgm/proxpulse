import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  BellOff,
  BellRing,
  CheckCheck,
  CheckCircle2,
  CircleAlert,
  History,
  Hourglass,
  Search,
  Send,
  UserCheck,
} from 'lucide-react';
import { api, errorText } from '../api.js';
import { useData } from '../data.jsx';
import { Loading, useApi } from '../useApi.jsx';
import { Card, CardHeader, PageHeader, Segmented, VisualKpi } from '../components/ui.jsx';
import { IssueList } from '../components/health.jsx';
import { EventTimeline } from '../components/EventTimeline.jsx';

const CH_NAME = { telegram: 'Telegram', email: 'Email', webhook: 'Webhook' };

export default function Alerts() {
  const { overview, refresh: refreshOverview } = useData();
  const { data, error: loadError, reload } = useApi('/alerts', { refreshOn: overview });
  const [filter, setFilter] = useState('all');
  const [siteFilter, setSiteFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [busyBulk, setBusyBulk] = useState(false);
  const [silencingId, setSilencingId] = useState(/** @type {string | null} */ (null));
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const active = useMemo(() => data?.active || [], [data?.active]);
  const activeChannels = useMemo(() => data?.activeChannels || [], [data?.activeChannels]);

  const counts = useMemo(() => {
    const crit = active.filter((i) => i.severity === 'critical' || i.severity === 'offline').length;
    const warn = active.filter((i) => i.severity === 'warning').length;
    const acked = active.filter((i) => Boolean(i.ackedAt)).length;
    const open = active.length - acked;
    const sites = [
      ...new Set(active.map((i) => String(i.server || '').split(' · ')[0]).filter(Boolean)),
    ].sort((a, b) => a.localeCompare(b, 'it'));
    return { crit, warn, acked, open, sites };
  }, [active]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return active.filter((i) => {
      if (filter === 'open' && i.ackedAt) return false;
      if (filter === 'acked' && !i.ackedAt) return false;
      if (filter === 'critical' && i.severity !== 'critical' && i.severity !== 'offline') return false;
      if (filter === 'warning' && i.severity !== 'warning') return false;
      if (siteFilter !== 'all' && !String(i.server || '').startsWith(siteFilter)) return false;
      if (q) {
        const hay = `${i.message} ${i.server || ''} ${i.node || ''} ${i.category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [active, filter, siteFilter, q]);

  const unackedShown = filtered.filter((i) => !i.ackedAt && i.key);

  const ack = (issue) =>
    api
      .post('/alerts/ack', { key: issue.key, on: !issue.ackedAt })
      .then(() => {
        setError('');
        setFeedback('');
      })
      .catch((err) => setError(err.message))
      .finally(reload);

  const ackAllVisible = async () => {
    if (!unackedShown.length) return;
    setBusyBulk(true);
    setError('');
    try {
      await Promise.all(unackedShown.map((i) => api.post('/alerts/ack', { key: i.key, on: true })));
      setFeedback(`${unackedShown.length} problemi segnati come gestiti: promemoria in pausa.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyBulk(false);
      reload();
    }
  };

  const silenceServer = async (issue) => {
    if (!issue.serverId) return;
    setSilencingId(issue.serverId);
    setError('');
    try {
      await api.post(`/servers/${issue.serverId}/maintenance`, { minutes: 120 });
      setFeedback(`Manutenzione di 2 ore attivata su ${issue.server || 'server'}: notifiche silenziate.`);
      await Promise.all([reload(), refreshOverview()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSilencingId(null);
    }
  };

  if (!data) return <Loading error={loadError} />;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={BellRing}
        iconTone="rose"
        title="Avvisi"
        subtitle="Centro di gestione incidenti visuale: filtra, segui la guida 1-2-3, prendi in carico o silenzia in 1 clic"
        right={
          <Link to="/notifications" className="btn-ghost text-xs">
            <Send className="h-3.5 w-3.5 text-accent-text" />
            Canali notifiche ({activeChannels.length})
          </Link>
        }
      />

      {/* 4 KPI visuali interattivi */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <VisualKpi
          icon={CircleAlert}
          label="Critici / Offline"
          value={`${counts.crit}`}
          sub={counts.crit ? 'Richiedono azione immediata' : 'Nessuna emergenza attiva'}
          status={counts.crit ? 'critical' : 'ok'}
          onClick={() => setFilter(filter === 'critical' ? 'all' : 'critical')}
        />
        <VisualKpi
          icon={AlertTriangle}
          label="Attenzione"
          value={`${counts.warn}`}
          sub={counts.warn ? 'Da controllare a breve' : 'Nessun avviso warning'}
          status={counts.warn ? 'warning' : 'ok'}
          onClick={() => setFilter(filter === 'warning' ? 'all' : 'warning')}
        />
        <VisualKpi
          icon={UserCheck}
          label="Presi in carico"
          value={`${counts.acked}`}
          sub={`${counts.open} ancora da gestire`}
          status="ok"
          onClick={() => setFilter(filter === 'acked' ? 'all' : 'acked')}
        />
        <VisualKpi
          icon={activeChannels.length ? Send : BellOff}
          label="Notifiche attive"
          value={
            activeChannels.length
              ? `${activeChannels.length} ${activeChannels.length === 1 ? 'canale' : 'canali'}`
              : 'Spente'
          }
          sub={
            activeChannels.length
              ? activeChannels.map((c) => CH_NAME[c] || c).join(' · ')
              : 'Clicca per configurare'
          }
          status={activeChannels.length ? 'ok' : 'warning'}
          to="/notifications"
        />
      </div>

      {/* Fascia rapida stato consegne notifiche */}
      {activeChannels.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/40 bg-warn/[0.07] px-4 py-3 text-xs">
          <div className="flex items-center gap-2.5 text-fg">
            <BellOff className="h-4 w-4 shrink-0 text-warn" />
            <span>
              <strong>Nessun canale di notifica attivo:</strong> gli avvisi compaiono qui ma non arrivano su
              Telegram o Email.
            </span>
          </div>
          <Link to="/notifications" className="btn-primary px-3 py-1.5 text-xs">
            Configura notifiche <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ok/30 bg-ok/[0.05] px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-fg">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" />
            <span>Notifiche automatiche attive su:</span>
            {activeChannels.map((ch) => (
              <span
                key={ch}
                className="rounded-full border border-ok/35 bg-ok/15 px-2.5 py-0.5 text-[11px] font-semibold text-ok"
              >
                {CH_NAME[ch] || ch}
              </span>
            ))}
          </div>
          <Link to="/notifications" className="font-semibold text-accent-text hover:underline">
            Gestisci regole e fascia notturna →
          </Link>
        </div>
      )}

      {feedback && (
        <p className="flex items-center gap-2 rounded-xl border border-ok/35 bg-ok/10 px-4 py-2.5 text-xs font-medium text-ok">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {feedback}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-crit/35 bg-crit/10 px-4 py-2.5 text-xs text-crit">
          {error}
        </p>
      )}

      {/* Scheda Problemi Attivi con filtri visuali e gestione rapida */}
      <Card>
        <CardHeader
          icon={BellRing}
          title="Problemi attivi"
          subtitle={`${filtered.length} mostrati su ${active.length} attivi · “Preso in carico” ferma i promemoria finché lavori sul guasto`}
          right={
            unackedShown.length > 1 ? (
              <button
                type="button"
                className="btn-ghost px-3 py-1.5 text-xs"
                disabled={busyBulk}
                onClick={ackAllVisible}
              >
                <CheckCheck className="h-3.5 w-3.5 text-info" />
                {busyBulk ? 'Aggiorno…' : `Segna tutti come gestiti (${unackedShown.length})`}
              </button>
            ) : undefined
          }
        />

        {active.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line bg-surface-2/40 px-5 py-3">
            <Segmented
              label="Filtra problemi attivi"
              className="flex-wrap"
              value={filter}
              onChange={setFilter}
              options={[
                ['all', `Tutti (${active.length})`],
                ['open', `Da gestire (${counts.open})`],
                ['critical', `Critici (${counts.crit})`],
                ['warning', `Attenzione (${counts.warn})`],
                ['acked', `Gestiti (${counts.acked})`],
              ]}
            />
            <div className="flex flex-wrap items-center gap-2">
              {counts.sites.length > 1 && (
                <select
                  value={siteFilter}
                  onChange={(e) => setSiteFilter(e.target.value)}
                  aria-label="Filtra avvisi per sede"
                  className="input w-auto py-1 text-xs"
                >
                  <option value="all">Tutte le sedi</option>
                  {counts.sites.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cerca avviso, nodo…"
                  aria-label="Cerca tra gli avvisi"
                  className="input w-44 py-1 pl-8 text-xs"
                />
              </div>
            </div>
          </div>
        )}

        {data.starting && !active.length ? (
          <div className="flex items-start gap-3 px-5 py-6 text-sm text-muted">
            <Hourglass className="mt-0.5 h-5 w-5 shrink-0 text-info" />
            <span>
              ProxPulse è appena partito: per qualche minuto aspetta che tutte le sedi abbiano inviato i dati
              prima di aprire avvisi e mandare notifiche. Lo stato attuale dei server è già nella Panoramica.
            </span>
          </div>
        ) : (
          <IssueList
            issues={filtered}
            onAck={ack}
            onSilence={silenceServer}
            silencingId={silencingId}
            empty={
              active.length
                ? 'Nessun avviso corrisponde ai filtri selezionati.'
                : 'Nessun problema attivo. Tutte le sedi funzionano regolarmente!'
            }
          />
        )}
      </Card>

      <Card>
        <CardHeader
          icon={History}
          title="Cronologia eventi"
          subtitle="Problemi, risoluzioni, dischi sostituiti rilevati automaticamente e finestre di manutenzione"
        />
        <EventTimeline events={data.history} filterable />
      </Card>
    </div>
  );
}
