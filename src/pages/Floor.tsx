import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Clock, Receipt, ShoppingBag } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { toast } from '../store/ui';
import { Badge, Button, Card, Modal, Segmented, Toggle } from '../components/ui';
import { calendarDay, duration, minutesOf, money, time } from '../lib/format';
import { can, ZONE_LABEL } from '../lib/permissions';
import { orderTotals } from '../lib/totals';
import { orderLabel, userName } from '../lib/labels';
import type { Order, Reservation, Table, Zone } from '../types';
import { tr } from '../i18n';

type TableStatus = 'libre' | 'occupee' | 'addition' | 'reservee';

const STATUS_STYLE: Record<TableStatus, { card: string; pill: string; label: string }> = {
  libre: { card: 'border-cream-300 bg-surface', pill: 'bg-emerald-100 text-emerald-800', get label() { return tr("Libre"); } },
  occupee: { card: 'border-rust-300 bg-rust-50', pill: 'bg-rust-600 text-white', get label() { return tr("Occupée"); } },
  addition: { card: 'border-sky-400 bg-sky-50', pill: 'bg-sky-600 text-white', get label() { return tr("Addition demandée"); } },
  reservee: { card: 'border-violet-300 border-dashed bg-violet-50', pill: 'bg-violet-600 text-white', get label() { return tr("Réservée"); } },
};

