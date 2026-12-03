import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, ChartColumn, CircleCheck, Lock, Printer, TriangleExclamationPoint, Unlock, UserPlus, Wallet } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useApp, useCurrentUser } from '../store/store';
import { askConfirm, askReason, toast } from '../store/ui';
import { AmountPad, Badge, Button, Card, Empty, Field, Modal, PageHeader, Stat, inputCls } from '../components/ui';
import { printX, printZ } from '../components/printing';
import { dateTime, money, serviceDay, time } from '../lib/format';
import { can, hasPrivilege, PAYMENT_LABEL } from '../lib/permissions';
import { cashSummary, daySummary, DEFAULT_REPORT_DETAILS, METHODS } from '../lib/reports';
import { ReportDetailsPanel } from '../components/ReportDetails';
import { orderLabel, userName } from '../lib/labels';
import { closingScope, ordersBlockingCash, ordersBlockingDay } from '../lib/closing';
import { orderRemaining } from '../lib/totals';
import { saveSnapshot } from '../lib/backup';
import { tr } from '../i18n';
import type { CashSession, Order, ReportDetails } from '../types';

const ownerOf = (c: CashSession) => c.ownerId ?? c.openedBy;
/** Détails proposés par défaut (Réglages › Contenu des rapports X et Z) */
const defaultDetails = (): ReportDetails => ({ ...(useApp.getState().settings.reportDetails ?? DEFAULT_REPORT_DETAILS) });

/**
 * Caisse : chaque personne qui encaisse a sa propre caisse (rapport X à la clôture).
 * Le gérant valide l'argent remis par chacun, puis fait la clôture de journée (rapport Z).
 */
