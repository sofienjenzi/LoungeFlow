import type { ReactNode } from 'react';
import type { CashSession, Invoice, Order, OrderLine, ReportDetails, Settings, Station, ZReport } from '../types';
import { useApp } from '../store/store';
import { detailLabel, detailTitle } from './ReportDetails';
import { dateTime, money, time } from '../lib/format';
import { PAYMENT_LABEL, STATION_LABEL } from '../lib/permissions';
import type { CashSummary, DaySummary, SalesDetails } from '../lib/reports';
import { METHODS, REPORT_DETAIL_KEYS } from '../lib/reports';
import type { Totals } from '../lib/totals';
import { lineAmount } from '../lib/totals';
import { lineName, noteText, optionName } from '../i18n/catalog';
import { tr } from '../i18n';

function Header({ settings }: { settings: Settings }) {
  return (
    <div className="c">
      <div className="xl">{settings.name}</div>
      {settings.address && <div className="sm">{settings.address}</div>}
      {settings.phone && <div className="sm">{tr("Tél :")} {settings.phone}</div>}
      {settings.taxId && <div className="sm">{tr("MF :")} {settings.taxId}</div>}
    </div>
  );
}

const Row = ({ l, r, b }: { l: ReactNode; r: ReactNode; b?: boolean }) => (
  <div className={`row${b ? ' b' : ''}`}>
    <span>{l}</span>
    <span>{r}</span>
  </div>
);

/** Ticket client / facture */
export function ReceiptTicket({ invoice, settings, waiter, cashier, duplicate }: { invoice: Invoice; settings: Settings; waiter: string; cashier: string; duplicate?: boolean }) {
  return (
    <div>
      <Header settings={settings} />
      {duplicate && <div className="box">{tr("DUPLICATA")}</div>}
      {invoice.status === 'annulee' && <div className="box">{tr("FACTURE ANNULÉE")}</div>}
      <div className="hr" />
      <Row l={<span className="b">{tr("Ticket N°")} {invoice.number}</span>} r={dateTime(invoice.at)} />
      <Row l={invoice.tableLabel} r={tr("Cmd #{0}", [invoice.orderNumber])} />
      <Row l={tr("Serveur : {0}", [waiter])} r={tr("Caisse : {0}", [cashier])} />
      <div className="hr" />
      {invoice.lines.map((l, i) => (
        <div key={i}>
          <Row l={tr("{0} x {1}", [l.qty, lineName(l)])} r={l.offered ? tr("OFFERT") : money(l.total, false)} />
          {l.options.length > 0 && <div className="opt sm">{l.options.join(', ')}</div>}
        </div>
      ))}
      <div className="hr" />
      {invoice.partLabel && (
        <>
          <Row l={tr("Total commande")} r={money(invoice.lines.reduce((s, l) => s + l.total, 0), false)} />
          <Row l={<span className="b">{invoice.partLabel}</span>} r="" />
        </>
      )}
      {invoice.discount > 0 && <Row l={tr("Remise")} r={`-${money(invoice.discount, false)}`} />}
      {invoice.service > 0 && <Row l={tr("Service")} r={money(invoice.service, false)} />}
      <div className="hr2" />
      <div className="row lg">
        <span>{tr("TOTAL TTC")}</span>
        <span>{money(invoice.total)}</span>
      </div>
      <Row l={tr("dont TVA {0} %", [invoice.tvaRate])} r={money(invoice.tva, false)} />
      <Row l={tr("Total HT")} r={money(invoice.total - invoice.tva, false)} />
      <div className="hr" />
      {invoice.tenders.map((t, i) => (
        <Row key={i} l={PAYMENT_LABEL[t.method]} r={money(t.amount, false)} />
      ))}
      {invoice.cashGiven > 0 && <Row l={tr("Espèces reçues")} r={money(invoice.cashGiven, false)} />}
      {invoice.change > 0 && <Row l={tr("Monnaie rendue")} r={money(invoice.change, false)} />}
      {invoice.tip > 0 && <Row l={tr("Pourboire")} r={money(invoice.tip, false)} />}
      <div className="hr" />
      <div className="c sm">{settings.footer}</div>
    </div>
  );
}

