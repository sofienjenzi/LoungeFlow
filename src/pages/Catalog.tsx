import { useMemo, useState } from 'react';
import { CakeSlice, Coffee, Croissant, Flame, ImagePlus, Martini, Pencil, Plus, Search, Sandwich, Trash, Utensils, CupSoda } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { askConfirm, toast } from '../store/ui';
import { Badge, Button, Card, Field, IconButton, Modal, MoneyInput, NumberInput, PageHeader, Segmented, Toggle, inputCls } from '../components/ui';
import { money, normalize } from '../lib/format';
import { can, FAMILY_LABEL, STATION_COLOR, STATION_LABEL } from '../lib/permissions';
import { ht, productCost } from '../lib/reports';
import { uid } from '../lib/id';
import type { Category, Family, OptionGroup, Product, Station } from '../types';
import { dn } from '../i18n';
import { tr } from '../i18n';

export default function Catalog() {
  const user = useCurrentUser()!;
  const editable = can(user, 'catalog:edit');
  const [tab, setTab] = useState<'products' | 'categories' | 'options'>('products');
  return (
    <div className="p-6">
      <PageHeader
        title={tr("Catalogue")}
        subtitle={editable ? tr("Produits, prix, recettes et options") : tr("Consultation et disponibilité des produits")}
        actions={
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'products', label: tr("Produits") },
              { value: 'categories', label: tr("Catégories") },
              { value: 'options', label: tr("Options & suppléments") },
            ]}
          />
        }
      />
      {tab === 'products' && <Products editable={editable} />}
      {tab === 'categories' && <Categories editable={editable} />}
      {tab === 'options' && <Options editable={editable} />}
    </div>
  );
}

