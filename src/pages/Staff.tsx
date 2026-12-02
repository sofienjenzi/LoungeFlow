import { useMemo, useState } from 'react';
import { hashPin, verifyPin } from '../lib/pin';
import { ChevronLeft, ChevronRight, Copy, Download, Pencil, Plus, Trash } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { askConfirm, toast } from '../store/ui';
import { Badge, Button, Card, Field, IconButton, Modal, MoneyInput, PageHeader, Segmented, Stat, Toggle, inputCls } from '../components/ui';
import { addDays, calendarDay, dateLabel, daysBetween, duration, hoursDecimal, initials, money, parseDay, serviceDay, time, ymd } from '../lib/format';
import { can, hasPrivilege, PRIVILEGE_LABEL, PRIVILEGES, ROLE_LABEL } from '../lib/permissions';
import { breakMs, presenceReport, shiftWindow, workedMs } from '../lib/reports';
import { downloadCsv, dtNum } from '../lib/csv';
import { uid } from '../lib/id';
import type { Attendance, Leave, Role, ShiftId, User } from '../types';
import { tr } from '../i18n';
import { translated } from '../lib/permissions';

type Tab = 'today' | 'records' | 'planning' | 'leaves' | 'report' | 'rights' | 'users';

export default function Staff() {
  const user = useCurrentUser()!;
  const [tab, setTab] = useState<Tab>('today');
  return (
    <div className="p-6">
      <PageHeader
        title={tr("Personnel")}
        subtitle={tr("Pointage, plannings, congés et rapport de présence")}
        actions={
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'today', label: tr("Aujourd’hui") },
              { value: 'records', label: tr("Pointages") },
              { value: 'planning', label: tr("Planning") },
              { value: 'leaves', label: tr("Congés") },
              { value: 'report', label: tr("Rapport / paie") },
              { value: 'rights' as Tab, label: tr("Droits des serveurs") },
              ...(can(user, 'users') ? [{ value: 'users' as Tab, label: tr("Employés") }] : []),
            ]}
          />
        }
      />
      {tab === 'today' && <Today />}
      {tab === 'records' && <Records />}
      {tab === 'planning' && <Planning />}
      {tab === 'leaves' && <Leaves />}
      {tab === 'report' && <Report />}
      {tab === 'rights' && <Rights />}
      {tab === 'users' && <Users />}
    </div>
  );
}