export default function Cash() {
  const user = useCurrentUser()!;
  const manager = can(user, 'cash');
  const { cashSessions, invoices, users, zReports } = useApp();
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [pickOwner, setPickOwner] = useState(false);
  const [move, setMove] = useState<{ kind: 'entree' | 'sortie'; session: CashSession } | null>(null);
  const [closing, setClosing] = useState<CashSession | null>(null);
  const [validating, setValidating] = useState<CashSession | null>(null);
  const [zOpen, setZOpen] = useState(false);
  const [detail, setDetail] = useState<{ title: string; sessionIds: string[] } | null>(null);

  const mine = cashSessions.find((c) => !c.closedAt && ownerOf(c) === user.id);
  const myWaiting = cashSessions.filter((c) => ownerOf(c) === user.id && c.closedAt && !c.validatedAt);
  const team = cashSessions.filter((c) => !c.zId).sort((a, b) => a.openedAt - b.openedAt);
  const zList = zReports.slice().sort((a, b) => b.at - a.at);
  const xHistory = cashSessions.filter((c) => c.zId && c.xNumber).sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));

  return (
    <div className="p-6">
      <PageHeader
        title={tr('Caisse')}
        subtitle={tr('Chaque personne encaisse dans sa propre caisse ; le gérant valide les remises d’argent puis clôture la journée.')}
        actions={
          manager && (
            <Button icon={<UserPlus size={18} />} onClick={() => setPickOwner(true)}>
              {tr('Ouvrir une caisse pour…')}
            </Button>
          )
        }
      />

      {/* ------------------------------------------------------------ Ma caisse */}
      <h2 className="mb-3 font-display text-xl font-semibold">{tr('Ma caisse')}</h2>
      {mine ? (
        <SessionPanel
          session={mine}
          actions={
            <>
              <Button icon={<ArrowDownToLine size={18} />} onClick={() => setMove({ kind: 'entree', session: mine })}>
                {tr('Entrée d’espèces')}
              </Button>
              <Button icon={<ArrowUpFromLine size={18} />} onClick={() => setMove({ kind: 'sortie', session: mine })}>
                {tr('Sortie d’espèces')}
              </Button>
              <Button icon={<Printer size={18} />} onClick={() => printX(mine.id)}>
                {tr('Rapport X (en cours)')}
              </Button>
              <Button variant="dark" icon={<Lock size={18} />} onClick={() => setClosing(mine)}>
                {tr('Clôturer ma caisse (X)')}
              </Button>
            </>
          }
        />
      ) : (
        <Card>
          <Empty icon={<Wallet size={44} />} title={tr('Votre caisse est fermée')}>
            <p className="mb-4">{tr('Ouvrez-la avec le fond de caisse remis par le gérant pour encaisser.')}</p>
            {(hasPrivilege(user, 'cashout') || manager) && (
              <Button variant="primary" size="lg" icon={<Unlock size={20} />} onClick={() => setOpenFor(user.id)}>
                {tr('Ouvrir ma caisse')}
              </Button>
            )}
          </Empty>
        </Card>
      )}
      {myWaiting.map((c) => (
        <div key={c.id} className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="flex-1">
            {tr('Rapport X n°{0} clôturé à {1} : en attente de validation par le gérant.', [c.xNumber ?? '', time(c.closedAt)])}
          </span>
          <Button size="sm" icon={<Printer size={16} />} onClick={() => printX(c.id, true)}>
            {tr('Duplicata')}
          </Button>
        </div>
      ))}

      {/* ------------------------------------------------------------ Équipe (gérant / admin) */}
      {manager && (
        <>
          <h2 className="mt-8 mb-3 font-display text-xl font-semibold">{tr('Caisses de l’équipe (journée en cours)')}</h2>
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-cream-100 text-start text-xs tracking-wide text-ink-soft uppercase">
                <tr>
                  <th className="px-4 py-3 text-start">{tr('Caisse de')}</th>
                  <th className="px-4 py-3 text-start">{tr('Ouverture')}</th>
                  <th className="px-4 py-3 text-end">{tr('CA net TTC')}</th>
                  <th className="px-4 py-3 text-end">{tr('Espèces attendues')}</th>
                  <th className="px-4 py-3 text-end">{tr('Compté')}</th>
                  <th className="px-4 py-3 text-start">{tr('Statut')}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {team.map((c) => {
                  const s = cashSummary(c, invoices);
                  return (
                    <tr key={c.id} className="border-t border-cream-100">
                      <td className="px-4 py-2.5 font-medium">{userName(users, ownerOf(c))}</td>
                      <td className="px-4 py-2.5 text-ink-soft">{time(c.openedAt)}</td>
                      <td className="px-4 py-2.5 text-end tabular-nums">{money(s.net)}</td>
                      <td className="px-4 py-2.5 text-end tabular-nums">{money(c.expectedCash ?? s.expectedCash)}</td>
                      <td className="px-4 py-2.5 text-end tabular-nums">{c.countedCash !== undefined ? money(c.countedCash) : '—'}</td>
                      <td className="px-4 py-2.5">
                        {!c.closedAt ? (
                          <Badge className="bg-emerald-100 text-emerald-800">{tr('Ouverte')}</Badge>
                        ) : !c.validatedAt ? (
                          <Badge className="bg-amber-100 text-amber-800">{tr('X n°{0} – à valider', [c.xNumber ?? ''])}</Badge>
                        ) : (
                          <Badge className="bg-sky-100 text-sky-800">
                            {tr('Validée par {0}', [userName(users, c.validatedBy)])}
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" icon={<Printer size={16} />} onClick={() => printX(c.id, !!c.closedAt)} aria-label={tr('Imprimer')} />
                          {!c.closedAt && ownerOf(c) !== user.id && (
                            <Button size="sm" onClick={() => setClosing(c)}>
                              {tr('Clôturer')}
                            </Button>
                          )}
                          {c.closedAt && !c.validatedAt && (
                            <Button size="sm" variant="success" icon={<CircleCheck size={16} />} onClick={() => setValidating(c)}>
                              {tr('Valider')}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {team.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{tr('Aucune caisse depuis la dernière clôture de journée.')}</p>}
          </Card>
          <DayCard team={team} onClose={() => setZOpen(true)} />

          <h2 className="mt-8 mb-3 font-display text-xl font-semibold">{tr('Clôtures de journée (Z)')}</h2>
          <Card>
            {zList.length === 0 && <p className="p-5 text-sm text-ink-soft">{tr('Aucune clôture.')}</p>}
            {zList.slice(0, 30).map((z) => {
              const d = daySummary(cashSessions.filter((c) => z.sessionIds.includes(c.id)), invoices);
              return (
                <div key={z.id} className="flex flex-wrap items-center gap-4 border-b border-cream-100 px-5 py-3 last:border-0">
                  <span className="w-16 font-semibold">{tr("Z")} {z.number}</span>
                  <span className="flex-1 text-sm text-ink-soft">
                    {dateTime(z.at)} · {userName(users, z.by)} · {tr('{0} caisse(s)', [z.sessionIds.length])}
                  </span>
                  <span className="tabular-nums">{money(d.net)}</span>
                  <Button size="sm" icon={<ChartColumn size={16} />} onClick={() => setDetail({ title: tr('Détail du rapport Z n°{0}', [z.number]), sessionIds: z.sessionIds })}>
                    {tr('Détail')}
                  </Button>
                  <Button size="sm" icon={<Printer size={16} />} onClick={() => printZ(z.id, true)}>
                    {tr('Duplicata')}
                  </Button>
                </div>
              );
            })}
          </Card>
          {xHistory.length > 0 && (
            <>
              <h2 className="mt-8 mb-3 font-display text-xl font-semibold">{tr('Rapports X précédents')}</h2>
              <Card>
                {xHistory.slice(0, 40).map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center gap-4 border-b border-cream-100 px-5 py-2.5 text-sm last:border-0">
                    <span className="w-16 font-semibold">{tr("X")} {c.xNumber}</span>
                    <span className="flex-1 text-ink-soft">
                      {userName(users, ownerOf(c))} · {c.closedAt ? dateTime(c.closedAt) : ''}
                    </span>
                    <span className="tabular-nums">{money(cashSummary(c, invoices).net)}</span>
                    <Button size="sm" icon={<ChartColumn size={16} />} onClick={() => setDetail({ title: tr('Détail du rapport X n°{0}', [c.xNumber ?? '']), sessionIds: [c.id] })}>
                      {tr('Détail')}
                    </Button>
                    <Button size="sm" icon={<Printer size={16} />} onClick={() => printX(c.id, true)}>
                      {tr('Duplicata')}
                    </Button>
                  </div>
                ))}
              </Card>
            </>
          )}
        </>
      )}

      {pickOwner && (
        <Modal title={tr('Ouvrir une caisse pour…')} onClose={() => setPickOwner(false)} width="max-w-md">
          <div className="grid grid-cols-2 gap-2">
            {users
              .filter((u) => u.active && (u.role === 'serveur' || u.role === 'gerant' || u.role === 'admin'))
              .filter((u) => !cashSessions.some((c) => !c.closedAt && ownerOf(c) === u.id))
              .map((u) => (
                <Button
                  key={u.id}
                  size="lg"
                  onClick={() => {
                    setPickOwner(false);
                    setOpenFor(u.id);
                  }}
                >
                  {u.name}
                </Button>
              ))}
          </div>
        </Modal>
      )}
      {openFor && <OpenModal ownerId={openFor} onClose={() => setOpenFor(null)} />}
      {move && <MoveModal kind={move.kind} session={move.session} onClose={() => setMove(null)} />}
      {closing && <CloseModal session={closing} onClose={() => setClosing(null)} />}
      {validating && <ValidateModal session={validating} onClose={() => setValidating(null)} />}
      {zOpen && <ZModal team={team} onClose={() => setZOpen(false)} />}
      {detail && (
        <Modal title={detail.title} onClose={() => setDetail(null)} width="max-w-3xl">
          <ReportDetailsPanel invoices={invoices.filter((i) => detail.sessionIds.includes(i.cashSessionId))} />
        </Modal>
      )}
    </div>
  );
}

function SessionPanel({ session, actions }: { session: CashSession; actions: ReactNode }) {
  const { invoices, users } = useApp();
  const s = useMemo(() => cashSummary(session, invoices), [session, invoices]);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="me-auto text-sm text-ink-soft">
          {tr('Ouverte le {0} par {1}', [dateTime(session.openedAt), userName(users, session.openedBy)])}
        </span>
        {actions}
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label={tr('Ventes TTC')} value={money(s.sales)} sub={tr('{0} ticket(s)', [s.tickets])} />
        <Stat label={tr('Espèces attendues')} value={money(s.expectedCash)} sub={tr('dont fond {0}', [money(session.openingFloat)])} />
        <Stat label={PAYMENT_LABEL.carte} value={money(s.byMethod.carte)} sub={`${PAYMENT_LABEL.mobile} ${money(s.byMethod.mobile)}`} />
        <Stat label={tr('Pourboires')} value={money(s.tips)} sub={s.refunds ? tr('Remboursements {0}', [money(s.refunds)]) : undefined} />
      </div>
      <div className="mt-3">
        <ReportDetailsPanel invoices={invoices.filter((i) => i.cashSessionId === session.id)} />
      </div>
      {session.movements.length > 0 && (
        <Card className="mt-3 p-4">
          <h3 className="mb-2 font-semibold">{tr('Mouvements de caisse')}</h3>
          {session.movements
            .slice()
            .reverse()
            .map((m) => (
              <div key={m.id} className="flex items-center justify-between border-b border-cream-100 py-1.5 text-sm last:border-0">
                <span>
                  <Badge className={m.kind === 'entree' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}>
                    {m.kind === 'entree' ? tr('Entrée') : m.kind === 'sortie' ? tr('Sortie') : tr('Remb. {0}', [m.method ? PAYMENT_LABEL[m.method] : ''])}
                  </Badge>{' '}
                  {m.reason} <span className="text-ink-soft">· {time(m.at)} · {userName(users, m.userId)}</span>
                </span>
                <span className="font-semibold tabular-nums">
                  {m.kind === 'entree' ? '+' : '−'}
                  {money(m.amount)}
                </span>
              </div>
            ))}
        </Card>
      )}
    </>
  );
}

function DayCard({ team, onClose }: { team: CashSession[]; onClose: () => void }) {
  const { invoices, orders } = useApp();
  const [showOrders, setShowOrders] = useState(false);
  const d = daySummary(team, invoices);
  const open = team.filter((c) => !c.closedAt).length;
  const toValidate = team.filter((c) => c.closedAt && !c.validatedAt).length;
  const openOrders = ordersBlockingDay(orders);
  const blocked = team.length === 0 || open > 0 || toValidate > 0 || openOrders.length > 0;
  return (
    <Card className="mt-4 flex flex-wrap items-center gap-4 p-5">
      <div className="flex-1">
        <div className="font-semibold">{tr('Clôture de journée (Z)')}</div>
        <div className="text-sm text-ink-soft">
          {tr('{0} caisse(s) · CA net {1} · espèces remises {2}', [team.length, money(d.net), money(d.receivedCash)])}
        </div>
        {open > 0 && <div className="mt-1 text-sm text-amber-800">{tr('{0} caisse(s) encore ouverte(s) : chaque caisse doit être clôturée (X).', [open])}</div>}
        {toValidate > 0 && <div className="mt-1 text-sm text-amber-800">{tr('{0} caisse(s) à valider.', [toValidate])}</div>}
        {openOrders.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-amber-800">
            {tr('{0} table(s) ou commande(s) encore ouverte(s) : à encaisser avant la clôture de journée.', [openOrders.length])}
            <Button size="sm" variant="ghost" className="!h-8" onClick={() => setShowOrders(true)}>
              {tr('Voir')}
            </Button>
          </div>
        )}
      </div>
      <Button variant="dark" size="lg" icon={<Lock size={20} />} disabled={blocked} onClick={onClose}>
        {tr('Clôturer la journée (Z)')}
      </Button>
      {showOrders && (
        <Modal title={tr('Tables encore ouvertes')} onClose={() => setShowOrders(false)} width="max-w-2xl">
          <p className="mb-4 text-sm text-ink-soft">{tr('La journée se clôture quand toutes les tables sont encaissées.')}</p>
          <OpenOrdersList orders={openOrders} onOpen={() => setShowOrders(false)} />
        </Modal>
      )}
    </Card>
  );
}

function OpenModal({ ownerId, onClose }: { ownerId: string; onClose: () => void }) {
  const users = useApp((s) => s.users);
  const openCash = useApp((s) => s.openCash);
  const [float, setFloat] = useState(0);
  return (
    <Modal
      title={tr('Ouvrir la caisse de {0}', [userName(users, ownerId)])}
      onClose={onClose}
      width="max-w-sm"
      footer={
        <Button
          variant="primary"
          size="lg"
          className="w-full"
          onClick={() => {
            const r = openCash(float, ownerId);
            if (!r.ok) return toast(tr(r.error), 'error');
            toast(tr('Caisse ouverte'));
            onClose();
          }}
        >
          {tr('Ouvrir avec {0}', [money(float)])}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-ink-soft">{tr('Fond de caisse (espèces dans le tiroir)')}</p>
      <AmountPad value={float} onChange={setFloat} quick={[0, 20000, 50000, 100000]} />
    </Modal>
  );
}

function MoveModal({ kind, session, onClose }: { kind: 'entree' | 'sortie'; session: CashSession; onClose: () => void }) {
  const addMove = useApp((s) => s.addCashMovement);
  const [amount, setAmount] = useState(0);
  return (
    <Modal
      title={kind === 'entree' ? tr('Entrée d’espèces') : tr('Sortie d’espèces')}
      onClose={onClose}
      width="max-w-sm"
      footer={
        <Button
          variant="primary"
          size="lg"
          className="w-full"
          disabled={amount <= 0}
          onClick={async () => {
            const reason = await askReason({
              title: tr('Motif'),
              options: kind === 'entree' ? [tr('Appoint monnaie'), tr('Remboursement avance')] : [tr('Achat fournisseur'), tr('Avance salaire'), tr('Remise au gérant'), tr('Petites dépenses')],
            });
            if (!reason) return;
            const r = addMove(kind, amount, reason, session.id);
            if (!r.ok) return toast(tr(r.error), 'error');
            toast(tr('Mouvement enregistré'));
            onClose();
          }}
        >
          {tr('Valider {0}', [money(amount)])}
        </Button>
      }
    >
      <AmountPad value={amount} onChange={setAmount} />
    </Modal>
  );
}

function CloseModal({ session, onClose }: { session: CashSession; onClose: () => void }) {
  const { invoices, users, orders, cashSessions } = useApp();
  const closeCash = useApp((s) => s.closeCash);
  const blocking = useMemo(() => ordersBlockingCash(session.id, cashSessions, orders), [session.id, cashSessions, orders]);
  const { last } = closingScope(session.id, cashSessions);
  const s = cashSummary(session, invoices);
  const [counted, setCounted] = useState(0);
  const [note, setNote] = useState('');
  const [include, setInclude] = useState<ReportDetails>(() => defaultDetails());
  const sessionInvoices = useMemo(() => invoices.filter((i) => i.cashSessionId === session.id), [invoices, session.id]);
  const diff = counted - s.expectedCash;
  const doClose = () => {
    const r = closeCash(session.id, counted, s.expectedCash, note, include);
    if (!r.ok) return toast(tr(r.error), 'error');
    toast(tr('Caisse clôturée – rapport X n°{0}', [r.value.xNumber ?? '']));
    printX(r.value.id);
    onClose();
  };
  return (
    <Modal
      title={tr('Clôture de la caisse de {0} (X)', [userName(users, ownerOf(session))])}
      onClose={onClose}
      width="max-w-4xl"
      footer={
        <Button variant="dark" size="lg" icon={<Lock size={18} />} onClick={doClose} disabled={blocking.length > 0}>
          {tr('Clôturer et imprimer le X')}
        </Button>
      }
    >
      {blocking.length > 0 ? (
        <div>
          <div className="mb-4 flex gap-3 rounded-xl bg-amber-50 p-4 text-amber-900">
            <TriangleExclamationPoint size={22} className="mt-0.5 shrink-0" />
            <div>
              <div className="font-semibold">{tr('{0} table(s) encore ouverte(s) : la caisse ne peut pas être clôturée', [blocking.length])}</div>
              <div className="mt-1 text-sm">
                {last
                  ? tr('C’est la dernière caisse ouverte : toutes les tables doivent être encaissées avant de la clôturer.')
                  : tr('Encaissez-les, ou confiez-les à un collègue (Transférer › Changer de serveur), avant de clôturer cette caisse.')}
              </div>
            </div>
          </div>
          <OpenOrdersList orders={blocking} onOpen={onClose} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-6">
            <div className="space-y-2 text-sm">
              <Row l={tr('Fond de caisse')} r={money(session.openingFloat)} />
              <Row l={tr('+ Ventes espèces')} r={money(s.byMethod.especes)} />
              <Row l={tr('+ Pourboires espèces')} r={money(s.tips)} />
              <Row l={tr('+ Entrées')} r={money(s.entries)} />
              <Row l={tr('− Sorties')} r={money(s.exits)} />
              <Row l={tr('− Remboursements espèces')} r={money(s.refundsByMethod.especes)} />
              <div className="border-t border-cream-300 pt-2">
                <Row l={<b>{tr('Espèces attendues')}</b>} r={<b>{money(s.expectedCash)}</b>} />
              </div>
              <Row l={tr('Espèces comptées')} r={money(counted)} />
              <div className={`rounded-xl p-3 text-base font-semibold ${diff === 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
                <Row l={tr('Écart')} r={`${diff > 0 ? '+' : ''}${money(diff)}`} />
              </div>
              <div className="pt-1">
                {METHODS.filter((m) => m !== 'especes').map((m) => (
                  <Row key={m} l={PAYMENT_LABEL[m]} r={money(s.byMethod[m] - s.refundsByMethod[m])} />
                ))}
              </div>
              <Field label={tr('Commentaire (facultatif)')}>
                <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </div>
            <div>
              <p className="mb-2 text-sm text-ink-soft">{tr('Montant compté dans le tiroir')}</p>
              <AmountPad value={counted} onChange={setCounted} />
            </div>
          </div>
          <div className="mt-5">
            <ReportDetailsPanel invoices={sessionInvoices} include={include} onInclude={setInclude} />
          </div>
        </>
      )}
    </Modal>
  );
}

/** Tables encore ouvertes, avec le reste à encaisser : un geste pour aller les régler */
function OpenOrdersList({ orders, onOpen }: { orders: Order[]; onOpen: () => void }) {
  const { tables, users, settings, invoices } = useApp();
  const navigate = useNavigate();
  const today = serviceDay();
  return (
    <div className="divide-y divide-cream-200 overflow-hidden rounded-xl border border-cream-200">
      {orders
        .slice()
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((o) => {
          const drafts = o.lines.filter((l) => l.status === 'brouillon').reduce((n, l) => n + l.qty, 0);
          return (
            <div key={o.id} className="flex items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {orderLabel(o, tables)} <span className="text-ink-soft">#{o.number}</span>
                </div>
                <div className="text-xs text-ink-soft">
                  {userName(users, o.waiterId)} · {tr('ouverte {0}', [o.day === today ? time(o.createdAt) : dateTime(o.createdAt)])}
                  {drafts > 0 && <span className="text-amber-800"> · {tr('{0} article(s) non envoyé(s)', [drafts])}</span>}
                </div>
              </div>
              <div className="font-semibold tabular-nums">{money(orderRemaining(o, settings, invoices))}</div>
              <Button
                size="sm"
                onClick={() => {
                  onOpen();
                  navigate(`/commande/${o.id}`);
                }}
              >
                {tr('Ouvrir')}
              </Button>
            </div>
          );
        })}
    </div>
  );
}

function ValidateModal({ session, onClose }: { session: CashSession; onClose: () => void }) {
  const { invoices, users } = useApp();
  const validate = useApp((s) => s.validateCash);
  const s = cashSummary(session, invoices);
  const [received, setReceived] = useState(session.countedCash ?? 0);
  const [note, setNote] = useState('');
  const diff = received - (session.countedCash ?? 0);
  return (
    <Modal
      title={tr('Valider la caisse de {0}', [userName(users, ownerOf(session))])}
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          <Button icon={<Printer size={18} />} onClick={() => printX(session.id, true)}>
            {tr('Imprimer le X')}
          </Button>
          <div className="flex-1" />
          <Button
            variant="success"
            size="lg"
            icon={<CircleCheck size={18} />}
            disabled={diff !== 0 && !note.trim()}
            onClick={() => {
              const r = validate(session.id, received, note.trim());
              if (!r.ok) return toast(tr(r.error), 'error');
              toast(tr('Caisse validée'));
              onClose();
            }}
          >
            {tr('Valider la remise')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-6">
        <div className="space-y-2 text-sm">
          <Row l={tr('Rapport X n°')} r={session.xNumber ?? ''} />
          <Row l={tr('CA net TTC')} r={money(s.net)} />
          <Row l={tr('Espèces attendues')} r={money(session.expectedCash ?? s.expectedCash)} />
          <Row l={tr('Compté par le serveur')} r={money(session.countedCash ?? 0)} />
          <Row l={tr('Reçu par le gérant')} r={money(received)} />
          <div className={`rounded-xl p-3 text-base font-semibold ${diff === 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
            <Row l={tr('Écart')} r={`${diff > 0 ? '+' : ''}${money(diff)}`} />
          </div>
          <Field label={diff !== 0 ? tr('Justification de l’écart (obligatoire)') : tr('Commentaire (facultatif)')}>
            <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <div>
          <p className="mb-2 text-sm text-ink-soft">{tr('Montant réellement reçu')}</p>
          <AmountPad value={received} onChange={setReceived} />
        </div>
      </div>
    </Modal>
  );
}

function ZModal({ team, onClose }: { team: CashSession[]; onClose: () => void }) {
  const { invoices, users } = useApp();
  const closeDay = useApp((s) => s.closeDay);
  const d = daySummary(team, invoices);
  const [note, setNote] = useState('');
  const [include, setInclude] = useState<ReportDetails>(() => defaultDetails());
  const dayInvoices = useMemo(() => {
    const ids = new Set(team.map((c) => c.id));
    return invoices.filter((i) => ids.has(i.cashSessionId));
  }, [invoices, team]);
  const doZ = async () => {
    const ok = await askConfirm({ title: tr('Clôturer la journée (Z)'), message: tr('Le rapport Z sera imprimé et envoyé par email aux adresses validées.'), confirmLabel: tr('Clôturer') });
    if (!ok) return;
    const r = closeDay(note, include);
    if (!r.ok) return toast(tr(r.error), 'error');
    toast(tr('Journée clôturée – rapport Z n°{0}', [r.value.number]));
    printZ(r.value.id);
    saveSnapshot().catch(() => toast(tr('Sauvegarde automatique impossible'), 'error'));
    onClose();
  };
  return (
    <Modal
      title={tr('Clôture de journée (Z)')}
      onClose={onClose}
      width="max-w-4xl"
      footer={
        <Button variant="dark" size="lg" icon={<Lock size={18} />} onClick={doZ}>
          {tr('Clôturer et imprimer le Z')}
        </Button>
      }
    >
      <table className="mb-4 w-full text-sm">
        <thead className="text-xs text-ink-soft uppercase">
          <tr>
            <th className="py-2 text-start">{tr('Caisse de')}</th>
            <th className="py-2 text-end">{tr('CA net TTC')}</th>
            <th className="py-2 text-end">{tr('Attendu')}</th>
            <th className="py-2 text-end">{tr('Remis')}</th>
          </tr>
        </thead>
        <tbody>
          {d.per.map(({ session, summary }) => (
            <tr key={session.id} className="border-t border-cream-100">
              <td className="py-1.5">
                {tr("X")}{session.xNumber} · {userName(users, ownerOf(session))}
              </td>
              <td className="py-1.5 text-end tabular-nums">{money(summary.net)}</td>
              <td className="py-1.5 text-end tabular-nums">{money(session.expectedCash ?? summary.expectedCash)}</td>
              <td className="py-1.5 text-end tabular-nums">{money(session.receivedAmount ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid grid-cols-2 gap-x-8 gap-y-1 text-sm">
        <Row l={tr('Ventes TTC')} r={money(d.sales)} />
        <Row l={tr('Remboursements')} r={money(d.refunds)} />
        <Row l={<b>{tr('CA net TTC')}</b>} r={<b>{money(d.net)}</b>} />
        <Row l={tr('TVA collectée')} r={money(d.tva)} />
        {METHODS.map((m) => (
          <Row key={m} l={PAYMENT_LABEL[m]} r={money(d.byMethod[m] - d.refundsByMethod[m])} />
        ))}
        <Row l={tr('Espèces attendues')} r={money(d.expectedCash)} />
        <Row l={<b>{tr('Remis au gérant')}</b>} r={<b>{money(d.receivedCash)}</b>} />
      </div>
      <div className="mt-5">
        <ReportDetailsPanel invoices={dayInvoices} include={include} onInclude={setInclude} />
      </div>
      <Field label={tr('Commentaire (facultatif)')} className="mt-4">
        <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}

const Row = ({ l, r }: { l: ReactNode; r: ReactNode }) => (
  <div className="flex justify-between gap-3">
    <span>{l}</span>
    <span className="tabular-nums">{r}</span>
  </div>
);
