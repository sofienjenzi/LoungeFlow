/**
 * Cœur métier partagé entre l'application (navigateur) et le serveur de synchronisation (Node).
 * Aucune dépendance navigateur ici : les heures et identifiants passent par ./ctx pour que
 * chaque action soit rejouable à l'identique sur tous les appareils.
 */
import type { StateCreator } from 'zustand/vanilla';
import type {
  AppNotification, Attendance, CashMovement, CashSession, Category, Counters, Discount, Invoice, InvoiceLine, Leave,
  LineOption, LogEntry, Privilege, ReportDetails, ZReport, OptionGroup, Order, OrderLine, OrderType, PlanningEntry, Product, RecipeItem, Reservation,
  Settings, ShiftId, StockItem, StockMovement, StockMovementType, Supplier, Table, Tender, User, LineStatus,
} from '../types';
import { LEGACY_TABLE_MAP, SCHEMA_VERSION, SEED_TABLES, seedData } from '../data/seed';
import { CATEGORIES, OPTION_GROUPS, PRODUCTS } from '../data/menu';
import { hashPin, verifyPin } from '../lib/pin';
import { nameCategory, nameOptionGroup, nameProduct } from '../data/names';
import { ctxTerminal, ctxUser, nextId, now } from './ctx';
import { money, pad, serviceDay } from '../lib/format';
import { isActiveLine, lineAmountFor, lineDiscountFor, orderPaid, orderTotals, sameLineSignature, splitDiscount, unitPriceFor } from '../lib/totals';
import { linesSummary, orderLabelFr as orderLabel } from '../lib/labels';
import { closingScope, isEmptyOrder, ordersBlockingCash, ordersBlockingDay } from '../lib/closing';
// Les textes enregistrés dans les données restent en français (identiques sur tous les appareils)
import { PAYMENT_LABEL_FR as PAYMENT_LABEL, PRIVILEGE_LABEL_FR as PRIVILEGE_LABEL, STATION_LABEL_FR as STATION_LABEL } from '../lib/permissions';

export interface Data {
  users: User[];
  categories: Category[];
  optionGroups: OptionGroup[];
  products: Product[];
  stockItems: StockItem[];
  stockMovements: StockMovement[];
  suppliers: Supplier[];
  tables: Table[];
  orders: Order[];
  invoices: Invoice[];
  cashSessions: CashSession[];
  zReports: ZReport[];
  planning: PlanningEntry[];
  attendance: Attendance[];
  leaves: Leave[];
  reservations: Reservation[];
  logs: LogEntry[];
  notifications: AppNotification[];
  settings: Settings;
  counters: Counters;
}

const DATA_KEYS: (keyof Data)[] = [
  'users', 'categories', 'optionGroups', 'products', 'stockItems', 'stockMovements', 'suppliers', 'tables', 'orders',
  'invoices', 'cashSessions', 'zReports', 'planning', 'attendance', 'leaves', 'reservations', 'logs', 'notifications', 'settings',
  'counters',
];

export interface PayParams {
  mode: 'all' | 'items' | 'amount';
  items?: Record<string, number>;
  amount?: number;
  partLabel?: string;
  tenders: Tender[];
  cashGiven: number;
  tip: number;
  /** Caisse qui reçoit le paiement (par défaut celle de l'utilisateur ; celle du gérant s'il a validé l'encaissement) */
  cashierId?: string;
}

type Result<T = undefined> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

interface Actions {
  // Session
  /** Le PIN est vérifié sur l'appareil (lib/pin.ts) : il ne circule jamais sur le réseau */
  login: (userId: string, legacyPin?: string) => boolean;
  logout: () => void;
  verifyManagerPin: (pin: string) => User | null;
  log: (action: string, details?: string, userId?: string) => void;
  // Commandes
  createOrder: (p: { type: OrderType; tableId?: string; covers?: number; customerName?: string }) => string;
  addLine: (orderId: string, product: Product, options: LineOption[], qty: number, note: string) => void;
  updateDraftLine: (orderId: string, lineId: string, patch: { qty?: number; note?: string }) => void;
  sendOrder: (orderId: string) => { batch: number; lines: OrderLine[] } | null;
  setLinesStatus: (orderId: string, lineIds: string[], status: LineStatus) => void;
  cancelLine: (orderId: string, lineId: string, qty: number, reason: string, approverId: string) => void;
  offerLine: (orderId: string, lineId: string, reason: string, approverId: string) => void;
  setDiscount: (orderId: string, discount: Discount | undefined) => void;
  setLineDiscount: (orderId: string, lineId: string, discount: Discount | undefined, approverId: string) => void;
  moveLines: (sourceOrderId: string, items: Record<string, number>, targetTableId: string, approverId: string) => Result<string>;
  setBillRequested: (orderId: string, v: boolean) => void;
  transferOrder: (orderId: string, tableId: string, approverId?: string) => Result;
  mergeOrders: (sourceId: string, targetId: string, approverId?: string) => Result;
  updateOrderInfo: (orderId: string, patch: Partial<Pick<Order, 'covers' | 'customerName' | 'waiterId'>>) => void;
  cancelOrder: (orderId: string, reason: string, approverId: string) => Result;
  // Paiement
  pay: (orderId: string, p: PayParams) => Result<Invoice>;
  cancelInvoice: (invoiceId: string, reason: string, approverId: string) => Result;
  markInvoicePrinted: (invoiceId: string) => void;
  // Caisse
  openCash: (openingFloat: number, ownerId?: string) => Result;
  addCashMovement: (kind: 'entree' | 'sortie', amount: number, reason: string, sessionId?: string) => Result;
  /** Clôture d'une caisse (rapport X) */
  closeCash: (sessionId: string, countedCash: number, expectedCash: number, note: string, details?: ReportDetails) => Result<CashSession>;
  /** Validation par le gérant de l'argent remis */
  validateCash: (sessionId: string, receivedAmount: number, note: string) => Result;
  /** Clôture de journée (rapport Z) */
  closeDay: (note: string, details?: ReportDetails) => Result<ZReport>;
  // Catalogue
  upsertProduct: (p: Product) => void;
  deleteProduct: (id: string) => void;
  toggleProductAvailable: (id: string) => void;
  upsertCategory: (c: Category) => void;
  deleteCategory: (id: string) => Result;
  upsertOptionGroup: (g: OptionGroup) => void;
  deleteOptionGroup: (id: string) => void;
  // Stock
  upsertStockItem: (s: StockItem) => void;
  deleteStockItem: (id: string) => void;
  stockMove: (m: { stockItemId: string; delta: number; type: StockMovementType; note?: string; unitCost?: number; supplierId?: string; ref?: string }) => void;
  applyInventory: (counts: Record<string, number>, note: string) => number;
  upsertSupplier: (s: Supplier) => void;
  deleteSupplier: (id: string) => void;
  // Salle
  upsertTable: (t: Table) => void;
  deleteTable: (id: string) => Result;
  upsertReservation: (r: Reservation) => void;
  setReservationStatus: (id: string, status: Reservation['status']) => void;
  // Personnel
  upsertUser: (u: User) => Result;
  setPrivileges: (userId: string, privileges: Partial<Record<Privilege, boolean>>) => void;
  clock: (userId: string, action: 'in' | 'out' | 'break-start' | 'break-end') => Result<string>;
  upsertAttendance: (a: Attendance) => void;
  deleteAttendance: (id: string) => void;
  setPlanning: (userId: string, date: string, shiftId: ShiftId | null) => void;
  upsertLeave: (l: Leave) => void;
  deleteLeave: (id: string) => void;
  // Divers
  markNotificationsRead: (ids: string[]) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  exportData: () => string;
  importData: (json: string) => Result;
  resetAll: () => void;
}