/** Addition (pré-note) imprimée à la demande : les articles déjà payés individuellement en sont retirés */
export function BillTicket({ order, label, totals, paid, settings, waiter }: { order: Order; label: string; totals: Totals; paid: number; settings: Settings; waiter: string }) {
  const remaining = Math.max(0, totals.total - paid);
  const lines = order.lines
    .filter((l) => l.status !== 'annulee')
    .map((l) => ({ ...l, qty: order.amountSplit ? l.qty : l.qty - l.paidQty }))
    .filter((l) => l.qty > 0);
  const vat = Math.round((remaining * settings.tvaRate) / (100 + settings.tvaRate));
  return (
    <div>
      <Header settings={settings} />
      <div className="box">{tr("ADDITION")}</div>
      <Row l={<span className="b">{label}</span>} r={dateTime(Date.now())} />
      <Row l={tr("Cmd #{0}", [order.number])} r={tr("Serveur : {0}", [waiter])} />
      <div className="hr" />
      {lines.map((l) => (
        <div key={l.id}>
          <Row l={tr("{0} x {1}", [l.qty, lineName(l)])} r={l.offered ? tr("OFFERT") : money(lineAmount(l), false)} />
          {l.options.length > 0 && <div className="opt sm">{l.options.map((o) => optionName(o)).join(', ')}</div>}
        </div>
      ))}
      <div className="hr" />
      {totals.discount > 0 && <Row l={tr("Remise incluse")} r={order.discount?.kind === 'percent' ? `${order.discount.value} %` : `-${money(totals.discount, false)}`} />}
      {totals.service > 0 && <Row l={tr("Service {0} % inclus", [settings.servicePercent])} r="" />}
      {paid > 0 && order.amountSplit && (
        <>
          <Row l={tr("Total commande")} r={money(totals.total, false)} />
          <Row l={tr("Déjà réglé")} r={`-${money(paid, false)}`} />
        </>
      )}
      <div className="row lg">
        <span>{tr("TOTAL À PAYER")}</span>
        <span>{money(remaining)}</span>
      </div>
      <Row l={tr("dont TVA {0} %", [settings.tvaRate])} r={money(vat, false)} />
      {paid > 0 && !order.amountSplit && <div className="sm">{tr("Les consommations déjà réglées ne figurent plus sur cette addition.")}</div>}
      <div className="hr" />
      <div className="c sm">{tr("Ce document n’est pas une facture")}</div>
    </div>
  );
}

/** Ticket de préparation (bar / cuisine / chicha) */
export function PrepTicket({ station, order, label, lines, waiter, reprint }: { station: Station; order: Order; label: string; lines: OrderLine[]; waiter: string; reprint?: boolean }) {
  const sentAt = lines[0]?.sentAt ?? Date.now();
  return (
    <div>
      <div className="c">
        <span className="inv xl">{STATION_LABEL[station].toUpperCase()}</span>
      </div>
      {reprint && <div className="box">{tr("RÉIMPRESSION")}</div>}
      <div className="hr" />
      <div className="xl c">{label}</div>
      <Row l={tr("Cmd #{0}{1}", [order.number, lines[0]?.batch && lines[0].batch > 1 ? ` – envoi ${lines[0].batch}` : ''])} r={time(sentAt)} />
      <Row l={tr("Serveur : {0}", [waiter])} r="" />
      <div className="hr2" />
      {lines.map((l) => (
        <div key={l.id} style={{ marginBottom: 4 }}>
          <div className="lg">
            {l.qty} {tr("x")} {lineName(l)}
          </div>
          {l.options.length > 0 && <div className="opt">{l.options.map((o) => optionName(o)).join(' · ')}</div>}
          {l.note && <div className="note b">» {noteText(l.note)}</div>}
        </div>
      ))}
      <div className="hr" />
    </div>
  );
}

