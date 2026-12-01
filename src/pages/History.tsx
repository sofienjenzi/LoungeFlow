import { useMemo, useState } from 'react';
import { Download, Printer, RotateCcw, Search } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { askApproval, askReason, toast } from '../store/ui';
import { Badge, Button, Card, Modal, PageHeader, Segmented, inputCls } from '../components/ui';
import { printReceipt } from '../components/printing';
import { addDays, dateTime, money, normalize, serviceDay, time } from '../lib/format';
import { can, PAYMENT_LABEL } from '../lib/permissions';
import { orderLabel, userName } from '../lib/labels';
import { orderTotals } from '../lib/totals';
import { downloadCsv, dtNum } from '../lib/csv';
import type { Invoice, Order, OrderStatus } from '../types';
import { lineName, noteText, optionName } from '../i18n/catalog';
import { tr } from '../i18n';

const ORDER_STATUS: Record<OrderStatus, { label: string; cls: string }> = {
  ouverte: { get label() { return tr("Ouverte"); }, cls: 'bg-amber-100 text-amber-800' },
  payee: { get label() { return tr("Payée"); }, cls: 'bg-emerald-100 text-emerald-800' },
  annulee: { get label() { return tr("Annulée"); }, cls: 'bg-red-100 text-red-700' },
};

export default function History() {
  const [tab, setTab] = useState<'orders' | 'invoices' | 'log'>('orders');
  const [from, setFrom] = useState(serviceDay());
  const [to, setTo] = useState(serviceDay());
  return (
    <div className="p-6">
      <PageHeader
        title={tr("Historique & traçabilité")}
        subtitle={tr("Aucune vente n’est supprimée : elle s’annule avec un motif")}
        actions={
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'orders', label: tr("Commandes") },
              { value: 'invoices', label: tr("Factures") },
              { value: 'log', label: tr("Journal d’activité") },
            ]}
          />
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input type="date" className={`${inputCls} w-auto`} value={from} onChange={(e) => setFrom(e.target.value)} />
        <span>→</span>
        <input type="date" className={`${inputCls} w-auto`} value={to} onChange={(e) => setTo(e.target.value)} />
        <Button onClick={() => (setFrom(serviceDay()), setTo(serviceDay()))}>{tr("Aujourd’hui")}</Button>
        <Button onClick={() => (setFrom(addDays(serviceDay(), -6)), setTo(serviceDay()))}>{tr("7 jours")}</Button>
      </div>
      {tab === 'orders' && <Orders from={from} to={to} />}
      {tab === 'invoices' && <Invoices from={from} to={to} />}
      {tab === 'log' && <Log from={from} to={to} />}
    </div>
  );
}

