import { useMemo, useState } from 'react';
import { ClipboardList, Download, PackageMinus, PackagePlus, Pencil, Plus, Trash, TriangleExclamationPoint } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { askConfirm, toast } from '../store/ui';
import { Badge, Button, Card, Field, IconButton, Modal, MoneyInput, NumberInput, PageHeader, Segmented, Stat, inputCls } from '../components/ui';
import { dateTime, money } from '../lib/format';
import { AREA_LABEL, can, stockAreaForRole } from '../lib/permissions';
import { userName } from '../lib/labels';
import { downloadCsv, dtNum } from '../lib/csv';
import { uid } from '../lib/id';
import type { StockArea, StockItem, StockMovementType, StockUnit, Supplier } from '../types';
import { tr } from '../i18n';
import { translated } from '../lib/permissions';

const MOVE_LABEL: Record<StockMovementType, string> = translated({
  vente: 'Vente',
  annulation: 'Annulation (retour)',
  achat: 'Achat / livraison',
  perte: 'Perte',
  casse: 'Casse',
  'conso-interne': 'Conso. interne',
  offert: 'Offert',
  inventaire: 'Écart d’inventaire',
  ajustement: 'Ajustement',
});

const fmtQty = (q: number, unit: StockUnit) => {
  if (unit === 'g' && Math.abs(q) >= 1000) return `${(q / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} kg`;
  if (unit === 'ml' && Math.abs(q) >= 1000) return `${(q / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} L`;
  return `${q.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ${unit}`;
};

