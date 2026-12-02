import type { OrderLine, Station } from '../types';
import { useApp } from '../store/store';
import { printElements } from '../lib/print';
import { orderLabel, userName } from '../lib/labels';
import { orderPaid, orderTotals } from '../lib/totals';
import { cashSummary, daySummary, DEFAULT_REPORT_DETAILS, salesDetails } from '../lib/reports';
import { BillTicket, PrepTicket, ReceiptTicket, XTicket, ZDayTicket } from './tickets';
import { apiFetch, useSync } from '../sync/client';

const S = () => useApp.getState();

export function printReceipt(invoiceId: string) {
  const s = S();
  const inv = s.invoices.find((i) => i.id === invoiceId);
  if (!inv) return;
  const duplicate = inv.printCount > 0;
  printElements(
    [<ReceiptTicket invoice={inv} settings={s.settings} waiter={userName(s.users, inv.waiterId)} cashier={userName(s.users, inv.cashierId)} duplicate={duplicate} />],
    s.settings.paperWidth,
  );
  s.markInvoicePrinted(invoiceId);
}

export function printBill(orderId: string) {
  const s = S();
  const order = s.orders.find((o) => o.id === orderId);
  if (!order) return;
  printElements(
    [
      <BillTicket
        order={order}
        label={orderLabel(order, s.tables)}
        totals={orderTotals(order, s.settings)}
        paid={orderPaid(order, s.invoices)}
        settings={s.settings}
        waiter={userName(s.users, order.waiterId)}
      />,
    ],
    s.settings.paperWidth,
  );
  s.log('Addition imprimée', `#${order.number} – ${orderLabel(order, s.tables)}`);
}

/** Un ticket par poste de préparation, imprimés à la suite */
export function printPrep(orderId: string, lines: OrderLine[], reprint = false) {
  const s = S();
  const order = s.orders.find((o) => o.id === orderId);
  if (!order || lines.length === 0) return;
  const stations: Station[] = ['bar', 'cuisine', 'chicha'];
  const els = stations
    .map((st) => ({ st, ls: lines.filter((l) => l.station === st) }))
    .filter((x) => x.ls.length > 0)
    .map((x) => (
      <PrepTicket key={x.st} station={x.st} order={order} label={orderLabel(order, s.tables)} lines={x.ls} waiter={userName(s.users, order.waiterId)} reprint={reprint} />
    ));
  printElements(els, s.settings.paperWidth);
}

/**
 * Réimpression d'un bon de préparation : sur l'imprimante du poste (le serveur imprime, sans fenêtre).
 * Seuls les postes sans imprimante configurée (ou un appareil hors ligne) passent par l'impression de cet appareil.
 */
export async function reprintPrep(orderId: string, lines: OrderLine[]): Promise<'printer' | 'device' | 'none'> {
  const live = lines.filter((l) => l.status !== 'annulee');
  if (live.length === 0) return 'none';
  if (useSync.getState().status === 'online') {
    try {
      const res = await apiFetch('/api/print/prep', { method: 'POST', body: JSON.stringify({ orderId, lineIds: live.map((l) => l.id), reprint: true }) });
      if (res.ok) {
        const { unconfigured } = (await res.json()) as { unconfigured: Station[] };
        const rest = live.filter((l) => unconfigured.includes(l.station));
        if (rest.length === 0) return 'printer';
        printPrep(orderId, rest, true);
        return 'device';
      }
    } catch {
      /* serveur injoignable : impression depuis cet appareil */
    }
  }
  printPrep(orderId, live, true);
  return 'device';
}

/** Rapport X : caisse d'une personne (en cours ou clôturée) */
export function printX(sessionId: string, duplicate = false) {
  const s = S();
  const session = s.cashSessions.find((c) => c.id === sessionId);
  if (!session) return;
  printElements(
    [
      <XTicket
        session={session}
        summary={cashSummary(session, s.invoices)}
        settings={s.settings}
        owner={userName(s.users, session.ownerId ?? session.openedBy)}
        closedBy={userName(s.users, session.closedBy)}
        validatedBy={session.validatedBy ? userName(s.users, session.validatedBy) : undefined}
        duplicate={duplicate}
        details={salesDetails(s.invoices.filter((i) => i.cashSessionId === session.id), s)}
        include={session.details ?? s.settings.reportDetails ?? DEFAULT_REPORT_DETAILS}
      />,
    ],
    s.settings.paperWidth,
  );
  if (duplicate) s.log('Réimpression X (DUPLICATA)', `X n°${session.xNumber}`);
}

/** Rapport Z : clôture de journée */
export function printZ(zId: string, duplicate = false) {
  const s = S();
  const z = s.zReports.find((x) => x.id === zId);
  if (!z) return;
  const sessions = s.cashSessions.filter((c) => z.sessionIds.includes(c.id));
  printElements(
    [
      <ZDayTicket
        z={z}
        summary={daySummary(sessions, s.invoices)}
        settings={s.settings}
        by={userName(s.users, z.by)}
        names={(id) => userName(s.users, id)}
        duplicate={duplicate}
        details={salesDetails(s.invoices.filter((i) => z.sessionIds.includes(i.cashSessionId)), s)}
        include={z.details ?? s.settings.reportDetails ?? DEFAULT_REPORT_DETAILS}
      />,
    ],
    s.settings.paperWidth,
  );
  if (duplicate) s.log('Réimpression Z (DUPLICATA)', `Z n°${z.number}`);
}