function Today() {
  const { users, attendance, planning, leaves, settings } = useApp();
  const clock = useApp((s) => s.clock);
  const day = serviceDay();
  const now = Date.now();
  const active = users.filter((u) => u.active);
  const rows = active.map((u) => {
    const atts = attendance.filter((a) => a.userId === u.id && a.date === day);
    const open = attendance.find((a) => a.userId === u.id && !a.clockOut);
    const plan = planning.find((p) => p.userId === u.id && p.date === day);
    const win = plan ? shiftWindow(settings, plan.shiftId, day) : null;
    const leave = leaves.find((l) => l.userId === u.id && l.from <= day && l.to >= day);
    const worked = atts.reduce((s, a) => s + workedMs(a, now), 0);
    const first = atts.length ? Math.min(...atts.map((a) => a.clockIn)) : undefined;
    const late = win && first ? first - win.start - settings.lateGraceMinutes * 60000 : 0;
    const onBreak = open?.breaks.some((b) => !b.end);
    return { u, atts, open, win, leave, worked, first, late, onBreak };
  });
  const present = rows.filter((r) => r.open).length;

  const act = (u: User, a: Parameters<typeof clock>[1]) => {
    const r = clock(u.id, a);
    if (r.ok) toast(tr(r.value));
    else toast(tr(r.error), 'error');
  };

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label={tr("En service")} value={present} sub={tr("sur {0} employé(s)", [active.length])} />
        <Stat label={tr("En pause")} value={rows.filter((r) => r.onBreak).length} />
        <Stat label={tr("Retards")} value={rows.filter((r) => r.late > 0).length} tone={rows.some((r) => r.late > 0) ? 'warn' : 'default'} />
        <Stat label={tr("Heures cumulées")} value={duration(rows.reduce((s, r) => s + r.worked, 0))} />
      </div>
      <Card>
        {rows.map(({ u, open, win, leave, worked, first, late, onBreak }) => (
          <div key={u.id} className="flex flex-wrap items-center gap-4 border-b border-cream-100 px-5 py-3 last:border-0">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-rust-100 font-semibold text-rust-700">{initials(u.name)}</span>
            <div className="w-44">
              <div className="font-semibold">{u.name}</div>
              <div className="text-xs text-ink-soft">{ROLE_LABEL[u.role]}</div>
            </div>
            <div className="w-40 text-sm text-ink-soft">{win ? `${tr(win.label)} ${time(win.start)}–${time(win.end)}` : tr("Non planifié")}</div>
            <div className="flex-1">
              {leave ? (
                <Badge className="bg-sky-100 text-sky-800">{tr("En congé (")}{leave.kind})</Badge>
              ) : open ? (
                onBreak ? (
                  <Badge className="bg-amber-100 text-amber-800">{tr("En pause")}</Badge>
                ) : (
                  <Badge className="bg-emerald-100 text-emerald-800">{tr("En service depuis")} {time(open.clockIn)}</Badge>
                )
              ) : first ? (
                <Badge>{tr("Parti")}</Badge>
              ) : (
                <Badge className="bg-stone-100 text-stone-600">{win && win.start < Date.now() ? tr("Absent") : tr("Pas encore arrivé")}</Badge>
              )}
              {late > 0 && <Badge className="ms-2 bg-red-100 text-red-700">{tr("Retard")} {duration(late + settings.lateGraceMinutes * 60000)}</Badge>}
            </div>
            <div className="w-24 text-end font-semibold tabular-nums">{duration(worked)}</div>
            <div className="flex w-56 justify-end gap-2">
              {!open && (
                <Button size="sm" onClick={() => act(u, 'in')}>
                  {tr("Pointer arrivée")}
                </Button>
              )}
              {open && (
                <Button size="sm" onClick={() => act(u, onBreak ? 'break-end' : 'break-start')}>
                  {onBreak ? tr("Fin pause") : tr("Pause")}
                </Button>
              )}
              {open && (
                <Button size="sm" variant="dark" onClick={() => act(u, 'out')}>
                  {tr("Départ")}
                </Button>
              )}
            </div>
          </div>
        ))}
      </Card>
      <p className="mt-3 text-xs text-ink-soft">{tr("Les employés pointent eux-mêmes avec leur code PIN depuis l’écran de verrouillage (« Pointer arrivée / départ »). Les pointages faits ici sont tracés au nom du gérant.")}</p>
    </>
  );
}

