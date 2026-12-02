// Tous les montants sont stockés en MILLIMES (1 DT = 1000 millimes) pour éviter les erreurs d'arrondi.

export type Role = 'admin' | 'gerant' | 'serveur' | 'barman' | 'chicha' | 'cuisine';
export type Station = 'bar' | 'cuisine' | 'chicha';

/** Droits que le gérant / l'admin peut accorder à un serveur */
export type Privilege = 'transfer' | 'cancel' | 'discount' | 'offer' | 'cashout';

/** Détails des ventes affichables dans les rapports X / Z */
export type ReportDetailKey = 'categories' | 'products' | 'waiters' | 'stations';
export type ReportDetails = Partial<Record<ReportDetailKey, boolean>>;
export type Zone = 'salle' | 'terrasse' | 'vip';
export type Family =
  | 'petit-dejeuner'
  | 'boissons-chaudes'
  | 'boissons-froides'
  | 'cocktails'
  | 'plats'
  | 'snacks'
  | 'desserts'
  | 'chicha';

export interface User {
  id: string;
  name: string;
  role: Role;
  /** Empreinte du code PIN (lib/pin.ts) : le PIN n'est jamais stocké en clair */
  pinHash: string;
  /** Ancien format (PIN en clair), converti par la migration v4 */
  pin?: string;
  active: boolean;
  /** Ancien réglage « peut encaisser » (remplacé par privileges.cashout) */
  canCashOut: boolean;
  /** Droits accordés par le gérant / l'admin (serveurs) */
  privileges?: Partial<Record<Privilege, boolean>>;
  /** Taux horaire en millimes (pour la masse salariale) */
  hourlyRate: number;
  createdAt: number;
}

/** Noms traduits (le champ `name` reste le nom français de référence) */
export interface Names {
  en?: string;
  ar?: string;
}

export interface OptionChoice {
  id: string;
  name: string;
  names?: Names;
  price: number;
  /** Consommation de stock propre au choix (ex. supplément œuf) */
  recipe?: RecipeItem[];
}

export interface OptionGroup {
  id: string;
  name: string;
  names?: Names;
  required: boolean;
  multiple: boolean;
  choices: OptionChoice[];
}

export interface Category {
  id: string;
  name: string;
  names?: Names;
  family: Family;
  station: Station;
  order: number;
  image?: string;
}

export interface RecipeItem {
  stockItemId: string;
  qty: number;
}

export interface Product {
  id: string;
  name: string;
  names?: Names;
  description?: string;
  categoryId: string;
  price: number;
  station: Station;
  available: boolean;
  optionGroupIds: string[];
  recipe: RecipeItem[];
  image?: string;
}

export type StockArea = 'bar' | 'cuisine' | 'chicha' | 'consommable';
export type StockUnit = 'g' | 'ml' | 'pce';

export interface StockItem {
  id: string;
  name: string;
  area: StockArea;
  unit: StockUnit;
  qty: number;
  alertThreshold: number;
  /** Coût en millimes par unité (g, ml ou pièce) */
  unitCost: number;
  supplierId?: string;
}

export type StockMovementType =
  | 'vente'
  | 'annulation'
  | 'achat'
  | 'perte'
  | 'casse'
  | 'conso-interne'
  | 'offert'
  | 'inventaire'
  | 'ajustement';

export interface StockMovement {
  id: string;
  at: number;
  stockItemId: string;
  delta: number;
  type: StockMovementType;
  userId: string;
  note?: string;
  ref?: string;
  unitCost?: number;
  supplierId?: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone?: string;
  note?: string;
  /** Délai habituel entre la commande et la livraison, en jours (prévision des ruptures) */
  leadDays?: number;
}

export interface Table {
  id: string;
  label: string;
  zone: Zone;
  seats: number;
}

export type LineStatus = 'brouillon' | 'en_attente' | 'en_preparation' | 'prete' | 'servie' | 'annulee';

export interface LineOption {
  groupId: string;
  choiceId: string;
  groupName: string;
  choiceName: string;
  price: number;
}

export interface OrderLine {
  id: string;
  productId: string;
  name: string;
  categoryId: string;
  station: Station;
  qty: number;
  /** Prix unitaire TTC options comprises, après happy hour */
  unitPrice: number;
  /** Prix catalogue avant happy hour (pour affichage) */
  basePrice: number;
  options: LineOption[];
  note: string;
  status: LineStatus;
  offered: boolean;
  offeredBy?: string;
  /** Remise sur l'article (pourcentage, ou montant sur la ligne) */
  discount?: Discount;
  paidQty: number;
  batch?: number;
  sentAt?: number;
  startedAt?: number;
  readyAt?: number;
  servedAt?: number;
  cancelReason?: string;
  cancelledBy?: string;
  addedBy: string;
}

export type OrderType = 'table' | 'emporter';
export type OrderStatus = 'ouverte' | 'payee' | 'annulee';

export interface Discount {
  kind: 'percent' | 'amount';
  value: number;
  reason: string;
  approvedBy: string;
}

