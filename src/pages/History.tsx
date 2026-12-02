import { useMemo, useState, type ReactNode } from 'react';
import {
  Ban,
  BadgePercent,
  Banknote,
  CalendarDays,
  ChefHat,
  CircleCheck,
  ClipboardList,
  Clock,
  CreditCard,
  Download,
  Gift,
  LogIn,
  Package,
  Printer,
  Receipt,
  RotateCcw,
  ScrollText,
  Search,
  Send,
  Settings2,
  ShoppingBag,
  Smartphone,
  TrendingUp,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { askApproval, askReason, toast } from '../store/ui';
import { Badge, Button, Card, Empty, Modal, PageHeader, Segmented, Stat } from '../components/ui';
import { printReceipt } from '../components/printing';
import { addDays, dateLabel, dateTime, duration, initials, money, normalize, serviceDay, time } from '../lib/format';
import { can, PAYMENT_LABEL, STATION_DOT, STATION_LABEL } from '../lib/permissions';
import { orderLabel, userName } from '../lib/labels';
import { orderPaid, orderTotals } from '../lib/totals';
import { downloadCsv, dtNum } from '../lib/csv';
import type { Invoice, LineStatus, LogEntry, Order, OrderLine, OrderStatus, PaymentMethod, Station, User } from '../types';
import { lineName, noteText, optionName } from '../i18n/catalog';
import { tr } from '../i18n';

// ---------------------------------------------------------------------------- Libellés et styles
const ORDER_STATUS: Record<OrderStatus, { label: string; cls: string }> = {
  ouverte: { get label() { return tr("En cours"); }, cls: 'bg-amber-100 text-amber-800' },
  payee: { get label() { return tr("Payée"); }, cls: 'bg-emerald-100 text-emerald-800' },
  annulee: { get label() { return tr("Annulée"); }, cls: 'bg-red-100 text-red-700' },
};

const LINE_STATUS: Record<LineStatus, { label: string; cls: string }> = {
  brouillon: { get label() { return tr("Non envoyé"); }, cls: 'bg-cream-200 text-ink-soft' },
  en_attente: { get label() { return tr("Envoyé"); }, cls: 'bg-amber-100 text-amber-800' },
  en_preparation: { get label() { return tr("En préparation"); }, cls: 'bg-amber-100 text-amber-800' },
  prete: { get label() { return tr("Prêt"); }, cls: 'bg-emerald-100 text-emerald-800' },
  servie: { get label() { return tr("Servi"); }, cls: 'bg-emerald-100 text-emerald-800' },
  annulee: { get label() { return tr("Annulé"); }, cls: 'bg-red-100 text-red-700' },
};

const METHOD_ICON: Record<PaymentMethod, LucideIcon> = { especes: Banknote, carte: CreditCard, mobile: Smartphone };

/** Champ compact (les filtres ne s'étirent pas sur toute la largeur) */
const fieldCls =
  'h-10 rounded-xl border border-cream-300 bg-surface px-3 text-sm text-ink outline-none focus:border-rust-500 focus:ring-2 focus:ring-rust-200';

type Tab = 'orders' | 'invoices' | 'log';
type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'custom';

function presetRange(p: Exclude<Preset, 'custom'>): [string, string] {
  const today = serviceDay();
  switch (p) {
    case 'today':
      return [today, today];
    case 'yesterday':
      return [addDays(today, -1), addDays(today, -1)];
    case '7d':
      return [addDays(today, -6), today];
    case '30d':
      return [addDays(today, -29), today];
    case 'month':
      return [`${today.slice(0, 8)}01`, today];
  }
}

const cancelledValue = (l: OrderLine) => (l.status === 'annulee' ? l.unitPrice * l.qty : 0);
const offeredValue = (l: OrderLine) => (l.offered && l.status !== 'annulee' ? l.unitPrice * l.qty : 0);

// ---------------------------------------------------------------------------- Petits composants
function Chip({ active, onClick, children, count }: { active: boolean; onClick: () => void; children: ReactNode; count?: number }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors ${
        active ? 'bg-rust-500 text-white shadow-sm' : 'bg-surface text-ink-soft ring-1 ring-cream-200 hover:text-ink hover:ring-cream-300'
      }`}
    >
      {children}
      {count !== undefined && <span className={`rounded-full px-1.5 text-xs tabular-nums ${active ? 'bg-white/20' : 'bg-cream-200 text-ink-soft'}`}>{count}</span>}
    </button>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative w-full sm:w-72">
      <Search size={17} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-soft" />
      <input className={`${fieldCls} w-full ps-9`} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function UserSelect({ users, value, onChange, all }: { users: User[]; value: string; onChange: (v: string) => void; all: string }) {
  return (
    <select className={`${fieldCls} w-44`} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="all">{all}</option>
      {users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}
        </option>
      ))}
    </select>
  );
}

function Person({ users, id }: { users: User[]; id?: string }) {
  const name = userName(users, id);
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-cream-200 text-[11px] font-semibold text-ink-soft">{initials(name)}</span>
      {name}
    </span>
  );
}

function MoreButton({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="border-t border-cream-100 p-3 text-center">
      <Button size="sm" onClick={onMore}>
        {tr("Afficher plus ({0} restants)", [total - shown])}
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------- Page
export default function History() {
  const { orders, invoices, logs } = useApp();
  const [tab, setTab] = useState<Tab>('orders');
  const [preset, setPreset] = useState<Preset>('today');
  const [[from, to], setRange] = useState<[string, string]>(() => presetRange('today'));
  const [detail, setDetail] = useState<string | null>(null);

  const choose = (p: Exclude<Preset, 'custom'>) => {
    setPreset(p);
    setRange(presetRange(p));
  };
  const setDay = (which: 0 | 1, day: string) => {
    if (!day) return;
    setPreset('custom');
    setRange(([a, b]) => {
      const next: [string, string] = which === 0 ? [day, b] : [a, day];
      return next[0] > next[1] ? [next[1], next[0]] : next;
    });
  };

  // Données de la période (jour de service : la nuit compte pour la veille)
  const period = useMemo(
    () => ({
      orders: orders.filter((o) => !o.mergedInto && o.day >= from && o.day <= to),
      invoices: invoices.filter((i) => i.day >= from && i.day <= to),
      logs: logs.filter((l) => {
        const d = serviceDay(l.at);
        return d >= from && d <= to;
      }),
    }),
    [orders, invoices, logs, from, to],
  );
  const multiDay = from !== to;
  const presets: { id: Exclude<Preset, 'custom'>; label: string }[] = [
    { id: 'today', label: tr("Aujourd’hui") },
    { id: 'yesterday', label: tr("Hier") },
    { id: '7d', label: tr("7 jours") },
    { id: '30d', label: tr("30 jours") },
    { id: 'month', label: tr("Ce mois") },
  ];

  return (
    <div className="p-6">
      <PageHeader title={tr("Historique")} subtitle={tr("Ventes, factures et actions de l’équipe. Rien n’est effacé : une vente s’annule toujours avec un motif.")} />

      {/* Barre de période */}
      <Card className="mb-5 flex flex-wrap items-center gap-2 p-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rust-50 text-rust-600">
          <CalendarDays size={18} />
        </span>
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <Chip key={p.id} active={preset === p.id} onClick={() => choose(p.id)}>
              {p.label}
            </Chip>
          ))}
        </div>
        <div className="ms-auto flex flex-wrap items-center gap-2 text-sm text-ink-soft">
          <span>{tr("Du")}</span>
          <input type="date" className={`${fieldCls} w-40`} value={from} max={serviceDay()} onChange={(e) => setDay(0, e.target.value)} />
          <span>{tr("au")}</span>
          <input type="date" className={`${fieldCls} w-40`} value={to} max={serviceDay()} onChange={(e) => setDay(1, e.target.value)} />
        </div>
      </Card>

      <Kpis orders={period.orders} invoices={period.invoices} />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'orders', label: <><ClipboardList size={17} /> {tr("Commandes")}</>, count: period.orders.length },
            { value: 'invoices', label: <><Receipt size={17} /> {tr("Factures")}</>, count: period.invoices.length },
            { value: 'log', label: <><ScrollText size={17} /> {tr("Journal d’activité")}</>, count: period.logs.length },
          ]}
        />
        <span className="text-sm text-ink-soft">
          {multiDay ? `${dateLabel(from, { day: 'numeric', month: 'short' })} → ${dateLabel(to, { day: 'numeric', month: 'short', year: 'numeric' })}` : dateLabel(from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </span>
      </div>

      {tab === 'orders' && <Orders list={period.orders} multiDay={multiDay} from={from} to={to} onOpen={setDetail} />}
      {tab === 'invoices' && <Invoices list={period.invoices} multiDay={multiDay} from={from} to={to} onOpen={setDetail} />}
      {tab === 'log' && <Log list={period.logs} from={from} to={to} />}
      {detail && <OrderDetail orderId={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------- Indicateurs de la période
function Kpis({ orders, invoices }: { orders: Order[]; invoices: Invoice[] }) {
  const valid = invoices.filter((i) => i.status === 'valide');
  const revenue = valid.reduce((s, i) => s + i.total, 0);
  const refunded = invoices.filter((i) => i.status === 'annulee');
  const cancelledLines = orders.flatMap((o) => o.lines.filter((l) => l.status === 'annulee'));
  const cancelledOrders = orders.filter((o) => o.status === 'annulee').length;
  const cancelAmount = cancelledLines.reduce((s, l) => s + cancelledValue(l), 0) + refunded.reduce((s, i) => s + i.total, 0);
  const discounts = valid.reduce((s, i) => s + i.discount, 0);
  const offered = orders.reduce((s, o) => s + o.lines.reduce((a, l) => a + offeredValue(l), 0), 0);
  const paid = orders.filter((o) => o.status === 'payee').length;
  const open = orders.filter((o) => o.status === 'ouverte').length;
  const cancelCount = cancelledLines.length + cancelledOrders + refunded.length;
  return (
    <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Stat
        icon={<TrendingUp size={18} />}
        label={tr("Chiffre d’affaires")}
        value={money(revenue)}
        sub={valid.length ? tr("{0} factures · panier moyen {1}", [valid.length, money(Math.round(revenue / valid.length))]) : tr("Aucune facture")}
      />
      <Stat icon={<ClipboardList size={18} />} label={tr("Commandes")} value={orders.length} sub={tr("{0} payées · {1} en cours", [paid, open])} />
      <Stat
        icon={<Ban size={18} />}
        label={tr("Annulations et remboursements")}
        value={cancelCount}
        tone={cancelCount > 0 ? 'bad' : 'default'}
        sub={cancelCount ? tr("Pour {0}", [money(cancelAmount)]) : tr("Aucune annulation")}
      />
      <Stat
        icon={<BadgePercent size={18} />}
        label={tr("Remises et offerts")}
        value={money(discounts + offered)}
        tone={discounts + offered > 0 ? 'warn' : 'default'}
        sub={tr("Remises {0} · offerts {1}", [money(discounts), money(offered)])}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------- Commandes
function Orders({ list, multiDay, from, to, onOpen }: { list: Order[]; multiDay: boolean; from: string; to: string; onOpen: (id: string) => void }) {
  const { tables, users, settings } = useApp();
  const [status, setStatus] = useState<'all' | OrderStatus>('all');
  const [waiter, setWaiter] = useState('all');
  const [table, setTable] = useState('all');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(150);

  const base = useMemo(
    () =>
      list
        .filter((o) => waiter === 'all' || o.waiterId === waiter)
        .filter((o) => table === 'all' || (table === 'emporter' ? o.type === 'emporter' : o.tableId === table))
        .filter((o) => !q || normalize(`#${o.number} ${o.customerName ?? ''} ${orderLabel(o, tables)} ${o.lines.map((l) => l.name).join(' ')}`).includes(normalize(q))),
    [list, waiter, table, q, tables],
  );
  const rows = useMemo(() => base.filter((o) => status === 'all' || o.status === status).sort((a, b) => b.createdAt - a.createdAt), [base, status]);
  const count = (s: OrderStatus) => base.filter((o) => o.status === s).length;
  const waiters = users.filter((u) => list.some((o) => o.waiterId === u.id));

  const exportCsv = () =>
    downloadCsv(`commandes-${from}_${to}.csv`, [
      ['N°', 'Jour', 'Ouverture', 'Clôture', 'Table / type', 'Client', 'Serveur', 'Articles', 'Articles annulés', 'Statut', 'Remise (DT)', 'Total TTC (DT)', 'Motif annulation'],
      ...rows.map((o) => {
        const t = orderTotals(o, settings);
        return [
          o.number, o.day, dateTime(o.createdAt), o.closedAt ? dateTime(o.closedAt) : '', orderLabel(o, tables), o.customerName ?? '', userName(users, o.waiterId),
          o.lines.filter((l) => l.status !== 'annulee').reduce((s, l) => s + l.qty, 0), o.lines.filter((l) => l.status === 'annulee').reduce((s, l) => s + l.qty, 0),
          ORDER_STATUS[o.status].label, dtNum(t.discount), dtNum(t.total), o.cancelReason ?? '',
        ];
      }),
    ]);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder={tr("N°, client, table, article…")} />
        <UserSelect users={waiters} value={waiter} onChange={setWaiter} all={tr("Tous les serveurs")} />
        <select className={`${fieldCls} w-48`} value={table} onChange={(e) => setTable(e.target.value)}>
          <option value="all">{tr("Toutes les tables")}</option>
          <option value="emporter">{tr("À emporter")}</option>
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {tr("Table {0}", [t.label])}
            </option>
          ))}
        </select>
        <div className="ms-auto">
          <Button icon={<Download size={18} />} disabled={rows.length === 0} onClick={exportCsv}>
            {tr("Export Excel")}
          </Button>
        </div>
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        <Chip active={status === 'all'} onClick={() => setStatus('all')} count={base.length}>
          {tr("Toutes")}
        </Chip>
        <Chip active={status === 'ouverte'} onClick={() => setStatus('ouverte')} count={count('ouverte')}>
          {tr("En cours")}
        </Chip>
        <Chip active={status === 'payee'} onClick={() => setStatus('payee')} count={count('payee')}>
          {tr("Payées")}
        </Chip>
        <Chip active={status === 'annulee'} onClick={() => setStatus('annulee')} count={count('annulee')}>
          {tr("Annulées")}
        </Chip>
      </div>

      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <Empty icon={<ClipboardList size={40} />} title={tr("Aucune commande")}>
            {tr("Changez la période ou les filtres.")}
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-cream-200 text-start text-xs font-medium tracking-wide text-ink-soft uppercase">
                <tr>
                  <th className="px-4 py-3 text-start">{tr("N°")}</th>
                  <th className="px-4 py-3 text-start">{multiDay ? tr("Date") : tr("Heure")}</th>
                  <th className="px-4 py-3 text-start">{tr("Table / type")}</th>
                  <th className="px-4 py-3 text-start">{tr("Serveur")}</th>
                  <th className="px-4 py-3 text-start">{tr("Articles")}</th>
                  <th className="px-4 py-3 text-start">{tr("Statut")}</th>
                  <th className="px-4 py-3 text-end">{tr("Total")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((o) => {
                  const live = o.lines.filter((l) => l.status !== 'annulee');
                  const cancelled = o.lines.some((l) => l.status === 'annulee');
                  const discounted = !!o.discount || o.lines.some((l) => !!l.discount);
                  const offered = o.lines.some((l) => l.offered && l.status !== 'annulee');
                  return (
                    <tr key={o.id} className="cursor-pointer border-t border-cream-100 transition-colors hover:bg-cream-100/60" onClick={() => onOpen(o.id)}>
                      <td className="px-4 py-3 font-semibold tabular-nums">#{o.number}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-ink-soft tabular-nums">{multiDay ? dateTime(o.createdAt) : time(o.createdAt)}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-2 font-medium">
                          {o.type === 'emporter' ? <ShoppingBag size={16} className="text-ink-soft" /> : <Users size={16} className="text-ink-soft" />}
                          {orderLabel(o, tables)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <Person users={users} id={o.waiterId} />
                      </td>
                      <td className="max-w-72 px-4 py-3">
                        <div className="truncate text-ink-soft">{live.map((l) => `${l.qty}× ${lineName(l)}`).join(', ') || '—'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <Badge className={ORDER_STATUS[o.status].cls}>{ORDER_STATUS[o.status].label}</Badge>
                          {cancelled && o.status !== 'annulee' && (
                            <span title={tr("Article(s) annulé(s)")} className="text-red-600">
                              <Ban size={15} />
                            </span>
                          )}
                          {discounted && (
                            <span title={tr("Remise")} className="text-emerald-600">
                              <BadgePercent size={15} />
                            </span>
                          )}
                          {offered && (
                            <span title={tr("Offert")} className="text-violet-600">
                              <Gift size={15} />
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={`px-4 py-3 text-end font-semibold tabular-nums ${o.status === 'annulee' ? 'text-ink-soft line-through' : ''}`}>{money(orderTotals(o, settings).total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <MoreButton shown={limit} total={rows.length} onMore={() => setLimit((n) => n + 300)} />
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------- Fiche d'une commande
interface TimelineEvent {
  at: number;
  icon: LucideIcon;
  tone: string;
  title: string;
  detail?: string;
  who?: string;
}

const tones = {
  neutral: 'bg-cream-200 text-ink-soft',
  info: 'bg-sky-100 text-sky-800',
  good: 'bg-emerald-100 text-emerald-800',
  warn: 'bg-amber-100 text-amber-800',
  bad: 'bg-red-100 text-red-700',
};

function timelineOf(order: Order, invoices: Invoice[], logs: LogEntry[], users: User[]): TimelineEvent[] {
  const ev: TimelineEvent[] = [
    {
      at: order.createdAt,
      icon: ClipboardList,
      tone: tones.neutral,
      title: tr("Commande ouverte"),
      detail: order.covers ? tr("{0} couvert(s)", [order.covers]) : undefined,
      who: userName(users, order.waiterId),
    },
  ];
  // Envois en préparation (les passages « prêt » viennent du journal des postes)
  const batches = new Map<number, OrderLine[]>();
  for (const l of order.lines) if (l.batch && l.sentAt) batches.set(l.batch, [...(batches.get(l.batch) ?? []), l]);
  for (const [batch, lines] of [...batches].sort((a, b) => a[0] - b[0])) {
    const stations = [...new Set(lines.map((l) => l.station))];
    ev.push({
      at: Math.min(...lines.map((l) => l.sentAt!)),
      icon: Send,
      tone: tones.info,
      title: batch > 1 ? tr("Envoi n°{0} en préparation", [batch]) : tr("Envoyée en préparation"),
      detail: stations.map((st) => `${STATION_LABEL[st]} : ${lines.filter((l) => l.station === st).map((l) => `${l.qty}× ${lineName(l)}`).join(', ')}`).join(' · '),
      who: userName(users, lines[0].addedBy),
    });
  }
  // Actions du journal sur cette commande (annulations, remises, transferts, addition…)
  const end = (order.closedAt ?? Date.now()) + 10 * 60_000;
  const mention = new RegExp(`#${order.number}(?!\\d)`);
  for (const l of logs) {
    if (l.at < order.createdAt - 60_000 || l.at > end || !mention.test(l.details)) continue;
    // Déjà affichés à partir de la commande et des factures
    if (l.action === 'Commande créée' || l.action === 'Commande envoyée' || l.action === 'Encaissement') continue;
    const bad = /annul|rembours/i.test(l.action);
    const warn = /remise|offert|validation/i.test(l.action);
    const ready = l.action.startsWith('Statut');
    ev.push({
      at: l.at,
      icon: bad ? Ban : warn ? BadgePercent : ready ? ChefHat : ScrollText,
      tone: bad ? tones.bad : warn ? tones.warn : ready ? tones.good : tones.neutral,
      title: l.action,
      detail: ready ? l.details.replace(/^#\d+ – [^–]+ – /, '') : l.details,
      who: userName(users, l.userId),
    });
  }
  for (const inv of invoices) {
    ev.push({
      at: inv.at,
      icon: Wallet,
      tone: tones.good,
      title: tr("Encaissement · facture {0}", [inv.number]),
      detail: `${money(inv.total)} · ${inv.tenders.map((t) => PAYMENT_LABEL[t.method]).join(' + ') || tr("Offert")}${inv.partLabel ? ` · ${inv.partLabel}` : ''}`,
      who: userName(users, inv.cashierId),
    });
  }
  if (order.closedAt && order.status === 'payee') ev.push({ at: order.closedAt, icon: CircleCheck, tone: tones.good, title: tr("Commande soldée") });
  return ev.sort((a, b) => a.at - b.at);
}

function OrderDetail({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { orders, tables, users, invoices, settings, logs } = useApp();
  const order = orders.find((o) => o.id === orderId);
  const invs = useMemo(() => invoices.filter((i) => i.orderId === orderId).sort((a, b) => a.at - b.at), [invoices, orderId]);
  const events = useMemo(() => (order ? timelineOf(order, invs, logs, users) : []), [order, invs, logs, users]);
  if (!order) return null;
  const totals = orderTotals(order, settings);
  const paid = orderPaid(order, invoices);
  const live = order.lines.filter((l) => l.status !== 'annulee');
  const stations = (['bar', 'cuisine', 'chicha'] as Station[]).filter((st) => order.lines.some((l) => l.station === st));

  return (
    <Modal title={tr("Commande #{0} · {1}", [order.number, orderLabel(order, tables)])} onClose={onClose} width="max-w-5xl" bodyClass="p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-cream-200 px-5 py-3 text-sm">
        <Badge className={ORDER_STATUS[order.status].cls}>{ORDER_STATUS[order.status].label}</Badge>
        <span className="text-ink-soft">{dateTime(order.createdAt)}</span>
        <span className="text-ink-soft">·</span>
        <Person users={users} id={order.waiterId} />
        {order.customerName && <Badge>{order.customerName}</Badge>}
        {order.cancelReason && (
          <Badge className="bg-red-100 text-red-700">
            {tr("Motif :")} {order.cancelReason} · {userName(users, order.cancelledBy)}
          </Badge>
        )}
      </div>

      <div className="grid gap-3 border-b border-cream-200 px-5 py-4 sm:grid-cols-4">
        {[
          { label: tr("Total"), value: money(totals.total) },
          { label: tr("Encaissé"), value: money(paid) },
          { label: tr("Articles"), value: live.reduce((s, l) => s + l.qty, 0) },
          { label: tr("Durée"), value: duration((order.closedAt ?? Date.now()) - order.createdAt) },
        ].map((k) => (
          <div key={k.label} className="rounded-xl bg-surface px-4 py-3 ring-1 ring-cream-200">
            <div className="text-xs font-medium text-ink-soft">{k.label}</div>
            <div className="mt-0.5 text-lg font-semibold tabular-nums">{k.value}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-0 lg:grid-cols-[1fr_22rem]">
        {/* Articles */}
        <div className="px-5 py-4">
          <h3 className="mb-2 flex items-center gap-2 font-semibold">
            <Package size={17} /> {tr("Articles")}
            <span className="ms-auto flex gap-3 text-xs font-normal text-ink-soft">
              {stations.map((st) => (
                <span key={st} className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${STATION_DOT[st]}`} />
                  {STATION_LABEL[st]}
                </span>
              ))}
            </span>
          </h3>
          <ul className="divide-y divide-cream-100">
            {order.lines.map((l) => (
              <li key={l.id} className="flex items-start gap-3 py-2.5 text-sm">
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${STATION_DOT[l.station]}`} />
                <span className="w-8 shrink-0 font-semibold tabular-nums">{l.qty}×</span>
                <div className={`min-w-0 flex-1 ${l.status === 'annulee' ? 'text-ink-soft line-through' : ''}`}>
                  <div className="font-medium">{lineName(l)}</div>
                  {l.options.length > 0 && <div className="text-xs text-ink-soft">{l.options.map((o) => optionName(o)).join(' · ')}</div>}
                  {l.note && <div className="text-xs text-rust-700">» {noteText(l.note)}</div>}
                  {l.cancelReason && (
                    <div className="text-xs text-red-700 no-underline">
                      {tr("Annulé : {0} · validé par {1}", [l.cancelReason, userName(users, l.cancelledBy)])}
                    </div>
                  )}
                  {l.offered && l.status !== 'annulee' && <div className="text-xs text-violet-700">{tr("Offert par {0}", [userName(users, l.offeredBy)])}</div>}
                </div>
                <Badge className={LINE_STATUS[l.status].cls}>{LINE_STATUS[l.status].label}</Badge>
                <span className="w-24 shrink-0 text-end tabular-nums">{l.offered ? tr("Offert") : money(l.unitPrice * l.qty)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-1 border-t border-cream-200 pt-3 text-sm">
            {totals.discount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>
                  {tr("Remise")}
                  {order.discount ? ` · ${order.discount.reason} · ${tr("validée par {0}", [userName(users, order.discount.approvedBy)])}` : ''}
                </span>
                <span className="tabular-nums">−{money(totals.discount)}</span>
              </div>
            )}
            {totals.service > 0 && (
              <div className="flex justify-between text-ink-soft">
                <span>{tr("Service")}</span>
                <span className="tabular-nums">{money(totals.service)}</span>
              </div>
            )}
            <div className="flex justify-between text-base font-semibold">
              <span>{tr("Total TTC")}</span>
              <span className="tabular-nums">{money(totals.total)}</span>
            </div>
            {order.status === 'ouverte' && paid < totals.total && (
              <div className="flex justify-between font-medium text-amber-700">
                <span>{tr("Reste à payer")}</span>
                <span className="tabular-nums">{money(totals.total - paid)}</span>
              </div>
            )}
          </div>
        </div>

        {/* Chronologie */}
        <div className="border-t border-cream-200 bg-cream-100/40 px-5 py-4 lg:border-t-0 lg:border-s">
          <h3 className="mb-3 flex items-center gap-2 font-semibold">
            <Clock size={17} /> {tr("Chronologie")}
          </h3>
          <ol className="relative space-y-4 before:absolute before:start-[15px] before:top-2 before:bottom-2 before:w-px before:bg-cream-300">
            {events.map((e, i) => (
              <li key={i} className="relative flex gap-3">
                <span className={`z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-4 ring-cream-50 ${e.tone}`}>
                  <e.icon size={15} />
                </span>
                <div className="min-w-0 pt-0.5 text-sm">
                  <div className="font-medium">
                    {e.title} <span className="ms-1 text-xs font-normal text-ink-soft tabular-nums">{time(e.at)}</span>
                  </div>
                  {e.detail && <div className="text-xs break-words text-ink-soft">{e.detail}</div>}
                  {e.who && <div className="text-xs text-ink-soft">{tr("par {0}", [e.who])}</div>}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="border-t border-cream-200 px-5 py-4">
        <h3 className="mb-1 flex items-center gap-2 font-semibold">
          <Receipt size={17} /> {tr("Factures")}
        </h3>
        {invs.length === 0 && <p className="py-2 text-sm text-ink-soft">{tr("Aucune facture.")}</p>}
        {invs.map((i) => (
          <InvoiceRow key={i.id} inv={i} />
        ))}
      </div>
    </Modal>
  );
}

function TenderBadges({ inv }: { inv: Invoice }) {
  if (inv.tenders.length === 0) return <Badge className="bg-violet-100 text-violet-800">{tr("Offert")}</Badge>;
  return (
    <span className="flex flex-wrap gap-1">
      {inv.tenders.map((t, i) => {
        const Icon = METHOD_ICON[t.method];
        return (
          <Badge key={i}>
            <span className="inline-flex items-center gap-1">
              <Icon size={13} /> {PAYMENT_LABEL[t.method]}
              {inv.tenders.length > 1 && <span className="tabular-nums"> {money(t.amount)}</span>}
            </span>
          </Badge>
        );
      })}
    </span>
  );
}

function useRefund(inv: Invoice) {
  const cancel = useApp((s) => s.cancelInvoice);
  return async () => {
    const reason = await askReason({ title: tr("Annuler / rembourser la facture {0}", [inv.number]), options: [tr("Erreur d’encaissement"), tr("Client mécontent"), tr("Double paiement"), tr("Erreur de mode de paiement")] });
    if (!reason) return;
    const approver = await askApproval(tr("Remboursement de {0}", [money(inv.total)]));
    if (!approver) return;
    const r = cancel(inv.id, reason, approver.id);
    if (!r.ok) return toast(tr(r.error), 'error');
    toast(tr("Facture annulée et remboursement enregistré"));
  };
}

function InvoiceActions({ inv }: { inv: Invoice }) {
  const user = useCurrentUser()!;
  const refund = useRefund(inv);
  return (
    <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
      <Button size="sm" icon={<Printer size={16} />} onClick={() => printReceipt(inv.id)}>
        {inv.printCount > 0 ? tr("Duplicata") : tr("Imprimer")}
      </Button>
      {inv.status === 'valide' && (can(user, 'approve') || can(user, 'cash')) && (
        <Button size="sm" variant="danger" icon={<RotateCcw size={16} />} onClick={refund}>
          {tr("Rembourser")}
        </Button>
      )}
    </div>
  );
}

function InvoiceRow({ inv }: { inv: Invoice }) {
  const users = useApp((s) => s.users);
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-cream-100 py-2.5 text-sm first:border-t-0">
      <span className="font-semibold">{inv.number}</span>
      <span className="text-ink-soft tabular-nums">{dateTime(inv.at)}</span>
      <TenderBadges inv={inv} />
      {inv.partLabel && <Badge>{inv.partLabel}</Badge>}
      {inv.status === 'annulee' && (
        <Badge className="bg-red-100 text-red-700">
          {tr("Remboursée")} · {inv.cancelReason} · {userName(users, inv.cancelledBy)}
        </Badge>
      )}
      <span className={`ms-auto font-semibold tabular-nums ${inv.status === 'annulee' ? 'text-ink-soft line-through' : ''}`}>{money(inv.total)}</span>
      <InvoiceActions inv={inv} />
    </div>
  );
}

// ---------------------------------------------------------------------------- Factures
function Invoices({ list, multiDay, from, to, onOpen }: { list: Invoice[]; multiDay: boolean; from: string; to: string; onOpen: (orderId: string) => void }) {
  const { users } = useApp();
  const [method, setMethod] = useState<'all' | PaymentMethod | 'offert'>('all');
  const [status, setStatus] = useState<'all' | 'valide' | 'annulee'>('all');
  const [cashier, setCashier] = useState('all');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(150);

  const base = useMemo(
    () =>
      list
        .filter((i) => cashier === 'all' || i.cashierId === cashier)
        .filter((i) => !q || normalize(`${i.number} #${i.orderNumber} ${i.tableLabel}`).includes(normalize(q)))
        .filter((i) => method === 'all' || (method === 'offert' ? i.tenders.length === 0 : i.tenders.some((t) => t.method === method))),
    [list, cashier, q, method],
  );
  const rows = useMemo(() => base.filter((i) => status === 'all' || i.status === status).sort((a, b) => b.at - a.at), [base, status]);
  const valid = base.filter((i) => i.status === 'valide');
  const byMethod = (m: PaymentMethod) => valid.reduce((s, i) => s + i.tenders.filter((t) => t.method === m).reduce((a, t) => a + t.amount, 0), 0);
  const cashiers = users.filter((u) => list.some((i) => i.cashierId === u.id));

  const exportCsv = () =>
    downloadCsv(`factures-${from}_${to}.csv`, [
      ['N°', 'Date', 'Commande', 'Table', 'Serveur', 'Caissier', 'Total TTC (DT)', 'TVA (DT)', 'Remise (DT)', 'Pourboire (DT)', 'Paiement', 'Statut', 'Motif annulation'],
      ...rows.map((i) => [
        i.number, dateTime(i.at), i.orderNumber, i.tableLabel, userName(users, i.waiterId), userName(users, i.cashierId), dtNum(i.total), dtNum(i.tva), dtNum(i.discount), dtNum(i.tip),
        i.tenders.map((t) => `${PAYMENT_LABEL[t.method]} ${dtNum(t.amount)}`).join(' + '), i.status, i.cancelReason ?? '',
      ]),
    ]);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder={tr("N° de facture, commande, table…")} />
        <UserSelect users={cashiers} value={cashier} onChange={setCashier} all={tr("Tous les caissiers")} />
        <div className="ms-auto">
          <Button icon={<Download size={18} />} disabled={rows.length === 0} onClick={exportCsv}>
            {tr("Export Excel")}
          </Button>
        </div>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <Chip active={method === 'all'} onClick={() => setMethod('all')}>
          {tr("Tous paiements")}
        </Chip>
        {(['especes', 'carte', 'mobile'] as PaymentMethod[]).map((m) => {
          const Icon = METHOD_ICON[m];
          return (
            <Chip key={m} active={method === m} onClick={() => setMethod(m)}>
              <Icon size={15} /> {PAYMENT_LABEL[m]}
            </Chip>
          );
        })}
        <Chip active={method === 'offert'} onClick={() => setMethod('offert')}>
          <Gift size={15} /> {tr("Offert")}
        </Chip>
        <span className="mx-1 h-6 w-px bg-cream-300" />
        <Chip active={status === 'all'} onClick={() => setStatus('all')} count={base.length}>
          {tr("Toutes")}
        </Chip>
        <Chip active={status === 'valide'} onClick={() => setStatus('valide')} count={valid.length}>
          {tr("Valides")}
        </Chip>
        <Chip active={status === 'annulee'} onClick={() => setStatus('annulee')} count={base.length - valid.length}>
          {tr("Remboursées")}
        </Chip>
      </div>

      {/* Répartition des encaissements */}
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {[
          { icon: Wallet, label: tr("Total encaissé"), value: valid.reduce((s, i) => s + i.total, 0), strong: true },
          { icon: Banknote, label: PAYMENT_LABEL.especes, value: byMethod('especes') },
          { icon: CreditCard, label: PAYMENT_LABEL.carte, value: byMethod('carte') },
          { icon: Smartphone, label: PAYMENT_LABEL.mobile, value: byMethod('mobile') },
        ].map((k) => (
          <div key={k.label} className={`flex items-center gap-3 rounded-2xl px-4 py-3 ring-1 ${k.strong ? 'bg-rust-50 ring-rust-100' : 'bg-surface ring-cream-200'}`}>
            <k.icon size={20} className={k.strong ? 'text-rust-600' : 'text-ink-soft'} />
            <div>
              <div className="text-xs text-ink-soft">{k.label}</div>
              <div className="font-semibold tabular-nums">{money(k.value)}</div>
            </div>
          </div>
        ))}
      </div>

      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <Empty icon={<Receipt size={40} />} title={tr("Aucune facture")}>
            {tr("Changez la période ou les filtres.")}
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-cream-200 text-xs font-medium tracking-wide text-ink-soft uppercase">
                <tr>
                  <th className="px-4 py-3 text-start">{tr("Facture")}</th>
                  <th className="px-4 py-3 text-start">{multiDay ? tr("Date") : tr("Heure")}</th>
                  <th className="px-4 py-3 text-start">{tr("Table")}</th>
                  <th className="px-4 py-3 text-start">{tr("Caissier")}</th>
                  <th className="px-4 py-3 text-start">{tr("Paiement")}</th>
                  <th className="px-4 py-3 text-end">{tr("Total")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((i) => (
                  <tr key={i.id} className="cursor-pointer border-t border-cream-100 transition-colors hover:bg-cream-100/60" onClick={() => onOpen(i.orderId)}>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{i.number}</div>
                      <div className="text-xs text-ink-soft">{tr("Commande #{0}", [i.orderNumber])}</div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-ink-soft tabular-nums">{multiDay ? dateTime(i.at) : time(i.at)}</td>
                    <td className="px-4 py-3">
                      {i.tableLabel}
                      {i.partLabel && <div className="text-xs text-ink-soft">{i.partLabel}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <Person users={users} id={i.cashierId} />
                    </td>
                    <td className="px-4 py-3">
                      <TenderBadges inv={i} />
                      {i.status === 'annulee' && <div className="mt-1 text-xs text-red-700">{tr("Remboursée : {0}", [i.cancelReason ?? ''])}</div>}
                    </td>
                    <td className={`px-4 py-3 text-end font-semibold tabular-nums ${i.status === 'annulee' ? 'text-ink-soft line-through' : ''}`}>{money(i.total)}</td>
                    <td className="px-4 py-3">
                      <InvoiceActions inv={i} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <MoreButton shown={limit} total={rows.length} onMore={() => setLimit((n) => n + 300)} />
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------- Journal d'activité
type LogKind = 'ventes' | 'annulations' | 'caisse' | 'equipe' | 'catalogue' | 'reglages';

const LOG_KINDS: Record<LogKind, { label: () => string; icon: LucideIcon; tone: string }> = {
  ventes: { label: () => tr("Ventes"), icon: ClipboardList, tone: tones.info },
  annulations: { label: () => tr("Annulations et remises"), icon: Ban, tone: tones.bad },
  caisse: { label: () => tr("Caisse"), icon: Wallet, tone: tones.good },
  equipe: { label: () => tr("Connexions et pointage"), icon: LogIn, tone: tones.neutral },
  catalogue: { label: () => tr("Catalogue et stock"), icon: Package, tone: tones.warn },
  reglages: { label: () => tr("Réglages et sécurité"), icon: Settings2, tone: tones.neutral },
};

function logKind(action: string): LogKind {
  if (/annul|rembours|remise|offert|validation/i.test(action)) return 'annulations';
  if (/produit|prix|catégorie|option|stock|inventaire|fournisseur|réception|recette/i.test(action)) return 'catalogue';
  if (/caisse|clôture|réimpression|facture|encaisse|dépense|sortie|fond|rapport/i.test(action)) return 'caisse';
  if (/connexion|déconnexion|pointage|congé|shift/i.test(action)) return 'equipe';
  if (/commande|addition|transfert|fusion|serveur|article|table|réservation/i.test(action)) return 'ventes';
  return 'reglages';
}

function Log({ list, from, to }: { list: LogEntry[]; from: string; to: string }) {
  const { users } = useApp();
  const [kind, setKind] = useState<'all' | LogKind>('all');
  const [who, setWho] = useState('all');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(200);

  const base = useMemo(
    () =>
      list
        .map((l) => ({ ...l, kind: logKind(l.action) }))
        .filter((l) => who === 'all' || l.userId === who)
        .filter((l) => !q || normalize(`${l.action} ${l.details}`).includes(normalize(q))),
    [list, who, q],
  );
  const rows = useMemo(() => base.filter((l) => kind === 'all' || l.kind === kind).sort((a, b) => b.at - a.at), [base, kind]);
  const shown = rows.slice(0, limit);
  const days = useMemo(() => {
    const groups: { day: string; items: typeof shown }[] = [];
    for (const l of shown) {
      const day = serviceDay(l.at);
      const g = groups.at(-1);
      if (g && g.day === day) g.items.push(l);
      else groups.push({ day, items: [l] });
    }
    return groups;
  }, [shown]);
  const actors = users.filter((u) => list.some((l) => l.userId === u.id));

  const exportCsv = () =>
    downloadCsv(`journal-${from}_${to}.csv`, [['Date', 'Utilisateur', 'Catégorie', 'Action', 'Détail'], ...rows.map((l) => [dateTime(l.at), userName(users, l.userId), LOG_KINDS[l.kind].label(), l.action, l.details])]);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder={tr("Annulation, remise, table, produit…")} />
        <UserSelect users={actors} value={who} onChange={setWho} all={tr("Toute l’équipe")} />
        <div className="ms-auto">
          <Button icon={<Download size={18} />} disabled={rows.length === 0} onClick={exportCsv}>
            {tr("Export Excel")}
          </Button>
        </div>
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        <Chip active={kind === 'all'} onClick={() => setKind('all')} count={base.length}>
          {tr("Tout")}
        </Chip>
        {(Object.keys(LOG_KINDS) as LogKind[]).map((k) => {
          const n = base.filter((l) => l.kind === k).length;
          if (n === 0 && kind !== k) return null;
          const Icon = LOG_KINDS[k].icon;
          return (
            <Chip key={k} active={kind === k} onClick={() => setKind(k)} count={n}>
              <Icon size={15} /> {LOG_KINDS[k].label()}
            </Chip>
          );
        })}
      </div>

      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <Empty icon={<ScrollText size={40} />} title={tr("Aucun évènement")}>
            {tr("Changez la période ou les filtres.")}
          </Empty>
        ) : (
          days.map((g) => (
            <section key={g.day}>
              <div className="sticky top-0 z-10 flex items-center justify-between border-b border-cream-200 bg-cream-100/95 px-4 py-2 text-xs font-semibold tracking-wide text-ink-soft uppercase backdrop-blur">
                <span>{dateLabel(g.day, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
                <span className="font-normal normal-case">{tr("{0} évènement(s)", [g.items.length])}</span>
              </div>
              <ul>
                {g.items.map((l) => {
                  const k = LOG_KINDS[l.kind];
                  return (
                    <li key={l.id} className="flex items-start gap-3 border-b border-cream-100 px-4 py-2.5 text-sm last:border-b-0">
                      <span className="w-12 shrink-0 pt-1 text-xs text-ink-soft tabular-nums">{time(l.at)}</span>
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${k.tone}`}>
                        <k.icon size={14} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">{l.action}</div>
                        {l.details && <div className="break-words text-ink-soft">{l.details}</div>}
                      </div>
                      <span className="hidden shrink-0 sm:block">
                        <Person users={users} id={l.userId} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
        <MoreButton shown={limit} total={rows.length} onMore={() => setLimit((n) => n + 400)} />
      </Card>
    </>
  );
}
