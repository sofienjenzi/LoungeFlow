import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, ChevronLeft, ChevronRight, Phone, Plus } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { toast } from '../store/ui';
import { Badge, Button, Card, Empty, Field, Modal, PageHeader, Qty, inputCls } from '../components/ui';
import { addDays, calendarDay, dateLabel } from '../lib/format';
import { ZONE_LABEL } from '../lib/permissions';
import { uid } from '../lib/id';
import type { Reservation } from '../types';
import { tr } from '../i18n';

const STATUS: Record<Reservation['status'], { label: string; cls: string }> = {
  confirmee: { get label() { return tr("Confirmée"); }, cls: 'bg-violet-100 text-violet-800' },
  arrivee: { get label() { return tr("Arrivée"); }, cls: 'bg-emerald-100 text-emerald-800' },
  annulee: { get label() { return tr("Annulée"); }, cls: 'bg-red-100 text-red-700' },
  'no-show': { get label() { return tr("Non venue"); }, cls: 'bg-stone-200 text-stone-700' },
};

export default function Reservations() {
  const user = useCurrentUser()!;
  const navigate = useNavigate();
  const { reservations, tables, orders } = useApp();
  const setStatus = useApp((s) => s.setReservationStatus);
  const createOrder = useApp((s) => s.createOrder);
  const [day, setDay] = useState(calendarDay());
  const [edit, setEdit] = useState<Reservation | null>(null);

  const list = reservations.filter((r) => r.date === day).sort((a, b) => a.time.localeCompare(b.time));
  const covers = list.filter((r) => r.status !== 'annulee').reduce((s, r) => s + r.covers, 0);

  const blank = (): Reservation => ({
    id: uid('r'), name: '', phone: '', date: day, time: '20:00', covers: 2, status: 'confirmee', createdBy: user.id, createdAt: Date.now(),
  });

  const arrive = (r: Reservation) => {
    const busy = r.tableId && orders.some((o) => o.status === 'ouverte' && o.tableId === r.tableId);
    if (r.tableId && !busy) {
      const id = createOrder({ type: 'table', tableId: r.tableId, covers: r.covers, customerName: r.name });
      setStatus(r.id, 'arrivee');
      navigate(`/commande/${id}`);
    } else {
      setStatus(r.id, 'arrivee');
      toast(busy ? tr("Table occupée : installez les clients depuis le plan de salle.") : tr("Arrivée enregistrée. Choisissez une table sur le plan de salle."), 'info');
    }
  };

  return (
    <div className="p-6">
      <PageHeader
        title={tr("Réservations")}
        subtitle={tr("{0} à venir · {1} couvert(s) prévus", [list.filter((r) => r.status === 'confirmee').length, covers])}
        actions={
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEdit(blank())}>
            {tr("Nouvelle réservation")}
          </Button>
        }
      />
      <div className="mb-4 flex items-center gap-2">
        <Button icon={<ChevronLeft size={18} className="rtl:rotate-180" />} onClick={() => setDay(addDays(day, -1))} />
        <input type="date" className={`${inputCls} w-auto`} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
        <Button icon={<ChevronRight size={18} className="rtl:rotate-180" />} onClick={() => setDay(addDays(day, 1))} />
        <Button onClick={() => setDay(calendarDay())}>{tr("Aujourd’hui")}</Button>
        <span className="ms-2 font-medium capitalize text-ink-soft">{dateLabel(day, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>
      <Card>
        {list.length === 0 && <Empty icon={<CalendarClock size={40} />} title={tr("Aucune réservation ce jour")} />}
        {list.map((r) => {
          const t = tables.find((x) => x.id === r.tableId);
          return (
            <div key={r.id} className="flex flex-wrap items-center gap-4 border-b border-cream-100 px-5 py-3 last:border-0">
              <div className="w-16 text-xl font-semibold tabular-nums">{r.time}</div>
              <div className="min-w-48 flex-1">
                <div className="font-semibold">{r.name}</div>
                <div className="flex items-center gap-3 text-sm text-ink-soft">
                  {r.phone && (
                    <span className="flex items-center gap-1">
                      <Phone size={13} /> {r.phone}
                    </span>
                  )}
                  <span>{r.covers} {tr("pers.")}</span>
                  <span>{t ? tr("Table {0} ({1})", [t.label, ZONE_LABEL[t.zone]]) : tr("Sans table")}</span>
                </div>
                {r.note && <div className="text-sm text-rust-700 italic">{r.note}</div>}
              </div>
              <Badge className={STATUS[r.status].cls}>{STATUS[r.status].label}</Badge>
              <div className="flex gap-2">
                {r.status === 'confirmee' && (
                  <>
                    <Button size="sm" variant="success" onClick={() => arrive(r)}>
                      {tr("Arrivée")}
                    </Button>
                    <Button size="sm" onClick={() => setEdit(r)}>
                      {tr("Modifier")}
                    </Button>
                    <Button size="sm" onClick={() => setStatus(r.id, 'no-show')}>
                      {tr("Non venue")}
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => setStatus(r.id, 'annulee')}>
                      {tr("Annuler")}
                    </Button>
                  </>
                )}
                {r.status !== 'confirmee' && (
                  <Button size="sm" variant="ghost" onClick={() => setStatus(r.id, 'confirmee')}>
                    {tr("Rétablir")}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </Card>
      {edit && <ReservationForm value={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function ReservationForm({ value, onClose }: { value: Reservation; onClose: () => void }) {
  const tables = useApp((s) => s.tables);
  const reservations = useApp((s) => s.reservations);
  const upsert = useApp((s) => s.upsertReservation);
  const [r, setR] = useState(value);
  const conflict = r.tableId
    ? reservations.find((x) => x.id !== r.id && x.status === 'confirmee' && x.date === r.date && x.tableId === r.tableId && Math.abs(toMin(x.time) - toMin(r.time)) < 120)
    : undefined;
  return (
    <Modal
      title={reservations.some((x) => x.id === r.id) ? tr("Modifier la réservation") : tr("Nouvelle réservation")}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          disabled={!r.name.trim()}
          onClick={() => {
            upsert({ ...r, name: r.name.trim() });
            toast(tr("Réservation enregistrée"));
            onClose();
          }}
        >
          {tr("Enregistrer")}
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label={tr("Nom du client")} className="col-span-2">
          <input className={inputCls} autoFocus value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} />
        </Field>
        <Field label={tr("Téléphone")}>
          <input className={inputCls} inputMode="tel" value={r.phone ?? ''} onChange={(e) => setR({ ...r, phone: e.target.value })} />
        </Field>
        <Field label={tr("Couverts")}>
          <Qty value={r.covers} min={1} onChange={(v) => setR({ ...r, covers: v })} />
        </Field>
        <Field label={tr("Date")}>
          <input type="date" className={inputCls} value={r.date} onChange={(e) => setR({ ...r, date: e.target.value })} />
        </Field>
        <Field label={tr("Heure")}>
          <input type="time" className={inputCls} value={r.time} onChange={(e) => setR({ ...r, time: e.target.value })} />
        </Field>
        <Field label={tr("Table")} className="col-span-2">
          <select className={inputCls} value={r.tableId ?? ''} onChange={(e) => setR({ ...r, tableId: e.target.value || undefined })}>
            <option value="">{tr("— Non attribuée —")}</option>
            {tables.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label} · {ZONE_LABEL[t.zone]} · {t.seats} {tr("places")}
              </option>
            ))}
          </select>
        </Field>
        {conflict && <p className="col-span-2 text-sm text-amber-700">{tr("Attention : cette table est déjà réservée à")} {conflict.time} ({conflict.name}).</p>}
        <Field label={tr("Note")} className="col-span-2">
          <input className={inputCls} placeholder={tr("Anniversaire, chaise bébé, terrasse…")} value={r.note ?? ''} onChange={(e) => setR({ ...r, note: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