export type AppState = Data & { currentUserId: string | null } & Actions;

export const STORE_KEY = 'da-coffee-gestion';

/** Actions lecture seule : exécutées localement, jamais synchronisées */
const LOCAL_ONLY = ['verifyManagerPin', 'exportData'] as const;

/** Actions qui modifient les données partagées (rejouées sur le serveur et les autres appareils) */
export type SyncedAction = Exclude<keyof Actions, (typeof LOCAL_ONLY)[number]>;

export const SYNCED_ACTIONS: SyncedAction[] = [
  'login', 'logout', 'log', 'createOrder', 'addLine', 'updateDraftLine', 'sendOrder', 'setLinesStatus', 'cancelLine', 'offerLine',
  'setDiscount', 'setLineDiscount', 'moveLines', 'setBillRequested', 'transferOrder', 'mergeOrders', 'updateOrderInfo', 'cancelOrder', 'pay', 'cancelInvoice',
  'markInvoicePrinted', 'openCash', 'addCashMovement', 'closeCash', 'validateCash', 'closeDay', 'upsertProduct', 'deleteProduct', 'toggleProductAvailable',
  'upsertCategory', 'deleteCategory', 'upsertOptionGroup', 'deleteOptionGroup', 'upsertStockItem', 'deleteStockItem', 'stockMove',
  'applyInventory', 'upsertSupplier', 'deleteSupplier', 'upsertTable', 'deleteTable', 'upsertReservation', 'setReservationStatus',
  'upsertUser', 'setPrivileges', 'clock', 'upsertAttendance', 'deleteAttendance', 'setPlanning', 'upsertLeave', 'deleteLeave', 'markNotificationsRead',
  'updateSettings', 'importData', 'resetAll',
];

/**
 * Mise à niveau des données enregistrées (appareil, serveur, sauvegarde restaurée).
 * v2 : plan de salle 1–40 salle / 41–60 terrasse / 2 salons VIP, noms traduits du menu.
 */
export function migrateData<D extends Partial<Data>>(d: D): D {
  const from = d.counters?.schema ?? 1;
  if (from >= SCHEMA_VERSION) return d;
  const out: Partial<Data> = { ...d };
  if (from < 2) migrateV2(out);
  if (from < 3) migrateV3(out);
  if (from < 4) migrateV4(out);
  if (from < 5) migrateV5(out);
  if (from < 6) migrateV6(out);
  out.counters = { invoiceSeq: 0, zSeq: 0, orderSeqByDay: {}, ...out.counters, schema: SCHEMA_VERSION };
  return out as D;
}

/**
 * v6 : photos de la carte d'origine (produits et catégories). Les photos importées par l'établissement
 * (Catalogue) sont conservées ; seules les photos fournies avec l'application sont remises à jour.
 */
function migrateV6(out: Partial<Data>) {
  const builtIn = (img?: string) => !img || img.startsWith('/products/');
  const catPhoto = new Map(CATEGORIES.map((c) => [c.id, c.image]));
  const productPhoto = new Map(PRODUCTS.map((p) => [p.id, p.image]));
  out.categories = out.categories?.map((c) => (builtIn(c.image) && catPhoto.has(c.id) ? { ...c, image: catPhoto.get(c.id) } : c));
  out.products = out.products?.map((p) => (builtIn(p.image) && productPhoto.has(p.id) ? { ...p, image: productPhoto.get(p.id) } : p));
}

/** v5 : choix obligatoires de marque pour le produit Soda */
function migrateV5(out: Partial<Data>) {
  const drinks = OPTION_GROUPS.find((g) => g.id === 'og-soft-drinks');
  if (drinks && !out.optionGroups?.some((g) => g.id === drinks.id)) {
    out.optionGroups = [...(out.optionGroups ?? []), drinks];
  }
  out.products = out.products?.map((p) =>
    p.id === 'bo-soda' && !p.optionGroupIds.includes('og-soft-drinks')
      ? { ...p, optionGroupIds: [...p.optionGroupIds, 'og-soft-drinks'] }
      : p,
  );
}

/** v4 : chaque PIN en clair devient son empreinte (calcul identique sur tous les appareils) */
function migrateV4(out: Partial<Data>) {
  out.users = out.users?.map((u) => {
    if (u.pinHash || u.pin === undefined) return u;
    const { pin, ...rest } = u;
    return { ...rest, pinHash: hashPin(u.id, pin) };
  });
}

/** v3 : une caisse par personne (rapport X), validation par le gérant, clôtures de journée (Z) séparées */
function migrateV3(out: Partial<Data>) {
  const zReports: ZReport[] = [...(out.zReports ?? [])];
  out.cashSessions = (out.cashSessions ?? []).map((c) => {
    const owned = { ...c, ownerId: c.ownerId ?? c.openedBy };
    if (!c.closedAt || c.zId || !c.zNumber) return owned;
    // Ancienne clôture : elle devient un Z à elle seule, déjà validée
    const z: ZReport = { id: `z-${c.id}`, number: c.zNumber, at: c.closedAt, by: c.closedBy ?? c.openedBy, sessionIds: [c.id], note: c.note };
    zReports.push(z);
    return { ...owned, zId: z.id, validatedBy: c.closedBy, validatedAt: c.closedAt, receivedAmount: c.countedCash };
  });
  out.zReports = zReports;
}

function migrateV2(out: Partial<Data>) {
  // L'ancien plan de démonstration (S1…, T1…, VIP1…) est remplacé, sauf s'il a été personnalisé
  if (out.tables && out.tables.length > 0 && out.tables.every((t) => t.id in LEGACY_TABLE_MAP)) {
    const map = (id?: string) => (id && LEGACY_TABLE_MAP[id]) || id;
    out.tables = SEED_TABLES;
    out.orders = out.orders?.map((o) => (o.tableId ? { ...o, tableId: map(o.tableId) } : o));
    out.reservations = out.reservations?.map((r) => (r.tableId ? { ...r, tableId: map(r.tableId) } : r));
  }
  out.categories = out.categories?.map(nameCategory);
  out.products = out.products?.map(nameProduct);
  out.optionGroups = out.optionGroups?.map(nameOptionGroup);
}

export function pickData(s: Data): Data {
  return Object.fromEntries(DATA_KEYS.map((k) => [k, s[k]])) as unknown as Data;
}