const toLocalInput = (ts?: number) => {
  if (!ts) return '';
  const d = new Date(ts);
  return `${ymd(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const fromLocalInput = (v: string) => (v ? new Date(v).getTime() : undefined);

function Records() {
  const { users, attendance } = useApp();
  const upsert = useApp((s) => s.upsertAttendance);
  const remove = useApp((s) => s.deleteAttendance);
  const [from, setFrom] = useState(addDays(serviceDay(), -6));
  const [to, setTo] = useState(serviceDay());
  const [who, setWho] = useState('all');
  const [edit, setEdit] = useState<Attendance | null>(null);
  const list = attendance
    .filter((a) => a.date >= from && a.date <= to && (who === 'all' || a.userId === who))
    .sort((a, b) => b.clockIn - a.clockIn);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input type="date" className={`${inputCls} w-auto`} value={from} onChange={(e) => setFrom(e.target.value)} />
        <span>→</span>
        <input type="date" className={`${inputCls} w-auto`} value={to} onChange={(e) => setTo(e.target.value)} />
        <select className={`${inputCls} w-56`} value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="all">{tr("Tous les employés")}</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <div className="flex-1" />
        <Button
          variant="primary"
          icon={<Plus size={18} />}
          onClick={() => {
            const d = serviceDay();
            setEdit({ id: uid('att'), userId: users[0]?.id ?? '', date: d, clockIn: Date.now() - 8 * 3600000, clockOut: Date.now(), breaks: [], method: 'pin', note: 'Ajout manuel' });
          }}
        >
          {tr("Ajout manuel")}
        </Button>
      </div>
      <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-cream-100 text-start text-xs tracking-wide text-ink-soft uppercase">
            <tr>
              <th className="px-4 py-3">{tr("Employé")}</th>
              <th className="px-4 py-3">{tr("Jour")}</th>
              <th className="px-4 py-3">{tr("Arrivée")}</th>
              <th className="px-4 py-3">{tr("Départ")}</th>
              <th className="px-4 py-3">{tr("Pauses")}</th>
              <th className="px-4 py-3 text-end">{tr("Travaillé")}</th>
              <th className="px-4 py-3">{tr("Note")}</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.id} className="border-t border-cream-100">
                <td className="px-4 py-2.5 font-medium">{users.find((u) => u.id === a.userId)?.name}</td>
                <td className="px-4 py-2.5">{dateLabel(a.date)}</td>
                <td className="px-4 py-2.5 tabular-nums">{time(a.clockIn)}</td>
                <td className="px-4 py-2.5 tabular-nums">{a.clockOut ? time(a.clockOut) : <Badge className="bg-emerald-100 text-emerald-800">{tr("en cours")}</Badge>}</td>
                <td className="px-4 py-2.5 tabular-nums">{a.breaks.length ? duration(breakMs(a)) : '—'}</td>
                <td className="px-4 py-2.5 text-end font-semibold tabular-nums">{duration(workedMs(a))}</td>
                <td className="px-4 py-2.5 text-ink-soft">
                  {a.note}
                  {a.editedBy && <Badge className="ms-1 bg-amber-100 text-amber-800">{tr("corrigé")}</Badge>}
                </td>
                <td className="px-4 py-2.5 text-end">
                  <IconButton onClick={() => setEdit(a)}>
                    <Pencil size={18} />
                  </IconButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{tr("Aucun pointage sur la période.")}</p>}
      </Card>
      {edit && (
        <Modal
          title={tr("Pointage")}
          onClose={() => setEdit(null)}
          footer={
            <>
              {attendance.some((a) => a.id === edit.id) && (
                <Button
                  variant="danger"
                  icon={<Trash size={18} />}
                  onClick={async () => {
                    if (!(await askConfirm({ title: tr("Supprimer le pointage"), message: tr("Cette suppression sera tracée dans le journal."), danger: true }))) return;
                    remove(edit.id);
                    setEdit(null);
                  }}
                >
                  {tr("Supprimer")}
                </Button>
              )}
              <div className="flex-1" />
              <Button
                variant="primary"
                disabled={!edit.note?.trim() || (!!edit.clockOut && edit.clockOut < edit.clockIn)}
                onClick={() => {
                  upsert({ ...edit, date: serviceDay(edit.clockIn) });
                  toast(tr("Pointage enregistré"));
                  setEdit(null);
                }}
              >
                {tr("Enregistrer")}
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label={tr("Employé")} className="col-span-2">
              <select className={inputCls} value={edit.userId} onChange={(e) => setEdit({ ...edit, userId: e.target.value })}>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={tr("Arrivée")}>
              <input type="datetime-local" className={inputCls} value={toLocalInput(edit.clockIn)} onChange={(e) => setEdit({ ...edit, clockIn: fromLocalInput(e.target.value) ?? edit.clockIn })} />
            </Field>
            <Field label={tr("Départ")}>
              <input type="datetime-local" className={inputCls} value={toLocalInput(edit.clockOut)} onChange={(e) => setEdit({ ...edit, clockOut: fromLocalInput(e.target.value) })} />
            </Field>
            <Field label={tr("Motif de la correction (obligatoire)")} className="col-span-2">
              <input className={inputCls} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

const weekStart = (day: string) => {
  const d = parseDay(day);
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return ymd(d);
};

function Planning() {
  const { users, planning, settings, leaves } = useApp();
  const setPlanning = useApp((s) => s.setPlanning);
  const [start, setStart] = useState(weekStart(calendarDay()));
  const days = daysBetween(start, addDays(start, 6));
  const staff = users.filter((u) => u.active && u.role !== 'admin');
  const SHIFT_CLS: Record<string, string> = { matin: 'bg-amber-100 text-amber-900', soir: 'bg-rust-100 text-rust-800', nuit: 'bg-indigo-100 text-indigo-900' };

  const copyPrevious = () => {
    const prev = daysBetween(addDays(start, -7), addDays(start, -1));
    let n = 0;
    for (const u of staff)
      prev.forEach((d, i) => {
        const p = planning.find((x) => x.userId === u.id && x.date === d);
        if (p) {
          setPlanning(u.id, days[i], p.shiftId);
          n++;
        }
      });
    toast(n ? tr("{0} créneau(x) copiés", [n]) : tr("Aucun planning la semaine précédente"), n ? 'success' : 'info');
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button icon={<ChevronLeft size={18} className="rtl:rotate-180" />} onClick={() => setStart(addDays(start, -7))} />
        <span className="min-w-60 text-center font-medium">
          {tr("Semaine du")} {dateLabel(start, { day: 'numeric', month: 'long' })} {tr("au")} {dateLabel(days[6], { day: 'numeric', month: 'long' })}
        </span>
        <Button icon={<ChevronRight size={18} className="rtl:rotate-180" />} onClick={() => setStart(addDays(start, 7))} />
        <Button onClick={() => setStart(weekStart(calendarDay()))}>{tr("Cette semaine")}</Button>
        <div className="flex-1" />
        <Button icon={<Copy size={18} />} onClick={copyPrevious}>
          {tr("Copier la semaine précédente")}
        </Button>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-cream-100 text-xs text-ink-soft uppercase">
            <tr>
              <th className="px-4 py-3 text-start">{tr("Employé")}</th>
              {days.map((d) => (
                <th key={d} className={`px-2 py-3 ${d === calendarDay() ? 'text-rust-700' : ''}`}>
                  {dateLabel(d, { weekday: 'short', day: 'numeric' })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {staff.map((u) => (
              <tr key={u.id} className="border-t border-cream-100">
                <td className="px-4 py-2">
                  <div className="font-medium">{u.name}</div>
                  <div className="text-xs text-ink-soft">{ROLE_LABEL[u.role]}</div>
                </td>
                {days.map((d) => {
                  const p = planning.find((x) => x.userId === u.id && x.date === d);
                  const off = leaves.some((l) => l.userId === u.id && l.from <= d && l.to >= d);
                  return (
                    <td key={d} className="px-1 py-1.5 text-center">
                      {off ? (
                        <span className="inline-block w-full rounded-lg bg-sky-100 py-2.5 text-xs font-medium text-sky-800">{tr("Congé")}</span>
                      ) : (
                        <select
                          className={`h-11 w-full rounded-lg border-0 text-center text-sm font-medium ${p ? SHIFT_CLS[p.shiftId] : 'bg-cream-50 text-ink-soft'}`}
                          value={p?.shiftId ?? ''}
                          onChange={(e) => setPlanning(u.id, d, (e.target.value || null) as ShiftId | null)}
                        >
                          <option value="">{tr("Repos")}</option>
                          {settings.shifts.map((s) => (
                            <option key={s.id} value={s.id}>
                              {tr(s.label)}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="mt-3 flex flex-wrap gap-3 text-xs text-ink-soft">
        {settings.shifts.map((s) => (
          <span key={s.id}>
            <Badge className={SHIFT_CLS[s.id]}>{tr(s.label)}</Badge> {s.start} – {s.end}
          </span>
        ))}
      </div>
    </>
  );
}

const LEAVE_LABEL: Record<Leave['kind'], string> = translated({ conge: 'Congé', maladie: 'Maladie', 'absence-justifiee': 'Absence justifiée', autre: 'Autre' });

function Leaves() {
  const user = useCurrentUser()!;
  const { users, leaves } = useApp();
  const upsert = useApp((s) => s.upsertLeave);
  const remove = useApp((s) => s.deleteLeave);
  const [edit, setEdit] = useState<Leave | null>(null);
  const list = leaves.slice().sort((a, b) => b.from.localeCompare(a.from));
  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button
          variant="primary"
          icon={<Plus size={18} />}
          onClick={() => setEdit({ id: uid('lv'), userId: users[0]?.id ?? '', from: calendarDay(), to: calendarDay(), kind: 'conge', createdBy: user.id })}
        >
          {tr("Nouveau congé / absence")}
        </Button>
      </div>
      <Card>
        {list.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{tr("Aucun congé enregistré.")}</p>}
        {list.map((l) => (
          <div key={l.id} className="flex items-center gap-4 border-b border-cream-100 px-5 py-3 last:border-0">
            <span className="w-44 font-medium">{users.find((u) => u.id === l.userId)?.name}</span>
            <Badge className="bg-sky-100 text-sky-800">{LEAVE_LABEL[l.kind]}</Badge>
            <span className="flex-1 text-sm">
              {tr("du")} {dateLabel(l.from)} {tr("au")} {dateLabel(l.to)} ({daysBetween(l.from, l.to).length} {tr("j)")} {l.note && <span className="text-ink-soft">· {l.note}</span>}
            </span>
            <IconButton onClick={() => setEdit(l)}>
              <Pencil size={18} />
            </IconButton>
          </div>
        ))}
      </Card>
      {edit && (
        <Modal
          title={tr("Congé / absence")}
          onClose={() => setEdit(null)}
          footer={
            <>
              {leaves.some((l) => l.id === edit.id) && (
                <Button
                  variant="danger"
                  onClick={() => {
                    remove(edit.id);
                    setEdit(null);
                  }}
                >
                  {tr("Supprimer")}
                </Button>
              )}
              <div className="flex-1" />
              <Button
                variant="primary"
                disabled={edit.to < edit.from}
                onClick={() => {
                  upsert(edit);
                  setEdit(null);
                }}
              >
                {tr("Enregistrer")}
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label={tr("Employé")} className="col-span-2">
              <select className={inputCls} value={edit.userId} onChange={(e) => setEdit({ ...edit, userId: e.target.value })}>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={tr("Du")}>
              <input type="date" className={inputCls} value={edit.from} onChange={(e) => setEdit({ ...edit, from: e.target.value })} />
            </Field>
            <Field label={tr("Au")}>
              <input type="date" className={inputCls} value={edit.to} onChange={(e) => setEdit({ ...edit, to: e.target.value })} />
            </Field>
            <Field label={tr("Type")}>
              <select className={inputCls} value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as Leave['kind'] })}>
                {(Object.keys(LEAVE_LABEL) as Leave['kind'][]).map((k) => (
                  <option key={k} value={k}>
                    {LEAVE_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={tr("Justificatif / note")}>
              <input className={inputCls} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

function Report() {
  const { users, attendance, planning, leaves, settings } = useApp();
  const [from, setFrom] = useState(() => {
    const d = new Date();
    return ymd(new Date(d.getFullYear(), d.getMonth(), 1));
  });
  const [to, setTo] = useState(serviceDay());
  const rows = useMemo(
    () => presenceReport(users.filter((u) => u.active || attendance.some((a) => a.userId === u.id)), attendance, planning, leaves, settings, daysBetween(from, to)),
    [users, attendance, planning, leaves, settings, from, to],
  );
  const byRole = rows.reduce(
    (acc, r) => {
      const k = r.user.role;
      acc[k] = acc[k] ?? { hours: 0, cost: 0, n: 0 };
      acc[k].hours += r.workedMs;
      acc[k].cost += r.cost;
      acc[k].n++;
      return acc;
    },
    {} as Record<Role, { hours: number; cost: number; n: number }>,
  );
  const exportPay = () =>
    downloadCsv(`paie-${from}_${to}.csv`, [
      ['Employé', 'Rôle', 'Jours travaillés', 'Heures travaillées', 'Heures prévues', 'Heures sup.', 'Retards (nb)', 'Retards (min)', 'Absences', 'Jours de congé', 'Taux horaire (DT)', 'Montant (DT)'],
      ...rows.map((r) => [
        r.user.name, ROLE_LABEL[r.user.role], r.daysWorked, hoursDecimal(r.workedMs), hoursDecimal(r.plannedMs), hoursDecimal(r.overtimeMs), r.lateCount,
        Math.round(r.lateMs / 60000), r.absences, r.leaveDays, dtNum(r.user.hourlyRate), dtNum(r.cost),
      ]),
    ]);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input type="date" className={`${inputCls} w-auto`} value={from} onChange={(e) => setFrom(e.target.value)} />
        <span>→</span>
        <input type="date" className={`${inputCls} w-auto`} value={to} onChange={(e) => setTo(e.target.value)} />
        <div className="flex-1" />
        <Button variant="primary" icon={<Download size={18} />} onClick={exportPay}>
          {tr("Export paie (Excel)")}
        </Button>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label={tr("Heures travaillées")} value={`${hoursDecimal(rows.reduce((s, r) => s + r.workedMs, 0))} h`} />
        <Stat label={tr("Heures sup.")} value={`${hoursDecimal(rows.reduce((s, r) => s + r.overtimeMs, 0))} h`} />
        <Stat label={tr("Retards")} value={rows.reduce((s, r) => s + r.lateCount, 0)} />
        <Stat label={tr("Masse salariale estimée")} value={money(rows.reduce((s, r) => s + r.cost, 0))} />
      </div>
      <Card className="mb-4 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-cream-100 text-start text-xs tracking-wide text-ink-soft uppercase">
            <tr>
              <th className="px-4 py-3">{tr("Employé")}</th>
              <th className="px-4 py-3 text-end">{tr("Jours")}</th>
              <th className="px-4 py-3 text-end">{tr("Heures")}</th>
              <th className="px-4 py-3 text-end">{tr("Prévues")}</th>
              <th className="px-4 py-3 text-end">{tr("Sup.")}</th>
              <th className="px-4 py-3 text-end">{tr("Retards")}</th>
              <th className="px-4 py-3 text-end">{tr("Absences")}</th>
              <th className="px-4 py-3 text-end">{tr("Congés")}</th>
              <th className="px-4 py-3 text-end">{tr("Coût")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.user.id} className="border-t border-cream-100">
                <td className="px-4 py-2.5">
                  <div className="font-medium">{r.user.name}</div>
                  <div className="text-xs text-ink-soft">{ROLE_LABEL[r.user.role]}</div>
                </td>
                <td className="px-4 py-2.5 text-end tabular-nums">{r.daysWorked}</td>
                <td className="px-4 py-2.5 text-end font-semibold tabular-nums">{duration(r.workedMs)}</td>
                <td className="px-4 py-2.5 text-end tabular-nums text-ink-soft">{r.plannedMs ? duration(r.plannedMs) : '—'}</td>
                <td className="px-4 py-2.5 text-end tabular-nums">{r.overtimeMs ? duration(r.overtimeMs) : '—'}</td>
                <td className={`px-4 py-2.5 text-end tabular-nums ${r.lateCount ? 'text-amber-700' : ''}`}>{r.lateCount ? tr("{0} ({1} min)", [r.lateCount, Math.round(r.lateMs / 60000)]) : '—'}</td>
                <td className={`px-4 py-2.5 text-end tabular-nums ${r.absences ? 'text-red-700' : ''}`}>{r.absences || '—'}</td>
                <td className="px-4 py-2.5 text-end tabular-nums">{r.leaveDays || '—'}</td>
                <td className="px-4 py-2.5 text-end tabular-nums">{money(r.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card className="p-5">
        <h3 className="mb-3 font-semibold">{tr("Par rôle")}</h3>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {(Object.keys(byRole) as Role[]).map((r) => (
            <div key={r} className="rounded-xl bg-cream-100 px-4 py-3">
              <div className="text-sm font-medium">{ROLE_LABEL[r]}</div>
              <div className="text-xs text-ink-soft">
                {byRole[r].n} {tr("employé(s) ·")} {duration(byRole[r].hours)} · {money(byRole[r].cost)}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

function Users() {
  const users = useApp((s) => s.users);
  const upsert = useApp((s) => s.upsertUser);
  const [edit, setEdit] = useState<User | null>(null);
  // PIN saisi : seule son empreinte est enregistrée (vide = PIN inchangé pour un employé existant)
  const [pin, setPin] = useState('');
  const isNew = edit ? !users.some((u) => u.id === edit.id) : false;
  const pinTaken = useMemo(
    () => (edit && pin.length === 4 ? users.some((u) => u.id !== edit.id && u.active && verifyPin(u, pin)) : false),
    [edit, pin, users],
  );
  const pinOk = pin.length === 4 || (!isNew && pin.length === 0);
  const openEdit = (u: User) => {
    setPin('');
    setEdit(u);
  };
  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button
          variant="primary"
          icon={<Plus size={18} />}
          onClick={() => openEdit({ id: uid('u'), name: '', role: 'serveur', pinHash: '', active: true, canCashOut: false, hourlyRate: 0, createdAt: Date.now() })}
        >
          {tr("Nouvel employé")}
        </Button>
      </div>
      <Card>
        {users.map((u) => (
          <div key={u.id} className={`flex items-center gap-4 border-b border-cream-100 px-5 py-3 last:border-0 ${u.active ? '' : 'opacity-50'}`}>
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-rust-100 font-semibold text-rust-700">{initials(u.name)}</span>
            <div className="w-48">
              <div className="font-semibold">{u.name}</div>
              <div className="text-xs text-ink-soft">{ROLE_LABEL[u.role]}</div>
            </div>
            <div className="flex flex-1 flex-wrap gap-2">
              {!u.active && <Badge className="bg-stone-200">{tr("Désactivé")}</Badge>}
              {u.role === 'serveur' && hasPrivilege(u, 'cashout') && <Badge className="bg-emerald-100 text-emerald-800">{tr("Peut encaisser")}</Badge>}
            </div>
            <span className="text-sm text-ink-soft tabular-nums">{u.hourlyRate ? tr("{0} / h", [money(u.hourlyRate)]) : '—'}</span>
            <IconButton onClick={() => openEdit(u)}>
              <Pencil size={18} />
            </IconButton>
          </div>
        ))}
      </Card>
      {edit && (
        <Modal
          title={users.some((u) => u.id === edit.id) ? tr("Employé · {0}", [edit.name]) : tr("Nouvel employé")}
          onClose={() => setEdit(null)}
          footer={
            <Button
              variant="primary"
              disabled={!edit.name.trim() || !pinOk || pinTaken}
              onClick={() => {
                const r = upsert({ ...edit, name: edit.name.trim(), ...(pin ? { pinHash: hashPin(edit.id, pin) } : {}) });
                if (!r.ok) return toast(tr(r.error), 'error');
                toast(tr("Employé enregistré"));
                setEdit(null);
              }}
            >
              {tr("Enregistrer")}
            </Button>
          }
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label={tr("Nom")} className="col-span-2">
              <input className={inputCls} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label={tr("Rôle")}>
              <select className={inputCls} value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value as Role })}>
                {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={tr("Code PIN (4 chiffres)")}
              hint={pinTaken ? tr("Ce PIN est déjà utilisé") : isNew ? undefined : tr("Laisser vide pour garder le PIN actuel")}
            >
              <input
                className={inputCls}
                type="password"
                autoComplete="new-password"
                inputMode="numeric"
                maxLength={4}
                value={pin}
                placeholder={isNew ? '' : '••••'}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              />
            </Field>
            <Field label={tr("Taux horaire")}>
              <MoneyInput value={edit.hourlyRate} onChange={(v) => setEdit({ ...edit, hourlyRate: v })} />
            </Field>
            <div className="flex flex-col justify-end gap-3">
              {edit.role === 'serveur' && <Toggle checked={hasPrivilege(edit, 'cashout')} onChange={(v) => setEdit({ ...edit, canCashOut: v, privileges: { ...edit.privileges, cashout: v } })} label={tr("Autorisé à encaisser")} />}
              <Toggle checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label={tr("Compte actif")} />
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Droits accordés à chaque serveur par le gérant / l'admin (sinon : code PIN du gérant demandé) */
function Rights() {
  const users = useApp((s) => s.users);
  const setPrivileges = useApp((s) => s.setPrivileges);
  const waiters = users.filter((u) => u.active && u.role === 'serveur');
  return (
    <>
      <p className="mb-4 max-w-3xl text-sm text-ink-soft">
        {tr("Un serveur qui n’a pas un droit peut quand même faire l’action si un gérant ou l’admin saisit son code PIN. Toutes les actions et validations sont enregistrées dans le journal.")}
      </p>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-cream-100 text-xs tracking-wide text-ink-soft uppercase">
            <tr>
              <th className="px-4 py-3 text-start">{tr("Serveur")}</th>
              {PRIVILEGES.map((p) => (
                <th key={p} className="px-3 py-3 text-center">
                  {PRIVILEGE_LABEL[p]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {waiters.map((u) => (
              <tr key={u.id} className="border-t border-cream-100">
                <td className="px-4 py-3 font-medium">{u.name}</td>
                {PRIVILEGES.map((p) => (
                  <td key={p} className="px-3 py-3 text-center">
                    <div className="inline-flex">
                      <Toggle checked={hasPrivilege(u, p)} onChange={(v) => setPrivileges(u.id, { [p]: v })} />
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {waiters.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{tr("Aucun serveur actif.")}</p>}
      </Card>
      <p className="mt-3 text-xs text-ink-soft">{tr("Le gérant et l’admin ont toujours tous les droits. Les postes bar, cuisine et chicha n’encaissent pas.")}</p>
    </>
  );
}
