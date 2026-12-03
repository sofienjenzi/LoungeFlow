import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Banknote, BrainCircuit, CalendarDays, ChartSpline, Circle, CircleCheck, Coffee, Gauge, LoaderCircle, Package, Power, RefreshCw, ShieldCheck, Sparkles, ThumbsDown, ThumbsUp,
  TriangleExclamationPoint, Truck,
} from 'lucide-react';
import { Button, Card, Empty, PageHeader, Segmented, Stat } from '../components/ui';
import { addDays, dateLabel, dateTime, initials, serviceDay } from '../lib/format';
import { apiFetch } from '../sync/client';
import { askConfirm, toast } from '../store/ui';
import { useApp } from '../store/store';
import { dn, locale, tr } from '../i18n';
import type { Names } from '../types';

// ---------------------------------------------------------------------------- Données du service de prévisions
interface ModelResult {
  name: string;
  selected: boolean;
  metrics: Record<string, number | null | Record<string, number>>;
  metrics_periode_test?: Record<string, number | null>;
}
interface TaskBase {
  task: string;
  title: string;
  status: 'ok' | 'error';
  error?: string;
  selected?: string;
  selection_metric?: string;
  evaluation?: string;
  target?: string;
  models?: ModelResult[];
  period?: { train: [string, string]; test: [string, string] | null };
  rows?: Record<string, number>;
  importance?: { variable: string; poids: number }[];
  notes?: string[];
  seconds?: number;
}
interface SalesTask extends TaskBase {
  history: { date: string; value: number }[];
  forecast: { date: string; value: number; low: number; high: number }[];
}
interface DemandTask extends TaskBase {
  products: { id: string; name: string; names: Names; category: string | null; category_names: Names; days: { date: string; qty: number }[]; next_7: number; last_7: number; trend: number | null; intermittent: boolean }[];
}
type Risk = 'rupture' | 'eleve' | 'moyen' | 'faible';
interface StockTask extends TaskBase {
  items: { id: string; name: string; unit: 'g' | 'ml' | 'pce'; stock: number; use_per_day: number; days_left: number | null; lead_days: number; probability: number; risk: Risk; suggested_qty: number; supplier_id?: string }[];
}
interface Alert {
  user_id: string;
  name: string;
  day: string;
  score: number;
  tickets: number;
  revenue: number;
  reasons: { key: string; label: string; kind: 'pct' | 'dt' | 'n'; value: number; usual: number }[];
  verdict: 'normal' | 'suspect' | null;
}
interface AnomalyTask extends TaskBase {
  alerts: Alert[];
}
interface Results {
  trained_at: string;
  training?: boolean;
  last_error?: string | null;
  data: { from: string; to: string; days: number; invoices: number };
  tasks: { sales?: SalesTask; demand?: DemandTask; stockout?: StockTask; anomalies?: AnomalyTask };
}

/** Service de prévisions : géré par le serveur (activé ici) ou installé à part (Docker…) */
interface ServiceText {
  key: string;
  vars?: (string | number)[];
}
type Service =
  | {
      managed: true;
      enabled: boolean;
      state: 'disabled' | 'installing' | 'starting' | 'running' | 'error';
      step: 'python' | 'modules' | 'start' | null;
      detail: ServiceText | null;
      progress: number | null;
      error: ServiceText | null;
      log: string[];
      python: string | null;
      since: number | null;
      installed: boolean;
    }
  | { managed: false; enabled: true; state: 'running' | 'unreachable' };
type ManagedService = Extract<Service, { managed: true }>;

type Load = { state: 'loading' } | { state: 'offline' } | { state: 'empty'; message: string } | { state: 'ready'; data: Results };
type View = 'sales' | 'products' | 'stock' | 'alerts' | 'quality';

/** Montant prévu arrondi au dinar (une prévision n'a pas la précision du millime) */
const dt = (v: number) => `${Math.round(v).toLocaleString(locale())} ${tr('DT')}`;

/** Quantité de stock lisible (g → kg, ml → L) */
function qtyText(v: number, unit: 'g' | 'ml' | 'pce') {
  const n = (x: number, d = 1) => x.toLocaleString(undefined, { maximumFractionDigits: d });
  if (unit === 'g') return v >= 1000 ? `${n(v / 1000)} ${tr('kg')}` : `${n(v, 0)} ${tr('g')}`;
  if (unit === 'ml') return v >= 1000 ? `${n(v / 1000)} ${tr('L')}` : `${n(v, 0)} ${tr('ml')}`;
  return tr('{0} pièce(s)', [n(v, 0)]);
}