/** Détails des ventes choisis à la clôture (catégories, produits, serveurs, postes) */
function DetailsSection({ details, include }: { details?: SalesDetails; include?: ReportDetails }) {
  if (!details || !include) return null;
  const { categories, users } = useApp.getState();
  return (
    <>
      {REPORT_DETAIL_KEYS.filter((k) => include[k] && details[k].length > 0).map((k) => (
        <div key={k}>
          <div className="hr" />
          <div className="b">{detailTitle(k)}</div>
          {details[k].map((r) => (
            <Row
              key={r.id}
              l={k === 'waiters' ? `${detailLabel(k, r, { categories, users })} (${r.qty})` : `${r.qty} x ${detailLabel(k, r, { categories, users })}`}
              r={money(r.amount, false)}
            />
          ))}
        </div>
      ))}
    </>
  );
}

/** Rapport X : clôture de la caisse d'une personne */
export function XTicket({
  session,
  summary,
  settings,
  owner,
  closedBy,
  validatedBy,
  duplicate,
  details,
  include,
}: {
  session: CashSession;
  summary: CashSummary;
  settings: Settings;
  owner: string;
  closedBy: string;
  validatedBy?: string;
  duplicate?: boolean;
  details?: SalesDetails;
  include?: ReportDetails;
}) {
  const expected = session.expectedCash ?? summary.expectedCash;
  const diff = (session.countedCash ?? 0) - expected;
  return (
    <div>
      <Header settings={settings} />
      <div className="box">
        {session.closedAt ? tr("RAPPORT X N°") : tr("RAPPORT X (EN COURS)")} {session.xNumber ?? ''}
      </div>
      {duplicate && <div className="box">{tr("DUPLICATA")}</div>}
      <Row b l={tr("Caisse de")} r={owner} />
      <Row l={tr("Ouverture")} r={dateTime(session.openedAt)} />
      {session.closedAt && <Row l={tr("Clôture")} r={`${dateTime(session.closedAt)} · ${closedBy}`} />}
      <div className="hr" />
      <Row l={tr("Nombre de tickets")} r={summary.tickets} />
      <Row l={tr("dont annulés")} r={summary.cancelledTickets} />
      <Row b l={tr("Ventes TTC")} r={money(summary.sales, false)} />
      <Row l={tr("Remboursements")} r={`-${money(summary.refunds, false)}`} />
      <Row b l={tr("CA net TTC")} r={money(summary.net, false)} />
      <Row l={tr("TVA collectée")} r={money(summary.tva, false)} />
      <Row l={tr("Remises accordées")} r={money(summary.discounts, false)} />
      {summary.service > 0 && <Row l={tr("Service")} r={money(summary.service, false)} />}
      <div className="hr" />
      <div className="b">{tr("Modes de paiement")}</div>
      {METHODS.map((m) => (
        <Row key={m} l={PAYMENT_LABEL[m]} r={money(summary.byMethod[m] - summary.refundsByMethod[m], false)} />
      ))}
      <Row l={tr("Pourboires")} r={money(summary.tips, false)} />
      <DetailsSection details={details} include={include} />
      <div className="hr" />
      <div className="b">{tr("Tiroir-caisse (espèces)")}</div>
      <Row l={tr("Fond de caisse")} r={money(session.openingFloat, false)} />
      <Row l={tr("+ Ventes espèces")} r={money(summary.byMethod.especes, false)} />
      <Row l={tr("+ Pourboires espèces")} r={money(summary.tips, false)} />
      <Row l={tr("+ Entrées")} r={money(summary.entries, false)} />
      <Row l={tr("- Sorties")} r={money(summary.exits, false)} />
      <Row l={tr("- Remboursements")} r={money(summary.refundsByMethod.especes, false)} />
      <Row b l={tr("Attendu")} r={money(expected, false)} />
      {session.countedCash !== undefined && (
        <>
          <Row b l={tr("Compté")} r={money(session.countedCash, false)} />
          <Row b l={tr("ÉCART")} r={`${diff > 0 ? '+' : ''}${money(diff, false)}`} />
        </>
      )}
      {session.note && <div className="sm">{tr("Note :")} {session.note}</div>}
      {session.validatedAt && (
        <>
          <div className="hr" />
          <Row b l={tr("Validé par")} r={validatedBy ?? ''} />
          <Row l={tr("Montant remis")} r={money(session.receivedAmount ?? 0, false)} />
          <Row l={tr("Le")} r={dateTime(session.validatedAt)} />
        </>
      )}
      <div className="hr" />
      <div className="c sm">{tr("Imprimé le")} {dateTime(Date.now())}</div>
    </div>
  );
}

