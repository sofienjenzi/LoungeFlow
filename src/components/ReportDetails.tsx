import { useMemo, useState } from 'react';
import { useApp } from '../store/store';
import { Segmented, Toggle } from './ui';
import { money } from '../lib/format';
import { STATION_LABEL } from '../lib/permissions';
import { userName } from '../lib/labels';
import { REPORT_DETAIL_KEYS, salesDetails, type DetailRow, type SalesDetails } from '../lib/reports';
import { dn, tr } from '../i18n';
import { lineName } from '../i18n/catalog';
import type { Category, Invoice, ReportDetailKey, ReportDetails, Station, User } from '../types';

/** Titre d'un détail (onglet, section du ticket) */
export function detailTitle(k: ReportDetailKey) {
  return { categories: tr('Par catégorie'), products: tr('Par produit'), waiters: tr('Par serveur'), stations: tr('Par poste') }[k];
}

/** Libellé d'une ligne de détail dans la langue de l'appareil */
export function detailLabel(k: ReportDetailKey, row: DetailRow, ref: { categories: Category[]; users: User[] }) {
  if (k === 'products') return lineName({ productId: row.id, name: row.name });
  if (k === 'categories') return dn(ref.categories.find((c) => c.id === row.id)) || row.name;
  if (k === 'waiters') return userName(ref.users, row.id);
  return STATION_LABEL[row.id as Station] ?? row.name;
}

export function useSalesDetails(invoices: Invoice[]): SalesDetails {
  const products = useApp((s) => s.products);
  const categories = useApp((s) => s.categories);
  const users = useApp((s) => s.users);
  return useMemo(() => salesDetails(invoices, { products, categories, users }), [invoices, products, categories, users]);
}

/**
 * Détail des ventes d'une clôture : par catégorie (type de produit), produit, serveur ou poste.
 * Avec `onInclude`, permet aussi de choisir les détails imprimés sur le rapport et envoyés par email.
 */
export function ReportDetailsPanel({ invoices, include, onInclude }: { invoices: Invoice[]; include?: ReportDetails; onInclude?: (v: ReportDetails) => void }) {
  const details = useSalesDetails(invoices);
  const categories = useApp((s) => s.categories);
  const users = useApp((s) => s.users);
  const [tab, setTab] = useState<ReportDetailKey>('categories');
  const rows = details[tab];
  const total = rows.reduce((s, r) => s + r.amount, 0);

  return (
    <div className="rounded-2xl border border-cream-200 bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{tr('Détail des ventes')}</span>
        <Segmented
          value={tab}
          onChange={setTab}
          options={REPORT_DETAIL_KEYS.map((k) => ({ value: k, label: { categories: tr('Catégories'), products: tr('Produits'), waiters: tr('Serveurs'), stations: tr('Postes') }[k] }))}
        />
      </div>
      <div className="max-h-64 overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-surface text-xs text-ink-soft uppercase">
            <tr>
              <th className="py-1.5 text-start">{detailTitle(tab)}</th>
              <th className="py-1.5 text-end">{tab === 'waiters' ? tr('Tickets') : tr('Qté')}</th>
              <th className="py-1.5 text-end">{tr('Montant')}</th>
              <th className="w-24 py-1.5 text-end">%</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-cream-100">
                <td className="py-1.5">{detailLabel(tab, r, { categories, users })}</td>
                <td className="py-1.5 text-end tabular-nums">{r.qty}</td>
                <td className="py-1.5 text-end font-medium tabular-nums">{money(r.amount)}</td>
                <td className="py-1.5 text-end">
                  <div className="ms-auto flex w-20 items-center gap-1.5">
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-cream-200">
                      <span className="block h-full rounded-full bg-rust-500" style={{ width: `${total ? (r.amount / total) * 100 : 0}%` }} />
                    </span>
                    <span className="w-8 text-xs text-ink-soft tabular-nums">{total ? Math.round((r.amount / total) * 100) : 0}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-cream-300 font-semibold">
                <td className="py-1.5">{tr('Total')}</td>
                <td />
                <td className="py-1.5 text-end tabular-nums">{money(total)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
        {rows.length === 0 && <p className="py-4 text-center text-sm text-ink-soft">{tr('Aucune vente.')}</p>}
      </div>
      {onInclude && include && (
        <div className="mt-3 border-t border-cream-100 pt-3">
          <div className="mb-2 text-xs font-medium text-ink-soft">{tr('Inclure dans le rapport imprimé et l’email :')}</div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {REPORT_DETAIL_KEYS.map((k) => (
              <Toggle key={k} checked={!!include[k]} onChange={(v) => onInclude({ ...include, [k]: v })} label={detailTitle(k)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
