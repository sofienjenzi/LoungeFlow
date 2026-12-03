import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowLeftRight, Ban, Ellipsis, Gift, Grid2X2, List, Percent, Plus, Printer, Receipt, Search, Send, ShoppingCart, StickyNote, Trash, UserRound, Users, Wallet, X,
} from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { askApproval, askConfirm, askReason, authorize, toast } from '../store/ui';
import { Badge, Button, Field, IconButton, Modal, MoneyInput, NumberInput, Qty, Segmented, inputCls } from '../components/ui';
import { PaymentModal } from '../components/PaymentModal';
import { printBill, reprintPrep } from '../components/printing';
import { QUICK_NOTES } from '../data/menu';
import { money, moneyShort, normalize, time } from '../lib/format';
import { can, hasPrivilege, STATION_COLOR, STATION_DOT, STATION_LABEL, ZONE_LABEL } from '../lib/permissions';
import { happyHourActive, lineAmount, orderPaid, orderTotals } from '../lib/totals';
import { orderLabel, userName } from '../lib/labels';
import { isEmptyOrder } from '../lib/closing';
import { foodEmoji } from '../lib/food-emoji';
import type { Family, LineOption, LineStatus, Order, OrderLine, Product, Table } from '../types';
import { dn } from '../i18n';
import { lineName, noteText, optionName } from '../i18n/catalog';
import { tr } from '../i18n';

/** Circuit simplifié : envoyé au poste → prêt */
const LINE_STATUS: Record<LineStatus, { label: string; cls: string }> = {
  brouillon: { get label() { return tr("À envoyer"); }, cls: 'bg-cream-200 text-ink' },
  en_attente: { get label() { return tr("Envoyé"); }, cls: 'bg-amber-100 text-amber-800' },
  en_preparation: { get label() { return tr("Envoyé"); }, cls: 'bg-amber-100 text-amber-800' },
  prete: { get label() { return tr("Prêt"); }, cls: 'bg-emerald-100 text-emerald-800' },
  servie: { get label() { return tr("Prêt"); }, cls: 'bg-emerald-100 text-emerald-800' },
  annulee: { get label() { return tr("Annulé"); }, cls: 'bg-red-100 text-red-700' },
};

const CANCEL_REASONS = ['Erreur de saisie', 'Client a changé d’avis', 'Produit indisponible', 'Attente trop longue', 'Produit non conforme'];

const FAMILY_VISUAL: Record<Family, { emoji: string; tint: string }> = {
  'petit-dejeuner': { emoji: '🥐', tint: 'from-amber-200 via-orange-100 to-yellow-50' },
  'boissons-chaudes': { emoji: '☕', tint: 'from-orange-200 via-amber-100 to-stone-50' },
  'boissons-froides': { emoji: '🥤', tint: 'from-sky-200 via-cyan-100 to-blue-50' },
  cocktails: { emoji: '🍹', tint: 'from-fuchsia-200 via-rose-100 to-orange-50' },
  plats: { emoji: '🍽️', tint: 'from-emerald-200 via-lime-100 to-yellow-50' },
  snacks: { emoji: '🥪', tint: 'from-orange-200 via-rose-100 to-amber-50' },
  desserts: { emoji: '🍰', tint: 'from-pink-200 via-rose-100 to-violet-50' },
  chicha: { emoji: '💨', tint: 'from-violet-200 via-purple-100 to-fuchsia-50' },
};

/** Commandes affichées en ce moment (nombre d'écrans montés) */
const shownOrders = new Map<string, number>();