export interface Order {
  id: string;
  number: number;
  /** Jour de service (yyyy-mm-dd) */
  day: string;
  type: OrderType;
  tableId?: string;
  covers: number;
  customerName?: string;
  waiterId: string;
  createdAt: number;
  closedAt?: number;
  status: OrderStatus;
  billRequested: boolean;
  lines: OrderLine[];
  discount?: Discount;
  batchCounter: number;
  cancelReason?: string;
  cancelledBy?: string;
  /** Paiements de type "part" (division par personne / montant) */
  amountSplit: boolean;
  invoiceIds: string[];
  mergedInto?: string;
}

export type PaymentMethod = 'especes' | 'carte' | 'mobile';

export interface Tender {
  method: PaymentMethod;
  amount: number;
}

export interface InvoiceLine {
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
  options: string[];
  offered: boolean;
  /** Remise article incluse dans total */
  discount?: number;
  categoryId?: string;
  productId?: string;
}

export interface Invoice {
  id: string;
  number: string;
  seq: number;
  orderId: string;
  orderNumber: number;
  at: number;
  day: string;
  tableLabel: string;
  waiterId: string;
  cashierId: string;
  lines: InvoiceLine[];
  /** Total brut (avant remise) de la part facturée */
  gross: number;
  discount: number;
  service: number;
  total: number;
  tva: number;
  tvaRate: number;
  tenders: Tender[];
  cashGiven: number;
  change: number;
  tip: number;
  partLabel?: string;
  status: 'valide' | 'annulee';
  cancelReason?: string;
  cancelledBy?: string;
  cancelledAt?: number;
  printCount: number;
  cashSessionId: string;
}

export interface CashMovement {
  id: string;
  at: number;
  kind: 'entree' | 'sortie' | 'remboursement';
  amount: number;
  reason: string;
  userId: string;
  method?: PaymentMethod;
}

export interface CashSession {
  id: string;
  /** Propriétaire de la caisse (chaque serveur a la sienne) */
  ownerId?: string;
  /** N° du rapport X (clôture de la caisse) */
  xNumber?: number;
  /** Ancien n° de Z (avant les caisses par serveur) */
  zNumber: number;
  openedAt: number;
  openedBy: string;
  openingFloat: number;
  movements: CashMovement[];
  closedAt?: number;
  closedBy?: string;
  countedCash?: number;
  expectedCash?: number;
  note?: string;
  /** Validation par le gérant de l'argent remis */
  validatedBy?: string;
  validatedAt?: number;
  receivedAmount?: number;
  validationNote?: string;
  /** Clôture de journée (Z) qui inclut cette caisse */
  zId?: string;
  /** Détails inclus dans le rapport X imprimé / envoyé */
  details?: ReportDetails;
}

/** Clôture de journée : regroupe les caisses (X) validées */
export interface ZReport {
  id: string;
  number: number;
  at: number;
  by: string;
  sessionIds: string[];
  note?: string;
  /** Détails inclus dans le rapport Z imprimé / envoyé */
  details?: ReportDetails;
}

export type ShiftId = 'matin' | 'soir' | 'nuit';

export interface ShiftDef {
  id: ShiftId;
  label: string;
  start: string; // HH:MM
  end: string; // HH:MM (peut passer minuit)
}

export interface PlanningEntry {
  id: string;
  userId: string;
  date: string;
  shiftId: ShiftId;
}

export interface Attendance {
  id: string;
  userId: string;
  date: string;
  clockIn: number;
  clockOut?: number;
  breaks: { start: number; end?: number }[];
  method: 'pin';
  note?: string;
  editedBy?: string;
}

export interface Leave {
  id: string;
  userId: string;
  from: string;
  to: string;
  kind: 'conge' | 'maladie' | 'absence-justifiee' | 'autre';
  note?: string;
  createdBy: string;
}

export interface Reservation {
  id: string;
  name: string;
  phone?: string;
  date: string;
  time: string;
  covers: number;
  tableId?: string;
  note?: string;
  status: 'confirmee' | 'arrivee' | 'annulee' | 'no-show';
  createdBy: string;
  createdAt: number;
}

export interface LogEntry {
  id: string;
  at: number;
  userId: string;
  action: string;
  details: string;
}

export interface AppNotification {
  id: string;
  at: number;
  orderId: string;
  waiterId: string;
  /** Texte de référence (français) */
  text: string;
  /** Articles prêts, pour l'affichage traduit */
  items?: string;
  stations?: Station[];
  read: boolean;
}

export interface Settings {
  name: string;
  address: string;
  phone: string;
  taxId: string;
  footer: string;
  tvaRate: number;
  servicePercent: number;
  currency: string;
  happyHour: { enabled: boolean; start: string; end: string; percent: number; categoryIds: string[] };
  paperWidth: 58 | 80;
  autoPrintPrep: boolean;
  autoPrintReceipt: boolean;
  /** Détails proposés par défaut dans les rapports X / Z */
  reportDetails?: ReportDetails;
  autoLockMinutes: number;
  lateGraceMinutes: number;
  shifts: ShiftDef[];
}

export interface Counters {
  /** Total des tickets émis (toutes caisses) */
  invoiceSeq: number;
  /** Numérotation continue propre à chaque caisse */
  invoiceSeqByTerminal?: Record<string, number>;
  /** Version du format des données */
  schema?: number;
  zSeq: number;
  xSeq?: number;
  orderSeqByDay: Record<string, number>;
}
