import { useMemo, useState, type ReactNode } from 'react';
import { Download, Printer } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { Button, Card, PageHeader, Segmented, Stat, inputCls } from '../components/ui';
import { addDays, dateLabel, daysBetween, duration, hoursDecimal, money, serviceDay, ymd } from '../lib/format';
import { can, FAMILY_LABEL, PAYMENT_LABEL } from '../lib/permissions';
import { ht, METHODS, presenceReport, productCost, salesByProduct } from '../lib/reports';
import { downloadCsv, dtNum } from '../lib/csv';
import type { Family } from '../types';
import { dn } from '../i18n';
import { lineName } from '../i18n/catalog';
import { tr } from '../i18n';

type Period = 'today' | 'yesterday' | '7d' | 'month' | 'custom';

function range(p: Period, from: string, to: string): [string, string] {
  const today = serviceDay();
  if (p === 'today') return [today, today];
  if (p === 'yesterday') return [addDays(today, -1), addDays(today, -1)];
  if (p === '7d') return [addDays(today, -6), today];
  if (p === 'month') {
    const d = new Date();
    return [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), today];
  }
  return [from, to];
}

function Bars({ rows, format = money, color = 'bg-rust-500' }: { rows: { label: ReactNode; value: number; sub?: ReactNode }[]; format?: (v: number) => string; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (rows.length === 0) return <p className="py-4 text-sm text-ink-soft">{tr("Aucune donnée.")}</p>;
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(110px,180px)_1fr_auto] items-center gap-3 text-sm">
          <span className="truncate">{r.label}</span>
          <span className="h-3 overflow-hidden rounded-full bg-cream-200">
            <span className={`block h-full rounded-full ${color}`} style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
          <span className="min-w-24 text-end font-medium tabular-nums">
            {format(r.value)}
            {r.sub && <span className="ms-1 text-xs font-normal text-ink-soft">{r.sub}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

function Columns({ rows, format = money }: { rows: { label: string; value: number }[]; format?: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="flex h-44 items-end gap-1">
      {rows.map((r, i) => (
        <div key={i} className="group flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${r.label} : ${format(r.value)}`}>
          <span className="text-[10px] text-ink-soft opacity-0 group-hover:opacity-100">{format(r.value)}</span>
          <span className="w-full rounded-t-md bg-rust-500" style={{ height: `${(r.value / max) * 100}%`, minHeight: r.value > 0 ? 3 : 0 }} />
          <span className="text-[10px] text-ink-soft">{r.label}</span>
        </div>
      ))}
    </div>
  );
}

const Section = ({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) => (
  <Card className={`p-5 ${className}`}>
    <h3 className="mb-4 font-semibold">{title}</h3>
    {children}
  </Card>
);

export default function Reports() {
  const user = useCurrentUser()!;
  const finance = can(user, 'reports:finance');
  const { invoices, orders, products, categories, stockItems, users, tables, attendance, planning, leaves, settings } = useApp();
  const [period, setPeriod] = useState<Period>('today');
  const [cFrom, setCFrom] = useState(addDays(serviceDay(), -30));
  const [cTo, setCTo] = useState(serviceDay());
  const [from, to] = range(period, cFrom, cTo);
  const days = daysBetween(from, to);

  const r = useMemo(() => {
    const inv = invoices.filter((i) => i.day >= from && i.day <= to);
    const valid = inv.filter((i) => i.status === 'valide');
    const ca = valid.reduce((s, i) => s + i.total, 0);
    const tva = valid.reduce((s, i) => s + i.tva, 0);
    const ord = orders.filter((o) => o.day >= from && o.day <= to && !o.mergedInto);
    const paidOrders = ord.filter((o) => o.status === 'payee');
    const orderCount = paidOrders.length;
    const discounts = valid.reduce((s, i) => s + i.discount, 0);
    const tips = valid.reduce((s, i) => s + i.tip, 0);
    const cancelledLines = ord.flatMap((o) => o.lines.filter((l) => l.status === 'annulee' && !l.cancelReason?.startsWith('Commande vide')));
    const cancelledAmount = cancelledLines.reduce((s, l) => s + l.unitPrice * l.qty, 0);
    const offered = ord.flatMap((o) => o.lines.filter((l) => l.offered && l.status !== 'annulee')).reduce((s, l) => s + l.unitPrice * l.qty, 0);

    const byProduct = salesByProduct(valid).map((p) => {
      const product = products.find((x) => x.id === p.productId);
      const cost = productCost(product, stockItems) * (p.qty + p.offeredQty);
      const revenueHT = ht(p.amount, settings.tvaRate);
      return { ...p, cost, revenueHT, margin: revenueHT - cost };
    });
    const costTotal = byProduct.reduce((s, p) => s + p.cost, 0);

    const byFamily = new Map<Family, number>();
    const byCategory = new Map<string, number>();
    for (const p of byProduct) {
      const cat = categories.find((c) => c.id === p.categoryId);
      if (!cat) continue;
      byFamily.set(cat.family, (byFamily.get(cat.family) ?? 0) + p.amount);
      byCategory.set(dn(cat), (byCategory.get(dn(cat)) ?? 0) + p.amount);
    }

    const byMethod = Object.fromEntries(METHODS.map((m) => [m, 0])) as Record<(typeof METHODS)[number], number>;
    for (const i of valid) for (const t of i.tenders) byMethod[t.method] += t.amount;

    const byHour = Array.from({ length: 24 }, () => 0);
    for (const i of valid) byHour[new Date(i.at).getHours()] += i.total;
    const byDay = days.map((d) => ({ label: dateLabel(d, { day: 'numeric', month: 'numeric' }), value: valid.filter((i) => i.day === d).reduce((s, i) => s + i.total, 0) }));

    const waiters = new Map<string, { ca: number; tickets: number; tables: Set<string>; tips: number }>();
    for (const i of valid) {
      const w = waiters.get(i.waiterId) ?? { ca: 0, tickets: 0, tables: new Set<string>(), tips: 0 };
      w.ca += i.total;
      w.tickets++;
      w.tips += i.tip;
      w.tables.add(i.orderId);
      waiters.set(i.waiterId, w);
    }
    const tableOrders = ord.filter((o) => o.type === 'table' && o.status === 'payee');
    const avgDuration = tableOrders.length ? tableOrders.reduce((s, o) => s + ((o.closedAt ?? o.createdAt) - o.createdAt), 0) / tableOrders.length : 0;
    const rotation = tables.length ? tableOrders.length / (tables.length * days.length) : 0;

    const presence = presenceReport(users, attendance, planning, leaves, settings, days);
    const payroll = presence.reduce((s, p) => s + p.cost, 0);
    const hours = presence.reduce((s, p) => s + p.workedMs, 0);

    return {
      ca, tva, tickets: valid.length, orderCount, discounts, tips, cancelledLines, cancelledAmount, offered, byProduct, costTotal, byFamily, byCategory, byMethod, byHour,
      byDay, waiters, avgDuration, rotation, tableOrders: tableOrders.length, takeaway: ord.filter((o) => o.type === 'emporter' && o.status === 'payee').length,
      payroll, hours, cancelledInvoices: inv.filter((i) => i.status === 'annulee'),
    };
  }, [invoices, orders, products, categories, stockItems, users, tables, attendance, planning, leaves, settings, from, to, days]);

  const caHT = ht(r.ca, settings.tvaRate);
  const sold = r.byProduct.filter((p) => p.qty > 0).sort((a, b) => b.qty - a.qty);
  const neverSold = products.filter((p) => p.available && !r.byProduct.some((x) => x.productId === p.id && x.qty > 0));
  const hoursRows = r.byHour.map((v, h) => ({ label: tr("{0}h", [h]), value: v })).filter((_, h) => h >= 6 || r.byHour[h] > 0);

  const exportCsv = () => {
    const rows: (string | number)[][] = [
      [`Rapport ${settings.name}`, `${from} → ${to}`],
      [],
      ['Indicateur', 'Valeur'],
      ['CA TTC (DT)', dtNum(r.ca)],
      ['CA HT (DT)', dtNum(caHT)],
      ['TVA (DT)', dtNum(r.tva)],
      ['Tickets', r.tickets],
      ['Ticket moyen (DT)', dtNum(r.tickets ? r.ca / r.tickets : 0)],
      ['Commandes', r.orderCount],
      ['Remises (DT)', dtNum(r.discounts)],
      ['Offerts (DT)', dtNum(r.offered)],
      ['Annulations (DT)', dtNum(r.cancelledAmount)],
      ['Coût matière (DT)', dtNum(r.costTotal)],
      ['Marge brute HT (DT)', dtNum(caHT - r.costTotal)],
      ['Masse salariale estimée (DT)', dtNum(r.payroll)],
      [],
      ['Mode de paiement', 'Montant (DT)'],
      ...METHODS.map((m) => [PAYMENT_LABEL[m], dtNum(r.byMethod[m])]),
      [],
      ['Catégorie', 'CA TTC (DT)'],
      ...[...r.byCategory.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, dtNum(v)]),
      [],
      ['Serveur', 'CA TTC (DT)', 'Tickets', 'Tables', 'Pourboires (DT)'],
      ...[...r.waiters.entries()].map(([id, w]) => [users.find((u) => u.id === id)?.name ?? id, dtNum(w.ca), w.tickets, w.tables.size, dtNum(w.tips)]),
      [],
      ['Produit', 'Quantité', 'CA TTC (DT)', 'CA HT (DT)', 'Coût matière (DT)', 'Marge HT (DT)'],
      ...sold.map((p) => [p.name, Math.round(p.qty * 100) / 100, dtNum(p.amount), dtNum(p.revenueHT), dtNum(p.cost), dtNum(p.margin)]),
    ];
    downloadCsv(`rapport-${from}_${to}.csv`, rows);
  };

  return (
    <div className="p-6">
      <PageHeader
        title={tr("Rapports & tableaux de bord")}
        subtitle={from === to ? dateLabel(from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : tr("Du {0} au {1}", [dateLabel(from), dateLabel(to)])}
        actions={
          <div className="no-print flex flex-wrap gap-2">
            <Button icon={<Download size={18} />} onClick={exportCsv}>
              {tr("Export Excel")}
            </Button>
            <Button icon={<Printer size={18} />} onClick={() => window.print()}>
              {tr("Imprimer / PDF")}
            </Button>
          </div>
        }
      />
      <div className="no-print mb-5 flex flex-wrap items-center gap-3">
        <Segmented
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'today', label: tr("Aujourd’hui") },
            { value: 'yesterday', label: tr("Hier") },
            { value: '7d', label: tr("7 jours") },
            { value: 'month', label: tr("Ce mois") },
            { value: 'custom', label: tr("Personnalisé") },
          ]}
        />
        {period === 'custom' && (
          <>
            <input type="date" className={`${inputCls} w-auto`} value={cFrom} onChange={(e) => setCFrom(e.target.value)} />
            <span>→</span>
            <input type="date" className={`${inputCls} w-auto`} value={cTo} onChange={(e) => setCTo(e.target.value)} />
          </>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label={tr("Chiffre d’affaires TTC")} value={money(r.ca)} sub={tr("HT {0} · TVA {1}", [money(Math.round(caHT)), money(r.tva)])} />
        <Stat label={tr("Tickets")} value={r.tickets} sub={tr("Ticket moyen {0}", [money(r.tickets ? Math.round(r.ca / r.tickets) : 0)])} />
        <Stat label={tr("Commandes")} value={r.orderCount} sub={tr("{0} / commande", [money(r.orderCount ? Math.round(r.ca / r.orderCount) : 0)])} />
        {finance ? (
          <Stat label={tr("Marge brute HT")} value={money(Math.round(caHT - r.costTotal))} sub={tr("Coût matière {0}", [money(Math.round(r.costTotal))])} tone="good" />
        ) : (
          <Stat label={tr("Pourboires")} value={money(r.tips)} />
        )}
        <Stat label={tr("Remises")} value={money(r.discounts)} tone={r.discounts ? 'warn' : 'default'} />
        <Stat label={tr("Offerts")} value={money(r.offered)} />
        <Stat label={tr("Annulations")} value={money(r.cancelledAmount)} sub={tr("{0} article(s) · {1} facture(s)", [r.cancelledLines.length, r.cancelledInvoices.length])} tone={r.cancelledLines.length ? 'bad' : 'default'} />
        <Stat label={tr("Masse salariale estimée")} value={money(r.payroll)} sub={tr("{0} h · {1} % du CA", [hoursDecimal(r.hours), r.ca ? Math.round((r.payroll / r.ca) * 100) : 0])} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {days.length > 1 && (
          <Section title={tr("Chiffre d’affaires par jour")} className="xl:col-span-2">
            <Columns rows={r.byDay} />
          </Section>
        )}
        <Section title={tr("Heures de pointe (CA par heure)")}>
          <Columns rows={hoursRows} />
        </Section>
        <Section title={tr("Modes de paiement")}>
          <Bars rows={METHODS.map((m) => ({ label: PAYMENT_LABEL[m], value: r.byMethod[m], sub: r.ca ? `${Math.round((r.byMethod[m] / r.ca) * 100)} %` : undefined }))} color="bg-ink" />
        </Section>
        <Section title={tr("CA par famille")}>
          <Bars rows={[...r.byFamily.entries()].sort((a, b) => b[1] - a[1]).map(([f, v]) => ({ label: FAMILY_LABEL[f], value: v }))} />
        </Section>
        <Section title={tr("CA par catégorie")}>
          <Bars rows={[...r.byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([c, v]) => ({ label: c, value: v }))} />
        </Section>
        <Section title={tr("Performance par serveur")} className="xl:col-span-2">
          <table className="w-full text-sm">
            <thead className="text-start text-xs text-ink-soft uppercase">
              <tr>
                <th className="py-2">{tr("Serveur")}</th>
                <th className="py-2 text-end">{tr("CA TTC")}</th>
                <th className="py-2 text-end">{tr("Tickets")}</th>
                <th className="py-2 text-end">{tr("Tables / commandes")}</th>
                <th className="py-2 text-end">{tr("Ticket moyen")}</th>
                <th className="py-2 text-end">{tr("Pourboires")}</th>
              </tr>
            </thead>
            <tbody>
              {[...r.waiters.entries()]
                .sort((a, b) => b[1].ca - a[1].ca)
                .map(([id, w]) => (
                  <tr key={id} className="border-t border-cream-100">
                    <td className="py-2 font-medium">{users.find((u) => u.id === id)?.name ?? '—'}</td>
                    <td className="py-2 text-end font-semibold tabular-nums">{money(w.ca)}</td>
                    <td className="py-2 text-end tabular-nums">{w.tickets}</td>
                    <td className="py-2 text-end tabular-nums">{w.tables.size}</td>
                    <td className="py-2 text-end tabular-nums">{money(Math.round(w.ca / w.tickets))}</td>
                    <td className="py-2 text-end tabular-nums">{money(w.tips)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          {r.waiters.size === 0 && <p className="py-4 text-sm text-ink-soft">{tr("Aucune vente.")}</p>}
        </Section>
        <Section title={tr("Produits les plus vendus")}>
          <Bars rows={sold.slice(0, 10).map((p) => ({ label: lineName(p), value: p.qty, sub: money(Math.round(p.amount)) }))} format={(v) => `${Math.round(v * 10) / 10}`} />
        </Section>
        <Section title={tr("Produits les moins vendus")}>
          <Bars rows={sold.slice(-10).reverse().map((p) => ({ label: lineName(p), value: p.qty, sub: money(Math.round(p.amount)) }))} format={(v) => `${Math.round(v * 10) / 10}`} color="bg-cream-400" />
          {neverSold.length > 0 && (
            <p className="mt-3 text-xs text-ink-soft">
              {tr("Jamais vendus sur la période (")}{neverSold.length}) : {neverSold.slice(0, 12).map((p) => dn(p)).join(', ')}
              {neverSold.length > 12 ? '…' : ''}
            </p>
          )}
        </Section>
        {finance && (
          <Section title={tr("Marges et coûts matière par produit")} className="xl:col-span-2">
            <table className="w-full text-sm">
              <thead className="text-start text-xs text-ink-soft uppercase">
                <tr>
                  <th className="py-2">{tr("Produit")}</th>
                  <th className="py-2 text-end">{tr("Qté")}</th>
                  <th className="py-2 text-end">{tr("CA HT")}</th>
                  <th className="py-2 text-end">{tr("Coût matière")}</th>
                  <th className="py-2 text-end">{tr("Marge")}</th>
                  <th className="py-2 text-end">{tr("Taux")}</th>
                </tr>
              </thead>
              <tbody>
                {r.byProduct
                  .filter((p) => p.qty > 0)
                  .sort((a, b) => b.margin - a.margin)
                  .slice(0, 20)
                  .map((p) => (
                    <tr key={p.productId} className="border-t border-cream-100">
                      <td className="py-2">{lineName(p)}</td>
                      <td className="py-2 text-end tabular-nums">{Math.round(p.qty * 10) / 10}</td>
                      <td className="py-2 text-end tabular-nums">{money(Math.round(p.revenueHT))}</td>
                      <td className="py-2 text-end tabular-nums text-ink-soft">{money(Math.round(p.cost))}</td>
                      <td className="py-2 text-end font-semibold tabular-nums">{money(Math.round(p.margin))}</td>
                      <td className="py-2 text-end tabular-nums">{p.revenueHT ? `${Math.round((p.margin / p.revenueHT) * 100)} %` : '—'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </Section>
        )}
        <Section title={tr("Occupation des tables")}>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-cream-100 p-3">
              <div className="text-ink-soft">{tr("Commandes sur table")}</div>
              <div className="text-xl font-semibold">{r.tableOrders}</div>
            </div>
            <div className="rounded-xl bg-cream-100 p-3">
              <div className="text-ink-soft">{tr("À emporter")}</div>
              <div className="text-xl font-semibold">{r.takeaway}</div>
            </div>
            <div className="rounded-xl bg-cream-100 p-3">
              <div className="text-ink-soft">{tr("Rotation moyenne / table / jour")}</div>
              <div className="text-xl font-semibold">{r.rotation.toFixed(1)}</div>
            </div>
            <div className="rounded-xl bg-cream-100 p-3">
              <div className="text-ink-soft">{tr("Durée moyenne d’occupation")}</div>
              <div className="text-xl font-semibold">{duration(r.avgDuration)}</div>
            </div>
          </div>
        </Section>
        <Section title={tr("Présence & masse salariale")}>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span>{tr("Heures travaillées")}</span>
              <span className="font-semibold tabular-nums">{hoursDecimal(r.hours)} {tr("h")}</span>
            </div>
            <div className="flex justify-between">
              <span>{tr("Masse salariale estimée")}</span>
              <span className="font-semibold tabular-nums">{money(r.payroll)}</span>
            </div>
            <div className="flex justify-between">
              <span>{tr("CA par heure travaillée")}</span>
              <span className="font-semibold tabular-nums">{money(r.hours ? Math.round(r.ca / (r.hours / 3600000)) : 0)}</span>
            </div>
            <p className="pt-2 text-xs text-ink-soft">{tr("Détail par employé et export paie : Personnel › Rapport / paie.")}</p>
          </div>
        </Section>
      </div>
    </div>
  );
}