export default function OrderPage() {
  const { orderId } = useParams();
  const navigate = useNavigate();
  const user = useCurrentUser()!;
  const state = useApp();
  const { categories, products, settings, tables, users, invoices } = state;
  const order = state.orders.find((o) => o.id === orderId);

  const [catId, setCatId] = useState<string>(categories[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const [productView, setProductView] = useState<'grid' | 'list'>('grid');
  const [productModal, setProductModal] = useState<Product | null>(null);
  const [lineModal, setLineModal] = useState<string | null>(null);
  const [payOpen, setPayOpen] = useState<false | { mode: 'all' | 'items'; cashierId: string }>(false);
  const [menu, setMenu] = useState<null | 'more' | 'transfer' | 'merge' | 'discount' | 'info'>(null);

  const visibleProducts = useMemo(() => {
    const q = normalize(query.trim());
    if (q) return products.filter((p) => normalize(p.name).includes(q) || normalize(dn(p)).includes(q) || normalize(p.description ?? '').includes(q));
    return products.filter((p) => p.categoryId === catId);
  }, [products, catId, query]);

  // Table quittée sans rien commander, quel que soit le chemin (menu, autre écran…) : elle redevient libre
  useEffect(() => {
    if (!orderId) return;
    shownOrders.set(orderId, (shownOrders.get(orderId) ?? 0) + 1);
    return () => {
      shownOrders.set(orderId, (shownOrders.get(orderId) ?? 1) - 1);
      setTimeout(() => {
        if ((shownOrders.get(orderId) ?? 0) > 0) return; // toujours affichée (React remonte l'écran)
        const s = useApp.getState();
        const o = s.orders.find((x) => x.id === orderId);
        if (o && s.currentUserId && isEmptyOrder(o)) s.cancelOrder(o.id, 'Commande vide (aucun article)', s.currentUserId);
      }, 0);
    };
  }, [orderId]);

  if (!order) {
    return (
      <div className="p-10 text-center">
        <p className="mb-4">{tr("Commande introuvable.")}</p>
        <Button onClick={() => navigate('/salle')}>{tr("Retour au plan de salle")}</Button>
      </div>
    );
  }

  const editable = order.status === 'ouverte';
  const label = orderLabel(order, tables);
  const totals = orderTotals(order, settings);
  const paid = orderPaid(order, invoices);
  const remaining = Math.max(0, totals.total - paid);
  const drafts = order.lines.filter((l) => l.status === 'brouillon');
  const sent = order.lines.filter((l) => l.status !== 'brouillon');
  // Articles déjà réglés individuellement : retirés de l'addition, affichés à part
  const fullyPaid = (l: OrderLine) => l.status !== 'annulee' && l.paidQty >= l.qty;
  const toPay = sent.filter((l) => !fullyPaid(l));
  const paidLines = sent.filter(fullyPaid);
  const hh = happyHourActive(settings);
  const table = tables.find((t) => t.id === order.tableId);

  const onProduct = (p: Product) => {
    if (!editable) return;
    if (!p.available) return toast(tr("{0} est indisponible", [dn(p)]), 'error');
    if (p.optionGroupIds.length > 0) return setProductModal(p);
    state.addLine(order.id, p, [], 1, '');
  };

  const send = () => {
    const res = state.sendOrder(order.id);
    if (!res) return;
    const byStation = (['bar', 'cuisine', 'chicha'] as const)
      .map((s) => ({ s, n: res.lines.filter((l) => l.station === s).reduce((a, l) => a + l.qty, 0) }))
      .filter((x) => x.n > 0)
      .map((x) => `${STATION_LABEL[x.s]} (${x.n})`)
      .join(', ');
    // Le bon de chaque poste est imprimé automatiquement par le serveur (aucune fenêtre, aucune confirmation)
    toast(tr("Envoyé : {0}", [byStation]));
    navigate('/salle');
  };

  const back = async () => {
    if (editable && order.lines.every((l) => l.status === 'annulee') && order.invoiceIds.length === 0) {
      state.cancelOrder(order.id, 'Commande vide (aucun article)', user.id);
      return navigate('/salle');
    }
    if (drafts.length > 0) {
      const ok = await askConfirm({
        title: tr("Articles non envoyés"),
        message: tr("{0} article(s) n’ont pas été envoyés en préparation.\nIls resteront en attente sur la commande.", [drafts.length]),
        confirmLabel: tr("Quitter quand même"),
      });
      if (!ok) return;
    }
    navigate('/salle');
  };

  const openPayment = async (mode: 'all' | 'items') => {
    if (drafts.length) return toast(tr("Envoyez d’abord les articles en préparation."), 'error');
    // Sans le droit d'encaisser, le gérant valide et l'argent va dans SA caisse
    let cashierId = user.id;
    if (!hasPrivilege(user, 'cashout')) {
      const approver = await askApproval(tr("Encaissement par un serveur non autorisé"));
      if (!approver) return;
      cashierId = approver.id;
    }
    setPayOpen({ mode, cashierId });
  };

  const requestBill = () => {
    if (drafts.length) return toast(tr("Envoyez d’abord les articles en préparation."), 'error');
    state.setBillRequested(order.id, true);
    printBill(order.id);
  };

  const cancelWholeOrder = async () => {
    const reason = await askReason({ title: tr("Annuler toute la commande"), options: CANCEL_REASONS.map((x) => tr(x)) });
    if (!reason) return;
    const approver = await authorize('cancel', tr("Annulation de la commande #{0}", [order.number]));
    if (!approver) return;
    const r = state.cancelOrder(order.id, reason, approver.id);
    if (!r.ok) return toast(tr(r.error), 'error');
    toast(tr("Commande annulée"));
    navigate('/salle');
  };

  return (
    <div className="flex h-full min-h-0 bg-cream-100">
      {/* Catégories : liste défilante, carte d'ambiance fixée en bas */}
      <aside className="flex w-64 shrink-0 flex-col border-e border-cream-200 bg-cream-50">
        <div className="flex items-center gap-2 px-5 pt-4 pb-3 text-[15px] font-semibold text-ink">
          <Grid2X2 size={18} className="text-rust-600" />
          <span>{tr('Catégories')}</span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3">
          {categories
            .slice()
            .sort((a, b) => a.order - b.order)
            .map((c) => {
              const active = catId === c.id && !query;
              const count = products.filter((p) => p.categoryId === c.id).length;
              return (
                <button
                  key={c.id}
                  onClick={() => {
                    setCatId(c.id);
                    setQuery('');
                  }}
                  className={`flex min-h-[56px] shrink-0 items-center gap-3 rounded-2xl px-3 py-2 text-start text-sm font-semibold transition-all duration-150 ${
                    active ? 'bg-rust-600 text-white shadow-md shadow-rust-900/15' : 'bg-surface text-ink shadow-sm ring-1 ring-cream-200/70 hover:ring-cream-300 hover:shadow-md'
                  }`}
                >
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[22px] leading-none ${active ? 'bg-white/15' : `bg-gradient-to-br ${(FAMILY_VISUAL[c.family] ?? FAMILY_VISUAL.snacks).tint}`}`}
                    aria-hidden
                  >
                    {foodEmoji([c.name], c.family)}
                  </span>
                  <span className="line-clamp-2 min-w-0 flex-1 leading-tight">{dn(c)}</span>
                  <span className={`min-w-7 rounded-full px-2 py-0.5 text-center text-xs font-bold tabular-nums ${active ? 'bg-white/20 text-white' : 'bg-cream-100 text-ink-soft'}`}>{count}</span>
                </button>
              );
            })}
        </div>
        <div className="hidden shrink-0 p-3 pt-0 [@media(min-height:780px)]:block">
          <div className="relative h-40 overflow-hidden rounded-2xl shadow-lg shadow-rust-900/15">
            <img src="/products/cappuccino.webp" alt="" className="absolute inset-0 h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#3b2016] via-[#3b2016]/60 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 p-4 text-center text-white">
              <div className="font-display text-2xl italic">{tr('Bon Café !')}</div>
              <p className="mt-0.5 text-xs leading-snug text-white/85">{tr('Une pause gourmande à tout moment…')}</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Produits */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 p-3 pb-1">
          <div className="relative flex-1">
            <Search size={18} className="absolute top-1/2 start-4 -translate-y-1/2 text-ink-soft" />
            <input className={`${inputCls} h-12 rounded-2xl border-cream-200 ps-11 shadow-sm placeholder:text-ink-soft/70`} placeholder={tr("Rechercher un produit…")} value={query} onChange={(e) => setQuery(e.target.value)} />
            {query && (
              <button className="absolute top-1/2 end-3 -translate-y-1/2 text-ink-soft" onClick={() => setQuery('')}>
                <X size={18} />
              </button>
            )}
          </div>
          {hh && <Badge className="bg-amber-400 px-3 py-1.5 text-sm text-ink">{tr("Happy hour −")}{settings.happyHour.percent} %</Badge>}
          <div className="flex items-center rounded-xl bg-surface p-1 shadow-sm ring-1 ring-cream-200">
            <button aria-label={tr('Vue grille')} onClick={() => setProductView('grid')} className={`rounded-lg p-2 ${productView === 'grid' ? 'bg-rust-600 text-white shadow-sm' : 'text-ink-soft hover:bg-cream-100'}`}><Grid2X2 size={18} /></button>
            <button aria-label={tr('Vue liste')} onClick={() => setProductView('list')} className={`rounded-lg p-2 ${productView === 'list' ? 'bg-rust-600 text-white shadow-sm' : 'text-ink-soft hover:bg-cream-100'}`}><List size={18} /></button>
          </div>
        </div>
        <div className={`flex-1 overflow-y-auto p-3 ${productView === 'grid' ? 'grid auto-rows-min grid-cols-[repeat(auto-fill,minmax(176px,1fr))] content-start gap-3' : 'flex flex-col gap-2'}`}>
          {visibleProducts.map((p) => {
            const discounted = hh && settings.happyHour.categoryIds.includes(p.categoryId);
            const category = categories.find((c) => c.id === p.categoryId);
            const family = category?.family ?? 'snacks';
            const art = FAMILY_VISUAL[family] ?? FAMILY_VISUAL.snacks;
            const emoji = foodEmoji([p.name, category?.name], family);
            const image = p.image || category?.image;
            const price = moneyShort(discounted ? Math.round((p.price * (100 - settings.happyHour.percent)) / 100) : p.price);
            return (
              <button
                key={p.id}
                onClick={() => onProduct(p)}
                disabled={!editable || !p.available}
                className={`group relative overflow-hidden rounded-[20px] bg-surface text-start shadow-[0_2px_10px_rgba(74,43,28,0.07)] ring-1 ring-cream-200/80 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_24px_rgba(74,43,28,0.14)] hover:ring-rust-200 active:scale-[0.98] ${productView === 'grid' ? 'flex flex-col p-2' : 'flex min-h-[84px] items-center gap-4 p-2'} ${!p.available ? 'opacity-55' : ''}`}
              >
                {productView === 'grid' ? <>
                  <span className={`relative flex aspect-[4/3] w-full shrink-0 items-center justify-center overflow-hidden rounded-[14px] bg-gradient-to-br ${art.tint}`}>
                    {image ? (
                      <img src={image} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
                    ) : (
                      <>
                        <span className="absolute -end-6 -top-8 h-28 w-28 rounded-full bg-white/40 blur-xl" />
                        <span className="drop-shadow-md transition-transform duration-300 group-hover:scale-110" style={{ fontSize: 60 }}>{emoji}</span>
                      </>
                    )}
                    {p.optionGroupIds.length > 0 && <span className="absolute start-2 top-2 rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-semibold text-[#5a261d] shadow-sm">{tr('Au choix')}</span>}
                    {!p.available && <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-sm font-bold text-white">{tr('Épuisé')}</span>}
                  </span>
                  <span className="line-clamp-2 min-h-[2.5rem] px-1.5 pt-2.5 text-[15px] leading-tight font-semibold text-ink">{dn(p)}</span>
                  <span className="flex w-full items-center justify-between gap-2 px-1.5 pt-1.5 pb-1">
                    <span className={`text-[17px] font-bold tabular-nums ${discounted ? 'text-amber-700' : 'text-rust-700'}`}>{price}</span>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rust-600 text-white shadow-md shadow-rust-900/20 transition group-hover:scale-110"><Plus size={19} strokeWidth={2.5} /></span>
                  </span>
                </> : <>
                  <span className={`flex h-[68px] w-[88px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br ${art.tint}`}>{image ? <img src={image} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span style={{ fontSize: 36 }}>{emoji}</span>}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{dn(p)}</span>{p.description && <span className="mt-1 block truncate text-xs text-ink-soft">{p.description}</span>}{p.optionGroupIds.length > 0 && <span className="mt-1 inline-flex rounded-full bg-cream-100 px-2 py-0.5 text-[10px] font-semibold text-rust-700">{tr('Au choix')}</span>}</span>
                  <span className={`shrink-0 text-base font-bold tabular-nums ${discounted ? 'text-amber-700' : 'text-rust-700'}`}>{price}</span>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rust-600 text-white"><Plus size={18} /></span>
                </>}
              </button>
            );
          })}
          {visibleProducts.length === 0 && <p className="col-span-full py-10 text-center text-ink-soft">{tr("Aucun article.")}</p>}
        </div>
      </section>

      {/* Ticket */}
      <div className="flex w-[400px] shrink-0 flex-col border-s border-cream-200 bg-surface xl:w-[430px]">
        <div className="flex items-center gap-2 border-b border-cream-200 p-3">
          <IconButton onClick={back} aria-label={tr("Retour")}>
            <ArrowLeft size={22} className="rtl:rotate-180" />
          </IconButton>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 truncate text-lg font-bold"><ShoppingCart size={19} className="shrink-0 text-rust-700" />{label}</div>
            <div className="truncate text-xs text-ink-soft">
              #{order.number} · {table ? `${ZONE_LABEL[table.zone]} · ` : ''}
              {userName(users, order.waiterId)} · {time(order.createdAt)}
            </div>
          </div>
          {editable && (
            <IconButton onClick={() => setMenu('more')} aria-label={tr("Plus d’actions")}>
              <Ellipsis size={22} />
            </IconButton>
          )}
        </div>

        {!editable && (
          <div className={`px-4 py-2 text-sm font-medium ${order.status === 'payee' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
            {order.status === 'payee' ? tr("Commande payée et clôturée") : tr("Commande annulée{0}", [order.cancelReason ? ` – ${order.cancelReason}` : ''])}
          </div>
        )}
        {order.billRequested && editable && <div className="bg-sky-50 px-4 py-2 text-sm font-medium text-sky-800">{tr("Addition demandée")}</div>}

        <div className="flex-1 overflow-y-auto">
          {order.lines.length === 0 && <div className="flex h-full min-h-64 flex-col items-center justify-center px-8 text-center"><div className="mb-5 flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-cream-50 to-cream-200 text-rust-300"><ShoppingCart size={46} strokeWidth={1.4} /></div><p className="font-semibold text-ink">{tr('Aucun article ajouté')}</p><p className="mt-2 max-w-52 text-sm leading-relaxed text-ink-soft">{tr("Sélectionnez des produits pour commencer")}</p></div>}
          {toPay.map((l) => (
            <LineRow key={l.id} line={l} onClick={() => editable && setLineModal(l.id)} />
          ))}
          {paidLines.length > 0 && (
            <>
              <div className="flex items-center justify-between bg-emerald-50 px-4 py-1.5 text-xs font-semibold tracking-wide text-emerald-800 uppercase">
                <span>{tr("Déjà payé (retiré de l’addition)")}</span>
                <span>{paidLines.reduce((s, l) => s + l.qty, 0)}</span>
              </div>
              {paidLines.map((l) => (
                <LineRow key={l.id} line={l} onClick={() => undefined} />
              ))}
            </>
          )}
          {drafts.length > 0 && (
            <>
              <div className="sticky top-0 z-10 flex items-center justify-between bg-cream-100 px-4 py-1.5 text-xs font-semibold tracking-wide text-rust-700 uppercase">
                <span>{tr("Nouveaux articles")}</span>
                <span>{drafts.reduce((s, l) => s + l.qty, 0)}</span>
              </div>
              {drafts.map((l) => (
                <LineRow key={l.id} line={l} onClick={() => setLineModal(l.id)} draft onQty={(q) => state.updateDraftLine(order.id, l.id, { qty: q })} />
              ))}
            </>
          )}
        </div>

        <div className="border-t border-cream-200 bg-cream-50 p-3">
          <div className="space-y-1 px-1 text-sm">
            {(totals.discount > 0 || totals.service > 0) && (
              <div className="flex justify-between text-ink-soft">
                <span>{tr("Sous-total")}</span>
                <span className="tabular-nums">{money(totals.gross)}</span>
              </div>
            )}
            {totals.discount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>{tr("Remise")} {order.discount?.kind === 'percent' ? `${order.discount.value} %` : ''}</span>
                <span className="tabular-nums">−{money(totals.discount)}</span>
              </div>
            )}
            {totals.service > 0 && (
              <div className="flex justify-between text-ink-soft">
                <span>{tr("Service")} {settings.servicePercent} %</span>
                <span className="tabular-nums">{money(totals.service)}</span>
              </div>
            )}
            {paid > 0 && (
              <div className="flex justify-between text-ink-soft">
                <span>{tr("Total commande · déjà payé")} {money(paid)}</span>
                <span className="tabular-nums">{money(totals.total)}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between pt-1">
              <span className="text-base font-semibold">{paid > 0 ? tr("Reste à payer") : tr("Total TTC")}</span>
              <span className="text-2xl font-bold tabular-nums">{money(paid > 0 ? remaining : totals.total)}</span>
            </div>
          </div>
          {editable && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              {drafts.length > 0 && (
                <Button variant="primary" size="lg" className="col-span-2" icon={<Send size={20} />} onClick={send}>
                  {tr("Envoyer en préparation (")}{drafts.reduce((s, l) => s + l.qty, 0)})
                </Button>
              )}
              <Button size="lg" icon={<Receipt size={20} />} onClick={requestBill} disabled={toPay.length === 0}>
                {tr("Addition")}
              </Button>
              <Button size="lg" icon={<UserRound size={20} />} onClick={() => openPayment('items')} disabled={toPay.filter((l) => l.status !== 'annulee').length === 0 || order.amountSplit}>
                {tr("Payer une personne")}
              </Button>
              <Button size="lg" variant="dark" className="col-span-2" icon={<Wallet size={20} />} onClick={() => openPayment('all')} disabled={toPay.filter((l) => l.status !== 'annulee').length === 0}>
                {paid > 0 ? tr("Encaisser le reste") : tr("Tout encaisser")} · {money(remaining)}
              </Button>
            </div>
          )}
          {!editable && (
            <Button className="mt-3 w-full" size="lg" onClick={() => navigate('/salle')}>
              {tr("Retour au plan de salle")}
            </Button>
          )}
        </div>
      </div>

      {productModal && (
        <ProductModal
          product={productModal}
          onClose={() => setProductModal(null)}
          onAdd={(opts, qty, note) => {
            state.addLine(order.id, productModal, opts, qty, note);
            setProductModal(null);
          }}
        />
      )}
      {lineModal && <LineModal order={order} lineId={lineModal} onClose={() => setLineModal(null)} />}
      {payOpen && <PaymentModal order={order} initialMode={payOpen.mode} cashierId={payOpen.cashierId} onClose={() => setPayOpen(false)} onPaidAll={() => navigate('/salle')} />}

      {menu === 'more' && (
        <Modal title={tr("Actions sur la commande")} onClose={() => setMenu(null)} width="max-w-md">
          <div className="grid grid-cols-2 gap-2">
            <Button size="lg" icon={<ArrowLeftRight size={20} />} onClick={() => setMenu('transfer')}>
              {tr("Transférer")}
            </Button>
            <Button size="lg" icon={<Percent size={20} />} onClick={() => setMenu('discount')}>
              {tr("Remise")}
            </Button>
            <Button size="lg" icon={<Users size={20} />} onClick={() => setMenu('info')}>
              {tr("Nom du client")}
            </Button>
            <Button
              size="lg"
              icon={<Printer size={20} />}
              disabled={sent.length === 0}
              onClick={() => {
                void reprintPrep(order.id, sent.filter((l) => l.status !== 'servie')).then((r) => r === 'printer' && toast(tr("Bon renvoyé à l’imprimante du poste")));
                setMenu(null);
              }}
            >
              {tr("Réimprimer prépa")}
            </Button>
            <Button size="lg" variant="danger" icon={<Ban size={20} />} onClick={() => (setMenu(null), cancelWholeOrder())}>
              {tr("Annuler commande")}
            </Button>
          </div>
        </Modal>
      )}
      {menu === 'transfer' && <TransferModal order={order} onClose={() => setMenu(null)} />}
      {menu === 'discount' && <DiscountModal order={order} onClose={() => setMenu(null)} />}
      {menu === 'info' && <InfoModal order={order} onClose={() => setMenu(null)} />}
    </div>
  );
}

function LineRow({ line, onClick, draft, onQty }: { line: OrderLine; onClick: () => void; draft?: boolean; onQty?: (q: number) => void }) {
  const st = LINE_STATUS[line.status];
  const cancelled = line.status === 'annulee';
  return (
    <div
      onClick={onClick}
      className={`flex cursor-pointer items-start gap-3 border-b border-cream-100 px-4 py-2.5 active:bg-cream-50 ${draft ? 'bg-cream-50/70' : ''} ${cancelled ? 'opacity-60' : ''}`}
    >
      <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${STATION_DOT[line.station]}`} />
      <div className="min-w-0 flex-1">
        <div className={`flex items-baseline gap-2 ${cancelled ? 'line-through' : ''}`}>
          <span className="font-semibold tabular-nums">{line.qty}×</span>
          <span className="font-medium">{lineName(line)}</span>
        </div>
        {line.options.length > 0 && <div className="text-xs text-ink-soft">{line.options.map((o) => optionName(o) + (o.price ? ` (+${moneyShort(o.price)})` : '')).join(' · ')}</div>}
        {line.note && (
          <div className="flex items-center gap-1 text-xs text-rust-700 italic">
            <StickyNote size={12} /> {noteText(line.note)}
          </div>
        )}
        <div className="mt-1 flex flex-wrap gap-1">
          {!draft && <Badge className={st.cls}>{st.label}</Badge>}
          {line.offered && <Badge className="bg-emerald-100 text-emerald-800">{tr("Offert")}</Badge>}
          {line.discount && !line.offered && !cancelled && (
            <Badge className="bg-sky-100 text-sky-800">
              {tr("Remise")} {line.discount.kind === 'percent' ? `${line.discount.value} %` : `−${money(line.discount.value)}`}
            </Badge>
          )}
          {line.unitPrice < line.basePrice && <Badge className="bg-amber-100 text-amber-800">{tr("Happy hour")}</Badge>}
          {line.paidQty > 0 && !cancelled && <Badge className="bg-stone-100 text-stone-600">{tr("Payé")} {line.paidQty}/{line.qty}</Badge>}
          {cancelled && line.cancelReason && <span className="text-xs text-red-700">{line.cancelReason}</span>}
        </div>
      </div>
      <div className="flex flex-col items-end gap-1">
        <span className={`font-semibold tabular-nums ${line.offered || cancelled ? 'text-ink-soft line-through' : ''}`}>
          {line.discount && !line.offered && !cancelled ? (
            <>
              <span className="me-1.5 text-xs font-normal text-ink-soft line-through">{money(line.unitPrice * line.qty, false)}</span>
              {money(lineAmount(line), false)}
            </>
          ) : (
            money(line.unitPrice * line.qty, false)
          )}
        </span>
        {draft && onQty && (
          <div onClick={(e) => e.stopPropagation()}>
            <Qty value={line.qty} onChange={onQty} />
          </div>
        )}
      </div>
    </div>
  );
}

function ProductModal({ product, onClose, onAdd }: { product: Product; onClose: () => void; onAdd: (opts: LineOption[], qty: number, note: string) => void }) {
  const groups = useApp((s) => s.optionGroups);
  const pgroups = product.optionGroupIds.map((id) => groups.find((g) => g.id === id)).filter((g): g is NonNullable<typeof g> => !!g);
  const [sel, setSel] = useState<Record<string, string[]>>({});
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState<string[]>([]);
  const [free, setFree] = useState('');

  const options: LineOption[] = pgroups.flatMap((g) =>
    (sel[g.id] ?? []).map((cid) => {
      const c = g.choices.find((x) => x.id === cid)!;
      return { groupId: g.id, choiceId: c.id, groupName: g.name, choiceName: c.name, price: c.price };
    }),
  );
  const missing = pgroups.filter((g) => g.required && !(sel[g.id]?.length));
  const unit = product.price + options.reduce((s, o) => s + o.price, 0);
  const note = [...notes, free.trim()].filter(Boolean).join(', ');

  const toggle = (gid: string, cid: string, multiple: boolean) =>
    setSel((s) => {
      const cur = s[gid] ?? [];
      if (multiple) return { ...s, [gid]: cur.includes(cid) ? cur.filter((x) => x !== cid) : [...cur, cid] };
      return { ...s, [gid]: cur[0] === cid ? [] : [cid] };
    });

  return (
    <Modal
      title={dn(product)}
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <Qty value={qty} onChange={setQty} min={1} />
          <div className="flex-1" />
          <Button variant="primary" size="lg" disabled={missing.length > 0} onClick={() => onAdd(options, qty, note)}>
            {tr("Ajouter ·")} {money(unit * qty)}
          </Button>
        </>
      }
    >
      {product.description && <p className="mb-4 text-sm text-ink-soft">{product.description}</p>}
      {pgroups.map((g) => (
        <div key={g.id} className="mb-5">
          <div className="mb-2 flex items-center gap-2">
            <span className="font-semibold">{dn(g)}</span>
            {g.required ? <Badge className="bg-rust-100 text-rust-700">{tr("Obligatoire")}</Badge> : <Badge>{g.multiple ? tr("Plusieurs choix") : tr("Facultatif")}</Badge>}
          </div>
          <div className="flex flex-wrap gap-2">
            {g.choices.map((c) => {
              const on = sel[g.id]?.includes(c.id);
              return (
                <button
                  key={c.id}
                  onClick={() => toggle(g.id, c.id, g.multiple)}
                  className={`h-12 rounded-xl border px-4 text-[15px] font-medium transition-colors ${
                    on ? 'border-rust-600 bg-rust-600 text-white' : 'border-cream-300 bg-surface active:bg-cream-100'
                  }`}
                >
                  {dn(c)}
                  {c.price > 0 && <span className={`ms-1.5 text-sm ${on ? 'text-white/80' : 'text-ink-soft'}`}>+{moneyShort(c.price)}</span>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="mb-2 font-semibold">{tr("Notes pour la préparation")}</div>
      <div className="mb-3 flex flex-wrap gap-2">
        {QUICK_NOTES.map((n) => {
          const on = notes.includes(n);
          return (
            <button
              key={n}
              onClick={() => setNotes((s) => (on ? s.filter((x) => x !== n) : [...s, n]))}
              className={`rounded-full border px-3.5 py-2 text-sm ${on ? 'border-rust-600 bg-rust-50 text-rust-700' : 'border-cream-300 bg-surface'}`}
            >
              {tr(n)}
            </button>
          );
        })}
      </div>
      <input className={inputCls} placeholder={tr("Autre précision…")} value={free} onChange={(e) => setFree(e.target.value)} />
    </Modal>
  );
}

function LineModal({ order, lineId, onClose }: { order: Order; lineId: string; onClose: () => void }) {
  const state = useApp();
  const line = order.lines.find((l) => l.id === lineId);
  const [note, setNote] = useState(line?.note ?? '');
  const [cancelQty, setCancelQty] = useState(1);
  if (!line) return null;
  const draft = line.status === 'brouillon';
  const cancellable = line.status !== 'annulee' && line.qty - line.paidQty > 0;

  const cancel = async () => {
    const reason = await askReason({ title: tr("Annuler {0}× {1}", [cancelQty, line.name]), options: CANCEL_REASONS.map((x) => tr(x)) });
    if (!reason) return;
    const approver = await authorize('cancel', tr("Annulation : {0}× {1}", [cancelQty, line.name]));
    if (!approver) return;
    state.cancelLine(order.id, line.id, cancelQty, reason, approver.id);
    toast(tr("Article annulé"));
    onClose();
  };

  const offer = async () => {
    const reason = line.offered ? 'Retrait de l’offre' : await askReason({ title: tr("Offrir {0}× {1}", [line.qty, line.name]), options: [tr("Client fidèle"), tr("Geste commercial"), tr("Erreur de service"), tr("Anniversaire")] });
    if (!reason) return;
    const approver = await authorize('offer', line.offered ? tr("Retirer l’offre") : tr("Offrir {0}", [line.name]));
    if (!approver) return;
    state.offerLine(order.id, line.id, reason, approver.id);
    onClose();
  };

  return (
    <Modal title={`${line.qty}× ${lineName(line)}`} onClose={onClose} width="max-w-md">
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <Badge className={STATION_COLOR[line.station]}>{STATION_LABEL[line.station]}</Badge>
        <Badge className={LINE_STATUS[line.status].cls}>{LINE_STATUS[line.status].label}</Badge>
        <span className="text-ink-soft">{money(lineAmount(line))}</span>
      </div>
      {draft ? (
        <div className="space-y-4">
          <Field label={tr("Quantité")}>
            <Qty value={line.qty} min={1} onChange={(q) => state.updateDraftLine(order.id, line.id, { qty: q })} />
          </Field>
          <Field label={tr("Note")}>
            <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button
              variant="danger"
              icon={<Trash size={18} />}
              onClick={() => {
                state.updateDraftLine(order.id, line.id, { qty: 0 });
                onClose();
              }}
            >
              {tr("Retirer")}
            </Button>
            <div className="flex-1" />
            <Button
              variant="primary"
              onClick={() => {
                state.updateDraftLine(order.id, line.id, { note });
                onClose();
              }}
            >
              {tr("Enregistrer")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {line.sentAt && (
            <p className="text-sm text-ink-soft">
              {tr("Envoyé à")} {time(line.sentAt)}
              {line.servedAt || line.readyAt ? tr(" · prêt à {0}", [time((line.servedAt ?? line.readyAt)!)]) : ''}
            </p>
          )}
          {line.status !== 'annulee' && (
            <Button size="lg" className="w-full" icon={<Gift size={20} />} onClick={offer} disabled={line.paidQty > 0}>
              {line.offered ? tr("Retirer l’offre") : tr("Offrir cet article")}
            </Button>
          )}
          {cancellable && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3">
              <div className="mb-2 text-sm font-medium text-red-800">{tr("Annuler (validation gérant requise)")}</div>
              <div className="flex items-center gap-2">
                {line.qty - line.paidQty > 1 && <Qty value={cancelQty} min={1} max={line.qty - line.paidQty} onChange={setCancelQty} />}
                <Button variant="danger" className="flex-1" icon={<Ban size={18} />} onClick={cancel}>
                  {tr("Annuler")} {cancelQty > 1 ? tr("{0} articles", [cancelQty]) : tr("l’article")}
                </Button>
              </div>
              {line.status === 'en_attente' && <p className="mt-2 text-xs text-red-700">{tr("Pas encore préparé : le stock sera réintégré.")}</p>}
            </div>
          )}
        </div>
      )}
      {line.status !== 'annulee' && !line.offered && line.paidQty === 0 && <LineDiscountBox order={order} line={line} onDone={onClose} />}
    </Modal>
  );
}

/** Remise sur un seul article (pourcentage ou montant) */
function LineDiscountBox({ order, line, onDone }: { order: Order; line: OrderLine; onDone: () => void }) {
  const state = useApp();
  const [amount, setAmount] = useState(0);
  const apply = async (discount: { kind: 'percent' | 'amount'; value: number } | undefined) => {
    let reason = '';
    if (discount) {
      const r = await askReason({ title: tr('Motif de la remise'), options: [tr('Client fidèle'), tr('Geste commercial'), tr('Produit non conforme'), tr('Personnel')] });
      if (!r) return;
      reason = r;
    }
    const approver = await authorize('discount', tr('Remise sur {0}', [lineName(line)]));
    if (!approver) return;
    state.setLineDiscount(order.id, line.id, discount ? { ...discount, reason, approvedBy: approver.id } : undefined, approver.id);
    toast(discount ? tr('Remise appliquée') : tr('Remise retirée'));
    onDone();
  };
  return (
    <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3">
      <div className="mb-2 flex items-center justify-between text-sm font-medium text-sky-900">
        <span>{tr('Remise sur cet article')}</span>
        {line.discount && <span>{line.discount.kind === 'percent' ? `${line.discount.value} %` : money(line.discount.value)}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {[10, 20, 50, 100].map((p) => (
          <Button key={p} size="sm" variant={line.discount?.kind === 'percent' && line.discount.value === p ? 'primary' : 'secondary'} onClick={() => apply({ kind: 'percent', value: p })}>
            −{p} %
          </Button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <MoneyInput className="flex-1" value={amount} onChange={setAmount} />
        <Button size="sm" disabled={amount <= 0} onClick={() => apply({ kind: 'amount', value: amount })}>
          {tr('Appliquer')}
        </Button>
        {line.discount && (
          <Button size="sm" variant="ghost" onClick={() => apply(undefined)}>
            {tr('Retirer')}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Transfert : toute la table (vers une table libre, ou fusion avec une table occupée) ou une partie des articles */
function TransferModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const state = useApp();
  const user = useCurrentUser()!;
  const navigate = useNavigate();
  const [mode, setMode] = useState<'table' | 'items'>('table');
  const [items, setItems] = useState<Record<string, number>>({});
  const openOrders = state.orders.filter((o) => o.status === 'ouverte' && o.type === 'table' && o.tableId);
  const busy = new Map(openOrders.map((o) => [o.tableId!, o]));
  const movable = order.lines.filter((l) => l.status !== 'annulee' && l.qty - l.paidQty > 0);
  const selectedCount = Object.values(items).reduce((s, q) => s + q, 0);
  const staff = state.users.filter((u) => u.active && (u.role === 'serveur' || u.role === 'gerant'));

  const pickTable = async (t: Table) => {
    if (t.id === order.tableId) return;
    const target = busy.get(t.id);
    if (mode === 'items') {
      if (selectedCount === 0) return toast(tr('Sélectionnez les articles à transférer'), 'error');
      const approver = await authorize('transfer', tr('Transfert d’articles vers la table {0}', [t.label]));
      if (!approver) return;
      const r = state.moveLines(order.id, items, t.id, approver.id);
      if (!r.ok) return toast(tr(r.error), 'error');
      toast(tr('Articles transférés vers la table {0}', [t.label]));
      onClose();
      // La commande d'origine a pu être vidée : on suit les articles
      if (useApp.getState().orders.find((o) => o.id === order.id)?.status !== 'ouverte') navigate(`/commande/${r.value}`);
      return;
    }
    const approver = await authorize('transfer', tr('Transfert de la table vers {0}', [t.label]));
    if (!approver) return;
    if (target) {
      const ok = await askConfirm({ title: tr('Confirmer la fusion'), message: tr('Fusionner {0} dans {1} ?', [orderLabel(order, state.tables), orderLabel(target, state.tables)]) });
      if (!ok) return;
      const r = state.mergeOrders(order.id, target.id, approver.id);
      if (!r.ok) return toast(tr(r.error), 'error');
      toast(tr('Tables fusionnées'));
      onClose();
      navigate(`/commande/${target.id}`);
      return;
    }
    const r = state.transferOrder(order.id, t.id, approver.id);
    if (!r.ok) return toast(tr(r.error), 'error');
    toast(tr('Commande transférée en {0}', [t.label]));
    onClose();
  };

  return (
    <Modal title={tr('Transférer')} onClose={onClose} width="max-w-4xl">
      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          { value: 'table', label: tr('Toute la table') },
          { value: 'items', label: tr('Des articles') },
        ]}
      />
      {mode === 'items' && (
        <div className="mt-4 space-y-2">
          <p className="text-sm text-ink-soft">{tr('Choisissez les articles et leur quantité, puis la table de destination.')}</p>
          {movable.map((l) => {
            const max = l.qty - l.paidQty;
            const q = items[l.id] ?? 0;
            return (
              <div key={l.id} className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${q > 0 ? 'border-rust-300 bg-rust-50' : 'border-cream-200 bg-surface'}`}>
                <button className="min-w-0 flex-1 text-start" onClick={() => setItems((s) => ({ ...s, [l.id]: q >= max ? 0 : max }))}>
                  <div className="truncate font-medium">
                    {max}× {lineName(l)}
                  </div>
                  {l.options.length > 0 && <div className="truncate text-xs text-ink-soft">{l.options.map((o) => optionName(o)).join(' · ')}</div>}
                </button>
                <Qty value={q} max={max} onChange={(v) => setItems((s) => ({ ...s, [l.id]: v }))} />
              </div>
            );
          })}
          {movable.length === 0 && <p className="py-4 text-center text-sm text-ink-soft">{tr('Aucun article.')}</p>}
        </div>
      )}
      <p className="mt-5 mb-2 text-sm font-medium text-ink-soft">
        {mode === 'table' ? tr('Vers une table libre, ou une table occupée pour fusionner') : tr('Table de destination')}
      </p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(72px,1fr))] gap-2">
        {state.tables
          .filter((t) => t.id !== order.tableId)
          .map((t) => {
            const occupied = busy.has(t.id);
            return (
              <button
                key={t.id}
                disabled={mode === 'items' && selectedCount === 0}
                onClick={() => pickTable(t)}
                className={`h-14 rounded-xl border text-base font-semibold disabled:opacity-40 active:scale-95 ${
                  occupied ? 'border-rust-300 bg-rust-50 text-rust-800' : 'border-cream-300 bg-surface'
                }`}
              >
                {t.label}
                <span className="block text-[10px] font-normal text-ink-soft">{occupied ? tr('Occupée') : tr('Libre')}</span>
              </button>
            );
          })}
      </div>
      {mode === 'table' && can(user, 'orders:all') && (
        <>
          <p className="mt-5 mb-2 text-sm font-medium text-ink-soft">{tr('Changer de serveur')}</p>
          <div className="flex flex-wrap gap-2">
            {staff.map((u) => (
              <Button
                key={u.id}
                variant={u.id === order.waiterId ? 'primary' : 'secondary'}
                onClick={() => {
                  state.updateOrderInfo(order.id, { waiterId: u.id });
                  toast(tr('Commande attribuée à {0}', [u.name]));
                  onClose();
                }}
              >
                {u.name}
              </Button>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

function DiscountModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const state = useApp();
  const [kind, setKind] = useState<'percent' | 'amount'>(order.discount?.kind ?? 'percent');
  const [value, setValue] = useState(order.discount?.kind === 'percent' ? order.discount.value : 10);
  const [amount, setAmount] = useState(order.discount?.kind === 'amount' ? order.discount.value : 0);
  const apply = async () => {
    const reason = await askReason({ title: tr("Motif de la remise"), options: [tr("Client fidèle"), tr("Geste commercial"), tr("Personnel"), tr("Erreur de service"), tr("Partenariat")] });
    if (!reason) return;
    const approver = await authorize('discount', tr("Application d’une remise"));
    if (!approver) return;
    state.setDiscount(order.id, { kind, value: kind === 'percent' ? Math.min(100, Math.max(0, value)) : amount, reason, approvedBy: approver.id });
    toast(tr("Remise appliquée"));
    onClose();
  };
  return (
    <Modal
      title={tr("Remise sur la commande")}
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          {order.discount && (
            <Button
              variant="danger"
              onClick={() => {
                state.setDiscount(order.id, undefined);
                onClose();
              }}
            >
              {tr("Retirer la remise")}
            </Button>
          )}
          <div className="flex-1" />
          <Button variant="primary" onClick={apply}>
            {tr("Appliquer")}
          </Button>
        </>
      }
    >
      <Segmented value={kind} onChange={setKind} options={[{ value: 'percent', label: tr("Pourcentage") }, { value: 'amount', label: tr("Montant") }]} />
      <div className="mt-4">
        {kind === 'percent' ? (
          <>
            <div className="mb-3 flex flex-wrap gap-2">
              {[5, 10, 15, 20, 50, 100].map((p) => (
                <Button key={p} variant={value === p ? 'primary' : 'secondary'} onClick={() => setValue(p)}>
                  {p} %
                </Button>
              ))}
            </div>
            <Field label={tr("Pourcentage personnalisé")}>
              <NumberInput value={value} onChange={setValue} min={0} />
            </Field>
          </>
        ) : (
          <Field label={tr("Montant de la remise")}>
            <MoneyInput value={amount} onChange={setAmount} />
          </Field>
        )}
      </div>
    </Modal>
  );
}

function InfoModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const state = useApp();
  const [name, setName] = useState(order.customerName ?? '');
  return (
    <Modal
      title={tr("Nom du client")}
      onClose={onClose}
      width="max-w-md"
      footer={
        <Button
          variant="primary"
          onClick={() => {
            state.updateOrderInfo(order.id, { customerName: name.trim() || undefined });
            onClose();
          }}
        >
          {tr("Enregistrer")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label={tr("Nom du client (facultatif)")}>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
