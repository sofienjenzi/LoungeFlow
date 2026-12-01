import { useMemo, useState, type ReactNode } from 'react';
import { Banknote, CircleCheck, Coffee, Download, Eye, Landmark, LayoutDashboard, Printer, Receipt, Star, TrendingDown, TrendingUp, Users } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { Button, Card, PageHeader, Segmented, Stat, inputCls } from '../components/ui';
import { addDays, dateLabel, daysBetween, duration, hoursDecimal, initials, money, serviceDay, ymd } from '../lib/format';
import { can, FAMILY_LABEL, PAYMENT_LABEL } from '../lib/permissions';
import { ht, METHODS, presenceReport, productCost, salesByProduct } from '../lib/reports';
import { downloadCsv, dtNum } from '../lib/csv';
import type { Family } from '../types';
import { dn, tr } from '../i18n';
import { lineName } from '../i18n/catalog';

type Period = 'today' | 'yesterday' | '7d' | 'month' | 'custom';
type View = 'summary' | 'products' | 'team' | 'finance';

function range(p: Period, from: string, to: string): [string, string] {
  const today = serviceDay();
  if (p === 'today') return [today, today];
  if (p === 'yesterday') return [addDays(today, -1), addDays(today, -1)];
  if (p === '7d') return [addDays(today, -6), today];
  if (p === 'month') {
    const d = new Date();
    return [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), today];
  }
  return [from, to];
}

/** Couleurs des modes de paiement (même ordre que METHODS) */
const PAY_COLORS = ['bg-rust-600', 'bg-amber-500', 'bg-sky-500'];
const qtyText = (v: number) => `${Math.round(v * 10) / 10}`;

/** Carte de contenu avec titre (et un élément à droite du titre) */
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

const Nothing = ({ text = tr('Aucune vente sur cette période.') }: { text?: string }) => <p className="py-6 text-center text-sm text-ink-soft">{text}</p>;

