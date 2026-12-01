/** Contenu des emails de rapport X (caisse d'une personne) et Z (journée) */
import type { Data } from '../src/store/core';
import type { CashSession, Invoice, ReportDetails, ZReport } from '../src/types';
import { cashSummary, daySummary, DEFAULT_REPORT_DETAILS, METHODS, REPORT_DETAIL_KEYS, salesDetails } from '../src/lib/reports';
import { dateTime, money } from '../src/lib/format';
import { PAYMENT_LABEL_FR } from '../src/lib/permissions';
import { escapeHtml } from './mail';

interface Mail {
  subject: string;
  text: string;
  html: string;
}

const name = (d: Data, id?: string) => d.users.find((u) => u.id === id)?.name ?? '—';
const owner = (c: CashSession) => c.ownerId ?? c.openedBy;

function render(title: string, rows: [string, string, boolean?][], footer: string[] = []): Omit<Mail, 'subject'> {
  const text = [title, '', ...rows.map(([l, r]) => (l ? (r ? `${l} : ${r}` : l) : '')), '', ...footer].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#3b2620">
<h2 style="color:#8b3a2b;margin:0 0 12px">${escapeHtml(title)}</h2>
<table style="width:100%;border-collapse:collapse;font-size:14px">${rows
    .map(([l, r, b]) =>
      l
        ? `<tr><td style="padding:5px 8px;border-bottom:1px solid #f4e7d9${b ? ';font-weight:bold' : ''}">${escapeHtml(l)}</td><td style="padding:5px 8px;border-bottom:1px solid #f4e7d9;text-align:right${b ? ';font-weight:bold' : ''}">${escapeHtml(r)}</td></tr>`
        : `<tr><td colspan="2" style="padding:6px"></td></tr>`,
    )
    .join('')}</table>
${footer.map((f) => `<p style="font-size:12px;color:#7d6157">${escapeHtml(f)}</p>`).join('')}
</div>`;
  return { text, html };
}

const DETAIL_TITLE = { categories: 'Par catégorie', products: 'Par produit', waiters: 'Par serveur', stations: 'Par poste' } as const;

/** Lignes de détail choisies à la clôture */
function detailRows(d: Data, invoices: Invoice[], include: ReportDetails): [string, string, boolean?][] {
  const det = salesDetails(invoices, d);
  const rows: [string, string, boolean?][] = [];
  for (const k of REPORT_DETAIL_KEYS) {
    if (!include[k] || det[k].length === 0) continue;
    rows.push(['', ''], [DETAIL_TITLE[k], '', true]);
    for (const r of det[k]) rows.push([k === 'waiters' ? `${r.name} (${r.qty} ticket(s))` : `${r.qty} × ${r.name}`, money(r.amount)]);
  }
  return rows;
}

export function xReportMail(d: Data, session: CashSession): Mail {
  const s = cashSummary(session, d.invoices);
  const expected = session.expectedCash ?? s.expectedCash;
  const counted = session.countedCash ?? 0;
  const title = `${d.settings.name} – Rapport X n°${session.xNumber} – caisse de ${name(d, owner(session))}`;
  const rows: [string, string, boolean?][] = [
    ['Ouverture', dateTime(session.openedAt)],
    ['Clôture', session.closedAt ? `${dateTime(session.closedAt)} par ${name(d, session.closedBy)}` : '—'],
    ['', ''],
    ['Tickets', `${s.tickets} (dont ${s.cancelledTickets} annulé(s))`],
    ['Ventes TTC', money(s.sales)],
    ['Remboursements', money(s.refunds)],
    ['CA net TTC', money(s.net), true],
    ['TVA collectée', money(s.tva)],
    ['Remises accordées', money(s.discounts)],
    ['', ''],
    ...METHODS.map((m): [string, string] => [PAYMENT_LABEL_FR[m], money(s.byMethod[m] - s.refundsByMethod[m])]),
    ['Pourboires', money(s.tips)],
    ...detailRows(d, d.invoices.filter((i) => i.cashSessionId === session.id), session.details ?? d.settings.reportDetails ?? DEFAULT_REPORT_DETAILS),
    ['', ''],
    ['Fond de caisse', money(session.openingFloat)],
    ['Espèces attendues', money(expected), true],
    ['Espèces comptées', money(counted), true],
    ['Écart', money(counted - expected), true],
  ];
  return { subject: title, ...render(title, rows, [session.note ? `Note : ${session.note}` : '', 'En attente de validation de la remise par le gérant.'].filter(Boolean)) };
}

export function zReportMail(d: Data, z: ZReport): Mail {
  const sessions = d.cashSessions.filter((c) => z.sessionIds.includes(c.id));
  const s = daySummary(sessions, d.invoices);
  const title = `${d.settings.name} – Rapport Z n°${z.number} – ${dateTime(z.at)}`;
  const rows: [string, string, boolean?][] = [
    ['Clôture par', name(d, z.by)],
    ['', ''],
    ...s.per.map(({ session, summary }): [string, string] => [
      `X n°${session.xNumber ?? '?'} – ${name(d, owner(session))}`,
      `CA ${money(summary.net)} · remis ${money(session.receivedAmount ?? 0)} (validé par ${name(d, session.validatedBy)})`,
    ]),
    ['', ''],
    ['Tickets', `${s.tickets} (dont ${s.cancelledTickets} annulé(s))`],
    ['Ventes TTC', money(s.sales)],
    ['Remboursements', money(s.refunds)],
    ['CA net TTC', money(s.net), true],
    ['Total HT', money(s.net - s.tva)],
    ['TVA collectée', money(s.tva)],
    ['Remises accordées', money(s.discounts)],
    ['', ''],
    ...METHODS.map((m): [string, string] => [PAYMENT_LABEL_FR[m], money(s.byMethod[m] - s.refundsByMethod[m])]),
    ['Pourboires', money(s.tips)],
    ...detailRows(d, d.invoices.filter((i) => z.sessionIds.includes(i.cashSessionId)), z.details ?? d.settings.reportDetails ?? DEFAULT_REPORT_DETAILS),
    ['', ''],
    ['Espèces attendues', money(s.expectedCash)],
    ['Espèces remises au gérant', money(s.receivedCash), true],
    ['Écart', money(s.receivedCash - s.expectedCash), true],
  ];
  return { subject: title, ...render(title, rows, z.note ? [`Note : ${z.note}`] : []) };
}