function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export default function Floor() {
  const user = useCurrentUser()!;
  const navigate = useNavigate();
  const { tables, orders, reservations, users, settings } = useApp();
  const createOrder = useApp((s) => s.createOrder);
  const setReservationStatus = useApp((s) => s.setReservationStatus);
  const now = useNow();
  const [zone, setZone] = useState<'all' | Zone>('all');
  const [mine, setMine] = useState(false);
  const [resaPrompt, setResaPrompt] = useState<{ table: Table; reservation: Reservation } | null>(null);
  const [chooser, setChooser] = useState<Order[] | null>(null);

  const open = useMemo(() => orders.filter((o) => o.status === 'ouverte'), [orders]);
  const today = calendarDay(now);
  const nowMin = new Date(now).getHours() * 60 + new Date(now).getMinutes();

  const upcomingResa = (tableId: string) =>
    reservations.find((r) => {
      if (r.status !== 'confirmee' || r.date !== today || r.tableId !== tableId) return false;
      const diff = minutesOf(r.time) - nowMin;
      return diff >= -30 && diff <= 90;
    });

  const tableInfo = (t: Table) => {
    // Plusieurs commandes possibles si deux appareils ont ouvert la table en même temps
    const tableOrders = open.filter((o) => o.type === 'table' && o.tableId === t.id);
    const order = tableOrders[0];
    const resa = !order ? upcomingResa(t.id) : undefined;
    const status: TableStatus = order ? (tableOrders.some((o) => o.billRequested) ? 'addition' : 'occupee') : resa ? 'reservee' : 'libre';
    return { order, tableOrders, resa, status };
  };

  const visibleTables = tables.filter((t) => zone === 'all' || t.zone === zone).filter((t) => !mine || tableInfo(t).order?.waiterId === user.id);
  const counts = tables.reduce(
    (acc, t) => {
      acc[tableInfo(t).status]++;
      return acc;
    },
    { libre: 0, occupee: 0, addition: 0, reservee: 0 } as Record<TableStatus, number>,
  );

  const takeaway = open.filter((o) => o.type === 'emporter');
  const todayResa = reservations
    .filter((r) => r.date === today && r.status === 'confirmee')
    .sort((a, b) => a.time.localeCompare(b.time));

  const openOrder = (o: Order) => {
    if (o.waiterId !== user.id && !can(user, 'orders:all')) {
      toast(tr("Table gérée par {0}. Demandez un transfert au gérant.", [userName(users, o.waiterId)]), 'error');
      return;
    }
    navigate(`/commande/${o.id}`);
  };

  const onTable = (t: Table) => {
    const info = tableInfo(t);
    if (info.tableOrders.length > 1) return setChooser(info.tableOrders);
    if (info.order) return openOrder(info.order);
    if (info.resa) return setResaPrompt({ table: t, reservation: info.resa });
    start(t);
  };

  /** Ouvre directement la commande (plus de saisie du nombre de personnes) */
  const start = (table?: Table, reservation?: Reservation) => {
    const id = createOrder({ type: table ? 'table' : 'emporter', tableId: table?.id, customerName: reservation?.name });
    if (reservation) setReservationStatus(reservation.id, 'arrivee');
    navigate(`/commande/${id}`);
  };

  const zones: Zone[] = zone === 'all' ? ['salle', 'terrasse', 'vip'] : [zone];

  return (
    <div className="flex h-full">
      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <h1 className="me-2 font-display text-3xl font-semibold">{tr("Plan de salle")}</h1>
          <Segmented
            value={zone}
            onChange={setZone}
            options={[
              { value: 'all', label: tr("Toutes") },
              { value: 'salle', label: tr("Salle") },
              { value: 'terrasse', label: tr("Terrasse") },
              { value: 'vip', label: tr("Salon VIP") },
            ]}
          />
          <Toggle checked={mine} onChange={setMine} label={tr("Mes tables")} />
          <div className="flex-1" />
          <Button variant="primary" size="lg" icon={<ShoppingBag size={20} />} onClick={() => start()}>
            {tr("À emporter")}
          </Button>
        </div>

        <div className="mb-5 flex flex-wrap gap-2">
          {(Object.keys(STATUS_STYLE) as TableStatus[]).map((s) => (
            <Badge key={s} className={`${STATUS_STYLE[s].pill} px-3 py-1 text-sm`}>
              {STATUS_STYLE[s].label} · {counts[s]}
            </Badge>
          ))}
          <Badge className="bg-surface px-3 py-1 text-sm text-ink-soft">
            {tr("Occupation")} {tables.length ? Math.round(((counts.occupee + counts.addition) / tables.length) * 100) : 0} %
          </Badge>
        </div>

        {zones.map((z) => {
          const list = visibleTables.filter((t) => t.zone === z);
          if (list.length === 0) return null;
          return (
            <section key={z} className="mb-6">
              <h2 className="mb-3 text-sm font-semibold tracking-wider text-ink-soft uppercase">{ZONE_LABEL[z]}</h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2.5">
                {list.map((t) => {
                  const { order, tableOrders, resa, status } = tableInfo(t);
                  const st = STATUS_STYLE[status];
                  const total = tableOrders.reduce((s, o) => s + orderTotals(o, settings).total, 0);
                  return (
                    <button
                      key={t.id}
                      onClick={() => onTable(t)}
                      className={`relative flex min-h-[104px] flex-col rounded-2xl border-2 p-2.5 text-start shadow-sm transition active:scale-[0.98] ${st.card} ${t.zone === 'vip' ? 'col-span-2' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <span className="font-display text-[26px] leading-none font-bold text-ink">{t.label}</span>
                        {tableOrders.length > 1 && <span className="rounded-full bg-night px-1.5 text-[11px] font-semibold text-white">×{tableOrders.length}</span>}
                      </div>
                      <span className={`mt-1.5 w-fit rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.pill}`}>{st.label}</span>
                      <div className="flex-1" />
                      {order && (
                        <div className="mt-1.5 text-[11px] text-ink-soft">
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate">{userName(users, order.waiterId)}</span>
                            <span className="flex shrink-0 items-center gap-0.5">
                              <Clock size={11} />
                              {duration(now - order.createdAt)}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-ink tabular-nums">{money(total)}</div>
                        </div>
                      )}
                      {resa && (
                        <div className="mt-1.5 truncate text-[11px] text-violet-800">
                          {resa.time} · {resa.name}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
        {visibleTables.length === 0 && <p className="py-10 text-center text-ink-soft">{tr("Aucune table à afficher.")}</p>}
      </div>

      <aside className="hidden w-80 shrink-0 flex-col gap-4 overflow-y-auto border-s border-cream-200 bg-cream-50 p-4 xl:flex">
        <Card className="p-4">
          <h3 className="mb-3 flex items-center gap-2 font-semibold">
            <ShoppingBag size={18} /> {tr("À emporter en cours")}
          </h3>
          {takeaway.length === 0 && <p className="text-sm text-ink-soft">{tr("Aucune commande à emporter.")}</p>}
          <div className="space-y-2">
            {takeaway.map((o) => (
              <button key={o.id} onClick={() => openOrder(o)} className="flex w-full items-center justify-between rounded-xl border border-cream-200 bg-surface px-3 py-2.5 text-start">
                <span>
                  <span className="block text-sm font-semibold">{orderLabel(o, tables)}</span>
                  <span className="text-xs text-ink-soft">
                    {time(o.createdAt)} · {userName(users, o.waiterId)}
                  </span>
                </span>
                <span className="text-sm font-semibold tabular-nums">{money(orderTotals(o, settings).total)}</span>
              </button>
            ))}
          </div>
        </Card>
        <Card className="p-4">
          <h3 className="mb-3 flex items-center gap-2 font-semibold">
            <CalendarClock size={18} /> {tr("Réservations du jour")}
          </h3>
          {todayResa.length === 0 && <p className="text-sm text-ink-soft">{tr("Aucune réservation à venir.")}</p>}
          <div className="space-y-2">
            {todayResa.map((r) => (
              <div key={r.id} className="rounded-xl border border-cream-200 bg-surface px-3 py-2 text-sm">
                <div className="flex justify-between font-semibold">
                  <span>
                    {r.time} · {r.name}
                  </span>
                  <span>{r.covers} {tr("pers.")}</span>
                </div>
                <div className="text-xs text-ink-soft">
                  {r.tableId ? tr("Table {0}", [tables.find((t) => t.id === r.tableId)?.label ?? '?']) : tr("Table non attribuée")}
                  {r.note ? ` · ${r.note}` : ''}
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card className="flex items-start gap-3 p-4 text-sm text-ink-soft">
          <Receipt size={18} className="mt-0.5 shrink-0" />
          {tr("Touchez une table libre pour ouvrir une commande, ou une table occupée pour la reprendre.")}
        </Card>
      </aside>

      {chooser && (
        <Modal title={tr("Plusieurs commandes sur cette table")} onClose={() => setChooser(null)} width="max-w-md">
          <p className="mb-3 text-sm text-ink-soft">{tr("Deux appareils ont ouvert cette table en même temps. Ouvrez une commande, puis utilisez « Fusionner » si besoin.")}</p>
          <div className="space-y-2">
            {chooser.map((o) => (
              <button
                key={o.id}
                onClick={() => {
                  setChooser(null);
                  openOrder(o);
                }}
                className="flex w-full items-center justify-between rounded-xl border border-cream-300 bg-surface px-4 py-3 text-start active:bg-cream-100"
              >
                <span>
                  <span className="block font-semibold">{tr("Commande #")}{o.number}</span>
                  <span className="text-xs text-ink-soft">
                    {userName(users, o.waiterId)} · {time(o.createdAt)}
                  </span>
                </span>
                <span className="font-semibold tabular-nums">{money(orderTotals(o, settings).total)}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}

      {resaPrompt && (
        <Modal
          title={tr("Table {0} réservée", [resaPrompt.table.label])}
          onClose={() => setResaPrompt(null)}
          footer={
            <>
              <Button
                onClick={() => {
                  setResaPrompt(null);
                  start(resaPrompt.table);
                }}
              >
                {tr("Autres clients")}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setResaPrompt(null);
                  start(resaPrompt.table, resaPrompt.reservation);
                }}
              >
                {tr("Installer")} {resaPrompt.reservation.name}
              </Button>
            </>
          }
        >
          <p>
            {tr("Réservation de")} <b>{resaPrompt.reservation.name}</b> {tr("à")} <b>{resaPrompt.reservation.time}</b> {tr("pour")} {resaPrompt.reservation.covers} {tr("personne(s).")}
          </p>
          {resaPrompt.reservation.note && <p className="mt-2 text-sm text-ink-soft">{tr("Note :")} {resaPrompt.reservation.note}</p>}
        </Modal>
      )}
    </div>
  );
}
