import type { Attendance, CashSession, Category, Invoice, Leave, PaymentMethod, PlanningEntry, Product, ReportDetailKey, ReportDetails, Settings, Station, StockItem, User } from '../types';
import { STATION_LABEL_FR } from './permissions';
import { minutesOf, tsAt } from './format';

export const METHODS: PaymentMethod[] = ['especes', 'carte', 'mobile'];

// ---------------------------------------------------------------------------- Caisse
export function cashSummary(session: CashSession, invoices: Invoice[]) {
  const inv = invoices.filter((i) => i.cashSessionId === session.id);
  const valid = inv.filter((i) => i.status === 'valide');
  const byMethod: Record<PaymentMethod, number> = { especes: 0, carte: 0, mobile: 0 };
  for (const i of inv) for (const t of i.tenders) byMethod[t.method] += t.amount;
  const refundsByMethod: Record<PaymentMethod, number> = { especes: 0, carte: 0, mobile: 0 };
  let entries = 0;
  let exits = 0;
  for (const m of session.movements) {
    if (m.kind === 'entree') entries += m.amount;
    else if (m.kind === 'sortie') exits += m.amount;
    else refundsByMethod[m.method ?? 'especes'] += m.amount;
  }
  const tips = inv.reduce((s, i) => s + i.tip, 0);
  const sales = inv.reduce((s, i) => s + i.total, 0);
  const refunds = METHODS.reduce((s, m) => s + refundsByMethod[m], 0);
  const expectedCash = session.openingFloat + byMethod.especes + tips + entries - exits - refundsByMethod.especes;
  return {
    tickets: inv.length,
    cancelledTickets: inv.filter((i) => i.status === 'annulee').length,
    sales,
    refunds,
    net: sales - refunds,
    byMethod,
    refundsByMethod,
    discounts: valid.reduce((s, i) => s + i.discount, 0),
    service: valid.reduce((s, i) => s + i.service, 0),
    tva: valid.reduce((s, i) => s + i.tva, 0),
    tips,
    entries,
    exits,
    expectedCash,
  };
}

export type CashSummary = ReturnType<typeof cashSummary>;

/** Rapport de journée (Z) : somme des caisses (X) qu'il regroupe */
export function daySummary(sessions: CashSession[], invoices: Invoice[]) {
  const per = sessions.map((s) => ({ session: s, summary: cashSummary(s, invoices) }));
  const sum = <K extends keyof CashSummary>(k: K) => per.reduce((acc, p) => acc + (p.summary[k] as number), 0);
  const byMethod = Object.fromEntries(METHODS.map((m) => [m, per.reduce((a, p) => a + p.summary.byMethod[m], 0)])) as Record<PaymentMethod, number>;
  const refundsByMethod = Object.fromEntries(METHODS.map((m) => [m, per.reduce((a, p) => a + p.summary.refundsByMethod[m], 0)])) as Record<PaymentMethod, number>;
  return {
    per,
    tickets: sum('tickets'),
    cancelledTickets: sum('cancelledTickets'),
    sales: sum('sales'),
    refunds: sum('refunds'),
    net: sum('net'),
    discounts: sum('discounts'),
    service: sum('service'),
    tva: sum('tva'),
    tips: sum('tips'),
    entries: sum('entries'),
    exits: sum('exits'),
    expectedCash: per.reduce((a, p) => a + (p.session.expectedCash ?? p.summary.expectedCash), 0),
    countedCash: per.reduce((a, p) => a + (p.session.countedCash ?? 0), 0),
    receivedCash: per.reduce((a, p) => a + (p.session.receivedAmount ?? p.session.countedCash ?? 0), 0),
    openingFloat: per.reduce((a, p) => a + p.session.openingFloat, 0),
    byMethod,
    refundsByMethod,
  };
}

export type DaySummary = ReturnType<typeof daySummary>;

// ---------------------------------------------------------------------------- Ventes
export interface ProductSales {
  productId: string;
  name: string;
  categoryId: string;
  qty: number;
  amount: number;
  offeredQty: number;
}

/** Ventes par produit, réparties au prorata de chaque facture (remises, service et paiements partiels inclus) */
export function salesByProduct(invoices: Invoice[]) {
  const map = new Map<string, ProductSales>();
  for (const inv of invoices) {
    if (inv.status !== 'valide') continue;
    const sum = inv.lines.reduce((s, l) => s + l.total, 0);
    const amountScale = sum > 0 ? inv.total / sum : 0;
    const qtyScale = inv.partLabel ? (sum > 0 ? inv.gross / sum : 0) : 1;
    for (const l of inv.lines) {
      const key = l.productId ?? l.name;
      const row = map.get(key) ?? { productId: key, name: l.name, categoryId: l.categoryId ?? '', qty: 0, amount: 0, offeredQty: 0 };
      if (l.offered) row.offeredQty += l.qty * (inv.partLabel ? 0 : 1);
      else row.qty += l.qty * qtyScale;
      row.amount += l.total * amountScale;
      map.set(key, row);
    }
  }
  return [...map.values()];
}

export function productCost(product: Product | undefined, stockItems: StockItem[]) {
  if (!product) return 0;
  return product.recipe.reduce((s, r) => s + r.qty * (stockItems.find((i) => i.id === r.stockItemId)?.unitCost ?? 0), 0);
}

export const ht = (ttc: number, tvaRate: number) => (ttc * 100) / (100 + tvaRate);

