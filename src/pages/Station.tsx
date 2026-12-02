import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { CheckCheck, ChefHat, Clock, Coffee, Flame, Package, Printer, RotateCcw, StickyNote, TriangleExclamationPoint } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { Badge, Button, Empty } from '../components/ui';
import { reprintPrep } from '../components/printing';
import { toast } from '../store/ui';
import { duration, time } from '../lib/format';
import { can, homeFor, STATION_LABEL, type Perm } from '../lib/permissions';
import { orderLabel, userName } from '../lib/labels';
import { beep } from '../lib/sound';
import type { Order, OrderLine, Station } from '../types';
import { lineName, noteText, optionName } from '../i18n/catalog';
import { tr } from '../i18n';

interface Ticket {
  key: string;
  order: Order;
  batch: number;
  lines: OrderLine[];
  sentAt: number;
  doneAt: number;
}

const ICON: Record<Station, typeof Coffee> = { bar: Coffee, cuisine: ChefHat, chicha: Flame };
/** À préparer : tout ce qui a été envoyé et pas encore marqué prêt */
const isTodo = (l: OrderLine) => l.status === 'en_attente' || l.status === 'en_preparation' || l.status === 'prete';
const RECENT_MS = 30 * 60000;

function group(orders: Order[], station: Station, keep: (l: OrderLine) => boolean) {
  const list: Ticket[] = [];
  for (const o of orders) {
    if (o.status === 'annulee') continue;
    const batches = new Map<number, OrderLine[]>();
    for (const l of o.lines) if (l.station === station && keep(l)) batches.set(l.batch ?? 0, [...(batches.get(l.batch ?? 0) ?? []), l]);
    for (const [batch, ls] of batches)
      list.push({
        key: `${o.id}-${batch}`,
        order: o,
        batch,
        lines: ls,
        sentAt: Math.min(...ls.map((l) => l.sentAt ?? o.createdAt)),
        doneAt: Math.max(...ls.map((l) => l.servedAt ?? l.readyAt ?? 0)),
      });
  }
  return list;
}