/** Rapport Z : clôture de journée, toutes caisses confondues */
export function ZDayTicket({
  z,
  summary,
  settings,
  by,
  names,
  duplicate,
  details,
  include,
}: {
  z: ZReport;
  summary: DaySummary;
  settings: Settings;
  by: string;
  names: (id?: string) => string;
  duplicate?: boolean;
  details?: SalesDetails;
  include?: ReportDetails;
}) {
  return (
    <div>
      <Header settings={settings} />
      <div className="box">{tr("RAPPORT Z N°")} {z.number}</div>
      {duplicate && <div className="box">{tr("DUPLICATA")}</div>}
      <Row l={tr("Clôture")} r={dateTime(z.at)} />
      <Row l={tr("Par")} r={by} />
      <div className="hr" />
      <div className="b">{tr("Caisses")}</div>
      {summary.per.map(({ session, summary: s }) => (
        <div key={session.id}>
          <Row b l={tr("X{0} · {1}", [session.xNumber ?? '', names(session.ownerId)])} r={money(s.net, false)} />
          <Row l={tr("Espèces remises")} r={money(session.receivedAmount ?? session.countedCash ?? 0, false)} />
        </div>
      ))}
      <div className="hr" />
      <Row l={tr("Nombre de tickets")} r={summary.tickets} />
      <Row l={tr("dont annulés")} r={summary.cancelledTickets} />
      <Row b l={tr("Ventes TTC")} r={money(summary.sales, false)} />
      <Row l={tr("Remboursements")} r={`-${money(summary.refunds, false)}`} />
      <Row b l={tr("CA net TTC")} r={money(summary.net, false)} />
      <Row l={tr("TVA collectée")} r={money(summary.tva, false)} />
      <Row l={tr("Total HT")} r={money(summary.net - summary.tva, false)} />
      <Row l={tr("Remises accordées")} r={money(summary.discounts, false)} />
      {summary.service > 0 && <Row l={tr("Service")} r={money(summary.service, false)} />}
      <div className="hr" />
      <div className="b">{tr("Modes de paiement")}</div>
      {METHODS.map((m) => (
        <Row key={m} l={PAYMENT_LABEL[m]} r={money(summary.byMethod[m] - summary.refundsByMethod[m], false)} />
      ))}
      <Row l={tr("Pourboires")} r={money(summary.tips, false)} />
      <DetailsSection details={details} include={include} />
      <div className="hr" />
      <div className="b">{tr("Espèces")}</div>
      <Row l={tr("Fonds de caisse")} r={money(summary.openingFloat, false)} />
      <Row l={tr("Attendu")} r={money(summary.expectedCash, false)} />
      <Row l={tr("Compté")} r={money(summary.countedCash, false)} />
      <Row b l={tr("Remis au gérant")} r={money(summary.receivedCash, false)} />
      <Row b l={tr("ÉCART")} r={`${summary.receivedCash - summary.expectedCash > 0 ? '+' : ''}${money(summary.receivedCash - summary.expectedCash, false)}`} />
      {z.note && <div className="sm">{tr("Note :")} {z.note}</div>}
      <div className="hr" />
      <div className="c sm">{tr("Imprimé le")} {dateTime(Date.now())}</div>
    </div>
  );
}