export default function Stock() {
  const user = useCurrentUser()!;
  const fixedArea = stockAreaForRole(user.role);
  const full = can(user, 'stock:all');
  const { stockItems, stockMovements, suppliers, users } = useApp();
  const [area, setArea] = useState<'all' | StockArea>(fixedArea ?? 'all');
  const [tab, setTab] = useState<'items' | 'moves' | 'suppliers'>('items');
  const [entry, setEntry] = useState<StockItem | null>(null);
  const [exit, setExit] = useState<StockItem | null>(null);
  const [edit, setEdit] = useState<StockItem | null>(null);
  const [inventory, setInventory] = useState(false);

  const items = useMemo(
    () => stockItems.filter((i) => area === 'all' || i.area === area).sort((a, b) => a.area.localeCompare(b.area) || a.name.localeCompare(b.name)),
    [stockItems, area],
  );
  const low = items.filter((i) => i.qty <= i.alertThreshold);
  const out = items.filter((i) => i.qty <= 0);
  const value = items.reduce((s, i) => s + Math.max(0, i.qty) * i.unitCost, 0);

  const exportCsv = () =>
    downloadCsv(`stock-${new Date().toISOString().slice(0, 10)}.csv`, [
      ['Article', 'Zone', 'Quantité', 'Unité', 'Seuil alerte', 'Coût unitaire (DT)', 'Valeur (DT)'],
      ...items.map((i) => [i.name, AREA_LABEL[i.area], i.qty, i.unit, i.alertThreshold, dtNum(i.unitCost), dtNum(i.qty * i.unitCost)]),
    ]);

  return (
    <div className="p-6">
      <PageHeader
        title={fixedArea ? tr("Stock {0}", [AREA_LABEL[fixedArea].toLowerCase()]) : tr("Stock & ressources")}
        subtitle={tr("Mis à jour automatiquement à chaque vente selon les fiches recettes")}
        actions={
          <>
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'items', label: tr("Inventaire") },
                { value: 'moves', label: tr("Mouvements") },
                ...(full ? [{ value: 'suppliers' as const, label: tr("Fournisseurs") }] : []),
              ]}
            />
          </>
        }
      />

      {tab === 'items' && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label={tr("Articles suivis")} value={items.length} />
            <Stat label={tr("Stock bas")} value={low.length} tone={low.length ? 'warn' : 'default'} />
            <Stat label={tr("Ruptures")} value={out.length} tone={out.length ? 'bad' : 'default'} />
            <Stat label={tr("Valeur du stock")} value={money(Math.round(value))} />
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            {!fixedArea && (
              <Segmented
                value={area}
                onChange={setArea}
                options={[{ value: 'all', label: tr("Tout") }, ...(Object.keys(AREA_LABEL) as StockArea[]).map((a) => ({ value: a, label: AREA_LABEL[a] }))]}
              />
            )}
            <div className="flex-1" />
            <Button icon={<Download size={18} />} onClick={exportCsv}>
              {tr("Export Excel")}
            </Button>
            <Button icon={<ClipboardList size={18} />} onClick={() => setInventory(true)}>
              {tr("Inventaire")}
            </Button>
            {full && (
              <Button
                variant="primary"
                icon={<Plus size={18} />}
                onClick={() => setEdit({ id: uid('st'), name: '', area: area === 'all' ? 'bar' : area, unit: 'pce', qty: 0, alertThreshold: 0, unitCost: 0 })}
              >
                {tr("Nouvel article")}
              </Button>
            )}
          </div>
          {low.length > 0 && (
            <div className="mb-4 flex items-center gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <TriangleExclamationPoint size={18} /> {tr("À commander :")} {low.map((i) => i.name).join(', ')}
            </div>
          )}
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-cream-100 text-start text-xs tracking-wide text-ink-soft uppercase">
                <tr>
                  <th className="px-4 py-3">{tr("Article")}</th>
                  <th className="px-4 py-3">{tr("Zone")}</th>
                  <th className="px-4 py-3 text-end">{tr("En stock")}</th>
                  <th className="px-4 py-3 text-end">{tr("Seuil")}</th>
                  <th className="px-4 py-3">{tr("État")}</th>
                  <th className="px-4 py-3 text-end">{tr("Coût unitaire")}</th>
                  <th className="px-4 py-3 text-end">{tr("Valeur")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id} className="border-t border-cream-100">
                    <td className="px-4 py-2.5 font-medium">{i.name}</td>
                    <td className="px-4 py-2.5 text-ink-soft">{AREA_LABEL[i.area]}</td>
                    <td className="px-4 py-2.5 text-end font-semibold tabular-nums">{fmtQty(i.qty, i.unit)}</td>
                    <td className="px-4 py-2.5 text-end tabular-nums text-ink-soft">{fmtQty(i.alertThreshold, i.unit)}</td>
                    <td className="px-4 py-2.5">
                      {i.qty <= 0 ? (
                        <Badge className="bg-red-600 text-white">{tr("Rupture")}</Badge>
                      ) : i.qty <= i.alertThreshold ? (
                        <Badge className="bg-amber-100 text-amber-800">{tr("Stock bas")}</Badge>
                      ) : (
                        <Badge className="bg-emerald-100 text-emerald-800">{tr("OK")}</Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-end tabular-nums text-ink-soft">{money(i.unitCost)} / {i.unit}</td>
                    <td className="px-4 py-2.5 text-end tabular-nums">{money(Math.round(Math.max(0, i.qty) * i.unitCost))}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" icon={<PackagePlus size={16} />} onClick={() => setEntry(i)}>
                          {tr("Entrée")}
                        </Button>
                        <Button size="sm" icon={<PackageMinus size={16} />} onClick={() => setExit(i)}>
                          {tr("Sortie")}
                        </Button>
                        {full && (
                          <IconButton onClick={() => setEdit(i)}>
                            <Pencil size={18} />
                          </IconButton>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {tab === 'moves' && (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-cream-100 text-start text-xs tracking-wide text-ink-soft uppercase">
              <tr>
                <th className="px-4 py-3">{tr("Date")}</th>
                <th className="px-4 py-3">{tr("Article")}</th>
                <th className="px-4 py-3">{tr("Type")}</th>
                <th className="px-4 py-3 text-end">{tr("Quantité")}</th>
                <th className="px-4 py-3">{tr("Par")}</th>
                <th className="px-4 py-3">{tr("Détail")}</th>
              </tr>
            </thead>
            <tbody>
              {stockMovements
                .filter((m) => {
                  const it = stockItems.find((i) => i.id === m.stockItemId);
                  return area === 'all' || it?.area === area;
                })
                .slice(-300)
                .reverse()
                .map((m) => {
                  const it = stockItems.find((i) => i.id === m.stockItemId);
                  return (
                    <tr key={m.id} className="border-t border-cream-100">
                      <td className="px-4 py-2 whitespace-nowrap text-ink-soft">{dateTime(m.at)}</td>
                      <td className="px-4 py-2 font-medium">{it?.name ?? tr("Article supprimé")}</td>
                      <td className="px-4 py-2">
                        <Badge>{MOVE_LABEL[m.type]}</Badge>
                      </td>
                      <td className={`px-4 py-2 text-end font-semibold tabular-nums ${m.delta < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                        {m.delta > 0 ? '+' : ''}
                        {it ? fmtQty(m.delta, it.unit) : m.delta}
                      </td>
                      <td className="px-4 py-2">{userName(users, m.userId)}</td>
                      <td className="px-4 py-2 text-ink-soft">
                        {[m.ref, m.note, m.supplierId && suppliers.find((s) => s.id === m.supplierId)?.name].filter(Boolean).join(' · ')}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          {stockMovements.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{tr("Aucun mouvement pour l’instant.")}</p>}
        </Card>
      )}

      {tab === 'suppliers' && <Suppliers />}

      {entry && <EntryModal item={entry} onClose={() => setEntry(null)} />}
      {exit && <ExitModal item={exit} onClose={() => setExit(null)} />}
      {edit && <ItemForm value={edit} onClose={() => setEdit(null)} />}
      {inventory && <InventoryModal items={items} onClose={() => setInventory(false)} />}
    </div>
  );
}

function EntryModal({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const suppliers = useApp((s) => s.suppliers);
  const move = useApp((s) => s.stockMove);
  const [qty, setQty] = useState(0);
  const [total, setTotal] = useState(0);
  const [supplierId, setSupplierId] = useState(item.supplierId ?? '');
  const [ref, setRef] = useState('');
  const unitCost = qty > 0 && total > 0 ? total / qty : undefined;
  return (
    <Modal
      title={tr("Entrée de stock · {0}", [item.name])}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          disabled={qty <= 0}
          onClick={() => {
            move({ stockItemId: item.id, delta: qty, type: 'achat', unitCost, supplierId: supplierId || undefined, ref: ref ? `BL ${ref}` : undefined });
            toast(tr("Entrée enregistrée"));
            onClose();
          }}
        >
          {tr("Enregistrer")}
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label={tr("Quantité reçue ({0})", [item.unit])}>
          <NumberInput value={qty} onChange={setQty} min={0} />
        </Field>
        <Field label={tr("Montant total de l’achat")} hint={unitCost ? tr("Soit {0} / {1}", [money(unitCost), item.unit]) : tr("Facultatif – met à jour le coût moyen")}>
          <MoneyInput value={total} onChange={setTotal} />
        </Field>
        <Field label={tr("Fournisseur")}>
          <select className={inputCls} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">—</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tr("N° bon de livraison")}>
          <input className={inputCls} value={ref} onChange={(e) => setRef(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function ExitModal({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const move = useApp((s) => s.stockMove);
  const [type, setType] = useState<StockMovementType>('perte');
  const [qty, setQty] = useState(0);
  const [note, setNote] = useState('');
  return (
    <Modal
      title={tr("Sortie de stock · {0}", [item.name])}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          disabled={qty <= 0 || !note.trim()}
          onClick={() => {
            move({ stockItemId: item.id, delta: -qty, type, note: note.trim() });
            toast(tr("Sortie enregistrée"));
            onClose();
          }}
        >
          {tr("Enregistrer")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Segmented
          value={type}
          onChange={setType}
          options={(['perte', 'casse', 'conso-interne', 'offert'] as StockMovementType[]).map((t) => ({ value: t, label: MOVE_LABEL[t] }))}
        />
        <Field label={tr("Quantité ({0}) – en stock : {1}", [item.unit, fmtQty(item.qty, item.unit)])}>
          <NumberInput value={qty} onChange={setQty} min={0} />
        </Field>
        <Field label={tr("Justification (obligatoire)")}>
          <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr("Ex. produit périmé, verre cassé…")} />
        </Field>
      </div>
    </Modal>
  );
}

function InventoryModal({ items, onClose }: { items: StockItem[]; onClose: () => void }) {
  const apply = useApp((s) => s.applyInventory);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [note, setNote] = useState('Inventaire périodique');
  const diffs = items.filter((i) => counts[i.id] !== undefined && counts[i.id] !== i.qty);
  const diffValue = diffs.reduce((s, i) => s + (counts[i.id] - i.qty) * i.unitCost, 0);
  return (
    <Modal
      title={tr("Inventaire – comptage physique")}
      onClose={onClose}
      width="max-w-4xl"
      footer={
        <>
          <span className="me-auto text-sm text-ink-soft">
            {diffs.length} {tr("écart(s) · valeur")} {money(Math.round(diffValue))}
          </span>
          <Button
            variant="primary"
            disabled={diffs.length === 0}
            onClick={async () => {
              if (!(await askConfirm({ title: tr("Valider l’inventaire"), message: tr("{0} article(s) seront corrigés. Cette opération est tracée dans les mouvements.", [diffs.length]) }))) return;
              const n = apply(counts, note);
              toast(tr("{0} écart(s) corrigé(s)", [n]));
              onClose();
            }}
          >
            {tr("Valider les écarts")}
          </Button>
        </>
      }
    >
      <Field label={tr("Libellé")} className="mb-4">
        <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <table className="w-full text-sm">
        <thead className="text-start text-xs text-ink-soft uppercase">
          <tr>
            <th className="py-2">{tr("Article")}</th>
            <th className="py-2 text-end">{tr("Théorique")}</th>
            <th className="py-2 text-end">{tr("Compté")}</th>
            <th className="py-2 text-end">{tr("Écart")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => {
            const c = counts[i.id];
            const d = c === undefined ? 0 : c - i.qty;
            return (
              <tr key={i.id} className="border-t border-cream-100">
                <td className="py-1.5 font-medium">{i.name}</td>
                <td className="py-1.5 text-end tabular-nums">{fmtQty(i.qty, i.unit)}</td>
                <td className="py-1.5 text-end">
                  <input
                    type="number"
                    inputMode="decimal"
                    className={`${inputCls} ms-auto h-10 w-32 text-end`}
                    placeholder={String(i.qty)}
                    value={c ?? ''}
                    onChange={(e) =>
                      setCounts((s) => {
                        const n = { ...s };
                        if (e.target.value === '') delete n[i.id];
                        else n[i.id] = Number(e.target.value);
                        return n;
                      })
                    }
                  />
                </td>
                <td className={`py-1.5 text-end tabular-nums ${d < 0 ? 'text-red-700' : d > 0 ? 'text-emerald-700' : 'text-ink-soft'}`}>
                  {c === undefined ? '—' : `${d > 0 ? '+' : ''}${fmtQty(d, i.unit)}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Modal>
  );
}

function ItemForm({ value, onClose }: { value: StockItem; onClose: () => void }) {
  const { stockItems, suppliers } = useApp();
  const upsert = useApp((s) => s.upsertStockItem);
  const remove = useApp((s) => s.deleteStockItem);
  const [it, setIt] = useState(value);
  const exists = stockItems.some((x) => x.id === it.id);
  return (
    <Modal
      title={exists ? tr("Article · {0}", [value.name]) : tr("Nouvel article de stock")}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <Button
              variant="danger"
              icon={<Trash size={18} />}
              onClick={async () => {
                if (!(await askConfirm({ title: tr("Supprimer"), message: tr("Supprimer « {0} » ? Il sera retiré des recettes.", [it.name]), danger: true }))) return;
                remove(it.id);
                onClose();
              }}
            >
              {tr("Supprimer")}
            </Button>
          )}
          <div className="flex-1" />
          <Button
            variant="primary"
            disabled={!it.name.trim()}
            onClick={() => {
              upsert({ ...it, name: it.name.trim() });
              onClose();
            }}
          >
            {tr("Enregistrer")}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label={tr("Nom")} className="col-span-2">
          <input className={inputCls} value={it.name} onChange={(e) => setIt({ ...it, name: e.target.value })} />
        </Field>
        <Field label={tr("Zone")}>
          <select className={inputCls} value={it.area} onChange={(e) => setIt({ ...it, area: e.target.value as StockArea })}>
            {(Object.keys(AREA_LABEL) as StockArea[]).map((a) => (
              <option key={a} value={a}>
                {AREA_LABEL[a]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tr("Unité")}>
          <select className={inputCls} value={it.unit} onChange={(e) => setIt({ ...it, unit: e.target.value as StockUnit })}>
            <option value="g">{tr("Grammes (g)")}</option>
            <option value="ml">{tr("Millilitres (ml)")}</option>
            <option value="pce">{tr("Pièces")}</option>
          </select>
        </Field>
        {!exists && (
          <Field label={tr("Quantité initiale")}>
            <NumberInput value={it.qty} onChange={(v) => setIt({ ...it, qty: v })} />
          </Field>
        )}
        <Field label={tr("Seuil d’alerte")}>
          <NumberInput value={it.alertThreshold} onChange={(v) => setIt({ ...it, alertThreshold: v })} />
        </Field>
        <Field label={tr("Coût par {0} (millimes)", [it.unit])} hint={tr("Ex. 55 = 55 DT/kg pour le gramme")}>
          <NumberInput value={it.unitCost} step={0.1} onChange={(v) => setIt({ ...it, unitCost: v })} />
        </Field>
        <Field label={tr("Fournisseur habituel")}>
          <select className={inputCls} value={it.supplierId ?? ''} onChange={(e) => setIt({ ...it, supplierId: e.target.value || undefined })}>
            <option value="">—</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}

function Suppliers() {
  const suppliers = useApp((s) => s.suppliers);
  const stockItems = useApp((s) => s.stockItems);
  const upsert = useApp((s) => s.upsertSupplier);
  const remove = useApp((s) => s.deleteSupplier);
  const [edit, setEdit] = useState<Supplier | null>(null);
  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEdit({ id: uid('sup'), name: '', phone: '' })}>
          {tr("Nouveau fournisseur")}
        </Button>
      </div>
      <Card>
        {suppliers.map((s) => (
          <div key={s.id} className="flex items-center gap-4 border-b border-cream-100 px-5 py-3 last:border-0">
            <span className="flex-1 font-medium">{s.name}</span>
            <span className="text-sm text-ink-soft">{s.phone || '—'}</span>
            <span className="w-32 text-end text-sm text-ink-soft">{s.leadDays ? tr('Livré en {0} j', [s.leadDays]) : '—'}</span>
            <span className="w-28 text-end text-sm text-ink-soft">{stockItems.filter((i) => i.supplierId === s.id).length} {tr("article(s)")}</span>
            <IconButton onClick={() => setEdit(s)}>
              <Pencil size={18} />
            </IconButton>
          </div>
        ))}
      </Card>
      {edit && (
        <Modal
          title={tr("Fournisseur")}
          onClose={() => setEdit(null)}
          footer={
            <>
              {suppliers.some((s) => s.id === edit.id) && (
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
                disabled={!edit.name.trim()}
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
          <div className="space-y-4">
            <Field label={tr("Nom")}>
              <input className={inputCls} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label={tr("Téléphone")}>
              <input className={inputCls} value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
            </Field>
            <Field label={tr("Délai de livraison (jours)")} hint={tr("Utilisé par les prévisions pour annoncer les ruptures à temps.")}>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                className={inputCls}
                value={edit.leadDays ?? ''}
                onChange={(e) => setEdit({ ...edit, leadDays: e.target.value === '' ? undefined : Math.max(0, Math.round(Number(e.target.value))) })}
              />
            </Field>
            <Field label={tr("Note")}>
              <input className={inputCls} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