export default function StationPage() {
  const { station } = useParams() as { station: Station };
  const user = useCurrentUser()!;
  const navigate = useNavigate();
  const orders = useApp((s) => s.orders);
  const tables = useApp((s) => s.tables);
  const users = useApp((s) => s.users);
  const stockItems = useApp((s) => s.stockItems);
  const setLinesStatus = useApp((s) => s.setLinesStatus);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  const tickets = useMemo(() => group(orders, station, isTodo).sort((a, b) => a.sentAt - b.sentAt), [orders, station]);
  const recent = useMemo(
    () =>
      group(orders, station, (l) => l.status === 'servie' && !!l.servedAt && now - l.servedAt < RECENT_MS)
        .sort((a, b) => b.doneAt - a.doneAt)
        .slice(0, 6),
    [orders, station, now],
  );

  // Signal sonore pour les nouveaux bons
  const prevCount = useRef(tickets.length);
  useEffect(() => {
    if (tickets.length > prevCount.current) beep('new');
    prevCount.current = tickets.length;
  }, [tickets.length]);

  if (!['bar', 'cuisine', 'chicha'].includes(station)) return <Navigate to={homeFor(user)} replace />;
  if (!can(user, `station:${station}` as Perm)) return <Navigate to={homeFor(user)} replace />;

  const low = stockItems.filter((i) => i.area === station && i.qty <= i.alertThreshold);
  const Icon = ICON[station];
  const done = (t: Ticket, lines = t.lines) => setLinesStatus(t.order.id, lines.map((l) => l.id), 'servie');

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-cream-200 bg-cream-50 px-6 py-4">
        <Icon size={28} className="text-rust-600" />
        <h1 className="font-display text-3xl font-semibold">{tr("Poste")} {STATION_LABEL[station]}</h1>
        <Badge className="bg-night px-3 py-1 text-sm text-white">{tickets.length} {tr("à préparer")}</Badge>
        <div className="flex-1" />
        {low.length > 0 && (
          <button onClick={() => navigate('/stock')} className="flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
            <TriangleExclamationPoint size={18} />
            {tr("Stock bas :")} {low.slice(0, 3).map((i) => `${i.name} (${i.qty} ${i.unit})`).join(', ')}
            {low.length > 3 ? '…' : ''}
          </button>
        )}
        <Button size="sm" icon={<Package size={16} />} onClick={() => navigate('/stock')}>
          {tr("Stock")}
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tickets.length === 0 && <Empty icon={<Icon size={44} />} title={tr("Aucune commande à préparer")} />}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] items-start gap-4">
          {tickets.map((t) => {
            const age = now - t.sentAt;
            const ageCls = age > 20 * 60000 ? 'text-red-600' : age > 10 * 60000 ? 'text-amber-600' : 'text-ink-soft';
            return (
              <div key={t.key} className={`overflow-hidden rounded-2xl border-2 bg-surface shadow-sm ${age > 20 * 60000 ? 'border-red-400' : 'border-cream-200'}`}>
                <div className="flex items-start justify-between border-b border-cream-100 px-4 py-3">
                  <div>
                    <div className="text-xl font-bold">{orderLabel(t.order, tables)}</div>
                    <div className="text-xs text-ink-soft">
                      #{t.order.number}
                      {t.batch > 1 ? ` · +${t.batch - 1}` : ''} · {userName(users, t.order.waiterId)} · {time(t.sentAt)}
                    </div>
                  </div>
                  <span className={`flex items-center gap-1 text-sm font-semibold ${ageCls}`}>
                    <Clock size={15} /> {duration(age)}
                  </span>
                </div>
                <div className="divide-y divide-cream-100">
                  {t.lines.map((l) => (
                    <button key={l.id} onClick={() => done(t, [l])} className="flex w-full items-start gap-3 px-4 py-2.5 text-start active:bg-emerald-50">
                      <span className="text-xl font-bold tabular-nums">{l.qty}×</span>
                      <span className="flex-1">
                        <span className="block text-[17px] font-semibold">{lineName(l)}</span>
                        {l.options.length > 0 && <span className="block text-sm text-ink-soft">{l.options.map((o) => optionName(o)).join(' · ')}</span>}
                        {l.note && (
                          <span className="mt-0.5 flex items-center gap-1 rounded-md bg-rust-50 px-2 py-0.5 text-sm font-semibold text-rust-700">
                            <StickyNote size={14} /> {noteText(l.note)}
                          </span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="flex gap-2 border-t border-cream-100 p-3">
                  <Button size="lg" icon={<Printer size={18} />} onClick={() => void reprintPrep(t.order.id, t.lines).then((r) => r === 'printer' && toast(tr("Bon renvoyé à l’imprimante du poste")))} aria-label={tr("Imprimer le bon")} />
                  <Button size="lg" className="flex-1" variant="success" icon={<CheckCheck size={20} />} onClick={() => done(t)}>
                    {tr("Prêt")}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {recent.length > 0 && (
        <div className="border-t border-cream-200 bg-cream-50 px-4 py-3">
          <div className="mb-2 text-xs font-semibold tracking-wide text-ink-soft uppercase">{tr("Prêts récemment (toucher pour rappeler)")}</div>
          <div className="flex gap-2 overflow-x-auto">
            {recent.map((t) => (
              <button
                key={t.key}
                onClick={() => setLinesStatus(t.order.id, t.lines.map((l) => l.id), 'en_attente')}
                className="flex shrink-0 items-center gap-2 rounded-xl border border-cream-300 bg-surface px-3 py-2 text-sm"
              >
                <RotateCcw size={14} className="text-ink-soft" />
                <span className="font-semibold">{orderLabel(t.order, tables)}</span>
                <span className="text-ink-soft">{t.lines.reduce((s, l) => s + l.qty, 0)} {tr("art. ·")} {time(t.doneAt)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