/** « Aujourd'hui », « Demain » ou la date */
function dayName(day: string) {
  const today = serviceDay();
  if (day === today) return tr('Aujourd’hui');
  if (day === addDays(today, 1)) return tr('Demain');
  return dateLabel(day, { weekday: 'long', day: 'numeric', month: 'short' });
}

const RISK: Record<Risk, { label: string; cls: string }> = {
  rupture: { label: 'En rupture', cls: 'bg-red-600 text-white' },
  eleve: { label: 'Risque élevé', cls: 'bg-red-100 text-red-700' },
  moyen: { label: 'À surveiller', cls: 'bg-amber-100 text-amber-800' },
  faible: { label: 'Suffisant', cls: 'bg-emerald-100 text-emerald-800' },
};

function Panel({ title, aside, children, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={`p-5 ${className}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[17px] font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </Card>
  );
}

// ---------------------------------------------------------------------------- Page
export default function Forecasts() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [view, setView] = useState<View>('sales');
  const [busy, setBusy] = useState(false);

  const fetchResults = useCallback(async () => {
    try {
      const res = await apiFetch('/api/ml/predictions');
      const body = await res.json().catch(() => ({}));
      if (res.status === 503 || body.unavailable) return setLoad({ state: 'offline' });
      if (!res.ok) return setLoad({ state: 'empty', message: body.detail ?? body.error ?? '' });
      setLoad({ state: 'ready', data: body as Results });
      return body as Results;
    } catch {
      setLoad({ state: 'offline' });
    }
  }, []);

  // undefined : chargement ; null : serveur injoignable
  const [service, setService] = useState<Service | null | undefined>(undefined);
  const fetchService = useCallback(async () => {
    try {
      const res = await apiFetch('/api/ml/service');
      if (!res.ok) throw new Error();
      const s = (await res.json()) as Service;
      setService(s);
      return s;
    } catch {
      setService(null);
      return null;
    }
  }, []);

  useEffect(() => {
    void fetchResults();
    void fetchService();
  }, [fetchResults, fetchService]);

  // Installation ou démarrage en cours : avancement toutes les 2 s, puis les prévisions
  const preparing = service?.managed === true && (service.state === 'installing' || service.state === 'starting');
  useEffect(() => {
    if (!preparing) return;
    const t = setInterval(async () => {
      const s = await fetchService();
      if (s?.state === 'running') void fetchResults();
    }, 2000);
    return () => clearInterval(t);
  }, [preparing, fetchService, fetchResults]);

  // Service prêt mais pas encore de résultats (premier calcul) : on revérifie toutes les 8 s
  const waiting = service?.state === 'running' && (load.state === 'empty' || load.state === 'offline');
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void fetchResults(), 8000);
    return () => clearInterval(t);
  }, [waiting, fetchResults]);

  const enable = async (confirm: boolean) => {
    if (
      confirm &&
      !(await askConfirm({
        title: tr('Activer les prévisions ?'),
        message:
          service?.managed && service.installed
            ? tr('Le service de prévisions redémarre sur le PC serveur, avec les modules déjà installés.')
            : tr('Le PC serveur va télécharger les modules de calcul (jusqu’à 120 Mo, une seule fois), les installer puis calculer les premières prévisions. Comptez quelques minutes ; vous pouvez continuer à travailler pendant ce temps.'),
        confirmLabel: tr('Activer'),
      }))
    ) {
      return;
    }
    try {
      const res = await apiFetch('/api/ml/service/enable', { method: 'POST' });
      if (!res.ok) throw new Error();
      setService((await res.json()) as Service);
    } catch {
      toast(tr('Service de prévisions indisponible'), 'error');
    }
  };

  const disable = async () => {
    const ok = await askConfirm({
      title: tr('Désactiver les prévisions ?'),
      message: tr('Le service de prévisions s’arrête sur le PC serveur. Les modules restent installés : une nouvelle activation sera immédiate.'),
      confirmLabel: tr('Désactiver'),
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await apiFetch('/api/ml/service/disable', { method: 'POST' });
      if (!res.ok) throw new Error();
      setService((await res.json()) as Service);
      setLoad({ state: 'offline' });
    } catch {
      toast(tr('Service de prévisions indisponible'), 'error');
    }
  };

  // Pendant un calcul, on vérifie toutes les 5 s
  const training = busy || (load.state === 'ready' && load.data.training);
  useEffect(() => {
    if (!training) return;
    const t = setInterval(async () => {
      const r = await fetchResults();
      if (r && !r.training) setBusy(false);
    }, 5000);
    return () => clearInterval(t);
  }, [training, fetchResults]);

  const retrain = async () => {
    setBusy(true);
    try {
      const res = await apiFetch('/api/ml/train', { method: 'POST' });
      if (!res.ok) throw new Error();
      toast(tr('Calcul des prévisions lancé, cela prend moins d’une minute.'), 'info');
    } catch {
      setBusy(false);
      toast(tr('Service de prévisions indisponible'), 'error');
    }
  };

  const header = (
    <PageHeader
      title={tr('Prévisions')}
      subtitle={
        load.state === 'ready'
          ? tr('Calculées le {0} à partir de {1} jours d’historique', [dateTime(Date.parse(load.data.trained_at)), load.data.data.days])
          : tr('Ventes, produits, stock et alertes calculés par apprentissage automatique')
      }
      actions={
        load.state !== 'offline' && (
          <Button variant="ghost" icon={<RefreshCw size={18} className={training ? 'animate-spin' : ''} />} onClick={retrain} disabled={training}>
            {training ? tr('Calcul en cours…') : tr('Recalculer')}
          </Button>
        )
      }
    />
  );

  if (load.state !== 'ready') {
    return (
      <div className="mx-auto max-w-[1400px] p-6">
        {header}
        <Card>
          {load.state === 'loading' || service === undefined ? (
            <Empty icon={<Sparkles size={42} />} title={tr('Chargement des prévisions…')} />
          ) : service?.managed && service.state !== 'running' ? (
            <Activation service={service} onEnable={() => enable(true)} onRetry={() => enable(false)} onDisable={disable} />
          ) : load.state === 'offline' ? (
            service === null ? (
              <Empty icon={<BrainCircuit size={42} />} title={tr('Prévisions indisponibles')}>
                {tr('Le serveur de l’application est injoignable depuis cet appareil.')}
              </Empty>
            ) : service.managed ? (
              <Empty icon={<LoaderCircle size={42} className="animate-spin" />} title={tr('Démarrage du service de prévisions…')} />
            ) : (
              <Empty icon={<BrainCircuit size={42} />} title={tr('Le service de prévisions ne répond pas')}>
                {tr('Il est installé à part sur ce serveur : prévenez la personne qui s’occupe de l’installation.')}
              </Empty>
            )
          ) : (
            <Empty icon={<CalendarDays size={42} />} title={tr('Pas encore de prévisions')}>
              {load.message ? `${tr(load.message)} ` : ''}
              {tr('Il faut quelques semaines d’activité pour que les prévisions soient fiables.')}
            </Empty>
          )}
        </Card>
      </div>
    );
  }

  const { sales, demand, stockout, anomalies } = load.data.tasks;
  const next = sales?.status === 'ok' ? sales.forecast : [];
  const week = next.slice(0, 7).reduce((a, d) => a + d.value, 0);
  const lastWeek = sales?.status === 'ok' ? sales.history.slice(-7).reduce((a, d) => a + d.value, 0) : 0;
  const toOrder = stockout?.status === 'ok' ? stockout.items.filter((i) => i.risk === 'rupture' || i.risk === 'eleve').length : 0;
  const openAlerts = anomalies?.status === 'ok' ? anomalies.alerts.filter((a) => !a.verdict).length : 0;

  return (
    <div className="mx-auto max-w-[1400px] p-6">
      {header}

      {/* L'essentiel */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Stat
          icon={<Banknote size={18} />}
          label={next[0] ? tr('Ventes prévues · {0}', [dayName(next[0].date)]) : tr('Ventes prévues')}
          value={next[0] ? dt(next[0].value) : '—'}
          sub={next[0] ? tr('entre {0} et {1}', [dt(next[0].low), dt(next[0].high)]) : sales?.error}
        />
        <Stat
          icon={<CalendarDays size={18} />}
          label={tr('7 prochains jours')}
          value={next.length ? dt(week) : '—'}
          sub={lastWeek ? tr('{0} % par rapport aux 7 derniers jours', [`${week >= lastWeek ? '+' : '−'}${Math.abs(Math.round(((week - lastWeek) / lastWeek) * 100))}`]) : undefined}
        />
        <Stat icon={<Truck size={18} />} label={tr('Articles à commander')} value={toOrder} sub={tr('en rupture ou à risque dans les 3 jours')} tone={toOrder ? 'warn' : 'default'} />
        <Stat icon={<TriangleExclamationPoint size={18} />} label={tr('Alertes à vérifier')} value={openAlerts} sub={tr('journées inhabituelles (30 derniers jours)')} tone={openAlerts ? 'bad' : 'default'} />
      </div>

      <div className="no-print mt-6 mb-4">
        <Segmented<View>
          value={view}
          onChange={setView}
          options={[
            { value: 'sales', label: <><ChartSpline size={17} /> {tr('Ventes')}</> },
            { value: 'products', label: <><Coffee size={17} /> {tr('Produits')}</> },
            { value: 'stock', label: <><Package size={17} /> {tr('Stock')}</>, count: toOrder },
            { value: 'alerts', label: <><ShieldCheck size={17} /> {tr('Alertes')}</>, count: openAlerts },
            { value: 'quality', label: <><Gauge size={17} /> {tr('Fiabilité')}</> },
          ]}
        />
      </div>

      {view === 'sales' && <SalesView task={sales} />}
      {view === 'products' && <ProductsView task={demand} />}
      {view === 'stock' && <StockView task={stockout} />}
      {view === 'alerts' && <AlertsView task={anomalies} onChange={fetchResults} />}
      {view === 'quality' && <QualityView results={load.data} service={service?.managed ? service : null} onDisable={disable} />}
    </div>
  );
}

// ---------------------------------------------------------------------------- Activation (aucune commande à taper)
const STEPS: { key: ManagedService['step']; label: string }[] = [
  { key: 'python', label: 'Python' },
  { key: 'modules', label: 'Modules de calcul' },
  { key: 'start', label: 'Démarrage' },
];

function Activation({ service, onEnable, onRetry, onDisable }: { service: ManagedService; onEnable: () => void; onRetry: () => void; onDisable: () => void }) {
  if (service.state === 'disabled') {
    const gains: [ReactNode, string][] = [
      [<Banknote size={18} />, 'Les ventes des prochains jours'],
      [<Coffee size={18} />, 'Les quantités à prévoir par produit'],
      [<Truck size={18} />, 'Les articles à commander avant la rupture'],
      [<ShieldCheck size={18} />, 'Les journées inhabituelles à vérifier'],
    ];
    return (
      <div className="mx-auto max-w-2xl px-6 py-10 text-center">
        <div className="mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-rust-600/10 text-rust-600">
          <BrainCircuit size={34} />
        </div>
        <h2 className="text-2xl font-semibold">{tr('Activer les prévisions')}</h2>
        <p className="mt-2 text-ink-soft">{tr('L’application apprend de votre historique de ventes pour annoncer :')}</p>
        <ul className="mx-auto mt-5 grid max-w-xl gap-2 text-start sm:grid-cols-2">
          {gains.map(([icon, label]) => (
            <li key={label} className="flex items-center gap-2.5 rounded-xl bg-cream-100 px-3 py-2.5 text-[15px]">
              <span className="text-rust-600">{icon}</span>
              {tr(label)}
            </li>
          ))}
        </ul>
        <Button variant="primary" size="lg" className="mt-7" icon={<Sparkles size={20} />} onClick={onEnable}>
          {tr('Activer les prévisions')}
        </Button>
        <p className="mt-5 text-sm text-ink-soft">
          {service.installed
            ? tr('Les modules de calcul sont déjà installés sur le PC serveur : l’activation est immédiate.')
            : tr('Première activation : jusqu’à 120 Mo à télécharger une seule fois (connexion Internet nécessaire), environ 500 Mo sur le disque et quelques minutes d’installation. Ensuite, les prévisions démarrent seules avec l’application.')}
        </p>
        <p className="mt-1 text-sm text-ink-soft">{tr('Le calcul se fait sur le PC serveur : les données de vente ne quittent pas l’établissement.')}</p>
      </div>
    );
  }

  if (service.state === 'error') {
    return (
      <div className="mx-auto max-w-xl px-6 py-10 text-center">
        <div className="mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-red-100 text-red-700">
          <TriangleExclamationPoint size={32} />
        </div>
        <h2 className="text-xl font-semibold">{tr('L’activation des prévisions n’a pas abouti')}</h2>
        {service.error && <p className="mt-2 text-ink-soft">{tr(service.error.key, service.error.vars)}</p>}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button variant="primary" icon={<RefreshCw size={18} />} onClick={onRetry}>
            {tr('Réessayer')}
          </Button>
          <Button variant="ghost" icon={<Power size={18} />} onClick={onDisable}>
            {tr('Désactiver')}
          </Button>
        </div>
        {service.log.length > 0 && (
          <details className="mt-6 text-start">
            <summary className="cursor-pointer text-sm text-ink-soft">{tr('Détails techniques (pour le support)')}</summary>
            <pre dir="ltr" className="mt-2 max-h-60 overflow-auto rounded-xl bg-cream-100 p-3 text-xs whitespace-pre-wrap">
              {service.log.join('\n')}
            </pre>
          </details>
        )}
      </div>
    );
  }

  // Installation / démarrage
  const current = Math.max(0, STEPS.findIndex((s) => s.key === service.step));
  const pct = Math.round((service.progress ?? 0) * 100);
  return (
    <div className="mx-auto max-w-xl px-6 py-10">
      <h2 className="text-xl font-semibold">{tr('Installation des prévisions')}</h2>
      <ol className="mt-5 space-y-2.5">
        {STEPS.map((s, i) => (
          <li key={s.label} className="flex items-center gap-3">
            {i < current ? (
              <CircleCheck size={22} className="text-emerald-600" />
            ) : i === current ? (
              <LoaderCircle size={22} className="animate-spin text-rust-600" />
            ) : (
              <Circle size={22} className="text-cream-300" />
            )}
            <span className={i === current ? 'font-medium' : 'text-ink-soft'}>{tr(s.label)}</span>
          </li>
        ))}
      </ol>
      <div className="mt-6 h-2.5 overflow-hidden rounded-full bg-cream-200">
        <div className="h-full rounded-full bg-rust-600 transition-[width] duration-700" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-2 flex justify-between gap-4 text-sm text-ink-soft">
        <span className="truncate">{service.detail ? tr(service.detail.key, service.detail.vars) : ''}</span>
        <span className="tabular-nums">{pct} %</span>
      </div>
      <p className="mt-6 text-sm text-ink-soft">{tr('Vous pouvez continuer à travailler : l’installation se poursuit sur le PC serveur, même si vous quittez cet écran.')}</p>
      <Button variant="ghost" size="sm" className="mt-3" onClick={onDisable}>
        {tr('Annuler')}
      </Button>
    </div>
  );
}

function Failed({ task }: { task?: TaskBase }) {
  return (
    <Card>
      <Empty icon={<CalendarDays size={42} />} title={tr('Prévision indisponible')}>
        {task?.error ? tr(task.error) : tr('Historique insuffisant pour l’instant.')}
      </Empty>
    </Card>
  );
}

// ---------------------------------------------------------------------------- Ventes
function SalesView({ task }: { task?: SalesTask }) {
  if (!task || task.status !== 'ok') return <Failed task={task} />;
  const past = task.history.slice(-14).map((d) => ({ date: d.date, value: d.value, forecast: false }));
  const future = task.forecast.map((d) => ({ date: d.date, value: d.value, forecast: true }));
  const rows = [...past, ...future];
  const max = Math.max(1, ...rows.map((r) => r.value), ...task.forecast.map((f) => f.high));
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Panel
        className="xl:col-span-2"
        title={tr('Chiffre d’affaires : 2 semaines passées, 2 semaines prévues')}
        aside={
          <span className="flex items-center gap-3 text-xs text-ink-soft">
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-rust-200" /> {tr('Réel')}</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-rust-600" /> {tr('Prévu')}</span>
          </span>
        }
      >
        <div className="flex h-56 items-end gap-1" dir="ltr">
          {rows.map((r, i) => {
            const f = r.forecast ? task.forecast.find((x) => x.date === r.date) : undefined;
            return (
              <div key={r.date} className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${dateLabel(r.date)} : ${dt(r.value)}`}>
                <span className="pointer-events-none absolute top-0 z-10 rounded-md bg-night px-1.5 py-0.5 text-[11px] whitespace-nowrap text-white opacity-0 transition-opacity group-hover:opacity-100">
                  {dt(r.value)}
                </span>
                <div className="relative flex w-full max-w-7 flex-1 items-end">
                  {f && <span className="absolute inset-x-0 rounded-sm bg-rust-100" style={{ bottom: `${(f.low / max) * 88}%`, height: `${((f.high - f.low) / max) * 88}%` }} />}
                  <span className={`relative w-full rounded-md ${r.forecast ? 'bg-rust-600' : 'bg-rust-200'}`} style={{ height: `${Math.max(1.5, (r.value / max) * 88)}%` }} />
                </div>
                <span className={`text-[10px] text-ink-soft tabular-nums ${i % 2 ? 'invisible' : ''}`}>{dateLabel(r.date, { day: 'numeric', month: 'numeric' })}</span>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-ink-soft">{tr('La zone claire autour des barres prévues indique la fourchette probable (8 fois sur 10).')}</p>
      </Panel>
      <Panel title={tr('Les 7 prochains jours')}>
        <ul className="divide-y divide-cream-200">
          {task.forecast.slice(0, 7).map((d) => (
            <li key={d.date} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="capitalize">{dayName(d.date)}</span>
              <span className="text-end">
                <span className="font-semibold tabular-nums">{dt(d.value)}</span>
                <span className="block text-xs text-ink-soft tabular-nums">{dt(d.low)} – {dt(d.high)}</span>
              </span>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------------------- Produits
function ProductsView({ task }: { task?: DemandTask }) {
  const [all, setAll] = useState(false);
  if (!task || task.status !== 'ok') return <Failed task={task} />;
  const first = task.products[0]?.days[0]?.date;
  const second = task.products[0]?.days[1]?.date;
  const list = all ? task.products : task.products.slice(0, 15);
  return (
    <Panel
      title={tr('Quantités à prévoir par produit')}
      aside={<span className="text-sm text-ink-soft">{tr('Classées par volume attendu sur 7 jours')}</span>}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-ink-soft">
            <tr>
              <th className="py-2 text-start font-medium">{tr('Produit')}</th>
              {first && <th className="py-2 text-end font-medium capitalize">{dayName(first)}</th>}
              {second && <th className="py-2 text-end font-medium capitalize">{dayName(second)}</th>}
              <th className="py-2 text-end font-medium">{tr('7 jours')}</th>
              <th className="py-2 text-end font-medium">{tr('Semaine passée')}</th>
              <th className="py-2 text-end font-medium">{tr('Évolution')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} className="border-t border-cream-200">
                <td className="py-2.5">
                  <div className="font-medium">{dn({ name: p.name, names: p.names })}</div>
                  <div className="text-xs text-ink-soft">{p.category ? dn({ name: p.category, names: p.category_names }) : ''}</div>
                </td>
                <td className="py-2.5 text-end font-semibold tabular-nums">{Math.round(p.days[0]?.qty ?? 0)}</td>
                <td className="py-2.5 text-end tabular-nums">{Math.round(p.days[1]?.qty ?? 0)}</td>
                <td className="py-2.5 text-end tabular-nums">{Math.round(p.next_7)}</td>
                <td className="py-2.5 text-end text-ink-soft tabular-nums">{Math.round(p.last_7)}</td>
                <td className="py-2.5 text-end">
                  {p.trend === null ? (
                    <span className="text-ink-soft">—</span>
                  ) : (
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${Math.abs(p.trend) < 0.1 ? 'bg-cream-200 text-ink-soft' : p.trend > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                      {p.trend >= 0 ? '+' : '−'}{Math.abs(Math.round(p.trend * 100))} %
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {task.products.length > 15 && (
        <div className="mt-4 text-center">
          <Button variant="ghost" onClick={() => setAll((v) => !v)}>
            {all ? tr('Afficher moins') : tr('Afficher les {0} produits', [task.products.length])}
          </Button>
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------- Stock
function StockView({ task }: { task?: StockTask }) {
  const suppliers = useApp((s) => s.suppliers);
  const [all, setAll] = useState(false);
  if (!task || task.status !== 'ok') return <Failed task={task} />;
  const urgent = task.items.filter((i) => i.risk !== 'faible');
  const list = all ? task.items : urgent;
  return (
    <Panel
      title={tr('Risque de rupture dans les 3 jours')}
      aside={
        <Button variant="ghost" size="sm" onClick={() => setAll((v) => !v)}>
          {all ? tr('Seulement les articles à risque') : tr('Tous les articles ({0})', [task.items.length])}
        </Button>
      }
    >
      {list.length === 0 ? (
        <Empty icon={<Package size={42} />} title={tr('Aucun risque de rupture dans les 3 jours')} />
      ) : (
        <ul className="divide-y divide-cream-200">
          {list.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
              <span className={`w-28 shrink-0 rounded-full px-2.5 py-1 text-center text-xs font-semibold ${RISK[i.risk].cls}`}>{tr(RISK[i.risk].label)}</span>
              <div className="min-w-40 flex-1">
                <div className="font-medium">{i.name}</div>
                <div className="text-xs text-ink-soft">
                  {tr('Stock : {0}', [qtyText(i.stock, i.unit)])}
                  {i.days_left !== null && i.risk !== 'rupture' ? ` · ${tr('≈ {0} jour(s) restant(s)', [i.days_left])}` : ''}
                  {` · ${tr('livré en {0} j', [i.lead_days])}`}
                </div>
              </div>
              {i.suggested_qty > 0 && (
                <div className="text-end text-sm">
                  <div className="font-semibold">{tr('Commander {0}', [qtyText(i.suggested_qty, i.unit)])}</div>
                  <div className="text-xs text-ink-soft">{suppliers.find((s) => s.id === i.supplier_id)?.name ?? ''}</div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-ink-soft">{tr('Quantité conseillée : consommation prévue jusqu’à la livraison + 3 jours, plus le stock d’alerte.')}</p>
    </Panel>
  );
}

// ---------------------------------------------------------------------------- Alertes
function reasonText(r: Alert['reasons'][number]) {
  const f = (v: number) => (r.kind === 'pct' ? `${Math.round(v * 100)} %` : r.kind === 'dt' ? dt(v) : `${Math.round(v)}`);
  return tr('{0} : {1} (habituel : {2})', [tr(r.label), f(r.value), f(r.usual)]);
}

function AlertsView({ task, onChange }: { task?: AnomalyTask; onChange: () => void }) {
  const [sending, setSending] = useState<string | null>(null);
  if (!task || task.status !== 'ok') return <Failed task={task} />;
  const send = async (a: Alert, verdict: 'normal' | 'suspect') => {
    setSending(`${a.user_id}:${a.day}`);
    try {
      const res = await apiFetch('/api/ml/feedback', { method: 'POST', body: JSON.stringify({ userId: a.user_id, day: a.day, verdict }) });
      if (!res.ok) throw new Error();
      toast(tr('Merci : votre avis améliore les prochaines alertes.'));
      onChange();
    } catch {
      toast(tr('Service de prévisions indisponible'), 'error');
    } finally {
      setSending(null);
    }
  };
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200">
        {tr('Une alerte n’est pas une preuve : c’est une journée inhabituelle, à vérifier avec la personne concernée (Historique et Caisse).')}
      </div>
      {task.alerts.length === 0 ? (
        <Card>
          <Empty icon={<ShieldCheck size={42} />} title={tr('Aucune journée inhabituelle ces 30 derniers jours')} />
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {task.alerts.map((a) => (
            <Card key={`${a.user_id}:${a.day}`} className="p-5">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-rust-100 font-semibold text-rust-700">{initials(a.name)}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{a.name}</div>
                  <div className="text-sm text-ink-soft">
                    <span className="capitalize">{dateLabel(a.day, { weekday: 'long', day: 'numeric', month: 'long' })}</span> · {tr('{0} ticket(s)', [a.tickets])} · {dt(a.revenue)}
                  </div>
                </div>
                <div className="text-end">
                  <div className="text-xs text-ink-soft">{tr('Inhabituel')}</div>
                  <div className="text-xl font-semibold text-red-700 tabular-nums">{a.score}/100</div>
                </div>
              </div>
              <ul className="mt-4 space-y-1.5 text-sm">
                {a.reasons.map((r) => (
                  <li key={r.key} className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
                    {reasonText(r)}
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-cream-200 pt-3">
                {a.verdict ? (
                  <span className={`rounded-full px-3 py-1 text-sm ${a.verdict === 'normal' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>
                    {a.verdict === 'normal' ? tr('Vérifié : c’était normal') : tr('Vérifié : à suivre')}
                  </span>
                ) : (
                  <span className="text-sm text-ink-soft">{tr('Après vérification :')}</span>
                )}
                <div className="flex-1" />
                <Button size="sm" icon={<ThumbsUp size={16} />} disabled={sending !== null} onClick={() => send(a, 'normal')}>
                  {tr('C’est normal')}
                </Button>
                <Button size="sm" variant="danger" icon={<ThumbsDown size={16} />} disabled={sending !== null} onClick={() => send(a, 'suspect')}>
                  {tr('À suivre')}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------- Fiabilité des modèles
const LONG_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
const SHOWN = ['WAPE', 'MAE', 'RMSE', 'MASE', 'biais', 'PR_AUC', 'precision', 'rappel', 'F1'];
const METRIC_HELP: Record<string, string> = {
  WAPE: 'erreur totale rapportée au volume (plus bas = mieux)',
  MAE: 'erreur moyenne par jour',
  RMSE: 'pénalise les grosses erreurs',
  MASE: 'erreur rapportée à la méthode naïve (< 1 = mieux que la référence)',
  biais: 'tendance à surestimer (+) ou sous-estimer (−)',
  PR_AUC: 'qualité du classement des alertes (1 = parfait)',
  precision: 'part des alertes justifiées',
  rappel: 'part des cas réels détectés',
  F1: 'équilibre précision / rappel',
};

function metricText(key: string, v: unknown) {
  if (typeof v !== 'number') return '—';
  if (['WAPE', 'biais', 'precision', 'rappel', 'MAPE'].includes(key)) return `${Math.round(v * 1000) / 10} %`;
  return (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 1000) / 1000).toLocaleString(locale());
}

function QualityView({ results, service, onDisable }: { results: Results; service: ManagedService | null; onDisable: () => void }) {
  const tasks = useMemo(() => Object.values(results.tasks).filter(Boolean) as TaskBase[], [results]);
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-soft">
        {tr('Chaque objectif compare plusieurs modèles sur une période récente qu’ils n’ont pas vue pendant l’apprentissage ; le meilleur est retenu automatiquement. Données du {0} au {1}.', [dateLabel(results.data.from, LONG_DATE), dateLabel(results.data.to, LONG_DATE)])}
      </p>
      {tasks.map((t) => {
        const cols = SHOWN.filter((k) => t.models?.some((m) => typeof m.metrics[k] === 'number'));
        return (
          <Panel key={t.task} title={tr(t.title)} aside={t.status === 'ok' ? <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm text-emerald-800">{tr('Retenu : {0}', [t.selected ?? ''])}</span> : undefined}>
            {t.status !== 'ok' ? (
              <p className="text-sm text-red-700">{tr(t.error ?? '')}</p>
            ) : (
              <>
                <div className="mb-3 text-sm text-ink-soft">
                  {t.target && <div>{tr('Cible : {0}', [tr(t.target)])}</div>}
                  {t.evaluation && <div>{tr('Évaluation : {0}', [tr(t.evaluation)])}{t.period?.test ? ` (${dateLabel(t.period.test[0])} → ${dateLabel(t.period.test[1])})` : ''}</div>}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-ink-soft">
                      <tr>
                        <th className="py-2 text-start font-medium">{tr('Modèle')}</th>
                        {cols.map((k) => (
                          <th key={k} className="py-2 text-end font-medium" title={tr(METRIC_HELP[k] ?? '')}>
                            {k.replace('_', '-')}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {t.models?.map((m) => (
                        <tr key={m.name} className={`border-t border-cream-200 ${m.selected ? 'font-semibold' : ''}`}>
                          <td className="py-2">
                            {m.selected && <span className="me-1.5 text-emerald-700">✓</span>}
                            {tr(m.name)}
                          </td>
                          {cols.map((k) => (
                            <td key={k} className="py-2 text-end tabular-nums">{metricText(k, m.metrics[k])}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {t.importance && t.importance.length > 0 && (
                  <div className="mt-3 text-xs text-ink-soft">
                    {tr('Variables les plus utiles : {0}', [t.importance.map((i) => `${i.variable} (${Math.round(i.poids * 100)} %)`).join(', ')])}
                  </div>
                )}
                {t.notes?.map((n) => (
                  <div key={n} className="mt-1 text-xs text-ink-soft">• {tr(n)}</div>
                ))}
              </>
            )}
          </Panel>
        );
      })}
      {service?.state === 'running' && (
        <Panel
          title={tr('Service de prévisions')}
          aside={<span className="rounded-full bg-emerald-100 px-3 py-1 text-sm text-emerald-800">{tr('Activé')}</span>}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-soft">
              {service.since ? tr('Démarré le {0}', [dateTime(service.since)]) : ''}
              {service.python ? ` · Python ${service.python}` : ''}
              <br />
              {tr('Les modèles se réentraînent seuls une fois par journée de service ; « Recalculer » relance le calcul à la demande.')}
            </p>
            <Button variant="ghost" icon={<Power size={18} />} onClick={onDisable}>
              {tr('Désactiver les prévisions')}
            </Button>
          </div>
        </Panel>
      )}
      <Card className="p-5 text-sm text-ink-soft">
        <div className="mb-2 font-semibold text-ink">{tr('Lire les indicateurs')}</div>
        <ul className="grid gap-1 md:grid-cols-2">
          {Object.entries(METRIC_HELP).map(([k, v]) => (
            <li key={k}>
              <b className="text-ink">{k.replace('_', '-')}</b> : {tr(v)}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