export const createAppState: StateCreator<AppState> = (set, get) => {
      const actor = () => {
        const u = ctxUser();
        return (u !== undefined ? u : get().currentUserId) ?? 'system';
      };

      const log: Actions['log'] = (action, details = '', userId) => {
        const entry: LogEntry = { id: nextId('log'), at: now(), userId: userId ?? actor(), action, details };
        set((s) => ({ logs: [...s.logs, entry] }));
      };

      const patchOrder = (orderId: string, fn: (o: Order) => Order) =>
        set((s) => ({ orders: s.orders.map((o) => (o.id === orderId ? fn(o) : o)) }));

      const getOrder = (orderId: string) => get().orders.find((o) => o.id === orderId);
      const label = (o: Order) => orderLabel(o, get().tables);

      /** Tables ouvertes puis quittées sans rien commander : libérées à la clôture (rien à encaisser, rien à préparer) */
      const releaseEmptyOrders = (which: (o: Order) => boolean) => {
        const empty = get().orders.filter((o) => isEmptyOrder(o) && which(o));
        if (empty.length === 0) return;
        const ids = new Set(empty.map((o) => o.id));
        const at = now();
        set((s) => ({
          orders: s.orders.map((o) => (ids.has(o.id) ? { ...o, status: 'annulee' as const, closedAt: at, cancelReason: 'Commande vide libérée à la clôture', cancelledBy: actor() } : o)),
        }));
        log('Tables libérées', `Commandes vides : ${empty.map((o) => `#${o.number} ${label(o)}`).join(', ')}`);
      };

      /** Consommation de stock d'une ligne (recette produit + recettes des options) */
      const consumption = (line: OrderLine): RecipeItem[] => {
        const { products, optionGroups } = get();
        const product = products.find((p) => p.id === line.productId);
        const items: RecipeItem[] = [...(product?.recipe ?? [])];
        for (const opt of line.options) {
          const choice = optionGroups.find((g) => g.id === opt.groupId)?.choices.find((c) => c.id === opt.choiceId);
          if (choice?.recipe) items.push(...choice.recipe);
        }
        return items.map((i) => ({ stockItemId: i.stockItemId, qty: i.qty * line.qty }));
      };

      const applyStock = (items: RecipeItem[], sign: 1 | -1, type: StockMovementType, ref: string, note?: string) => {
        const agg = new Map<string, number>();
        for (const i of items) agg.set(i.stockItemId, (agg.get(i.stockItemId) ?? 0) + i.qty);
        if (agg.size === 0) return;
        const at = now();
        const userId = actor();
        set((s) => {
          const movements: StockMovement[] = [];
          const stockItems = s.stockItems.map((it) => {
            const q = agg.get(it.id);
            if (!q) return it;
            movements.push({ id: nextId('mv'), at, stockItemId: it.id, delta: sign * q, type, userId, ref, note });
            return { ...it, qty: Math.round((it.qty + sign * q) * 1000) / 1000 };
          });
          return { stockItems, stockMovements: [...s.stockMovements, ...movements] };
        });
      };

      /** Caisse ouverte d'une personne */
      const sessionOf = (ownerId?: string) => (ownerId ? get().cashSessions.find((c) => !c.closedAt && (c.ownerId ?? c.openedBy) === ownerId) : undefined);
      const userLabel = (id?: string) => get().users.find((u) => u.id === id)?.name ?? '?';

      return {
        ...(seedData(now()) as Data),
        currentUserId: null,

        // ------------------------------------------------------------------ Session
        login: (userId, legacyPin) => {
          const user = get().users.find((u) => u.id === userId && u.active);
          // legacyPin : anciennes actions encore au journal (PIN transmis) rejouées après la mise à jour
          if (!user || (legacyPin !== undefined && !verifyPin(user, legacyPin))) {
            log('Connexion refusée', user ? `PIN incorrect pour ${user.name}` : 'Utilisateur inconnu', userId);
            return false;
          }
          set({ currentUserId: user.id });
          log('Connexion', user.name, user.id);
          return true;
        },
        logout: () => {
          if (get().currentUserId) log('Déconnexion');
          set({ currentUserId: null });
        },
        verifyManagerPin: (pin) =>
          get().users.find((u) => u.active && (u.role === 'admin' || u.role === 'gerant') && verifyPin(u, pin)) ?? null,
        log,

        // ------------------------------------------------------------------ Commandes
        createOrder: ({ type, tableId, covers = 0, customerName }) => {
          const day = serviceDay(now());
          const seq = (get().counters.orderSeqByDay[day] ?? 0) + 1;
          const order: Order = {
            id: nextId('o'), number: seq, day, type, tableId, covers, customerName, waiterId: actor(), createdAt: now(),
            status: 'ouverte', billRequested: false, lines: [], batchCounter: 0, amountSplit: false, invoiceIds: [],
          };
          set((s) => ({
            orders: [...s.orders, order],
            counters: { ...s.counters, orderSeqByDay: { ...s.counters.orderSeqByDay, [day]: seq } },
          }));
          log('Commande créée', `#${seq} – ${label(order)}${covers ? ` – ${covers} couvert(s)` : ''}`);
          return order.id;
        },

        addLine: (orderId, product, options, qty, note) => {
          const order = getOrder(orderId);
          if (!order || order.status !== 'ouverte') return;
          const { unitPrice, basePrice } = unitPriceFor(product, options, get().settings);
          const candidate = { productId: product.id, options, note };
          const existing = order.lines.find((l) => l.status === 'brouillon' && l.unitPrice === unitPrice && sameLineSignature(l, candidate));
          if (existing) {
            patchOrder(orderId, (o) => ({ ...o, lines: o.lines.map((l) => (l.id === existing.id ? { ...l, qty: l.qty + qty } : l)) }));
            return;
          }
          const line: OrderLine = {
            id: nextId('l'), productId: product.id, name: product.name, categoryId: product.categoryId, station: product.station,
            qty, unitPrice, basePrice, options, note: note.trim(), status: 'brouillon', offered: false, paidQty: 0, addedBy: actor(),
          };
          patchOrder(orderId, (o) => ({ ...o, lines: [...o.lines, line] }));
        },

        updateDraftLine: (orderId, lineId, patch) => {
          patchOrder(orderId, (o) => ({
            ...o,
            lines: o.lines
              .map((l) => (l.id === lineId && l.status === 'brouillon' ? { ...l, ...patch, note: (patch.note ?? l.note).trim() } : l))
              .filter((l) => !(l.id === lineId && l.status === 'brouillon' && l.qty <= 0)),
          }));
        },

        sendOrder: (orderId) => {
          const order = getOrder(orderId);
          if (!order) return null;
          const drafts = order.lines.filter((l) => l.status === 'brouillon');
          if (drafts.length === 0) return null;
          const batch = order.batchCounter + 1;
          const at = now();
          const sent = drafts.map((l) => ({ ...l, status: 'en_attente' as const, sentAt: at, batch }));
          patchOrder(orderId, (o) => ({
            ...o,
            batchCounter: batch,
            billRequested: false,
            lines: o.lines.map((l) => sent.find((x) => x.id === l.id) ?? l),
          }));
          applyStock(sent.flatMap(consumption), -1, 'vente', `Cmd #${order.number}`);
          log('Commande envoyée', `#${order.number} – ${label(order)} – ${linesSummary(sent)}`);
          return { batch, lines: sent };
        },

        setLinesStatus: (orderId, lineIds, status) => {
          const order = getOrder(orderId);
          if (!order) return;
          const at = now();
          const stampKey = status === 'en_preparation' ? 'startedAt' : status === 'prete' ? 'readyAt' : status === 'servie' ? 'servedAt' : null;
          const changed = order.lines.filter((l) => lineIds.includes(l.id) && l.status !== 'annulee');
          if (changed.length === 0) return;
          patchOrder(orderId, (o) => ({
            ...o,
            lines: o.lines.map((l) => (lineIds.includes(l.id) && l.status !== 'annulee' ? { ...l, status, ...(stampKey ? { [stampKey]: at } : {}) } : l)),
          }));
          // Le poste a terminé : le serveur est prévenu (circuit simplifié envoyé → prêt)
          const fromStation = changed.filter((l) => l.status === 'en_attente' || l.status === 'en_preparation');
          if ((status === 'prete' || status === 'servie') && fromStation.length > 0) {
            const stations = [...new Set(fromStation.map((l) => l.station))];
            const notif: AppNotification = {
              id: nextId('n'), at, orderId, waiterId: order.waiterId, read: false,
              text: `${label(order)} : ${linesSummary(fromStation)} prêt(s) (${stations.map((s) => STATION_LABEL[s]).join(', ')})`,
              items: linesSummary(fromStation),
              stations,
            };
            set((s) => ({ notifications: [...s.notifications.slice(-199), notif] }));
          }
          const verb: Partial<Record<LineStatus, string>> = { en_attente: 'Renvoyé au poste', en_preparation: 'En préparation', prete: 'Prête', servie: 'Prête' };
          if (verb[status]) log(`Statut : ${verb[status]}`, `#${order.number} – ${label(order)} – ${linesSummary(changed)}`);
        },

        cancelLine: (orderId, lineId, qty, reason, approverId) => {
          const order = getOrder(orderId);
          const line = order?.lines.find((l) => l.id === lineId);
          if (!order || !line || line.status === 'annulee') return;
          if (line.status === 'brouillon') {
            patchOrder(orderId, (o) => ({ ...o, lines: o.lines.filter((l) => l.id !== lineId) }));
            return;
          }
          const n = Math.min(Math.max(1, qty), line.qty - line.paidQty);
          if (n <= 0) return;
          const [dCancelled, dKeep] = splitDiscount(line.discount, n, line.qty);
          const cancelled: OrderLine = { ...line, id: n < line.qty ? nextId('l') : line.id, qty: n, paidQty: 0, discount: dCancelled, status: 'annulee', cancelReason: reason, cancelledBy: approverId };
          patchOrder(orderId, (o) => ({
            ...o,
            lines:
              n < line.qty
                ? [...o.lines.map((l) => (l.id === lineId ? { ...l, qty: l.qty - n, discount: dKeep } : l)), cancelled]
                : o.lines.map((l) => (l.id === lineId ? cancelled : l)),
          }));
          // Remise en stock uniquement si la préparation n'a pas commencé
          if (line.status === 'en_attente') applyStock(consumption({ ...line, qty: n }), 1, 'annulation', `Cmd #${order.number}`, reason);
          log('Article annulé', `#${order.number} – ${n}× ${line.name} – motif : ${reason}`, actor());
          if (approverId !== actor()) log('Validation', `Annulation validée pour #${order.number}`, approverId);
        },

        offerLine: (orderId, lineId, reason, approverId) => {
          const order = getOrder(orderId);
          const line = order?.lines.find((l) => l.id === lineId);
          if (!order || !line) return;
          patchOrder(orderId, (o) => ({ ...o, lines: o.lines.map((l) => (l.id === lineId ? { ...l, offered: !l.offered, offeredBy: approverId } : l)) }));
          log(line.offered ? 'Offert retiré' : 'Article offert', `#${order.number} – ${line.qty}× ${line.name} – ${reason}`);
        },

        setDiscount: (orderId, discount) => {
          const order = getOrder(orderId);
          if (!order) return;
          patchOrder(orderId, (o) => ({ ...o, discount }));
          log(
            discount ? 'Remise appliquée' : 'Remise retirée',
            discount
              ? `#${order.number} – ${discount.kind === 'percent' ? `${discount.value} %` : money(discount.value)} – ${discount.reason}`
              : `#${order.number}`,
          );
        },

        setLineDiscount: (orderId, lineId, discount, approverId) => {
          const order = getOrder(orderId);
          const line = order?.lines.find((l) => l.id === lineId);
          if (!order || !line || line.status === 'annulee' || line.paidQty > 0) return;
          patchOrder(orderId, (o) => ({ ...o, lines: o.lines.map((l) => (l.id === lineId ? { ...l, discount } : l)) }));
          log(
            discount ? 'Remise article' : 'Remise article retirée',
            `#${order.number} – ${line.qty}× ${line.name}${discount ? ` – ${discount.kind === 'percent' ? `${discount.value} %` : money(discount.value)} – ${discount.reason}` : ''}`,
          );
          if (approverId !== actor()) log('Validation', `Remise article sur #${order.number}`, approverId);
        },

        moveLines: (sourceOrderId, items, targetTableId, approverId) => {
          const src = getOrder(sourceOrderId);
          if (!src || src.status !== 'ouverte') return fail('Commande introuvable');
          if (src.amountSplit) return fail('Impossible : cette commande a déjà été payée en partie par parts égales');
          const table = get().tables.find((t) => t.id === targetTableId);
          if (!table) return fail('Table introuvable');
          if (src.type === 'table' && src.tableId === targetTableId) return fail('Choisissez une autre table');
          // Destination : la commande ouverte de la table, sinon une nouvelle commande
          let dst = get().orders.find((o) => o.status === 'ouverte' && o.type === 'table' && o.tableId === targetTableId && o.id !== sourceOrderId);
          const moved: OrderLine[] = [];
          const keep: OrderLine[] = [];
          for (const l of src.lines) {
            const q = Math.min(items[l.id] ?? 0, l.status === 'annulee' ? 0 : l.qty - l.paidQty);
            if (q <= 0) {
              keep.push(l);
            } else if (q >= l.qty) {
              moved.push(l);
            } else {
              const [dMoved, dKeep] = splitDiscount(l.discount, q, l.qty);
              moved.push({ ...l, id: nextId('l'), qty: q, paidQty: 0, discount: dMoved });
              keep.push({ ...l, qty: l.qty - q, discount: dKeep });
            }
          }
          if (moved.length === 0) return fail('Aucun article sélectionné');
          if (!dst) {
            const day = serviceDay(now());
            const seq = (get().counters.orderSeqByDay[day] ?? 0) + 1;
            dst = {
              id: nextId('o'), number: seq, day, type: 'table', tableId: targetTableId, covers: 0, waiterId: src.waiterId, createdAt: now(),
              status: 'ouverte', billRequested: false, lines: [], batchCounter: 0, amountSplit: false, invoiceIds: [],
            };
            const created = dst;
            set((s) => ({ orders: [...s.orders, created], counters: { ...s.counters, orderSeqByDay: { ...s.counters.orderSeqByDay, [day]: seq } } }));
          }
          const target = dst;
          const shift = target.batchCounter;
          patchOrder(target.id, (o) => ({
            ...o,
            billRequested: false,
            batchCounter: o.batchCounter + src.batchCounter,
            lines: [...o.lines, ...moved.map((l) => ({ ...l, batch: l.batch ? l.batch + shift : l.batch }))],
          }));
          const emptied = keep.every((l) => l.status === 'annulee') && src.invoiceIds.length === 0;
          patchOrder(sourceOrderId, (o) => ({
            ...o,
            lines: keep,
            billRequested: false,
            ...(emptied ? { status: 'annulee' as const, closedAt: now(), mergedInto: target.id, cancelReason: `Articles transférés vers #${target.number}` } : {}),
          }));
          log('Articles transférés', `${linesSummary(moved)} : #${src.number} ${label(src)} → #${target.number} Table ${table.label}`);
          if (approverId !== actor()) log('Validation', `Transfert d'articles depuis #${src.number}`, approverId);
          return ok(target.id);
        },

        setBillRequested: (orderId, v) => {
          const order = getOrder(orderId);
          if (!order) return;
          patchOrder(orderId, (o) => ({ ...o, billRequested: v }));
          if (v) log('Addition demandée', `#${order.number} – ${label(order)}`);
        },

        transferOrder: (orderId, tableId, approverId) => {
          const order = getOrder(orderId);
          if (!order) return fail('Commande introuvable');
          if (get().orders.some((o) => o.status === 'ouverte' && o.tableId === tableId && o.id !== orderId))
            return fail('La table de destination est occupée. Utilisez la fusion.');
          const from = label(order);
          patchOrder(orderId, (o) => ({ ...o, type: 'table', tableId }));
          log('Transfert de table', `#${order.number} – ${from} → ${label({ ...order, type: 'table', tableId })}`);
          if (approverId && approverId !== actor()) log('Validation', `Transfert de la commande #${order.number}`, approverId);
          return ok(undefined);
        },

        mergeOrders: (sourceId, targetId, approverId) => {
          const src = getOrder(sourceId);
          const dst = getOrder(targetId);
          if (!src || !dst || src.id === dst.id) return fail('Commandes invalides');
          if (src.invoiceIds.length || dst.invoiceIds.length) return fail('Impossible de fusionner une commande déjà partiellement payée');
          const moved = src.lines.map((l) => ({ ...l, batch: l.batch ? l.batch + dst.batchCounter : l.batch }));
          patchOrder(targetId, (o) => ({
            ...o,
            lines: [...o.lines, ...moved],
            covers: o.covers + src.covers,
            batchCounter: o.batchCounter + src.batchCounter,
          }));
          patchOrder(sourceId, (o) => ({ ...o, lines: [], status: 'annulee', mergedInto: targetId, cancelReason: `Fusionnée dans #${dst.number}`, closedAt: now() }));
          log('Fusion de tables', `#${src.number} (${label(src)}) → #${dst.number} (${label(dst)})`);
          if (approverId && approverId !== actor()) log('Validation', `Fusion de la commande #${src.number}`, approverId);
          return ok(undefined);
        },

        updateOrderInfo: (orderId, patch) => {
          const order = getOrder(orderId);
          if (!order) return;
          patchOrder(orderId, (o) => ({ ...o, ...patch }));
          if (patch.waiterId && patch.waiterId !== order.waiterId) {
            const name = get().users.find((u) => u.id === patch.waiterId)?.name;
            log('Changement de serveur', `#${order.number} → ${name}`);
          }
        },

        cancelOrder: (orderId, reason, approverId) => {
          const order = getOrder(orderId);
          if (!order) return fail('Commande introuvable');
          if (get().invoices.some((i) => i.orderId === orderId && i.status === 'valide'))
            return fail('Cette commande a déjà des paiements : annulez d’abord la facture.');
          const toRestock = order.lines.filter((l) => l.status === 'en_attente');
          patchOrder(orderId, (o) => ({
            ...o,
            status: 'annulee',
            closedAt: now(),
            cancelReason: reason,
            cancelledBy: approverId,
            lines: o.lines
              .filter((l) => l.status !== 'brouillon')
              .map((l) => (l.status === 'annulee' ? l : { ...l, status: 'annulee', cancelReason: reason, cancelledBy: approverId })),
          }));
          applyStock(toRestock.flatMap(consumption), 1, 'annulation', `Cmd #${order.number}`, reason);
          log('Commande annulée', `#${order.number} – ${label(order)} – motif : ${reason}`);
          if (approverId !== actor()) log('Validation', `Annulation de la commande #${order.number}`, approverId);
          return ok(undefined);
        },

        // ------------------------------------------------------------------ Paiement
        pay: (orderId, p) => {
          const state = get();
          const order = getOrder(orderId);
          if (!order) return fail('Commande introuvable');
          if (order.status !== 'ouverte') return fail('Commande déjà clôturée');
          if (order.lines.some((l) => l.status === 'brouillon')) return fail('Des articles n’ont pas encore été envoyés.');
          // Chaque personne encaisse dans sa propre caisse
          const cashierId = p.cashierId ?? actor();
          const session = sessionOf(cashierId);
          if (!session) return fail(cashierId === actor() ? 'Votre caisse n’est pas ouverte.' : 'La caisse du responsable n’est pas ouverte.');
          const { settings } = state;
          const totals = orderTotals(order, settings);
          const paid = orderPaid(order, state.invoices);
          const remaining = Math.max(0, totals.total - paid);

          const active = order.lines.filter(isActiveLine);
          const toInvLine = (l: OrderLine, qty: number): InvoiceLine => {
            const disc = l.offered ? 0 : lineDiscountFor(l, qty);
            return {
              name: l.name, qty, unitPrice: l.unitPrice, total: l.offered ? 0 : lineAmountFor(l, qty),
              options: [
                ...l.options.map((o) => o.choiceName),
                ...(l.note ? [l.note] : []),
                ...(l.discount && disc ? [`Remise ${l.discount.kind === 'percent' ? `${l.discount.value} %` : money(disc)}`] : []),
              ],
              offered: l.offered, discount: disc || undefined, categoryId: l.categoryId, productId: l.productId,
            };
          };

          let due = remaining;
          let invLines: InvoiceLine[] = [];
          let newPaid: Record<string, number> = {};
          let amountSplit = order.amountSplit;
          let lineDisc = 0;

          if (p.mode === 'items') {
            if (order.amountSplit) return fail('Paiement par article impossible après un paiement partiel par montant.');
            const sel = Object.entries(p.items ?? {}).filter(([, q]) => q > 0);
            if (sel.length === 0) return fail('Aucun article sélectionné');
            let selNet = 0;
            for (const [lineId, q] of sel) {
              const l = active.find((x) => x.id === lineId);
              if (!l) continue;
              const qty = Math.min(q, l.qty - l.paidQty);
              if (qty <= 0) continue;
              const il = toInvLine(l, qty);
              invLines.push(il);
              newPaid[lineId] = l.paidQty + qty;
              selNet += il.total;
              lineDisc += il.discount ?? 0;
            }
            const disc = totals.net > 0 ? Math.round((totals.orderDiscount * selNet) / totals.net) : 0;
            const after = selNet - disc;
            due = after + Math.round((after * settings.servicePercent) / 100);
            const allPaid = active.every((l) => (newPaid[l.id] ?? l.paidQty) >= l.qty);
            if (allPaid || due > remaining) due = remaining;
          } else if (p.mode === 'amount') {
            due = Math.min(Math.max(0, p.amount ?? 0), remaining);
            amountSplit = true;
            invLines = active.map((l) => toInvLine(l, l.qty));
          } else {
            invLines = active.map((l) => toInvLine(l, order.amountSplit ? l.qty : l.qty - l.paidQty)).filter((l) => l.qty > 0);
            newPaid = Object.fromEntries(active.map((l) => [l.id, l.qty]));
          }

          const tendered = p.tenders.reduce((s, t) => s + t.amount, 0);
          if (tendered !== due) return fail(`Le montant réglé (${money(tendered)}) ne correspond pas au montant dû (${money(due)}).`);

          const ratio = totals.total > 0 ? due / totals.total : 0;
          const service = Math.round(totals.service * ratio);
          // Remises : articles payés + part de la remise de table
          const discount = p.mode === 'items' ? lineDisc + Math.round(totals.orderDiscount * ratio) : Math.round(totals.discount * ratio);
          const cashTender = p.tenders.filter((t) => t.method === 'especes').reduce((s, t) => s + t.amount, 0);
          const change = Math.max(0, p.cashGiven - cashTender);
          const tip = Math.min(p.tip, change);
          // Numérotation continue par caisse (C1, C2…) : identique sur tous les appareils, même hors ligne
          const terminal = ctxTerminal();
          const bySeq = state.counters.invoiceSeqByTerminal ?? {};
          const seq = (bySeq[terminal] ?? 0) + 1;
          const at = now();
          const invoice: Invoice = {
            id: nextId('f'), number: `${terminal}-${pad(seq, 6)}`, seq, orderId, orderNumber: order.number, at, day: order.day,
            tableLabel: label(order), waiterId: order.waiterId, cashierId, lines: invLines,
            gross: due - service + discount, discount, service, total: due,
            tva: Math.round((due * settings.tvaRate) / (100 + settings.tvaRate)), tvaRate: settings.tvaRate,
            tenders: p.tenders.filter((t) => t.amount > 0), cashGiven: p.cashGiven, change: change - tip, tip,
            partLabel: p.partLabel ?? (p.mode === 'all' && order.amountSplit ? 'Solde' : undefined),
            status: 'valide', printCount: 0, cashSessionId: session.id,
          };
          const fullyPaid = paid + due >= totals.total;
          set((s) => ({
            invoices: [...s.invoices, invoice],
            counters: { ...s.counters, invoiceSeq: s.counters.invoiceSeq + 1, invoiceSeqByTerminal: { ...bySeq, [terminal]: seq } },
            orders: s.orders.map((o) =>
              o.id !== orderId
                ? o
                : {
                    ...o,
                    amountSplit,
                    invoiceIds: [...o.invoiceIds, invoice.id],
                    billRequested: fullyPaid ? false : o.billRequested,
                    status: fullyPaid ? 'payee' : 'ouverte',
                    closedAt: fullyPaid ? at : undefined,
                    lines: o.lines.map((l) => (newPaid[l.id] !== undefined ? { ...l, paidQty: newPaid[l.id] } : l)),
                  },
            ),
          }));
          log(
            'Encaissement',
            `Facture ${invoice.number} – #${order.number} ${invoice.tableLabel} – ${money(due)} (${invoice.tenders.map((t) => `${PAYMENT_LABEL[t.method]} ${money(t.amount)}`).join(' + ') || 'offert'})${tip ? ` – pourboire ${money(tip)}` : ''}${cashierId !== actor() ? ` – caisse de ${userLabel(cashierId)}` : ''}`,
          );
          return ok(invoice);
        },

        cancelInvoice: (invoiceId, reason, approverId) => {
          const inv = get().invoices.find((i) => i.id === invoiceId);
          if (!inv || inv.status !== 'valide') return fail('Facture introuvable ou déjà annulée');
          // Le remboursement sort de la caisse de la personne qui le fait (ou de celle du responsable qui valide)
          const session = sessionOf(actor()) ?? sessionOf(approverId);
          if (!session) return fail('Ouvrez la caisse pour enregistrer le remboursement.');
          const at = now();
          const refunds: CashMovement[] = inv.tenders.map((t) => ({
            id: nextId('cm'), at, kind: 'remboursement', amount: t.amount, method: t.method, reason: `Facture ${inv.number} – ${reason}`, userId: actor(),
          }));
          set((s) => {
            const invoices = s.invoices.map((i) => (i.id === invoiceId ? { ...i, status: 'annulee' as const, cancelReason: reason, cancelledBy: approverId, cancelledAt: at } : i));
            const stillValid = invoices.some((i) => i.orderId === inv.orderId && i.status === 'valide');
            return {
              invoices,
              cashSessions: s.cashSessions.map((c) => (c.id === session.id ? { ...c, movements: [...c.movements, ...refunds] } : c)),
              orders: stillValid
                ? s.orders
                : s.orders.map((o) => (o.id === inv.orderId ? { ...o, status: 'annulee' as const, cancelReason: `Remboursement : ${reason}`, cancelledBy: approverId } : o)),
            };
          });
          log('Facture annulée / remboursée', `${inv.number} – ${money(inv.total)} – motif : ${reason}`);
          if (approverId !== actor()) log('Validation', `Remboursement facture ${inv.number}`, approverId);
          return ok(undefined);
        },

        markInvoicePrinted: (invoiceId) => {
          const inv = get().invoices.find((i) => i.id === invoiceId);
          if (!inv) return;
          set((s) => ({ invoices: s.invoices.map((i) => (i.id === invoiceId ? { ...i, printCount: i.printCount + 1 } : i)) }));
          if (inv.printCount > 0) log('Réimpression (DUPLICATA)', `Facture ${inv.number}`);
        },

        // ------------------------------------------------------------------ Caisse (une par personne)
        openCash: (openingFloat, ownerId) => {
          const owner = ownerId ?? actor();
          if (sessionOf(owner)) return fail('Cette caisse est déjà ouverte');
          const session: CashSession = { id: nextId('cs'), ownerId: owner, zNumber: 0, openedAt: now(), openedBy: actor(), openingFloat, movements: [] };
          set((s) => ({ cashSessions: [...s.cashSessions, session] }));
          log('Ouverture de caisse', `Caisse de ${userLabel(owner)} – fond ${money(openingFloat)}`);
          return ok(undefined);
        },
        addCashMovement: (kind, amount, reason, sessionId) => {
          const session = sessionId ? get().cashSessions.find((c) => c.id === sessionId && !c.closedAt) : sessionOf(actor());
          if (!session) return fail('Caisse fermée');
          const mv: CashMovement = { id: nextId('cm'), at: now(), kind, amount, reason, userId: actor(), method: 'especes' };
          set((s) => ({ cashSessions: s.cashSessions.map((c) => (c.id === session.id ? { ...c, movements: [...c.movements, mv] } : c)) }));
          log(kind === 'entree' ? 'Entrée de caisse' : 'Sortie de caisse', `Caisse de ${userLabel(session.ownerId)} – ${money(amount)} – ${reason}`);
          return ok(undefined);
        },
        closeCash: (sessionId, countedCash, expectedCash, note, details) => {
          const session = get().cashSessions.find((c) => c.id === sessionId && !c.closedAt);
          if (!session) return fail('Aucune caisse ouverte');
          // On ne clôture pas une caisse avec des tables encore ouvertes (celles du titulaire, ou toutes pour la dernière caisse)
          if (ordersBlockingCash(sessionId, get().cashSessions, get().orders).length) {
            return fail('Des tables sont encore ouvertes : encaissez-les ou confiez-les à un collègue avant de clôturer la caisse.');
          }
          releaseEmptyOrders(closingScope(sessionId, get().cashSessions).concerns);
          const xNumber = (get().counters.xSeq ?? 0) + 1;
          const closed: CashSession = { ...session, closedAt: now(), closedBy: actor(), countedCash, expectedCash, note, xNumber, details };
          set((s) => ({
            cashSessions: s.cashSessions.map((c) => (c.id === session.id ? closed : c)),
            counters: { ...s.counters, xSeq: xNumber },
          }));
          log(
            'Clôture de caisse (X)',
            `X n°${xNumber} – caisse de ${userLabel(session.ownerId)} – attendu ${money(expectedCash)} – compté ${money(countedCash)} – écart ${money(countedCash - expectedCash)}`,
          );
          return ok(closed);
        },
        validateCash: (sessionId, receivedAmount, note) => {
          const session = get().cashSessions.find((c) => c.id === sessionId);
          if (!session || !session.closedAt) return fail('La caisse doit d’abord être clôturée');
          if (session.validatedAt) return fail('Caisse déjà validée');
          set((s) => ({
            cashSessions: s.cashSessions.map((c) =>
              c.id === sessionId ? { ...c, validatedBy: actor(), validatedAt: now(), receivedAmount, validationNote: note || undefined } : c,
            ),
          }));
          const diff = receivedAmount - (session.countedCash ?? 0);
          log(
            'Caisse validée',
            `X n°${session.xNumber} – caisse de ${userLabel(session.ownerId)} – remis ${money(receivedAmount)}${diff ? ` – écart avec le compté ${money(diff)}` : ''}${note ? ` – ${note}` : ''}`,
          );
          return ok(undefined);
        },
        closeDay: (note, details) => {
          const pending = get().cashSessions.filter((c) => !c.zId);
          if (pending.length === 0) return fail('Aucune caisse à clôturer');
          if (ordersBlockingDay(get().orders).length) return fail('Des tables sont encore ouvertes : encaissez-les avant la clôture de journée.');
          if (pending.some((c) => !c.closedAt)) return fail('Toutes les caisses doivent être clôturées (X) avant la clôture de journée.');
          if (pending.some((c) => !c.validatedAt)) return fail('Toutes les caisses doivent être validées par le gérant avant la clôture de journée.');
          releaseEmptyOrders(() => true);
          const number = get().counters.zSeq + 1;
          const z: ZReport = { id: nextId('z'), number, at: now(), by: actor(), sessionIds: pending.map((c) => c.id), note: note || undefined, details };
          set((s) => ({
            zReports: [...s.zReports, z],
            cashSessions: s.cashSessions.map((c) => (z.sessionIds.includes(c.id) ? { ...c, zId: z.id } : c)),
            counters: { ...s.counters, zSeq: number },
          }));
          log('Clôture de journée (Z)', `Z n°${number} – ${pending.length} caisse(s) : ${pending.map((c) => `X${c.xNumber ?? '?'} ${userLabel(c.ownerId)}`).join(', ')}`);
          return ok(z);
        },

        // ------------------------------------------------------------------ Catalogue
        upsertProduct: (p) => {
          const prev = get().products.find((x) => x.id === p.id);
          set((s) => ({ products: prev ? s.products.map((x) => (x.id === p.id ? p : x)) : [...s.products, p] }));
          if (!prev) log('Produit créé', `${p.name} – ${money(p.price)}`);
          else if (prev.price !== p.price) log('Prix modifié', `${p.name} : ${money(prev.price)} → ${money(p.price)}`);
          else log('Produit modifié', p.name);
        },
        deleteProduct: (id) => {
          const p = get().products.find((x) => x.id === id);
          set((s) => ({ products: s.products.filter((x) => x.id !== id) }));
          if (p) log('Produit supprimé', p.name);
        },
        toggleProductAvailable: (id) => {
          const p = get().products.find((x) => x.id === id);
          if (!p) return;
          set((s) => ({ products: s.products.map((x) => (x.id === id ? { ...x, available: !x.available } : x)) }));
          log(p.available ? 'Produit indisponible' : 'Produit disponible', p.name);
        },
        upsertCategory: (c) => {
          const exists = get().categories.some((x) => x.id === c.id);
          set((s) => ({ categories: exists ? s.categories.map((x) => (x.id === c.id ? c : x)) : [...s.categories, c] }));
          log(exists ? 'Catégorie modifiée' : 'Catégorie créée', c.name);
        },
        deleteCategory: (id) => {
          if (get().products.some((p) => p.categoryId === id)) return fail('La catégorie contient encore des produits');
          set((s) => ({ categories: s.categories.filter((c) => c.id !== id) }));
          log('Catégorie supprimée', id);
          return ok(undefined);
        },
        upsertOptionGroup: (g) => {
          const exists = get().optionGroups.some((x) => x.id === g.id);
          set((s) => ({ optionGroups: exists ? s.optionGroups.map((x) => (x.id === g.id ? g : x)) : [...s.optionGroups, g] }));
          log(exists ? 'Options modifiées' : 'Groupe d’options créé', g.name);
        },
        deleteOptionGroup: (id) => {
          set((s) => ({
            optionGroups: s.optionGroups.filter((g) => g.id !== id),
            products: s.products.map((p) => ({ ...p, optionGroupIds: p.optionGroupIds.filter((x) => x !== id) })),
          }));
          log('Groupe d’options supprimé', id);
        },

        // ------------------------------------------------------------------ Stock
        upsertStockItem: (item) => {
          const exists = get().stockItems.some((x) => x.id === item.id);
          set((s) => ({ stockItems: exists ? s.stockItems.map((x) => (x.id === item.id ? item : x)) : [...s.stockItems, item] }));
          log(exists ? 'Article de stock modifié' : 'Article de stock créé', item.name);
        },
        deleteStockItem: (id) => {
          const it = get().stockItems.find((x) => x.id === id);
          set((s) => ({ stockItems: s.stockItems.filter((x) => x.id !== id) }));
          if (it) log('Article de stock supprimé', it.name);
        },
        stockMove: ({ stockItemId, delta, type, note, unitCost, supplierId, ref }) => {
          const it = get().stockItems.find((x) => x.id === stockItemId);
          if (!it || delta === 0) return;
          const mv: StockMovement = { id: nextId('mv'), at: now(), stockItemId, delta, type, userId: actor(), note, unitCost, supplierId, ref };
          set((s) => ({
            stockMovements: [...s.stockMovements, mv],
            stockItems: s.stockItems.map((x) => {
              if (x.id !== stockItemId) return x;
              const qty = Math.round((x.qty + delta) * 1000) / 1000;
              // Coût moyen pondéré à l'achat
              const cost =
                type === 'achat' && unitCost !== undefined && delta > 0
                  ? x.qty > 0
                    ? (x.qty * x.unitCost + delta * unitCost) / (x.qty + delta)
                    : unitCost
                  : x.unitCost;
              return { ...x, qty, unitCost: Math.round(cost * 1000) / 1000 };
            }),
          }));
          log(`Stock : ${type}`, `${it.name} ${delta > 0 ? '+' : ''}${delta} ${it.unit}${note ? ` – ${note}` : ''}`);
        },
        applyInventory: (counts, note) => {
          const at = now();
          const userId = actor();
          let n = 0;
          set((s) => {
            const movements: StockMovement[] = [];
            const stockItems = s.stockItems.map((it) => {
              const counted = counts[it.id];
              if (counted === undefined || Number.isNaN(counted) || counted === it.qty) return it;
              n++;
              movements.push({ id: nextId('mv'), at, stockItemId: it.id, delta: Math.round((counted - it.qty) * 1000) / 1000, type: 'inventaire', userId, note });
              return { ...it, qty: counted };
            });
            return { stockItems, stockMovements: [...s.stockMovements, ...movements] };
          });
          log('Inventaire', `${n} écart(s) corrigé(s)${note ? ` – ${note}` : ''}`);
          return n;
        },
        upsertSupplier: (sup) => {
          const exists = get().suppliers.some((x) => x.id === sup.id);
          set((s) => ({ suppliers: exists ? s.suppliers.map((x) => (x.id === sup.id ? sup : x)) : [...s.suppliers, sup] }));
          log(exists ? 'Fournisseur modifié' : 'Fournisseur créé', sup.name);
        },
        deleteSupplier: (id) => {
          set((s) => ({ suppliers: s.suppliers.filter((x) => x.id !== id) }));
          log('Fournisseur supprimé', id);
        },

        // ------------------------------------------------------------------ Salle
        upsertTable: (t) => {
          const exists = get().tables.some((x) => x.id === t.id);
          set((s) => ({ tables: exists ? s.tables.map((x) => (x.id === t.id ? t : x)) : [...s.tables, t] }));
          log(exists ? 'Table modifiée' : 'Table créée', t.label);
        },
        deleteTable: (id) => {
          if (get().orders.some((o) => o.status === 'ouverte' && o.tableId === id)) return fail('Table occupée');
          set((s) => ({ tables: s.tables.filter((t) => t.id !== id) }));
          log('Table supprimée', id);
          return ok(undefined);
        },
        upsertReservation: (r) => {
          const exists = get().reservations.some((x) => x.id === r.id);
          set((s) => ({ reservations: exists ? s.reservations.map((x) => (x.id === r.id ? r : x)) : [...s.reservations, r] }));
          log(exists ? 'Réservation modifiée' : 'Réservation créée', `${r.name} – ${r.date} ${r.time} – ${r.covers} pers.`);
        },
        setReservationStatus: (id, status) => {
          const r = get().reservations.find((x) => x.id === id);
          set((s) => ({ reservations: s.reservations.map((x) => (x.id === id ? { ...x, status } : x)) }));
          if (r) log('Réservation', `${r.name} → ${status}`);
        },

        // ------------------------------------------------------------------ Personnel
        upsertUser: (user) => {
          const { users } = get();
          if (!/^pbkdf2-sha256\$/.test(user.pinHash ?? '')) return fail('Code PIN manquant');
          const others = users.filter((u) => u.id !== user.id);
          if (!others.some((u) => u.role === 'admin' && u.active) && !(user.role === 'admin' && user.active))
            return fail('Il doit rester au moins un administrateur actif');
          const exists = users.some((u) => u.id === user.id);
          set((s) => ({ users: exists ? s.users.map((u) => (u.id === user.id ? user : u)) : [...s.users, user] }));
          log(exists ? 'Employé modifié' : 'Employé créé', `${user.name} (${user.role})`);
          return ok(undefined);
        },
        setPrivileges: (userId, privileges) => {
          const user = get().users.find((u) => u.id === userId);
          if (!user) return;
          const next = { ...user.privileges, ...privileges };
          set((s) => ({ users: s.users.map((u) => (u.id === userId ? { ...u, privileges: next, canCashOut: next.cashout ?? u.canCashOut } : u)) }));
          const changes = Object.entries(privileges).map(([k, v]) => `${PRIVILEGE_LABEL[k as Privilege]} : ${v ? 'oui' : 'non'}`);
          log('Droits modifiés', `${user.name} – ${changes.join(', ')}`);
        },
        clock: (userId, action) => {
          const user = get().users.find((u) => u.id === userId);
          if (!user) return fail('Employé introuvable');
          const open = get().attendance.find((a) => a.userId === userId && !a.clockOut);
          const at = now();
          const openBreak = open?.breaks.find((b) => !b.end);
          const patch = (fn: (a: Attendance) => Attendance) =>
            set((s) => ({ attendance: s.attendance.map((a) => (a.id === open!.id ? fn(a) : a)) }));
          let msg = '';
          switch (action) {
            case 'in':
              if (open) return fail('Déjà en service');
              set((s) => ({ attendance: [...s.attendance, { id: nextId('att'), userId, date: serviceDay(at), clockIn: at, breaks: [], method: 'pin' }] }));
              msg = 'Arrivée enregistrée';
              break;
            case 'out':
              if (!open) return fail('Aucun pointage d’arrivée en cours');
              patch((a) => ({ ...a, clockOut: at, breaks: a.breaks.map((b) => (b.end ? b : { ...b, end: at })) }));
              msg = 'Départ enregistré';
              break;
            case 'break-start':
              if (!open) return fail('Pointez d’abord votre arrivée');
              if (openBreak) return fail('Une pause est déjà en cours');
              patch((a) => ({ ...a, breaks: [...a.breaks, { start: at }] }));
              msg = 'Début de pause enregistré';
              break;
            case 'break-end':
              if (!openBreak) return fail('Aucune pause en cours');
              patch((a) => ({ ...a, breaks: a.breaks.map((b) => (b.end ? b : { ...b, end: at })) }));
              msg = 'Fin de pause enregistrée';
              break;
          }
          const labels = { in: 'Arrivée', out: 'Départ', 'break-start': 'Début de pause', 'break-end': 'Fin de pause' };
          log('Pointage', `${user.name} – ${labels[action]}`, userId);
          return ok(msg);
        },
        upsertAttendance: (a) => {
          const exists = get().attendance.some((x) => x.id === a.id);
          const editor = actor();
          set((s) => ({ attendance: exists ? s.attendance.map((x) => (x.id === a.id ? { ...a, editedBy: editor } : x)) : [...s.attendance, { ...a, editedBy: editor }] }));
          const name = get().users.find((u) => u.id === a.userId)?.name;
          log(exists ? 'Pointage corrigé' : 'Pointage ajouté manuellement', `${name} – ${a.date}${a.note ? ` – ${a.note}` : ''}`);
        },
        deleteAttendance: (id) => {
          const a = get().attendance.find((x) => x.id === id);
          set((s) => ({ attendance: s.attendance.filter((x) => x.id !== id) }));
          if (a) log('Pointage supprimé', `${get().users.find((u) => u.id === a.userId)?.name} – ${a.date}`);
        },
        setPlanning: (userId, date, shiftId) => {
          set((s) => {
            const rest = s.planning.filter((p) => !(p.userId === userId && p.date === date));
            return { planning: shiftId ? [...rest, { id: nextId('pl'), userId, date, shiftId }] : rest };
          });
        },
        upsertLeave: (l) => {
          const exists = get().leaves.some((x) => x.id === l.id);
          set((s) => ({ leaves: exists ? s.leaves.map((x) => (x.id === l.id ? l : x)) : [...s.leaves, l] }));
          log(exists ? 'Congé modifié' : 'Congé / absence enregistré', `${get().users.find((u) => u.id === l.userId)?.name} – ${l.from} → ${l.to} (${l.kind})`);
        },
        deleteLeave: (id) => {
          set((s) => ({ leaves: s.leaves.filter((x) => x.id !== id) }));
          log('Congé supprimé', id);
        },

        // ------------------------------------------------------------------ Divers
        markNotificationsRead: (ids) => set((s) => ({ notifications: s.notifications.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)) })),
        updateSettings: (patch) => {
          set((s) => ({ settings: { ...s.settings, ...patch } }));
          log('Paramètres modifiés', Object.keys(patch).join(', '));
        },
        exportData: () => {
          const s = get();
          const data = Object.fromEntries(DATA_KEYS.map((k) => [k, s[k]]));
          return JSON.stringify({ app: STORE_KEY, version: 1, exportedAt: new Date().toISOString(), data });
        },
        importData: (json) => {
          try {
            const parsed = JSON.parse(json);
            const data = parsed?.data;
            if (parsed?.app !== STORE_KEY || !data || !Array.isArray(data.orders) || !Array.isArray(data.users)) return fail('Fichier de sauvegarde invalide');
            const patch: Partial<Data> = {};
            for (const k of DATA_KEYS) if (data[k] !== undefined) (patch as Record<string, unknown>)[k] = data[k];
            set(migrateData(patch));
            log('Restauration de sauvegarde', parsed.exportedAt ?? '');
            return ok(undefined);
          } catch {
            return fail('Fichier illisible');
          }
        },
        resetAll: () => {
          set({ ...(seedData(now()) as Data) });
          log('Réinitialisation des données');
        },
      };
};

export const openCashSession = (s: Data) => s.cashSessions.find((c) => !c.closedAt);