function Orders({ from, to }: { from: string; to: string }) {
  const { orders, tables, users, settings } = useApp();
  const [status, setStatus] = useState<'all' | OrderStatus>('all');
  const [waiter, setWaiter] = useState('all');
  const [table, setTable] = useState('all');
  const [q, setQ] = useState('');
  const [detail, setDetail] = useState<Order | null>(null);
  const list = useMemo(
    () =>
      orders
        .filter((o) => o.day >= from && o.day <= to && !o.mergedInto)
        .filter((o) => status === 'all' || o.status === status)
        .filter((o) => waiter === 'all' || o.waiterId === waiter)
        .filter((o) => table === 'all' || (table === 'emporter' ? o.type === 'emporter' : o.tableId === table))
        .filter((o) => !q || normalize(`${o.number} ${o.customerName ?? ''} ${orderLabel(o, tables)}`).includes(normalize(q)))
        .sort((a, b) => b.createdAt - a.createdAt),
    [orders, from, to, status, waiter, table, q, tables],
  );
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-60">
          <Search size={18} className="absolute top-1/2 start-3 -translate-y-1/2 text-ink-soft" />
          <input className={`${inputCls} ps-10`} placeholder={tr("N°, client, table…")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className={`${inputCls} w-44`} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="all">{tr("Tous statuts")}</option>
          <option value="ouverte">{tr("Ouvertes")}</option>
          <option value="payee">{tr("Payées")}</option>
          <option value="annulee">{tr("Annulées")}</option>
        </select>
        <select className={`${inputCls} w-44`} value={waiter} onChange={(e) => setWaiter(e.target.value)}>
          <option value="all">{tr("Tous serveurs")}</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <select className={`${inputCls} w-40`} value={table} onChange={(e) => setTable(e.target.value)}>
          <option value="all">{tr("Toutes tables")}</option>
          <option value="emporter">{tr("À emporter")}</option>
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <span className="text-sm text-ink-soft">{list.length} {tr("commande(s)")}</span>
      </div>
      <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-cream-100 text-start text-xs tracking-wide text-ink-soft uppercase">
            <tr>
              <th className="px-4 py-3">{tr("N°")}</th>
              <th className="px-4 py-3">{tr("Ouverture")}</th>
              <th className="px-4 py-3">{tr("Table / type")}</th>
              <th className="px-4 py-3">{tr("Serveur")}</th>
              <th className="px-4 py-3">{tr("Articles")}</th>
              <th className="px-4 py-3">{tr("Statut")}</th>
              <th className="px-4 py-3 text-end">{tr("Total")}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((o) => (
              <tr key={o.id} className="cursor-pointer border-t border-cream-100 hover:bg-cream-50" onClick={() => setDetail(o)}>
                <td className="px-4 py-2.5 font-semibold">#{o.number}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-ink-soft">{dateTime(o.createdAt)}</td>
                <td className="px-4 py-2.5">{orderLabel(o, tables)}</td>
                <td className="px-4 py-2.5">{userName(users, o.waiterId)}</td>
                <td className="px-4 py-2.5 text-ink-soft">{o.lines.filter((l) => l.status !== 'annulee').reduce((s, l) => s + l.qty, 0)}</td>
                <td className="px-4 py-2.5">
                  <Badge className={ORDER_STATUS[o.status].cls}>{ORDER_STATUS[o.status].label}</Badge>
                </td>
                <td className="px-4 py-2.5 text-end font-semibold tabular-nums">{money(orderTotals(o, settings).total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{tr("Aucune commande sur la période.")}</p>}
      </Card>
      {detail && <OrderDetail orderId={detail.id} onClose={() => setDetail(null)} />}
    </>
  );
}

function OrderDetail({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { orders, tables, users, invoices, settings } = useApp();
  const order = orders.find((o) => o.id === orderId);
  if (!order) return null;
  const totals = orderTotals(order, settings);
  const invs = invoices.filter((i) => i.orderId === order.id);
  return (
    <Modal title={tr("Commande #{0} · {1}", [order.number, orderLabel(order, tables)])} onClose={onClose} width="max-w-3xl">
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        <Badge className={ORDER_STATUS[order.status].cls}>{ORDER_STATUS[order.status].label}</Badge>
        <Badge>{tr("Serveur :")} {userName(users, order.waiterId)}</Badge>
        <Badge>{tr("Ouverte :")} {dateTime(order.createdAt)}</Badge>
        {order.closedAt && <Badge>{tr("Clôturée :")} {dateTime(order.closedAt)}</Badge>}
        {order.cancelReason && <Badge className="bg-red-100 text-red-700">{tr("Motif :")} {order.cancelReason}</Badge>}
      </div>
      <table className="mb-4 w-full text-sm">
        <tbody>
          {order.lines.map((l) => (
            <tr key={l.id} className={`border-t border-cream-100 ${l.status === 'annulee' ? 'text-ink-soft line-through' : ''}`}>
              <td className="py-1.5 pe-2 tabular-nums">{l.qty}×</td>
              <td className="py-1.5">
                {lineName(l)}
                {l.options.length > 0 && <span className="text-xs text-ink-soft"> · {l.options.map((o) => optionName(o)).join(', ')}</span>}
                {l.note && <span className="text-xs text-rust-700"> · {noteText(l.note)}</span>}
                {l.cancelReason && <span className="ms-1 text-xs text-red-700 no-underline">({l.cancelReason} {tr("– validé par")} {userName(users, l.cancelledBy)})</span>}
              </td>
              <td className="py-1.5 text-xs text-ink-soft">{l.sentAt ? time(l.sentAt) : ''}</td>
              <td className="py-1.5 text-end tabular-nums">{l.offered ? tr("Offert") : money(l.unitPrice * l.qty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mb-4 space-y-1 text-sm">
        {totals.discount > 0 && (
          <div className="flex justify-between text-emerald-700">
            <span>
              {tr("Remise (")}{order.discount?.reason}{tr(", validée par")} {userName(users, order.discount?.approvedBy)})
            </span>
            <span>−{money(totals.discount)}</span>
          </div>
        )}
        <div className="flex justify-between text-base font-semibold">
          <span>{tr("Total")}</span>
          <span>{money(totals.total)}</span>
        </div>
      </div>
      <h3 className="mb-2 font-semibold">{tr("Factures")}</h3>
      {invs.length === 0 && <p className="text-sm text-ink-soft">{tr("Aucune facture.")}</p>}
      {invs.map((i) => (
        <InvoiceRow key={i.id} inv={i} />
      ))}
    </Modal>
  );
}

function InvoiceRow({ inv }: { inv: Invoice }) {
  const user = useCurrentUser()!;
  const users = useApp((s) => s.users);
  const cancel = useApp((s) => s.cancelInvoice);
  const refund = async () => {
    const reason = await askReason({ title: tr("Annuler / rembourser la facture {0}", [inv.number]), options: [tr("Erreur d’encaissement"), tr("Client mécontent"), tr("Double paiement"), tr("Erreur de mode de paiement")] });
    if (!reason) return;
    const approver = await askApproval(tr("Remboursement de {0}", [money(inv.total)]));
    if (!approver) return;
    const r = cancel(inv.id, reason, approver.id);
    if (!r.ok) return toast(tr(r.error), 'error');
    toast(tr("Facture annulée et remboursement enregistré"));
  };
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-cream-100 py-2 text-sm">
      <span className="font-semibold">{tr("N°")} {inv.number}</span>
      <span className="text-ink-soft">{dateTime(inv.at)}</span>
      <span className="text-ink-soft">{inv.tenders.map((t) => `${PAYMENT_LABEL[t.method]} ${money(t.amount)}`).join(' + ') || tr("Offert")}</span>
      {inv.partLabel && <Badge>{inv.partLabel}</Badge>}
      {inv.status === 'annulee' && (
        <Badge className="bg-red-100 text-red-700">
          {tr("Annulée –")} {inv.cancelReason} ({userName(users, inv.cancelledBy)})
        </Badge>
      )}
      <span className="ms-auto font-semibold tabular-nums">{money(inv.total)}</span>
      <Button size="sm" icon={<Printer size={16} />} onClick={() => printReceipt(inv.id)}>
        {inv.printCount > 0 ? tr("Duplicata") : tr("Imprimer")}
      </Button>
      {inv.status === 'valide' && (can(user, 'approve') || can(user, 'cash')) && (
        <Button size="sm" variant="danger" icon={<RotateCcw size={16} />} onClick={refund}>
          {tr("Annuler / rembourser")}
        </Button>
      )}
    </div>
  );
}

function Invoices({ from, to }: { from: string; to: string }) {
  const { invoices, users } = useApp();
  const list = invoices.filter((i) => i.day >= from && i.day <= to).sort((a, b) => b.at - a.at);
  const total = list.filter((i) => i.status === 'valide').reduce((s, i) => s + i.total, 0);
  const exportCsv = () =>
    downloadCsv(`factures-${from}_${to}.csv`, [
      ['N°', 'Date', 'Table', 'Serveur', 'Caissier', 'Total TTC (DT)', 'TVA (DT)', 'Remise (DT)', 'Paiement', 'Statut', 'Motif annulation'],
      ...list.map((i) => [
        i.number, dateTime(i.at), i.tableLabel, userName(users, i.waiterId), userName(users, i.cashierId), dtNum(i.total), dtNum(i.tva), dtNum(i.discount),
        i.tenders.map((t) => `${PAYMENT_LABEL[t.method]} ${dtNum(t.amount)}`).join(' + '), i.status, i.cancelReason ?? '',
      ]),
    ]);
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm text-ink-soft">
          {list.length} {tr("facture(s) · total valide")} <b className="text-ink">{money(total)}</b>
        </span>
        <Button icon={<Download size={18} />} onClick={exportCsv}>
          {tr("Export Excel")}
        </Button>
      </div>
      <Card className="px-5">
        {list.map((i) => (
          <InvoiceRow key={i.id} inv={i} />
        ))}
        {list.length === 0 && <p className="py-6 text-center text-sm text-ink-soft">{tr("Aucune facture sur la période.")}</p>}
      </Card>
    </>
  );
}

function Log({ from, to }: { from: string; to: string }) {
  const { logs, users } = useApp();
  const [who, setWho] = useState('all');
  const [q, setQ] = useState('');
  const fromTs = new Date(`${from}T00:00:00`).getTime();
  const toTs = new Date(`${addDays(to, 1)}T06:00:00`).getTime();
  const list = logs
    .filter((l) => l.at >= fromTs && l.at < toTs)
    .filter((l) => who === 'all' || l.userId === who)
    .filter((l) => !q || normalize(`${l.action} ${l.details}`).includes(normalize(q)))
    .slice()
    .reverse();
  const exportCsv = () =>
    downloadCsv(`journal-${from}_${to}.csv`, [['Date', 'Utilisateur', 'Action', 'Détail'], ...list.map((l) => [dateTime(l.at), userName(users, l.userId), l.action, l.details])]);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-72">
          <Search size={18} className="absolute top-1/2 start-3 -translate-y-1/2 text-ink-soft" />
          <input className={`${inputCls} ps-10`} placeholder={tr("Annulation, remise, connexion…")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className={`${inputCls} w-52`} value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="all">{tr("Tous les utilisateurs")}</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <span className="text-sm text-ink-soft">{list.length} {tr("évènement(s)")}</span>
        <div className="flex-1" />
        <Button icon={<Download size={18} />} onClick={exportCsv}>
          {tr("Export Excel")}
        </Button>
      </div>
      <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-cream-100 text-start text-xs tracking-wide text-ink-soft uppercase">
            <tr>
              <th className="px-4 py-3">{tr("Date")}</th>
              <th className="px-4 py-3">{tr("Qui")}</th>
              <th className="px-4 py-3">{tr("Action")}</th>
              <th className="px-4 py-3">{tr("Détail")}</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 500).map((l) => (
              <tr key={l.id} className="border-t border-cream-100">
                <td className="px-4 py-2 whitespace-nowrap text-ink-soft">{dateTime(l.at)}</td>
                <td className="px-4 py-2 whitespace-nowrap">{userName(users, l.userId)}</td>
                <td className="px-4 py-2 font-medium whitespace-nowrap">{l.action}</td>
                <td className="px-4 py-2 text-ink-soft">{l.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{tr("Aucun évènement.")}</p>}
      </Card>
    </>
  );
}