function Products({ editable }: { editable: boolean }) {
  const { products, categories, stockItems, settings } = useApp();
  const toggle = useApp((s) => s.toggleProductAvailable);
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Product | null>(null);
  const [view, setView] = useState<'cards' | 'table'>('cards');

  const list = useMemo(() => {
    const nq = normalize(q);
    return products
      .filter((p) => (cat === 'all' || p.categoryId === cat) && (!nq || normalize(p.name).includes(nq) || normalize(dn(p)).includes(nq)))
      .sort((a, b) => (categories.find((c) => c.id === a.categoryId)?.order ?? 0) - (categories.find((c) => c.id === b.categoryId)?.order ?? 0));
  }, [products, cat, q, categories]);

  const blank = (): Product => {
    const c = categories.find((x) => x.id === cat) ?? categories[0];
    return { id: uid('p'), name: '', categoryId: c?.id ?? '', price: 0, station: c?.station ?? 'bar', available: true, optionGroupIds: [], recipe: [] };
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search size={18} className="absolute top-1/2 start-3 -translate-y-1/2 text-ink-soft" />
          <input className={`${inputCls} ps-10`} placeholder={tr("Rechercher…")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className={`${inputCls} w-64`} value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="all">{tr("Toutes les catégories")}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {dn(c)}
            </option>
          ))}
        </select>
        <span className="text-sm text-ink-soft">{list.length} {tr("produit(s)")}</span>
        <div className="flex rounded-xl border border-cream-300 bg-surface p-1">
          <button onClick={() => setView('cards')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${view === 'cards' ? 'bg-rust-600 text-white' : 'text-ink-soft'}`}>{tr('Cartes')}</button>
          <button onClick={() => setView('table')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${view === 'table' ? 'bg-rust-600 text-white' : 'text-ink-soft'}`}>{tr('Tableau')}</button>
        </div>
        <div className="flex-1" />
        {editable && (
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEdit(blank())}>
            {tr("Nouveau produit")}
          </Button>
        )}
      </div>
      {view === 'cards' ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {list.map((p) => {
            const category = categories.find((c) => c.id === p.categoryId);
            return <button key={p.id} onClick={() => editable && setEdit(p)} className="group overflow-hidden rounded-2xl border border-cream-200 bg-surface text-start shadow-sm transition hover:-translate-y-1 hover:border-rust-300 hover:shadow-lg">
              <div className={`relative h-40 overflow-hidden bg-gradient-to-br ${FAMILY_ART_BG[category?.family ?? 'snacks']}`}>
                {p.image || category?.image ? <img src={p.image || category?.image} alt="" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" /> : <div className="flex h-full items-center justify-center text-rust-700"><FamilyArt family={category?.family ?? 'snacks'} size={54} /></div>}
                <span className={`absolute end-3 top-3 rounded-full px-3 py-1 text-xs font-semibold backdrop-blur ${p.available ? 'bg-surface/90 text-emerald-700' : 'bg-surface/90 text-ink-soft'}`}>{p.available ? tr('Disponible') : tr('Indisponible')}</span>
              </div>
              <div className="p-4">
                <div className="mb-1 flex items-start justify-between gap-3"><h3 className="font-semibold leading-tight text-ink">{dn(p)}</h3><span className="shrink-0 text-sm font-bold text-rust-700">{money(p.price)}</span></div>
                <div className="text-xs text-ink-soft">{dn(category)} · {STATION_LABEL[p.station]}</div>
                {p.description && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-soft">{p.description}</p>}
              </div>
            </button>;
          })}
        </div>
      ) : <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-cream-100 text-start text-xs tracking-wide text-ink-soft uppercase">
            <tr>
              <th className="px-4 py-3">{tr("Produit")}</th>
              <th className="px-4 py-3">{tr("Catégorie")}</th>
              <th className="px-4 py-3">{tr("Poste")}</th>
              <th className="px-4 py-3 text-end">{tr("Prix TTC")}</th>
              <th className="px-4 py-3 text-end">{tr("Coût matière")}</th>
              <th className="px-4 py-3 text-end">{tr("Marge HT")}</th>
              <th className="px-4 py-3">{tr("Disponible")}</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const cost = productCost(p, stockItems);
              const priceHT = ht(p.price, settings.tvaRate);
              const margin = priceHT > 0 ? ((priceHT - cost) / priceHT) * 100 : 0;
              return (
                <tr key={p.id} className="border-t border-cream-100">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-3">
                      {p.image ? <img src={p.image} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <div className="h-10 w-10 rounded-lg bg-cream-200" />}
                      <div>
                        <div className="font-medium">{dn(p)}</div>
                        {p.description && <div className="line-clamp-1 max-w-xs text-xs text-ink-soft">{p.description}</div>}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5">{dn(categories.find((c) => c.id === p.categoryId))}</td>
                  <td className="px-4 py-2.5">
                    <Badge className={STATION_COLOR[p.station]}>{STATION_LABEL[p.station]}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-end font-semibold tabular-nums">{money(p.price)}</td>
                  <td className="px-4 py-2.5 text-end tabular-nums text-ink-soft">{p.recipe.length ? money(Math.round(cost)) : '—'}</td>
                  <td className={`px-4 py-2.5 text-end tabular-nums ${p.recipe.length ? (margin < 50 ? 'text-amber-700' : 'text-emerald-700') : 'text-ink-soft'}`}>
                    {p.recipe.length ? `${margin.toFixed(0)} %` : '—'}
                  </td>
                  <td className="px-4 py-2.5">
                    <Toggle checked={p.available} onChange={() => toggle(p.id)} />
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    {editable && (
                      <IconButton onClick={() => setEdit(p)} aria-label={tr("Modifier")}>
                        <Pencil size={18} />
                      </IconButton>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>}
      {edit && <ProductForm value={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function FamilyArt({ family, size = 28 }: { family: Category['family']; size?: number }) {
  const Icon = family === 'boissons-chaudes' ? Coffee
    : family === 'boissons-froides' ? CupSoda
      : family === 'cocktails' ? Martini
        : family === 'petit-dejeuner' ? Croissant
          : family === 'plats' ? Utensils
            : family === 'desserts' ? CakeSlice
              : family === 'chicha' ? Flame : Sandwich;
  return <Icon size={size} strokeWidth={1.5} />;
}

const FAMILY_ART_BG: Record<Family, string> = {
  'petit-dejeuner': 'from-amber-200 via-orange-100 to-yellow-50',
  'boissons-chaudes': 'from-orange-200 via-amber-100 to-stone-50',
  'boissons-froides': 'from-sky-200 via-cyan-100 to-blue-50',
  cocktails: 'from-fuchsia-200 via-rose-100 to-orange-50',
  plats: 'from-emerald-200 via-lime-100 to-yellow-50',
  snacks: 'from-orange-200 via-rose-100 to-amber-50',
  desserts: 'from-pink-200 via-rose-100 to-violet-50',
  chicha: 'from-violet-200 via-purple-100 to-fuchsia-50',
};

async function resizeImage(file: File, size = 320): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const scale = Math.min(1, size / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ProductForm({ value, onClose }: { value: Product; onClose: () => void }) {
  const { categories, optionGroups, stockItems, settings, products } = useApp();
  const upsert = useApp((s) => s.upsertProduct);
  const remove = useApp((s) => s.deleteProduct);
  const [p, setP] = useState(value);
  const exists = products.some((x) => x.id === p.id);
  const cost = productCost(p, stockItems);
  const priceHT = ht(p.price, settings.tvaRate);

  return (
    <Modal
      title={exists ? tr("Modifier · {0}", [value.name]) : tr("Nouveau produit")}
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          {exists && (
            <Button
              variant="danger"
              icon={<Trash size={18} />}
              onClick={async () => {
                if (!(await askConfirm({ title: tr("Supprimer le produit"), message: tr("Supprimer « {0} » du catalogue ? Les ventes passées restent dans l’historique.", [p.name]), danger: true })))
                  return;
                remove(p.id);
                onClose();
              }}
            >
              {tr("Supprimer")}
            </Button>
          )}
          <div className="flex-1" />
          <Button onClick={onClose}>{tr("Annuler")}</Button>
          <Button
            variant="primary"
            disabled={!p.name.trim() || !p.categoryId}
            onClick={() => {
              upsert({ ...p, name: p.name.trim(), recipe: p.recipe.filter((r) => r.stockItemId && r.qty > 0) });
              toast(tr("Produit enregistré"));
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
          <input className={inputCls} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
        </Field>
        <Field label={tr("Nom en anglais")}>
          <input className={inputCls} value={p.names?.en ?? ''} onChange={(e) => setP({ ...p, names: { ...p.names, en: e.target.value } })} />
        </Field>
        <Field label={tr("Nom en arabe")}>
          <input dir="rtl" className={inputCls} value={p.names?.ar ?? ''} onChange={(e) => setP({ ...p, names: { ...p.names, ar: e.target.value } })} />
        </Field>
        <Field label={tr("Description")} className="col-span-2">
          <input className={inputCls} value={p.description ?? ''} onChange={(e) => setP({ ...p, description: e.target.value })} />
        </Field>
        <Field label={tr("Catégorie")}>
          <select
            className={inputCls}
            value={p.categoryId}
            onChange={(e) => {
              const c = categories.find((x) => x.id === e.target.value);
              setP({ ...p, categoryId: e.target.value, station: c?.station ?? p.station });
            }}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {dn(c)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tr("Poste de préparation")}>
          <select className={inputCls} value={p.station} onChange={(e) => setP({ ...p, station: e.target.value as Station })}>
            {(['bar', 'cuisine', 'chicha'] as Station[]).map((s) => (
              <option key={s} value={s}>
                {STATION_LABEL[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tr("Prix de vente TTC")}>
          <MoneyInput value={p.price} onChange={(v) => setP({ ...p, price: v })} />
        </Field>
        <Field label={tr("Photo")}>
          <div className="flex items-center gap-3">
            {p.image && <img src={p.image} alt="" className="h-12 w-12 rounded-lg object-cover" />}
            <label className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-xl border border-cream-300 bg-surface px-4 text-sm">
              <ImagePlus size={18} /> {p.image ? tr("Changer") : tr("Ajouter")}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) setP({ ...p, image: await resizeImage(f) });
                }}
              />
            </label>
            {p.image && (
              <Button size="sm" variant="ghost" onClick={() => setP({ ...p, image: undefined })}>
                {tr("Retirer")}
              </Button>
            )}
          </div>
        </Field>
        <div className="col-span-2">
          <Toggle checked={p.available} onChange={(v) => setP({ ...p, available: v })} label={tr("Disponible à la vente")} />
        </div>
        <div className="col-span-2">
          <div className="mb-2 text-sm font-medium text-ink-soft">{tr("Options / variantes / suppléments")}</div>
          <div className="flex flex-wrap gap-2">
            {optionGroups.map((g) => {
              const on = p.optionGroupIds.includes(g.id);
              return (
                <button
                  key={g.id}
                  onClick={() => setP({ ...p, optionGroupIds: on ? p.optionGroupIds.filter((x) => x !== g.id) : [...p.optionGroupIds, g.id] })}
                  className={`rounded-full border px-3.5 py-2 text-sm ${on ? 'border-rust-600 bg-rust-50 text-rust-700' : 'border-cream-300 bg-surface'}`}
                >
                  {dn(g)}
                </button>
              );
            })}
          </div>
        </div>
        <div className="col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium text-ink-soft">{tr("Fiche recette (déduite du stock à chaque vente)")}</span>
            <Button size="sm" icon={<Plus size={16} />} onClick={() => setP({ ...p, recipe: [...p.recipe, { stockItemId: stockItems[0]?.id ?? '', qty: 0 }] })}>
              {tr("Ingrédient")}
            </Button>
          </div>
          <div className="space-y-2">
            {p.recipe.map((r, i) => {
              const item = stockItems.find((s) => s.id === r.stockItemId);
              return (
                <div key={i} className="flex items-center gap-2">
                  <select
                    className={`${inputCls} flex-1`}
                    value={r.stockItemId}
                    onChange={(e) => setP({ ...p, recipe: p.recipe.map((x, j) => (j === i ? { ...x, stockItemId: e.target.value } : x)) })}
                  >
                    {stockItems.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <NumberInput className="w-28" value={r.qty} onChange={(v) => setP({ ...p, recipe: p.recipe.map((x, j) => (j === i ? { ...x, qty: v } : x)) })} />
                  <span className="w-10 text-sm text-ink-soft">{item?.unit}</span>
                  <span className="w-24 text-end text-sm tabular-nums text-ink-soft">{money(Math.round(r.qty * (item?.unitCost ?? 0)))}</span>
                  <IconButton onClick={() => setP({ ...p, recipe: p.recipe.filter((_, j) => j !== i) })}>
                    <Trash size={18} />
                  </IconButton>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex justify-end gap-6 rounded-xl bg-cream-100 px-4 py-2 text-sm">
            <span>
              {tr("Coût matière :")} <b className="tabular-nums">{money(Math.round(cost))}</b>
            </span>
            <span>
              {tr("Prix HT :")} <b className="tabular-nums">{money(Math.round(priceHT))}</b>
            </span>
            <span>
              {tr("Marge :")} <b className="tabular-nums">{priceHT > 0 ? `${(((priceHT - cost) / priceHT) * 100).toFixed(0)} %` : '—'}</b>
            </span>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function Categories({ editable }: { editable: boolean }) {
  const { categories, products } = useApp();
  const upsert = useApp((s) => s.upsertCategory);
  const remove = useApp((s) => s.deleteCategory);
  const [edit, setEdit] = useState<Category | null>(null);
  return (
    <>
      {editable && (
        <div className="mb-4 flex justify-end">
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEdit({ id: uid('cat'), name: '', family: 'snacks', station: 'cuisine', order: categories.length })}>
            {tr("Nouvelle catégorie")}
          </Button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
        {categories.slice().sort((a, b) => a.order - b.order).map((c) => (
          <Card key={c.id} className="group overflow-hidden !p-0">
            <button onClick={() => editable && setEdit(c)} className="w-full text-start">
              <div className={`relative flex h-36 items-center justify-center overflow-hidden bg-gradient-to-br ${FAMILY_ART_BG[c.family]}`}>
                {c.image ? <img src={c.image} alt="" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" /> : <div className="text-rust-700"><FamilyArt family={c.family} size={48} /></div>}
                <span className="absolute start-3 top-3 rounded-full bg-surface/90 px-2.5 py-1 text-xs font-semibold text-ink-soft">{String(c.order + 1).padStart(2, '0')}</span>
                {editable && <span className="absolute end-3 top-3 rounded-full bg-surface/90 p-2 text-ink-soft"><Pencil size={15} /></span>}
              </div>
              <div className="p-4"><h3 className="font-semibold text-ink">{dn(c)}</h3><p className="mt-1 text-xs text-ink-soft">{products.filter((p) => p.categoryId === c.id).length} {tr("produits")}</p>
                <div className="mt-3 flex flex-wrap gap-2"><Badge>{FAMILY_LABEL[c.family]}</Badge><Badge className={STATION_COLOR[c.station]}>{STATION_LABEL[c.station]}</Badge></div>
              </div>
            </button>
          </Card>
        ))}
      </div>
      {edit && (
        <Modal
          title={tr("Catégorie")}
          onClose={() => setEdit(null)}
          footer={
            <>
              {categories.some((c) => c.id === edit.id) && (
                <Button
                  variant="danger"
                  onClick={() => {
                    const r = remove(edit.id);
                    if (!r.ok) return toast(tr(r.error), 'error');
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
                  upsert({ ...edit, name: edit.name.trim() });
                  setEdit(null);
                }}
              >
                {tr("Enregistrer")}
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label={tr("Visuel de la catégorie")} className="col-span-2">
              <div className="flex items-center gap-4 rounded-2xl border border-dashed border-cream-300 p-3">
                <div className="flex h-20 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-cream-200 to-rust-100 text-rust-700">
                  {edit.image ? <img src={edit.image} alt="" className="h-full w-full object-cover" /> : <FamilyArt family={edit.family} size={34} />}
                </div>
                <label className="cursor-pointer rounded-xl border border-cream-300 px-4 py-2 text-sm font-medium hover:bg-cream-100"><ImagePlus size={16} className="me-2 inline" />{edit.image ? tr("Changer") : tr("Ajouter une image")}
                  <input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setEdit({ ...edit, image: await resizeImage(f, 480) }); }} />
                </label>
                {edit.image && <Button size="sm" variant="ghost" onClick={() => setEdit({ ...edit, image: undefined })}>{tr("Retirer")}</Button>}
              </div>
            </Field>
            <Field label={tr("Nom")} className="col-span-2">
              <input className={inputCls} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label={tr("Nom en anglais")}>
              <input className={inputCls} value={edit.names?.en ?? ''} onChange={(e) => setEdit({ ...edit, names: { ...edit.names, en: e.target.value } })} />
            </Field>
            <Field label={tr("Nom en arabe")}>
              <input dir="rtl" className={inputCls} value={edit.names?.ar ?? ''} onChange={(e) => setEdit({ ...edit, names: { ...edit.names, ar: e.target.value } })} />
            </Field>
            <Field label={tr("Famille (rapports)")}>
              <select className={inputCls} value={edit.family} onChange={(e) => setEdit({ ...edit, family: e.target.value as Family })}>
                {(Object.keys(FAMILY_LABEL) as Family[]).map((f) => (
                  <option key={f} value={f}>
                    {FAMILY_LABEL[f]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={tr("Poste par défaut")}>
              <select className={inputCls} value={edit.station} onChange={(e) => setEdit({ ...edit, station: e.target.value as Station })}>
                {(['bar', 'cuisine', 'chicha'] as Station[]).map((s) => (
                  <option key={s} value={s}>
                    {STATION_LABEL[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={tr("Ordre d’affichage")}>
              <NumberInput value={edit.order + 1} min={1} onChange={(v) => setEdit({ ...edit, order: Math.max(0, v - 1) })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

function Options({ editable }: { editable: boolean }) {
  const groups = useApp((s) => s.optionGroups);
  const products = useApp((s) => s.products);
  const upsert = useApp((s) => s.upsertOptionGroup);
  const remove = useApp((s) => s.deleteOptionGroup);
  const [edit, setEdit] = useState<OptionGroup | null>(null);
  return (
    <>
      {editable && (
        <div className="mb-4 flex justify-end">
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEdit({ id: uid('og'), name: '', required: false, multiple: false, choices: [] })}>
            {tr("Nouveau groupe d’options")}
          </Button>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map((g) => (
          <Card key={g.id} className="p-4">
            <div className="mb-2 flex items-center gap-2">
              <span className="flex-1 font-semibold">{dn(g)}</span>
              {g.required && <Badge className="bg-rust-100 text-rust-700">{tr("Obligatoire")}</Badge>}
              {g.multiple && <Badge>{tr("Choix multiple")}</Badge>}
              {editable && (
                <IconButton onClick={() => setEdit(g)}>
                  <Pencil size={18} />
                </IconButton>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {g.choices.map((c) => (
                <Badge key={c.id} className="bg-cream-100 text-ink">
                  {dn(c)}
                  {c.price ? ` +${money(c.price)}` : ''}
                </Badge>
              ))}
            </div>
            <div className="mt-2 text-xs text-ink-soft">{tr("Utilisé par")} {products.filter((p) => p.optionGroupIds.includes(g.id)).length} {tr("produit(s)")}</div>
          </Card>
        ))}
      </div>
      {edit && (
        <Modal
          title={tr("Groupe d’options")}
          onClose={() => setEdit(null)}
          width="max-w-xl"
          footer={
            <>
              {groups.some((g) => g.id === edit.id) && (
                <Button
                  variant="danger"
                  onClick={async () => {
                    if (!(await askConfirm({ title: tr("Supprimer"), message: tr("Supprimer le groupe « {0} » ?", [edit.name]), danger: true }))) return;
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
                disabled={!edit.name.trim() || edit.choices.length === 0}
                onClick={() => {
                  upsert({ ...edit, choices: edit.choices.filter((c) => c.name.trim()) });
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
            <Field label={tr("Nom en anglais")}>
              <input className={inputCls} value={edit.names?.en ?? ''} onChange={(e) => setEdit({ ...edit, names: { ...edit.names, en: e.target.value } })} />
            </Field>
            <Field label={tr("Nom en arabe")}>
              <input dir="rtl" className={inputCls} value={edit.names?.ar ?? ''} onChange={(e) => setEdit({ ...edit, names: { ...edit.names, ar: e.target.value } })} />
            </Field>
            <div className="flex gap-6">
              <Toggle checked={edit.required} onChange={(v) => setEdit({ ...edit, required: v })} label={tr("Obligatoire")} />
              <Toggle checked={edit.multiple} onChange={(v) => setEdit({ ...edit, multiple: v })} label={tr("Plusieurs choix")} />
            </div>
            <div className="space-y-2">
              {edit.choices.map((c, i) => (
                <div key={c.id} className="flex items-center gap-2">
                  <input
                    className={`${inputCls} flex-1`}
                    placeholder={tr("Choix")}
                    value={c.name}
                    onChange={(e) => setEdit({ ...edit, choices: edit.choices.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })}
                  />
                  <MoneyInput className="w-36" value={c.price} onChange={(v) => setEdit({ ...edit, choices: edit.choices.map((x, j) => (j === i ? { ...x, price: v } : x)) })} />
                  <IconButton onClick={() => setEdit({ ...edit, choices: edit.choices.filter((_, j) => j !== i) })}>
                    <Trash size={18} />
                  </IconButton>
                </div>
              ))}
              <Button size="sm" icon={<Plus size={16} />} onClick={() => setEdit({ ...edit, choices: [...edit.choices, { id: uid('ch'), name: '', price: 0 }] })}>
                {tr("Ajouter un choix")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