/** Barres horizontales : libellé et valeur au-dessus, barre en dessous (lisible sur tablette) */
function Bars({ rows, format = money, color = 'bg-rust-500' }: { rows: { label: ReactNode; value: number; sub?: ReactNode }[]; format?: (v: number) => string; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (rows.length === 0) return <Nothing />;
  return (
    <div className="space-y-3.5">
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 text-sm">
          <span className="truncate">{r.label}</span>
          <span className="text-end font-semibold tabular-nums">
            {format(r.value)}
            {r.sub && <span className="ms-1.5 text-xs font-normal text-ink-soft">{r.sub}</span>}
          </span>
          <span className="col-span-2 h-2 overflow-hidden rounded-full bg-cream-200/70">
            <span className={`block h-full rounded-full ${color}`} style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Histogramme vertical ; la plus haute colonne est mise en avant */
function Columns({ rows, format = money, labelEvery = 1 }: { rows: { label: string; value: number }[]; format?: (v: number) => string; labelEvery?: number }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const peak = rows.findIndex((r) => r.value === max && r.value > 0);
  return (
    <div className="flex h-52 items-end gap-1.5" dir="ltr">
      {rows.map((r, i) => (
        <div key={i} className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={`${r.label} : ${format(r.value)}`}>
          <span className="pointer-events-none absolute top-0 z-10 rounded-md bg-night px-1.5 py-0.5 text-[11px] whitespace-nowrap text-white opacity-0 transition-opacity group-hover:opacity-100">
            {format(r.value)}
          </span>
          <span
            className={`w-full max-w-9 rounded-md transition-colors ${r.value === 0 ? 'bg-cream-200' : i === peak ? 'bg-rust-600' : 'bg-rust-200 group-hover:bg-rust-300'}`}
            style={{ height: r.value === 0 ? 3 : `${Math.max(2, (r.value / max) * 85)}%` }}
          />
          <span className={`text-[11px] text-ink-soft tabular-nums ${i % labelEvery === 0 ? '' : 'invisible'}`}>{r.label}</span>
        </div>
      ))}
    </div>
  );
}

export default function Reports() {
  const user = useCurrentUser()!;
  const finance = can(user, 'reports:finance');
  const { invoices, orders, products, categories, stockItems, users, attendance, planning, leaves, settings } = useApp();
  const [period, setPeriod] = useState<Period>('today');
  const [view, setView] = useState<View>('summary');
  const [cFrom, setCFrom] = useState(addDays(serviceDay(), -30));
  const [cTo, setCTo] = useState(serviceDay());
  const [from, to] = range(period, cFrom, cTo);
  const days = daysBetween(from, to);
  const multiDay = days.length > 1;

  const r = useMemo(() => {
    const inv = invoices.filter((i) => i.day >= from && i.day <= to);
    const valid = inv.filter((i) => i.status === 'valide');
    const ca = valid.reduce((s, i) => s + i.total, 0);
    const tva = valid.reduce((s, i) => s + i.tva, 0);
    // Même durée juste avant, pour comparer
    const prevFrom = addDays(from, -days.length);
    const prevTo = addDays(from, -1);
    const prevCa = invoices.filter((i) => i.status === 'valide' && i.day >= prevFrom && i.day <= prevTo).reduce((s, i) => s + i.total, 0);
    const ord = orders.filter((o) => o.day >= from && o.day <= to && !o.mergedInto);
    const discounts = valid.reduce((s, i) => s + i.discount, 0);
    const tips = valid.reduce((s, i) => s + i.tip, 0);
    const cancelledLines = ord.flatMap((o) => o.lines.filter((l) => l.status === 'annulee' && !l.cancelReason?.startsWith('Commande vide')));
    const cancelledAmount = cancelledLines.reduce((s, l) => s + l.unitPrice * l.qty, 0);
    const offered = ord.flatMap((o) => o.lines.filter((l) => l.offered && l.status !== 'annulee')).reduce((s, l) => s + l.unitPrice * l.qty, 0);

    const byProduct = salesByProduct(valid).map((p) => {
      const product = products.find((x) => x.id === p.productId);
      const cost = productCost(product, stockItems) * (p.qty + p.offeredQty);
      const revenueHT = ht(p.amount, settings.tvaRate);
      return { ...p, cost, revenueHT, margin: revenueHT - cost };
    });
    const costTotal = byProduct.reduce((s, p) => s + p.cost, 0);

    const byFamily = new Map<Family, number>();
    const byCategory = new Map<string, number>();
    for (const p of byProduct) {
      const cat = categories.find((c) => c.id === p.categoryId);
      if (!cat) continue;
      byFamily.set(cat.family, (byFamily.get(cat.family) ?? 0) + p.amount);
      byCategory.set(dn(cat), (byCategory.get(dn(cat)) ?? 0) + p.amount);
    }

    const byMethod = Object.fromEntries(METHODS.map((m) => [m, 0])) as Record<(typeof METHODS)[number], number>;
    for (const i of valid) for (const t of i.tenders) byMethod[t.method] += t.amount;

    const byHour = Array.from({ length: 24 }, () => 0);
    for (const i of valid) byHour[new Date(i.at).getHours()] += i.total;
    const byDay = days.map((d) => ({ label: dateLabel(d, { day: 'numeric', month: 'numeric' }), value: valid.filter((i) => i.day === d).reduce((s, i) => s + i.total, 0) }));

    const waiters = new Map<string, { ca: number; tickets: number; tips: number }>();
    for (const i of valid) {
      const w = waiters.get(i.waiterId) ?? { ca: 0, tickets: 0, tips: 0 };
      w.ca += i.total;
      w.tickets++;
      w.tips += i.tip;
      waiters.set(i.waiterId, w);
    }
    const tableOrders = ord.filter((o) => o.type === 'table' && o.status === 'payee');
    const avgDuration = tableOrders.length ? tableOrders.reduce((s, o) => s + ((o.closedAt ?? o.createdAt) - o.createdAt), 0) / tableOrders.length : 0;

    const presence = presenceReport(users, attendance, planning, leaves, settings, days);
    const payroll = presence.reduce((s, p) => s + p.cost, 0);
    const hours = presence.reduce((s, p) => s + p.workedMs, 0);

    return {
      ca, tva, prevCa, tickets: valid.length, orderCount: ord.filter((o) => o.status === 'payee').length, discounts, tips, cancelledLines, cancelledAmount, offered,
      byProduct, costTotal, byFamily, byCategory, byMethod, byHour, byDay, waiters, avgDuration,
      tableOrders: tableOrders.length, takeaway: ord.filter((o) => o.type === 'emporter' && o.status === 'payee').length,
      payroll, hours, cancelledInvoices: inv.filter((i) => i.status === 'annulee'),
    };
  }, [invoices, orders, products, categories, stockItems, users, attendance, planning, leaves, settings, from, to, days]);

  const caHT = ht(r.ca, settings.tvaRate);
  const avgTicket = r.tickets ? Math.round(r.ca / r.tickets) : 0;
  const sold = r.byProduct.filter((p) => p.qty > 0).sort((a, b) => b.qty - a.qty);
  const star = sold[0];
  const neverSold = products.filter((p) => p.available && !r.byProduct.some((x) => x.productId === p.id && x.qty > 0));
  const trend = r.prevCa > 0 ? (r.ca - r.prevCa) / r.prevCa : null;
  const compareText = {
    today: tr('par rapport à hier ({0})', [money(r.prevCa)]),
    yesterday: tr('par rapport à la veille ({0})', [money(r.prevCa)]),
    '7d': tr('par rapport aux 7 jours précédents ({0})', [money(r.prevCa)]),
    month: tr('par rapport à la période précédente ({0})', [money(r.prevCa)]),
    custom: tr('par rapport à la période précédente ({0})', [money(r.prevCa)]),
  }[period];

  // Heures de service dans l'ordre de la journée : 6h → 23h puis la nuit (seulement s'il y a eu des ventes)
  const hourOrder = [...Array.from({ length: 18 }, (_, i) => i + 6), ...Array.from({ length: 6 }, (_, i) => i)];
  const hoursRows = hourOrder.filter((h) => h >= 6 || r.byHour[h] > 0).map((h) => ({ label: tr('{0}h', [h]), value: r.byHour[h], hour: h }));
  const peakHour = r.ca > 0 ? hoursRows.reduce((a, b) => (b.value > a.value ? b : a)) : null;
  const peakDay = r.ca > 0 ? r.byDay.reduce((a, b) => (b.value > a.value ? b : a)) : null;
  const paidTotal = METHODS.reduce((s, m) => s + r.byMethod[m], 0);
  const pct = (v: number, total: number) => (total ? Math.round((v / total) * 100) : 0);

  const watch = [
    r.discounts > 0 && { label: tr('Remises'), value: money(r.discounts) },
    r.offered > 0 && { label: tr('Offerts'), value: money(r.offered) },
    r.cancelledLines.length > 0 && { label: tr('Annulations'), value: tr('{0} article(s)', [r.cancelledLines.length]) },
    r.cancelledInvoices.length > 0 && { label: tr('Factures annulées'), value: String(r.cancelledInvoices.length) },
  ].filter((w): w is { label: string; value: string } => !!w);

  const exportCsv = () => {
    const rows: (string | number)[][] = [
      [`Rapport ${settings.name}`, `${from} → ${to}`],
      [],
      ['Indicateur', 'Valeur'],
      ['CA TTC (DT)', dtNum(r.ca)],
      ['CA HT (DT)', dtNum(caHT)],
      ['TVA (DT)', dtNum(r.tva)],
      ['Tickets', r.tickets],
      ['Ticket moyen (DT)', dtNum(avgTicket)],
      ['Commandes', r.orderCount],
      ['Remises (DT)', dtNum(r.discounts)],
      ['Offerts (DT)', dtNum(r.offered)],
      ['Annulations (DT)', dtNum(r.cancelledAmount)],
      ['Coût matière (DT)', dtNum(r.costTotal)],
      ['Marge brute HT (DT)', dtNum(caHT - r.costTotal)],
      ['Masse salariale estimée (DT)', dtNum(r.payroll)],
      [],
      ['Mode de paiement', 'Montant (DT)'],
      ...METHODS.map((m) => [PAYMENT_LABEL[m], dtNum(r.byMethod[m])]),
      [],
      ['Catégorie', 'CA TTC (DT)'],
      ...[...r.byCategory.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, dtNum(v)]),
      [],
      ['Serveur', 'CA TTC (DT)', 'Tickets', 'Pourboires (DT)'],
      ...[...r.waiters.entries()].map(([id, w]) => [users.find((u) => u.id === id)?.name ?? id, dtNum(w.ca), w.tickets, dtNum(w.tips)]),
      [],
      ['Produit', 'Quantité', 'CA TTC (DT)', 'CA HT (DT)', 'Coût matière (DT)', 'Marge HT (DT)'],
      ...sold.map((p) => [p.name, Math.round(p.qty * 100) / 100, dtNum(p.amount), dtNum(p.revenueHT), dtNum(p.cost), dtNum(p.margin)]),
    ];
    downloadCsv(`rapport-${from}_${to}.csv`, rows);
  };

  const waiterRows = [...r.waiters.entries()].sort((a, b) => b[1].ca - a[1].ca);
  const bestWaiter = Math.max(1, ...waiterRows.map(([, w]) => w.ca));

  return (
    <div className="mx-auto max-w-[1400px] p-6">
      <PageHeader
        title={tr('Tableau de bord')}
        subtitle={from === to ? dateLabel(from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : tr('Du {0} au {1}', [dateLabel(from), dateLabel(to)])}
        actions={
          <div className="no-print flex flex-wrap gap-2">
            <Button variant="ghost" icon={<Download size={18} />} onClick={exportCsv}>
              {tr('Excel')}
            </Button>
            <Button variant="ghost" icon={<Printer size={18} />} onClick={() => window.print()}>
              {tr('Imprimer')}
            </Button>
          </div>
        }
      />

      <div className="no-print mb-5 flex flex-wrap items-center gap-3">
        <Segmented
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'today', label: tr('Aujourd’hui') },
            { value: 'yesterday', label: tr('Hier') },
            { value: '7d', label: tr('7 jours') },
            { value: 'month', label: tr('Ce mois') },
            { value: 'custom', label: tr('Personnalisé') },
          ]}
        />
        {period === 'custom' && (
          <div className="flex items-center gap-2">
            <input type="date" className={`${inputCls} w-auto`} value={cFrom} onChange={(e) => setCFrom(e.target.value)} />
            <span className="text-ink-soft">→</span>
            <input type="date" className={`${inputCls} w-auto`} value={cTo} onChange={(e) => setCTo(e.target.value)} />
          </div>
        )}
      </div>

      {/* L'essentiel en un coup d'œil */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card className="p-6 md:col-span-2">
          <div className="flex items-center gap-2.5 text-sm font-medium text-ink-soft">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rust-600 text-white">
              <Banknote size={18} />
            </span>
            {tr('Ventes')}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-[44px] leading-none font-semibold tracking-tight tabular-nums">{money(r.ca)}</span>
            {trend !== null && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums ${
                  trend >= 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                }`}
              >
                {trend >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                {trend >= 0 ? '+' : '−'}
                {Math.abs(Math.round(trend * 100))} %
              </span>
            )}
          </div>
          <p className="mt-3 text-sm text-ink-soft">{trend !== null ? compareText : tr('Pas de ventes sur la période précédente pour comparer.')}</p>
        </Card>
        <Stat icon={<Receipt size={18} />} label={tr('Tickets')} value={r.tickets} sub={tr('Panier moyen {0}', [money(avgTicket)])} />
        <Stat
          icon={<Star size={18} />}
          label={tr('Produit star')}
          value={star ? lineName(star) : '—'}
          sub={star ? tr('{0} vendu(s) · {1}', [qtyText(star.qty), money(Math.round(star.amount))]) : tr('Aucune vente pour l’instant')}
        />
      </div>

      {/* Seulement ce qui mérite l'attention */}
      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        {watch.length > 0 ? (
          <>
            <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
              <Eye size={16} /> {tr('À surveiller')}
            </span>
            {watch.map((w) => (
              <span key={w.label} className="rounded-full bg-amber-50 px-3 py-1 text-amber-800 ring-1 ring-amber-200">
                {w.label} <b className="font-semibold tabular-nums">{w.value}</b>
              </span>
            ))}
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-emerald-700">
            <CircleCheck size={16} /> {tr('Rien à signaler : aucune remise, aucun offert, aucune annulation.')}
          </span>
        )}
      </div>

      <div className="no-print mt-6 mb-4">
        <Segmented<View>
          value={view}
          onChange={setView}
          options={[
            { value: 'summary', label: <><LayoutDashboard size={17} /> {tr('Résumé')}</> },
            { value: 'products', label: <><Coffee size={17} /> {tr('Produits')}</> },
            { value: 'team', label: <><Users size={17} /> {tr('Équipe')}</> },
            ...(finance ? [{ value: 'finance' as View, label: <><Landmark size={17} /> {tr('Finances')}</> }] : []),
          ]}
        />
      </div>

      {view === 'summary' && (
        <div className="grid gap-4 xl:grid-cols-3">
          <Panel
            className="xl:col-span-2"
            title={multiDay ? tr('Ventes par jour') : tr('Ventes par heure')}
            aside={
              multiDay
                ? peakDay && <span className="rounded-full bg-rust-50 px-3 py-1 text-sm text-rust-700">{tr('Meilleur jour : {0}', [peakDay.label])}</span>
                : peakHour && <span className="rounded-full bg-rust-50 px-3 py-1 text-sm text-rust-700">{tr('Le plus chargé : {0}h – {1}h', [peakHour.hour, (peakHour.hour + 1) % 24])}</span>
            }
          >
            {r.ca > 0 ? <Columns rows={multiDay ? r.byDay : hoursRows} labelEvery={multiDay ? Math.ceil(r.byDay.length / 12) : 2} /> : <Nothing />}
          </Panel>

          <Panel title={tr('Paiements')}>
            {paidTotal > 0 ? (
              <>
                <div className="flex h-3 overflow-hidden rounded-full bg-cream-200">
                  {METHODS.map((m, i) => (r.byMethod[m] > 0 ? <span key={m} className={PAY_COLORS[i]} style={{ width: `${(r.byMethod[m] / paidTotal) * 100}%` }} /> : null))}
                </div>
                <ul className="mt-5 space-y-3.5">
                  {METHODS.map((m, i) => (
                    <li key={m} className="flex items-center gap-3 text-sm">
                      <span className={`h-3 w-3 shrink-0 rounded-full ${PAY_COLORS[i]}`} />
                      <span className="flex-1">{PAYMENT_LABEL[m]}</span>
                      <span className="text-ink-soft tabular-nums">{pct(r.byMethod[m], paidTotal)} %</span>
                      <span className="w-24 text-end font-semibold tabular-nums">{money(r.byMethod[m])}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <Nothing text={tr('Aucun paiement sur cette période.')} />
            )}
          </Panel>

          <Panel className="xl:col-span-2" title={tr('Meilleures ventes')}>
            {sold.length === 0 ? (
              <Nothing />
            ) : (
              <ol className="divide-y divide-cream-200">
                {sold.slice(0, 5).map((p, i) => (
                  <li key={p.productId + p.name} className="flex items-center gap-3 py-2.5">
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${i === 0 ? 'bg-rust-600 text-white' : 'bg-cream-200 text-ink-soft'}`}>
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{lineName(p)}</span>
                    <span className="text-sm text-ink-soft tabular-nums">{tr('{0} vendu(s)', [qtyText(p.qty)])}</span>
                    <span className="w-28 text-end font-semibold tabular-nums">{money(Math.round(p.amount))}</span>
                  </li>
                ))}
              </ol>
            )}
          </Panel>

          <Panel title={tr('Service')}>
            <div className="grid grid-cols-2 gap-3">
              {[
                { label: tr('Sur table'), value: r.tableOrders },
                { label: tr('À emporter'), value: r.takeaway },
                { label: tr('Temps moyen à table'), value: r.tableOrders ? duration(r.avgDuration) : '—', wide: true },
              ].map((x) => (
                <div key={x.label} className={`rounded-xl bg-cream-100 p-3.5 ${x.wide ? 'col-span-2' : ''}`}>
                  <div className="text-sm text-ink-soft">{x.label}</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{x.value}</div>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      )}

      {view === 'products' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title={tr('Les plus vendus')}>
            <Bars rows={sold.slice(0, 10).map((p) => ({ label: lineName(p), value: p.qty, sub: money(Math.round(p.amount)) }))} format={qtyText} />
          </Panel>
          <Panel title={tr('Ventes par catégorie')}>
            <Bars rows={[...r.byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, v]) => ({ label: c, value: v }))} />
          </Panel>
          <Panel title={tr('Ventes par famille')}>
            <Bars rows={[...r.byFamily.entries()].sort((a, b) => b[1] - a[1]).map(([f, v]) => ({ label: FAMILY_LABEL[f], value: v }))} color="bg-amber-500" />
          </Panel>
          <Panel title={tr('Les moins vendus')}>
            <Bars rows={sold.slice(-8).reverse().map((p) => ({ label: lineName(p), value: p.qty, sub: money(Math.round(p.amount)) }))} format={qtyText} color="bg-cream-400" />
            {neverSold.length > 0 && (
              <div className="mt-5 border-t border-cream-200 pt-4">
                <div className="mb-2 text-sm font-medium">{tr('Jamais vendus sur la période : {0}', [neverSold.length])}</div>
                <div className="flex flex-wrap gap-1.5">
                  {neverSold.slice(0, 14).map((p) => (
                    <span key={p.id} className="rounded-full bg-cream-100 px-2.5 py-1 text-xs text-ink-soft">
                      {dn(p)}
                    </span>
                  ))}
                  {neverSold.length > 14 && <span className="px-1 text-xs text-ink-soft">…</span>}
                </div>
              </div>
            )}
          </Panel>
        </div>
      )}

      {view === 'team' && (
        <div className="grid gap-4 xl:grid-cols-3">
          <Panel className="xl:col-span-2" title={tr('Ventes par serveur')}>
            {waiterRows.length === 0 ? (
              <Nothing />
            ) : (
              <ul className="space-y-4">
                {waiterRows.map(([id, w]) => {
                  const name = users.find((u) => u.id === id)?.name ?? '—';
                  return (
                    <li key={id} className="flex items-center gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-rust-100 text-sm font-semibold text-rust-700">{initials(name)}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="truncate font-medium">{name}</span>
                          <span className="font-semibold tabular-nums">{money(w.ca)}</span>
                        </div>
                        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-cream-200/70">
                          <span className="block h-full rounded-full bg-rust-500" style={{ width: `${(w.ca / bestWaiter) * 100}%` }} />
                        </div>
                        <div className="mt-1 text-xs text-ink-soft">
                          {tr('{0} ticket(s) · panier moyen {1} · pourboires {2}', [w.tickets, money(Math.round(w.ca / w.tickets)), money(w.tips)])}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
          <Panel title={tr('Présence')}>
            <dl className="space-y-3 text-sm">
              {[
                [tr('Heures travaillées'), `${hoursDecimal(r.hours)} ${tr('h')}`],
                [tr('Masse salariale estimée'), money(r.payroll)],
                [tr('Ventes par heure travaillée'), money(r.hours ? Math.round(r.ca / (r.hours / 3600000)) : 0)],
                [tr('Pourboires'), money(r.tips)],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-3 rounded-xl bg-cream-100 px-3.5 py-3">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd className="font-semibold tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-ink-soft">{tr('Détail par employé et export paie : Personnel › Rapport / paie.')}</p>
          </Panel>
        </div>
      )}

      {view === 'finance' && finance && (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <Stat label={tr('Chiffre d’affaires HT')} value={money(Math.round(caHT))} sub={tr('TVA {0}', [money(r.tva)])} />
            <Stat label={tr('Coût matière')} value={money(Math.round(r.costTotal))} sub={tr('{0} % du CA HT', [pct(r.costTotal, caHT)])} />
            <Stat label={tr('Marge brute HT')} value={money(Math.round(caHT - r.costTotal))} sub={tr('{0} % du CA HT', [pct(caHT - r.costTotal, caHT)])} tone="good" />
            <Stat label={tr('Masse salariale estimée')} value={money(r.payroll)} sub={tr('{0} % du CA', [pct(r.payroll, r.ca)])} />
          </div>
          <Panel className="mt-4" title={tr('Marges par produit')}>
            {sold.length === 0 ? (
              <Nothing />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-ink-soft">
                    <tr>
                      <th className="py-2 text-start font-medium">{tr('Produit')}</th>
                      <th className="py-2 text-end font-medium">{tr('Qté')}</th>
                      <th className="py-2 text-end font-medium">{tr('CA HT')}</th>
                      <th className="py-2 text-end font-medium">{tr('Coût matière')}</th>
                      <th className="py-2 text-end font-medium">{tr('Marge')}</th>
                      <th className="py-2 text-end font-medium">{tr('Taux')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.byProduct
                      .filter((p) => p.qty > 0)
                      .sort((a, b) => b.margin - a.margin)
                      .slice(0, 20)
                      .map((p) => (
                        <tr key={p.productId + p.name} className="border-t border-cream-200">
                          <td className="py-2.5">{lineName(p)}</td>
                          <td className="py-2.5 text-end tabular-nums">{qtyText(p.qty)}</td>
                          <td className="py-2.5 text-end tabular-nums">{money(Math.round(p.revenueHT))}</td>
                          <td className="py-2.5 text-end text-ink-soft tabular-nums">{money(Math.round(p.cost))}</td>
                          <td className="py-2.5 text-end font-semibold tabular-nums">{money(Math.round(p.margin))}</td>
                          <td className="py-2.5 text-end tabular-nums">{p.revenueHT ? `${Math.round((p.margin / p.revenueHT) * 100)} %` : '—'}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
