import type { Discount, Invoice, LineOption, Order, OrderLine, Product, Settings } from '../types';
import { minutesOf } from './format';

export const isActiveLine = (l: OrderLine) => l.status !== 'annulee';

/** Montant d'une remise (pourcentage, ou montant plafonné) */
export const discountOf = (base: number, d?: Discount) =>
  !d ? 0 : d.kind === 'percent' ? Math.round((base * d.value) / 100) : Math.min(base, d.value);

/** Montant de la ligne avant remise article */
export const lineGross = (l: OrderLine) => (l.status === 'annulee' || l.offered ? 0 : l.unitPrice * l.qty);
/** Remise article de la ligne */
export const lineDiscount = (l: OrderLine) => discountOf(lineGross(l), l.discount);
/** Montant net de la ligne (après remise article) */
export const lineAmount = (l: OrderLine) => lineGross(l) - lineDiscount(l);
/** Montant net pour une partie des quantités de la ligne */
export const lineAmountFor = (l: OrderLine, qty: number) => (qty >= l.qty ? lineAmount(l) : l.qty ? Math.round((lineAmount(l) * qty) / l.qty) : 0);
export const lineDiscountFor = (l: OrderLine, qty: number) => (qty >= l.qty ? lineDiscount(l) : l.qty ? Math.round((lineDiscount(l) * qty) / l.qty) : 0);

/** Répartit une remise en montant quand une ligne est coupée en deux ([partie détachée, reste]) */
export function splitDiscount(d: Discount | undefined, part: number, total: number): [Discount | undefined, Discount | undefined] {
  if (!d || d.kind === 'percent' || total <= 0) return [d, d];
  const a = Math.round((d.value * part) / total);
  return [{ ...d, value: a }, { ...d, value: d.value - a }];
}

/** net = somme des lignes après remises articles ; la remise de table s'applique ensuite */
export function computeTotals(net: number, discount: Discount | undefined, servicePercent: number, tvaRate: number, lineDiscounts = 0) {
  const orderDiscount = discountOf(net, discount);
  const afterDiscount = net - orderDiscount;
  const service = Math.round((afterDiscount * servicePercent) / 100);
  const total = afterDiscount + service;
  const tva = Math.round((total * tvaRate) / (100 + tvaRate));
  return { gross: net + lineDiscounts, lineDiscounts, net, orderDiscount, discount: lineDiscounts + orderDiscount, service, total, tva };
}

export type Totals = ReturnType<typeof computeTotals>;

export function orderTotals(order: Order, settings: Settings): Totals {
  const net = order.lines.reduce((s, l) => s + lineAmount(l), 0);
  const lineDiscounts = order.lines.reduce((s, l) => s + lineDiscount(l), 0);
  return computeTotals(net, order.discount, settings.servicePercent, settings.tvaRate, lineDiscounts);
}

export function orderPaid(order: Order, invoices: Invoice[]) {
  return invoices.filter((i) => i.orderId === order.id && i.status === 'valide').reduce((s, i) => s + i.total, 0);
}

export function orderRemaining(order: Order, settings: Settings, invoices: Invoice[]) {
  return Math.max(0, orderTotals(order, settings).total - orderPaid(order, invoices));
}

export function happyHourActive(settings: Settings, ts = Date.now()) {
  const hh = settings.happyHour;
  if (!hh.enabled) return false;
  const d = new Date(ts);
  const mins = d.getHours() * 60 + d.getMinutes();
  const start = minutesOf(hh.start);
  const end = minutesOf(hh.end);
  return start <= end ? mins >= start && mins < end : mins >= start || mins < end;
}

/** Prix unitaire TTC d'un article avec ses options, happy hour appliquée sur le prix de base */
export function unitPriceFor(product: Product, options: LineOption[], settings: Settings, ts = Date.now()) {
  const optionsTotal = options.reduce((s, o) => s + o.price, 0);
  let base = product.price;
  if (happyHourActive(settings, ts) && settings.happyHour.categoryIds.includes(product.categoryId)) {
    base = Math.round((base * (100 - settings.happyHour.percent)) / 100);
  }
  return { unitPrice: base + optionsTotal, basePrice: product.price + optionsTotal };
}

export function sameLineSignature(a: { productId: string; options: LineOption[]; note: string }, b: { productId: string; options: LineOption[]; note: string }) {
  const sig = (x: typeof a) => `${x.productId}|${x.options.map((o) => `${o.groupId}:${o.choiceId}`).sort().join(',')}|${x.note.trim()}`;
  return sig(a) === sig(b);
}
