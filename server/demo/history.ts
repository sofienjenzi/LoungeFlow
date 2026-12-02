/**
 * Historique de démonstration réaliste (DA Coffee / LoungeFlow).
 *
 * Rejoue jour après jour les vraies actions de l'application : commandes, envois aux postes,
 * plats prêts, paiements (dont individuels), remises, offerts, annulations, remboursements,
 * consommation et réassort du stock, caisses par personne (X), validation et clôture (Z), pointages.
 * Le résultat est donc cohérent partout (Historique, Tableau de bord, Caisse, Stock, Personnel).
 *
 * Comportements simulés : heures de pointe, week-ends, saisons, jours fériés, promotions chicha,
 * hausse de prix, retards de livraison et oublis de commande (ruptures), et quelques épisodes
 * anormaux (annulations, remises, remboursements, écarts de caisse) étiquetés dans ml-labels.json
 * pour évaluer la détection d'anomalies.
 *
 * Écrit dans un dossier séparé : les vraies données ne sont jamais modifiées.
 *   npm run demo:seed
 *   npm run demo:seed -- --days 120 --seed 7 --out server-data-demo
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createStore } from 'zustand/vanilla';
import { createAppState, pickData, type AppState } from '../../src/store/core';
import { runInCtx } from '../../src/store/ctx';
import { lineAmountFor, orderRemaining, orderTotals } from '../../src/lib/totals';
import { cashSummary } from '../../src/lib/reports';
import { hashPin } from '../../src/lib/pin';
import type { LineOption, OrderLine, PaymentMethod, Product, Station, StockItem, User } from '../../src/types';

if (!process.env.TZ) process.env.TZ = 'Africa/Tunis';

// ---------------------------------------------------------------------------- Paramètres
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const DAYS = Math.max(14, Number(arg('days', '120')));
const SEED = Number(arg('seed', '42'));
const OUT = path.resolve(ROOT, arg('out', 'server-data-demo'));

// ---------------------------------------------------------------------------- Hasard reproductible
let rngState = SEED >>> 0;
const rand = () => {
  rngState = (rngState + 0x6d2b79f5) >>> 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const chance = (p: number) => rand() < p;
const between = (a: number, b: number) => a + rand() * (b - a);
const intBetween = (a: number, b: number) => Math.floor(between(a, b + 1));
const pick = <T,>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
function poisson(lambda: number) {
  if (lambda <= 0) return 0;
  const l = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rand();
  } while (p > l);
  return k - 1;
}
function weighted<T>(items: readonly T[], weight: (x: T) => number): T | undefined {
  const w = items.map(weight);
  const total = w.reduce((a, b) => a + b, 0);
  if (total <= 0) return undefined;
  let r = rand() * total;
  for (let i = 0; i < items.length; i++) if ((r -= w[i]) <= 0) return items[i];
  return items[items.length - 1];
}

// ---------------------------------------------------------------------------- Calendrier
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = new Date();
if (today.getHours() < 5) today.setDate(today.getDate() - 1);
const dates = Array.from({ length: DAYS }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - DAYS + i));
/** Heure (0–26) d'un jour de service → horodatage (au-delà de 24 h : nuit suivante, même journée de service) */
const at = (d: Date, hour: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() + Math.round(hour * 3600_000);

/** Jours fériés tunisiens (fêtes religieuses : dates approximatives) */
export const HOLIDAYS: Record<string, string> = {
  '2025-01-01': 'Jour de l’an', '2025-03-20': 'Fête de l’indépendance', '2025-03-30': 'Aïd el-Fitr', '2025-03-31': 'Aïd el-Fitr',
  '2025-04-09': 'Journée des martyrs', '2025-05-01': 'Fête du travail', '2025-06-06': 'Aïd el-Adha', '2025-06-07': 'Aïd el-Adha',
  '2025-06-26': 'Nouvel an de l’Hégire', '2025-07-25': 'Fête de la République', '2025-08-13': 'Fête de la femme', '2025-09-04': 'Mouled',
  '2025-10-15': 'Fête de l’évacuation', '2025-12-17': 'Fête de la révolution',
  '2026-01-01': 'Jour de l’an', '2026-03-20': 'Fête de l’indépendance / Aïd el-Fitr', '2026-03-21': 'Aïd el-Fitr',
  '2026-04-09': 'Journée des martyrs', '2026-05-01': 'Fête du travail', '2026-05-27': 'Aïd el-Adha', '2026-05-28': 'Aïd el-Adha',
  '2026-06-16': 'Nouvel an de l’Hégire', '2026-07-25': 'Fête de la République', '2026-08-13': 'Fête de la femme', '2026-08-25': 'Mouled',
  '2026-10-15': 'Fête de l’évacuation', '2026-12-17': 'Fête de la révolution',
  '2027-01-01': 'Jour de l’an', '2027-03-10': 'Aïd el-Fitr', '2027-03-20': 'Fête de l’indépendance', '2027-04-09': 'Journée des martyrs',
  '2027-05-01': 'Fête du travail', '2027-05-17': 'Aïd el-Adha', '2027-07-25': 'Fête de la République', '2027-08-13': 'Fête de la femme',
};

/** Clients par heure un jeudi ordinaire (avant effets du jour) */
const HOURLY: Record<number, number> = {
  7: 1.0, 8: 2.6, 9: 3.4, 10: 3.0, 11: 2.4, 12: 2.8, 13: 3.4, 14: 2.8, 15: 2.4, 16: 2.8, 17: 3.4, 18: 4.0, 19: 4.8, 20: 5.6, 21: 5.8, 22: 4.8, 23: 3.4, 24: 1.8,
};
/** Dimanche → samedi */
const WEEKDAY = [1.25, 0.82, 0.85, 0.9, 1.0, 1.2, 1.4];
const MONTH = [0.95, 0.95, 1, 1, 1, 1.05, 1.18, 1.22, 0.97, 0.95, 0.9, 0.95];

/** Envies par moment de la journée (poids par catégorie) */
function categoryWeights(hour: number): Record<string, number> {
  if (hour < 12)
    return { 'cat-petit-dej': 3, 'cat-cafe': 6, 'cat-the': 2, 'cat-choco-chaud': 1, 'cat-jus': 2, 'cat-gourmand': 1, 'cat-boissons': 1, 'cat-crepes': 0.5, 'cat-omelettes': 0.6 };
  if (hour < 15)
    return {
      'cat-plats': 3, 'cat-pates': 2, 'cat-tacos': 2, 'cat-burger': 2, 'cat-ciabatta': 1.5, 'cat-sale': 1, 'cat-omelettes': 1, 'cat-boissons': 3, 'cat-jus': 2,
      'cat-cafe': 2, 'cat-mojito': 1, 'cat-iced-tea': 1, 'cat-detox': 0.6,
    };
  if (hour < 19)
    return {
      'cat-cafe': 3, 'cat-gourmand': 2, 'cat-frappuccino': 2, 'cat-milkshake': 2, 'cat-icelatte': 1.5, 'cat-crepes': 2, 'cat-gaufres': 2, 'cat-bowl': 1,
      'cat-smoothie': 1.5, 'cat-jus': 1.5, 'cat-mojito': 1.5, 'cat-chicha': 2, 'cat-choco-froid': 1, 'cat-detox': 1, 'cat-the': 1,
    };
  if (hour < 24)
    return {
      'cat-chicha': 6, 'cat-cafe': 3, 'cat-the': 2, 'cat-mojito': 2, 'cat-boissons': 2, 'cat-crepes': 1.5, 'cat-gaufres': 1, 'cat-burger': 1.5, 'cat-tacos': 1.5,
      'cat-plats': 1, 'cat-frappuccino': 1, 'cat-milkshake': 1, 'cat-iced-tea': 0.8,
    };
  return { 'cat-chicha': 4, 'cat-cafe': 2, 'cat-the': 2, 'cat-boissons': 1.5 };
}
const COLD = new Set(['boissons-froides', 'cocktails', 'desserts']);
const HOT = new Set(['boissons-chaudes']);

// ---------------------------------------------------------------------------- Application
const store = createStore<AppState>()(createAppState);
const S = () => store.getState();
const TERMINAL: Record<string, string> = { 'u-serveur1': 'C1', 'u-serveur3': 'C1', 'u-gerant': 'C1', 'u-serveur2': 'C2', 'u-serveur4': 'C2' };
/** Exécute une action métier à l'heure simulée, au nom d'une personne */
const act = <T,>(userId: string, ts: number, fn: (s: AppState) => T): T =>
  runInCtx({ now: ts, ids: [], userId, terminal: TERMINAL[userId] ?? 'C1' }, () => fn(S()));

const MANAGER = 'u-gerant';
const STATION_USER: Record<Station, string> = { bar: 'u-barman', cuisine: 'u-cuisine', chicha: 'u-chicha' };
const LEAD_DAYS: Record<string, number> = { 'sup-cafe': 2, 'sup-laitier': 1, 'sup-boissons': 2, 'sup-chicha': 3, 'sup-marche': 1 };

interface Waiter {
  id: string;
  shift: 'matin' | 'soir';
  dayOff: number;
  /** A sa propre caisse (sinon il encaisse dans celle du gérant) */
  ownCash: boolean;
}
const WAITERS: Waiter[] = [
  { id: 'u-serveur1', shift: 'matin', dayOff: 1, ownCash: true },
  { id: 'u-serveur3', shift: 'matin', dayOff: 3, ownCash: true },
  { id: 'u-serveur2', shift: 'soir', dayOff: 2, ownCash: false },
  { id: 'u-serveur4', shift: 'soir', dayOff: 4, ownCash: true },
];
const SHIFT = { matin: [7, 16], soir: [15, 25.2] } as const;

function setup(t: number) {
  const base = S().users.find((u) => u.id === 'u-serveur1')!;
  const extra: User[] = [
    { ...base, id: 'u-serveur3', name: 'Serveur 3', pinHash: hashPin('u-serveur3', '2424'), canCashOut: true, createdAt: t },
    { ...base, id: 'u-serveur4', name: 'Serveur 4', pinHash: hashPin('u-serveur4', '2525'), canCashOut: true, createdAt: t },
  ];
  for (const u of extra) act('u-admin', t, (s) => s.upsertUser(u));
  // Serveur 4 peut annuler, offrir et remiser seul : c'est ce qui rend ses écarts possibles
  act('u-admin', t, (s) => s.setPrivileges('u-serveur4', { cancel: true, discount: true, offer: true, cashout: true }));
  for (const w of ['u-serveur1', 'u-serveur3']) act('u-admin', t, (s) => s.setPrivileges(w, { cashout: true }));
  for (const sup of S().suppliers) act('u-admin', t, (s) => s.upsertSupplier({ ...sup, leadDays: LEAD_DAYS[sup.id] ?? 2 }));
  for (const it of S().stockItems) {
    const supplierId = it.supplierId ?? 'sup-marche';
    act('u-admin', t, (s) => s.upsertStockItem({ ...it, supplierId, qty: Math.max(it.qty, it.alertThreshold * 4) }));
  }
}

// ---------------------------------------------------------------------------- Catalogue et stock
const products = () => S().products.filter((p) => p.available);
const popularity = new Map<string, number>();
function productWeight(p: Product) {
  if (!popularity.has(p.id)) {
    const rank = S().products.filter((x) => x.categoryId === p.categoryId).findIndex((x) => x.id === p.id);
    popularity.set(p.id, Math.exp(0.45 * gauss()) / Math.pow(rank + 1, 0.8));
  }
  return popularity.get(p.id)!;
}

function chooseOptions(p: Product): LineOption[] {
  const out: LineOption[] = [];
  for (const gid of p.optionGroupIds) {
    const g = S().optionGroups.find((x) => x.id === gid);
    if (!g || g.choices.length === 0) continue;
    if (!g.required && !chance(0.1)) continue;
    // Les premiers choix d'un groupe obligatoire sont les plus demandés
    const choice = g.required ? weighted(g.choices.map((x, i) => ({ x, i })), ({ i }) => 1 / (i + 1))!.x : pick(g.choices);
    out.push({ groupId: g.id, choiceId: choice.id, groupName: g.name, choiceName: choice.name, price: choice.price });
  }
  return out;
}

function recipeOf(p: Product, options: LineOption[], qty: number) {
  const need = new Map<string, number>();
  const add = (id: string, q: number) => need.set(id, (need.get(id) ?? 0) + q * qty);
  for (const r of p.recipe ?? []) add(r.stockItemId, r.qty);
  for (const o of options) {
    const choice = S().optionGroups.find((g) => g.id === o.groupId)?.choices.find((c) => c.id === o.choiceId);
    for (const r of choice?.recipe ?? []) add(r.stockItemId, r.qty);
  }
  return need;
}

const stockQty = (id: string) => S().stockItems.find((x) => x.id === id)?.qty ?? 0;
/** Consommation simulée par article et par jour (sert au réassort du gérant) */
const usage = new Map<string, number[]>();
const pendingDelivery = new Map<string, { day: number; qty: number }>();
let ruptureEvents = 0;
let lostSales = 0;

// ---------------------------------------------------------------------------- File d'événements du jour
interface Ev {
  t: number;
  run: () => void;
}
let queue: Ev[] = [];
function schedule(t: number, run: () => void) {
  let lo = 0;
  let hi = queue.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (queue[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  queue.splice(lo, 0, { t, run });
}

// ---------------------------------------------------------------------------- Étiquettes d'anomalies
interface Episode {
  userId: string;
  from: number;
  to: number;
}
const episodes: Episode[] = [];
{
  // Épisodes répartis sur la période, toujours à l'intérieur (même pour un historique court)
  const inside = (d: number) => Math.min(DAYS - 1, Math.max(0, d));
  const spans = Math.max(2, Math.round(DAYS / 45));
  for (let i = 0; i < spans; i++) {
    const lo = Math.floor((i * DAYS) / spans);
    const hi = Math.floor(((i + 1) * DAYS) / spans);
    const from = inside(intBetween(Math.min(lo + 10, hi - 1), Math.max(lo + 10, hi - 6)));
    episodes.push({ userId: 'u-serveur4', from, to: inside(from + intBetween(1, 3)) });
  }
  const from = inside(intBetween(Math.min(20, DAYS - 2), Math.max(20, DAYS - 10)));
  episodes.push({ userId: 'u-serveur2', from, to: inside(from + 1) });
}
const isAnomalous = (userId: string, dayIdx: number) => episodes.some((e) => e.userId === userId && dayIdx >= e.from && dayIdx <= e.to);
/** Journées difficiles mais honnêtes (non étiquetées) : un peu plus d'annulations ou une petite erreur de caisse */
const roughDays = new Set<string>();
for (let i = 0; i < DAYS; i++) for (const w of ['u-serveur1', 'u-serveur2', 'u-serveur3', 'u-serveur4']) if (chance(0.05)) roughDays.add(`${w}:${i}`);
const isRough = (userId: string, dayIdx: number) => roughDays.has(`${userId}:${dayIdx}`);
const labels: { userId: string; day: string; label: 1; reason: string }[] = [];

// ---------------------------------------------------------------------------- Une journée
const promos: { day: string; label: string; categoryId: string }[] = [];

function simulateDay(dayIdx: number) {
  const d = dates[dayIdx];
  const day = ymd(d);
  const dow = d.getDay();
  const holiday = HOLIDAYS[day];
  const promo = dow === 6 && dayIdx % 21 >= 14 ? 'Soirée chicha −15 %' : undefined;
  if (promo) promos.push({ day, label: promo, categoryId: 'cat-chicha' });
  const summer = [5, 6, 7, 8].includes(d.getMonth());
  const storm = chance(0.05);
  const dayFactor =
    WEEKDAY[dow] * MONTH[d.getMonth()] * (1 + (0.12 * dayIdx) / DAYS) * (holiday ? 1.25 : 1) * (storm ? 0.72 : 1) * Math.exp(0.08 * gauss());

  queue = [];
  const working = WAITERS.filter((w) => w.dayOff !== dow);
  const onDuty = (hour: number) => working.filter((w) => hour >= SHIFT[w.shift][0] && hour < SHIFT[w.shift][1] - 0.15);
  const sessions = new Map<string, string>();
  const tableBusy = new Map<string, number>();
  const dayUse = new Map<string, number>();

  // Arrivées, pointages et ouvertures de caisse
  const staffIn: [string, number, number][] = [
    [MANAGER, 7.4, 25.6], ['u-barman', 6.9, 16.1], ['u-cuisine', 7.0, 23.2], ['u-chicha', 14.8, 25.3],
  ];
  for (const w of working) staffIn.push([w.id, SHIFT[w.shift][0] - 0.1, SHIFT[w.shift][1] + 0.15]);
  for (const [userId, h1, h2] of staffIn) {
    schedule(at(d, h1 + between(-0.08, 0.08)), () => act(userId, at(d, h1), (s) => s.clock(userId, 'in')));
    schedule(at(d, h2 + between(0, 0.1)), () => act(userId, at(d, h2), (s) => s.clock(userId, 'out')));
  }
  const openCash = (owner: string, hour: number, float: number) =>
    schedule(at(d, hour), () => {
      act(owner, at(d, hour), (s) => s.openCash(float, owner));
      sessions.set(owner, S().cashSessions.find((c) => !c.closedAt && c.ownerId === owner)!.id);
    });
  openCash(MANAGER, 7.5, 100_000);
  for (const w of working) if (w.ownCash) openCash(w.id, SHIFT[w.shift][0] + 0.05, 50_000);

  // Livraisons du jour, puis réassort du gérant
  schedule(at(d, 10.4), () => {
    for (const [itemId, p] of [...pendingDelivery.entries()]) {
      if (p.day > dayIdx) continue;
      const it = S().stockItems.find((x) => x.id === itemId)!;
      act(MANAGER, at(d, 10.4 + rand() * 0.3), (s) =>
        s.stockMove({ stockItemId: itemId, delta: p.qty, type: 'achat', unitCost: Math.round(it.unitCost * between(0.95, 1.08) * 100) / 100, supplierId: it.supplierId, ref: `BL ${day.replaceAll('-', '')}-${itemId}` }),
      );
      pendingDelivery.delete(itemId);
    }
  });
  schedule(at(d, 9), () => reviewStock(dayIdx));

  // Clients
  for (let h = 7; h <= 24; h++) {
    const evening = h >= 19;
    const lambda = HOURLY[h] * dayFactor * (evening && (dow === 5 || dow === 6) ? 1.15 : 1) * (promo && evening ? 1.15 : 1) * (summer && evening ? 1.08 : 1);
    const n = poisson(lambda);
    for (let i = 0; i < n; i++) {
      const hour = Math.min(h + rand(), 24.55);
      schedule(at(d, hour), () => arrival(dayIdx, d, hour, { promo: !!promo, summer, onDuty, sessions, tableBusy, dayUse }));
    }
  }

  // Fermetures de caisse (X) puis clôture de journée (Z)
  for (const w of working) {
    const end = SHIFT[w.shift][1] + 0.05;
    if (w.ownCash) schedule(at(d, end), () => closeCashOf(w.id, dayIdx, d, end, sessions));
  }
  schedule(at(d, 25.45), () => closeCashOf(MANAGER, dayIdx, d, 25.45, sessions));
  schedule(at(d, 25.6), () => act(MANAGER, at(d, 25.6), (s) => s.closeDay('')));

  while (queue.length) queue.shift()!.run();

  // Suivi de la consommation (pour le réassort)
  for (const it of S().stockItems) {
    const arr = usage.get(it.id) ?? [];
    arr.push(dayUse.get(it.id) ?? 0);
    usage.set(it.id, arr);
  }
  for (const w of working) if (isAnomalous(w.id, dayIdx)) labels.push({ userId: w.id, day, label: 1, reason: 'Épisode simulé : annulations, remises, remboursements et écart de caisse inhabituels' });
}

interface DayCtx {
  promo: boolean;
  summer: boolean;
  onDuty: (hour: number) => Waiter[];
  sessions: Map<string, string>;
  tableBusy: Map<string, number>;
  dayUse: Map<string, number>;
}

function pickTable(hour: number, group: number, c: DayCtx, ts: number) {
  const zone = group >= 4 && hour >= 19 && chance(0.12) ? 'vip' : (c.summer || hour >= 18) && chance(c.summer ? 0.6 : 0.35) ? 'terrasse' : 'salle';
  const free = S().tables.filter((t) => t.zone === zone && (c.tableBusy.get(t.id) ?? 0) <= ts);
  const pool = free.length ? free : S().tables.filter((t) => (c.tableBusy.get(t.id) ?? 0) <= ts);
  return pool.length ? pick(pool) : undefined;
}

function arrival(dayIdx: number, d: Date, hour: number, c: DayCtx) {
  const ts = at(d, hour);
  const takeaway = chance(hour < 11 ? 0.18 : 0.06);
  const group = takeaway ? 1 : 1 + Math.min(5, poisson(hour >= 19 ? 1.6 : hour >= 12 && hour < 15 ? 1.2 : 0.8));
  const stay = takeaway ? between(0.08, 0.15) : hour < 12 ? between(0.4, 0.85) : hour < 15 ? between(0.6, 1.2) : hour < 19 ? between(0.7, 1.5) : between(1, 2.5);
  // Serveur disponible jusqu'au départ des clients (sinon on raccourcit la visite)
  const duty = c.onDuty(hour);
  if (duty.length === 0) return;
  const evening = duty.filter((w) => w.shift === 'soir');
  const fits = duty.filter((w) => SHIFT[w.shift][1] - 0.25 >= hour + stay);
  const waiter = pick(hour >= 15 && evening.length ? evening : fits.length ? fits : duty);
  const payHour = Math.min(hour + stay, SHIFT[waiter.shift][1] - 0.25);
  const table = takeaway ? undefined : pickTable(hour, group, c, ts);
  if (!takeaway && !table) {
    lostSales++;
    return;
  }

  // Ce que commande la tablée
  const weights = categoryWeights(hour);
  const month = d.getMonth();
  const wanted: { product: Product; options: LineOption[]; note: string }[] = [];
  let chichas = 0;
  const items = group + (takeaway ? 0 : poisson(group * 0.35));
  for (let i = 0; i < items; i++) {
    const cats = S().categories.filter((cat) => weights[cat.id]);
    const cat = weighted(cats, (cat) => {
      let w = weights[cat.id];
      if (COLD.has(cat.family)) w *= c.summer ? 1.4 : month >= 10 ? 0.8 : 1;
      if (HOT.has(cat.family)) w *= c.summer ? 0.75 : month >= 10 ? 1.25 : 1;
      if (cat.id === 'cat-chicha') w *= c.promo ? 1.6 : 1;
      return w;
    });
    if (!cat) continue;
    if (cat.id === 'cat-chicha' && chichas >= Math.ceil(group / 2)) continue;
    const prod = weighted(products().filter((p) => p.categoryId === cat.id), productWeight);
    if (!prod) continue;
    if (cat.id === 'cat-chicha') chichas++;
    const note = chance(0.08) ? pick(['Bien chaud', 'Sans sucre', 'Peu sucré', 'Sans glaçons', 'Sauce à part', 'Sans oignon']) : '';
    wanted.push({ product: prod, options: chooseOptions(prod), note });
  }

  // Disponibilité du stock (une rupture fait perdre ou remplacer l'article)
  const reserved = new Map<string, number>();
  const accepted: typeof wanted = [];
  for (const w of wanted) {
    let candidate = w;
    for (let attempt = 0; attempt < 2; attempt++) {
      const need = recipeOf(candidate.product, candidate.options, 1);
      const missing = [...need.entries()].find(([id, q]) => stockQty(id) - (reserved.get(id) ?? 0) < q);
      if (!missing) {
        for (const [id, q] of need) reserved.set(id, (reserved.get(id) ?? 0) + q);
        accepted.push(candidate);
        break;
      }
      // Fin de stock : le reste (hors ce qui est déjà réservé pour cette tablée) est inutilisable → rupture
      const rest = stockQty(missing[0]) - (reserved.get(missing[0]) ?? 0);
      if (rest > 0) {
        act(MANAGER, ts, (s) => s.stockMove({ stockItemId: missing[0], delta: -rest, type: 'perte', note: 'Fin de stock (rupture)' }));
        ruptureEvents++;
      }
      lostSales++;
      if (!chance(0.5)) break;
      const alt = weighted(products().filter((p) => p.categoryId === candidate.product.categoryId && p.id !== candidate.product.id), productWeight);
      if (!alt) break;
      candidate = { product: alt, options: chooseOptions(alt), note: '' };
    }
  }
  if (accepted.length === 0) return;

  const anomalous = isAnomalous(waiter.id, dayIdx);
  const orderId = act(waiter.id, ts, (s) => s.createOrder(takeaway ? { type: 'emporter' } : { type: 'table', tableId: table!.id }));
  if (table) c.tableBusy.set(table.id, at(d, payHour + 0.05));
  for (const w of accepted) act(waiter.id, ts + 20_000, (s) => s.addLine(orderId, w.product, w.options, 1, w.note));
  sendAndPrepare(orderId, waiter.id, ts + between(40_000, 150_000), c);

  // Promotion chicha : remise de 15 % validée par le gérant
  if (c.promo) {
    for (const l of order(orderId).lines.filter((l) => l.categoryId === 'cat-chicha'))
      act(MANAGER, ts + 200_000, (s) => s.setLineDiscount(orderId, l.id, { kind: 'percent', value: 15, reason: 'Promo soirée chicha', approvedBy: MANAGER }, MANAGER));
  }

  // Deuxième tournée en soirée
  if (!takeaway && hour >= 18 && stay > 1.2 && chance(0.3)) {
    const t2 = at(d, hour + stay / 2);
    schedule(t2, () => {
      if (order(orderId).status !== 'ouverte') return;
      const prod = weighted(products().filter((p) => ['cat-cafe', 'cat-the', 'cat-boissons', 'cat-mojito'].includes(p.categoryId)), productWeight);
      if (!prod) return;
      const opts = chooseOptions(prod);
      const need = recipeOf(prod, opts, 1);
      if ([...need.entries()].some(([id, q]) => stockQty(id) < q)) return;
      act(waiter.id, t2, (s) => s.addLine(orderId, prod, opts, intBetween(1, Math.max(1, Math.ceil(group / 2))), ''));
      sendAndPrepare(orderId, waiter.id, t2 + 60_000, c);
    });
  }

  // Annulations (habituelles ou anormales)
  if (chance(anomalous ? 0.16 : isRough(waiter.id, dayIdx) ? 0.07 : 0.02)) {
    schedule(ts + between(180_000, 420_000), () => {
      const o = order(orderId);
      const line = o.lines.find((l) => l.status !== 'annulee' && l.status !== 'brouillon' && l.paidQty < l.qty);
      if (!line) return;
      const self = waiter.id === 'u-serveur4';
      const reason = anomalous ? 'Erreur de saisie' : pick(['Erreur de saisie', 'Client a changé d’avis', 'Temps d’attente trop long']);
      act(waiter.id, ts + 400_000, (s) => s.cancelLine(orderId, line.id, 1, reason, self ? waiter.id : MANAGER));
    });
  }

  // Paiement
  schedule(at(d, payHour), () => pay(orderId, waiter, at(d, payHour), anomalous));
}

const order = (id: string) => S().orders.find((o) => o.id === id)!;

function sendAndPrepare(orderId: string, waiterId: string, ts: number, c: DayCtx) {
  const sent = act(waiterId, ts, (s) => s.sendOrder(orderId));
  if (!sent) return;
  for (const l of sent.lines) {
    for (const [id, q] of recipeOf(S().products.find((p) => p.id === l.productId)!, l.options, l.qty)) c.dayUse.set(id, (c.dayUse.get(id) ?? 0) + q);
  }
  const byStation = new Map<Station, OrderLine[]>();
  for (const l of sent.lines) byStation.set(l.station, [...(byStation.get(l.station) ?? []), l]);
  for (const [station, lines] of byStation) {
    const prep = station === 'bar' ? between(2, 6) : station === 'cuisine' ? between(8, 18) : between(6, 12);
    const t = ts + prep * 60_000;
    schedule(t, () => {
      const ids = lines.map((l) => l.id).filter((id) => order(orderId).lines.some((x) => x.id === id && x.status === 'en_attente'));
      if (ids.length) act(STATION_USER[station], t, (s) => s.setLinesStatus(orderId, ids, 'servie'));
    });
  }
}

const METHOD_WEIGHTS: [PaymentMethod, number][] = [['especes', 0.6], ['carte', 0.32], ['mobile', 0.08]];

function pay(orderId: string, waiter: Waiter, ts: number, anomalous: boolean) {
  let o = order(orderId);
  if (o.status !== 'ouverte') return;
  const self = waiter.id === 'u-serveur4';
  const approver = self ? waiter.id : MANAGER;
  if (o.lines.every((l) => l.status === 'annulee')) {
    act(waiter.id, ts, (s) => s.cancelOrder(orderId, 'Commande vide (tous les articles annulés)', approver));
    return;
  }
  // Ce qui n'est pas encore prêt l'est au moment de partir
  const waiting = o.lines.filter((l) => l.status === 'en_attente').map((l) => l.id);
  if (waiting.length) act(MANAGER, ts - 60_000, (s) => s.setLinesStatus(orderId, waiting, 'servie'));

  // Remises et offerts
  if (chance(anomalous ? 0.14 : 0.03)) {
    const value = anomalous ? pick([15, 20, 25, 30]) : 10;
    act(waiter.id, ts - 30_000, (s) => s.setDiscount(orderId, { kind: 'percent', value, reason: anomalous ? 'Client habitué' : 'Client fidèle', approvedBy: approver }));
  }
  if (chance(anomalous ? 0.05 : 0.01)) {
    const line = o.lines.find((l) => l.status !== 'annulee' && !l.offered);
    if (line) act(waiter.id, ts - 20_000, (s) => s.offerLine(orderId, line.id, 'Geste commercial', approver));
  }

  const cashierId = waiter.ownCash ? waiter.id : MANAGER;
  const method = weighted(METHOD_WEIGHTS, ([, w]) => w)![0];
  const payPart = (mode: 'all' | 'items', items?: Record<string, number>) => {
    o = order(orderId);
    const st = S();
    const remaining = orderRemaining(o, st.settings, st.invoices);
    let due = remaining;
    if (mode === 'items' && items) {
      // Même calcul que l'application pour la part d'une personne
      const totals = orderTotals(o, st.settings);
      const selNet = Object.entries(items).reduce((sum, [id, q]) => {
        const l = o.lines.find((x) => x.id === id)!;
        return sum + (l.offered ? 0 : lineAmountFor(l, q));
      }, 0);
      const disc = totals.net > 0 ? Math.round((totals.orderDiscount * selNet) / totals.net) : 0;
      const after = selNet - disc;
      due = Math.min(remaining, after + Math.round((after * st.settings.servicePercent) / 100));
    }
    const tip = method === 'especes' && chance(0.3) ? intBetween(1, 4) * 500 : 0;
    const cashGiven = method === 'especes' ? Math.ceil((due + tip) / 1000) * 1000 : 0;
    const r = act(waiter.id, ts, (s) =>
      s.pay(orderId, { mode, items, tenders: due > 0 ? [{ method, amount: due }] : [], cashGiven, tip: Math.min(tip, Math.max(0, cashGiven - due)), cashierId }),
    );
    return r.ok ? r.value : undefined;
  };

  const active = o.lines.filter((l) => l.status !== 'annulee' && l.paidQty < l.qty);
  if (o.type === 'table' && active.length >= 3 && chance(0.06)) payPart('items', { [active[0].id]: 1 });
  const invoice = payPart('all');

  // Remboursement (rare, fréquent pendant un épisode anormal)
  if (invoice && invoice.total > 0 && chance(anomalous ? 0.035 : 0.003)) {
    const t = ts + between(300_000, 1_800_000);
    schedule(t, () =>
      act(waiter.id, t, (s) => s.cancelInvoice(invoice.id, anomalous ? 'Client mécontent' : pick(['Erreur d’encaissement', 'Client mécontent']), approver)),
    );
  }
}

function closeCashOf(owner: string, dayIdx: number, d: Date, hour: number, sessions: Map<string, string>) {
  const id = sessions.get(owner);
  const session = S().cashSessions.find((x) => x.id === id && !x.closedAt);
  if (!session) return;
  const expected = cashSummary(session, S().invoices).expectedCash;
  let counted = expected;
  if (isAnomalous(owner, dayIdx)) counted -= intBetween(5, 20) * 1000;
  else if (isRough(owner, dayIdx)) counted -= intBetween(2, 8) * 1000;
  else if (chance(0.15)) counted += Math.round(between(-1.5, 1.2) * 10) * 100;
  const ts = at(d, hour);
  act(owner, ts, (s) => s.closeCash(session.id, counted, expected, counted === expected ? '' : 'Écart constaté au comptage'));
  act(MANAGER, ts + 300_000, (s) => s.validateCash(session.id, counted, ''));
}

/** Tous les matins, le gérant regarde le stock et commande ce qui va manquer (avec quelques oublis) */
function reviewStock(dayIdx: number) {
  for (const it of S().stockItems as StockItem[]) {
    if (pendingDelivery.has(it.id)) continue;
    const hist = usage.get(it.id) ?? [];
    const recent = hist.slice(-14);
    const avg = recent.length >= 3 ? recent.reduce((a, b) => a + b, 0) / recent.length : it.alertThreshold / 2;
    if (avg <= 0 && it.qty > it.alertThreshold) continue;
    const lead = LEAD_DAYS[it.supplierId ?? 'sup-marche'] ?? 2;
    const cover = avg > 0 ? it.qty / avg : Infinity;
    if (cover >= lead + 1.5 && it.qty > it.alertThreshold) continue;
    const empty = it.qty <= 0;
    if (!empty && chance(0.12)) continue; // oubli
    const pack = it.unit === 'pce' ? 10 : 1000;
    const qty = Math.ceil(Math.max(pack, avg * (lead + 7) + it.alertThreshold * 0.5 - it.qty) / pack) * pack;
    // En rupture, commande urgente (livrée un jour plus tôt) ; sinon quelques retards fournisseur
    const delay = empty ? -1 : chance(0.15) ? intBetween(1, 2) : 0;
    pendingDelivery.set(it.id, { day: dayIdx + Math.max(1, lead + delay), qty });
  }
}

// ---------------------------------------------------------------------------- Lancement
const started = Date.now();
fs.mkdirSync(OUT, { recursive: true });
const stateFile = path.join(OUT, 'state.json');
if (fs.existsSync(stateFile) && !process.argv.includes('--force')) {
  console.error(`✘ ${stateFile} existe déjà. Relancez avec --force pour le remplacer.`);
  process.exit(1);
}
setup(at(dates[0], 6));
// Hausse de prix en cours de période (variable « prix » de la prévision de la demande)
const priceDay = Math.floor(DAYS * 0.55);
for (let i = 0; i < DAYS; i++) {
  if (i === priceDay) {
    for (const id of ['cafe-cappuccino', 'cafe-express', 'chi-kaloud']) {
      const p = S().products.find((x) => x.id === id);
      if (p) act('u-admin', at(dates[i], 6.5), (s) => s.upsertProduct({ ...p, price: p.price + 500 }));
    }
  }
  simulateDay(i);
  if ((i + 1) % 30 === 0 || i === DAYS - 1) console.log(`  … ${i + 1}/${DAYS} jours (${S().invoices.length} factures)`);
}
act(MANAGER, Date.now(), (s) => s.markNotificationsRead(s.notifications.map((n) => n.id)));
store.setState({ currentUserId: null });

const data = pickData(S());
const body = JSON.stringify({ app: 'da-coffee-server', serverId: randomUUID(), seq: 0, acks: {}, savedAt: new Date().toISOString(), data });
fs.writeFileSync(stateFile, body);
fs.writeFileSync(path.join(OUT, 'journal.ndjson'), '');
fs.writeFileSync(path.join(OUT, 'ml-labels.json'), JSON.stringify({ description: 'Jours anormaux simulés (vérité terrain pour évaluer la détection)', labels }, null, 2));
fs.writeFileSync(
  path.join(OUT, 'demo-meta.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(), seed: SEED, days: DAYS, from: ymd(dates[0]), to: ymd(dates[DAYS - 1]),
      promotions: promos, holidays: Object.fromEntries(Object.entries(HOLIDAYS).filter(([k]) => k >= ymd(dates[0]) && k <= ymd(dates[DAYS - 1]))),
      priceIncrease: { day: ymd(dates[priceDay]), products: ['cafe-cappuccino', 'cafe-express', 'chi-kaloud'], amount: 500 },
      anomalies: episodes.map((e) => ({ userId: e.userId, from: ymd(dates[e.from]), to: ymd(dates[Math.min(DAYS - 1, e.to)]) })),
    },
    null,
    2,
  ),
);
const valid = data.invoices.filter((i) => i.status === 'valide');
const ca = valid.reduce((a, i) => a + i.total, 0) / 1000;
console.log(`\n✔ Historique de démonstration écrit dans ${OUT}`);
console.log(`  ${DAYS} jours (${ymd(dates[0])} → ${ymd(dates[DAYS - 1])}) · ${data.orders.length} commandes · ${valid.length} factures · CA ${Math.round(ca).toLocaleString('fr-FR')} DT`);
console.log(`  ${data.stockMovements.length} mouvements de stock · ${ruptureEvents} ruptures · ${lostSales} ventes perdues · ${labels.length} jours anormaux étiquetés`);
console.log(`  ${(body.length / 1e6).toFixed(1)} Mo · ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log('  Lancez « npm run demo » pour ouvrir l’application sur ces données.');