// ---------------------------------------------------------------------------- Présence
export function workedMs(a: Attendance, now = Date.now()) {
  const end = a.clockOut ?? now;
  const breaks = a.breaks.reduce((s, b) => s + ((b.end ?? (a.clockOut ? a.clockOut : now)) - b.start), 0);
  return Math.max(0, end - a.clockIn - breaks);
}

export function breakMs(a: Attendance, now = Date.now()) {
  return a.breaks.reduce((s, b) => s + ((b.end ?? a.clockOut ?? now) - b.start), 0);
}

export function shiftWindow(settings: Settings, shiftId: string, day: string) {
  const sh = settings.shifts.find((s) => s.id === shiftId);
  if (!sh) return null;
  const crosses = minutesOf(sh.end) <= minutesOf(sh.start);
  const startCross = minutesOf(sh.start) < 5 * 60; // shift commençant après minuit
  return { start: tsAt(day, sh.start, startCross), end: tsAt(day, sh.end, crosses || startCross), label: sh.label };
}

export interface PresenceRow {
  user: User;
  daysWorked: number;
  workedMs: number;
  plannedMs: number;
  overtimeMs: number;
  lateCount: number;
  lateMs: number;
  absences: number;
  leaveDays: number;
  cost: number;
}

export function presenceReport(
  users: User[],
  attendance: Attendance[],
  planning: PlanningEntry[],
  leaves: Leave[],
  settings: Settings,
  days: string[],
  now = Date.now(),
): PresenceRow[] {
  const graceMs = settings.lateGraceMinutes * 60000;
  return users.map((user) => {
    const row: PresenceRow = { user, daysWorked: 0, workedMs: 0, plannedMs: 0, overtimeMs: 0, lateCount: 0, lateMs: 0, absences: 0, leaveDays: 0, cost: 0 };
    for (const day of days) {
      const atts = attendance.filter((a) => a.userId === user.id && a.date === day);
      const plan = planning.find((p) => p.userId === user.id && p.date === day);
      const win = plan ? shiftWindow(settings, plan.shiftId, day) : null;
      const onLeave = leaves.some((l) => l.userId === user.id && l.from <= day && l.to >= day);
      const worked = atts.reduce((s, a) => s + workedMs(a, now), 0);
      if (atts.length) row.daysWorked++;
      row.workedMs += worked;
      if (onLeave) row.leaveDays++;
      if (win) {
        const planned = win.end - win.start;
        row.plannedMs += planned;
        if (atts.length) {
          const first = Math.min(...atts.map((a) => a.clockIn));
          const late = first - win.start;
          if (late > graceMs) {
            row.lateCount++;
            row.lateMs += late;
          }
          row.overtimeMs += Math.max(0, worked - planned);
        } else if (!onLeave && win.end < now) {
          row.absences++;
        }
      }
      // Jour non planifié : pas de calcul de retard ni d'heures supplémentaires
    }
    row.cost = Math.round((row.workedMs / 3600000) * user.hourlyRate);
    return row;
  });
}

// ---------------------------------------------------------------------------- Détail des ventes (rapports X / Z)
export const REPORT_DETAIL_KEYS: ReportDetailKey[] = ['categories', 'products', 'waiters', 'stations'];
export const DEFAULT_REPORT_DETAILS: ReportDetails = { categories: true, waiters: true, stations: true, products: false };

export interface DetailRow {
  /** id du produit, de la catégorie, du serveur ou du poste */
  id: string;
  /** nom de référence (français) */
  name: string;
  /** quantité vendue (nombre de tickets pour les serveurs) */
  qty: number;
  amount: number;
}

/**
 * Ventes validées réparties par produit, catégorie (type de produit), serveur et poste (bar / cuisine / chicha).
 * Les montants tiennent compte des remises, du service et des paiements partiels : chaque détail totalise les tickets.
 */
export function salesDetails(invoices: Invoice[], ref: { products: Product[]; categories: Category[]; users: User[] }): Record<ReportDetailKey, DetailRow[]> {
  const valid = invoices.filter((i) => i.status === 'valide');
  const maps = { products: new Map<string, DetailRow>(), categories: new Map<string, DetailRow>(), stations: new Map<string, DetailRow>(), waiters: new Map<string, DetailRow>() };
  const add = (m: Map<string, DetailRow>, id: string, name: string, qty: number, amount: number) => {
    const row = m.get(id) ?? { id, name, qty: 0, amount: 0 };
    row.qty += qty;
    row.amount += amount;
    m.set(id, row);
  };
  for (const p of salesByProduct(valid)) {
    const product = ref.products.find((x) => x.id === p.productId);
    const cat = ref.categories.find((c) => c.id === (product?.categoryId ?? p.categoryId));
    const station: Station = product?.station ?? cat?.station ?? 'bar';
    const qty = p.qty + p.offeredQty;
    add(maps.products, p.productId, p.name, qty, p.amount);
    add(maps.categories, cat?.id ?? '?', cat?.name ?? '—', qty, p.amount);
    add(maps.stations, station, STATION_LABEL_FR[station], qty, p.amount);
  }
  for (const i of valid) add(maps.waiters, i.waiterId, ref.users.find((u) => u.id === i.waiterId)?.name ?? '—', 1, i.total);
  const sorted = (m: Map<string, DetailRow>) =>
    [...m.values()].map((r) => ({ ...r, amount: Math.round(r.amount), qty: Math.round(r.qty * 10) / 10 })).sort((a, b) => b.amount - a.amount || b.qty - a.qty);
  return { products: sorted(maps.products), categories: sorted(maps.categories), stations: sorted(maps.stations), waiters: sorted(maps.waiters) };
}

export type SalesDetails = ReturnType<typeof salesDetails>;
