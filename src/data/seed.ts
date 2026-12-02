import type { Settings, StockArea, StockItem, StockUnit, Supplier, Table, User } from '../types';
import { hashPin } from '../lib/pin';
import { CATEGORIES, OPTION_GROUPS, PRODUCTS } from './menu';

const now = Date.now();

const u = (id: string, name: string, role: User['role'], pin: string, hourlyDT: number, canCashOut = false): User => ({
  id,
  name,
  role,
  pinHash: hashPin(id, pin),
  active: true,
  canCashOut,
  hourlyRate: Math.round(hourlyDT * 1000),
  createdAt: now,
});

/** Comptes de démonstration – à modifier dès la mise en service (Personnel › Employés). */
export const SEED_USERS: User[] = [
  u('u-admin', 'Admin', 'admin', '0000', 0, true),
  u('u-gerant', 'Gérant', 'gerant', '1111', 6, true),
  u('u-serveur1', 'Serveur 1', 'serveur', '2222', 3.5, true),
  u('u-serveur2', 'Serveur 2', 'serveur', '2323', 3.5, false),
  u('u-barman', 'Barman', 'barman', '3333', 4),
  u('u-chicha', 'Chicha', 'chicha', '4444', 3.5),
  u('u-cuisine', 'Cuisine', 'cuisine', '5555', 4.5),
];

const t = (id: string, label: string, zone: Table['zone'], seats: number): Table => ({ id, label, zone, seats });

/** Tables 1 à 40 en salle, 41 à 60 en terrasse, 2 salons VIP */
export const SEED_TABLES: Table[] = [
  ...Array.from({ length: 40 }, (_, i) => t(`t-${i + 1}`, `${i + 1}`, 'salle', 4)),
  ...Array.from({ length: 20 }, (_, i) => t(`t-${i + 41}`, `${i + 41}`, 'terrasse', 4)),
  t('t-vip1', 'VIP 1', 'vip', 8),
  t('t-vip2', 'VIP 2', 'vip', 8),
];

/** Correspondance des anciennes tables de démonstration (S1…, T1…, VIP1…) vers le nouveau plan */
export const LEGACY_TABLE_MAP: Record<string, string> = {
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`t-s${i + 1}`, `t-${i + 1}`])),
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`t-t${i + 1}`, `t-${i + 41}`])),
  't-v1': 't-vip1',
  't-v2': 't-vip2',
  't-v3': 't-vip1',
  't-v4': 't-vip2',
};

export const SEED_SUPPLIERS: Supplier[] = [
  { id: 'sup-cafe', name: 'Fournisseur café', phone: '' },
  { id: 'sup-laitier', name: 'Produits laitiers', phone: '' },
  { id: 'sup-boissons', name: 'Distributeur boissons', phone: '' },
  { id: 'sup-chicha', name: 'Fournisseur chicha', phone: '' },
  { id: 'sup-marche', name: 'Marché / primeur', phone: '' },
];

const s = (
  key: string,
  name: string,
  area: StockArea,
  unit: StockUnit,
  qty: number,
  alertThreshold: number,
  unitCost: number,
  supplierId?: string,
): StockItem => ({ id: `st-${key}`, name, area, unit, qty, alertThreshold, unitCost, supplierId });

/** unitCost = millimes par unité (g, ml ou pièce). Ex. café 55 DT/kg = 55 millimes/g */
export const SEED_STOCK: StockItem[] = [
  // Bar
  s('cafe', 'Café en grains', 'bar', 'g', 5000, 1000, 55, 'sup-cafe'),
  s('lait', 'Lait', 'bar', 'ml', 24000, 5000, 1.6, 'sup-laitier'),
  s('choco', 'Chocolat en poudre', 'bar', 'g', 3000, 500, 30),
  s('nutella', 'Nutella', 'bar', 'g', 5000, 1000, 28),
  s('speculoos', 'Pâte spéculoos', 'bar', 'g', 2000, 500, 35),
  s('oreo', 'Biscuits Oreo', 'bar', 'g', 2000, 500, 25),
  s('glace', 'Glace vanille', 'bar', 'g', 5000, 1000, 18, 'sup-laitier'),
  s('sirop', 'Sirops (caramel, toffee…)', 'bar', 'ml', 5000, 1000, 30),
  s('pistache', 'Crème pistache', 'bar', 'g', 2000, 500, 90),
  s('the', 'Thé', 'bar', 'g', 2000, 300, 40),
  s('menthe', 'Menthe fraîche', 'bar', 'g', 1000, 200, 10, 'sup-marche'),
  s('orange', 'Oranges', 'bar', 'g', 20000, 5000, 3, 'sup-marche'),
  s('fraise', 'Fraises', 'bar', 'g', 5000, 1000, 8, 'sup-marche'),
  s('mangue', 'Mangue (pulpe)', 'bar', 'g', 5000, 1000, 15),
  s('banane', 'Bananes', 'bar', 'g', 8000, 2000, 6, 'sup-marche'),
  s('citron', 'Citrons', 'bar', 'g', 8000, 2000, 4, 'sup-marche'),
  s('fruits-rouges', 'Fruits rouges surgelés', 'bar', 'g', 5000, 1000, 20),
  s('soda', 'Soda (canette)', 'bar', 'pce', 48, 12, 1800, 'sup-boissons'),
  s('schweppes', 'Schweppes', 'bar', 'pce', 24, 6, 2200, 'sup-boissons'),
  s('redbull', 'Red Bull / Shark', 'bar', 'pce', 24, 6, 5500, 'sup-boissons'),
  s('eau1', 'Eau 1 L', 'bar', 'pce', 36, 12, 900, 'sup-boissons'),
  s('eau05', 'Eau 0,5 L', 'bar', 'pce', 48, 12, 550, 'sup-boissons'),
  s('eaugaz', 'Eau gazeuse', 'bar', 'pce', 24, 6, 900, 'sup-boissons'),
  // Chicha
  s('charbon', 'Charbon', 'chicha', 'pce', 500, 100, 120, 'sup-chicha'),
  s('tabac', 'Tabac / mélasse', 'chicha', 'g', 5000, 1000, 45, 'sup-chicha'),
  s('embout', 'Embouts jetables', 'chicha', 'pce', 300, 50, 150, 'sup-chicha'),
  // Cuisine
  s('oeuf', 'Œufs', 'cuisine', 'pce', 180, 30, 350, 'sup-marche'),
  s('poulet', 'Filet de poulet', 'cuisine', 'g', 10000, 2000, 22),
  s('viande', 'Viande hachée', 'cuisine', 'g', 5000, 1000, 38),
  s('steak', 'Steak haché', 'cuisine', 'pce', 40, 10, 2500),
  s('fromage', 'Fromage', 'cuisine', 'g', 5000, 1000, 30, 'sup-laitier'),
  s('jambon', 'Jambon', 'cuisine', 'g', 3000, 500, 35),
  s('thon', 'Thon', 'cuisine', 'g', 4000, 800, 30),
  s('creme', 'Crème fraîche', 'cuisine', 'ml', 4000, 1000, 9, 'sup-laitier'),
  s('pain-tacos', 'Pain tacos', 'cuisine', 'pce', 60, 15, 500),
  s('pain-ciabatta', 'Pain ciabatta', 'cuisine', 'pce', 40, 10, 600),
  s('pain-burger', 'Pain burger', 'cuisine', 'pce', 40, 10, 500),
  s('frites', 'Frites surgelées', 'cuisine', 'g', 15000, 3000, 5),
  s('pates', 'Pâtes', 'cuisine', 'g', 8000, 1000, 4),
  s('riz', 'Riz', 'cuisine', 'g', 5000, 1000, 4),
  s('pate-crepe', 'Pâte à crêpe / gaufre', 'cuisine', 'g', 6000, 1000, 4),
  s('legumes', 'Légumes & salade', 'cuisine', 'g', 8000, 2000, 3, 'sup-marche'),
  s('croissant', 'Viennoiseries', 'cuisine', 'pce', 60, 15, 700),
  // Consommables
  s('gobelet', 'Gobelets à emporter', 'consommable', 'pce', 300, 50, 150),
  s('paille', 'Pailles', 'consommable', 'pce', 500, 100, 20),
  s('serviette', 'Serviettes', 'consommable', 'pce', 1000, 200, 10),
];

export const DEFAULT_SETTINGS: Settings = {
  name: 'DA Coffee',
  address: 'Adresse à compléter',
  phone: '',
  taxId: '',
  footer: 'Votre moment de douceur commence ici – Merci et à très bientôt',
  tvaRate: 19,
  servicePercent: 0,
  currency: 'DT',
  happyHour: { enabled: false, start: '15:00', end: '18:00', percent: 20, categoryIds: ['cat-milkshake', 'cat-frappuccino'] },
  paperWidth: 80,
  autoPrintPrep: false,
  autoPrintReceipt: false,
  autoLockMinutes: 5,
  lateGraceMinutes: 10,
  shifts: [
    { id: 'matin', label: 'Matin', start: '07:00', end: '15:00' },
    { id: 'soir', label: 'Soir', start: '15:00', end: '23:00' },
    { id: 'nuit', label: 'Nuit', start: '23:00', end: '03:00' },
  ],
};

/** Version du format des données (voir migrateData dans store/core.ts) */
/** v4 : codes PIN remplacés par leur empreinte */
export const SCHEMA_VERSION = 4;

export function seedData(at = Date.now()) {
  return {
    users: SEED_USERS.map((u) => ({ ...u, createdAt: at })),
    categories: CATEGORIES,
    optionGroups: OPTION_GROUPS,
    products: PRODUCTS,
    stockItems: SEED_STOCK,
    stockMovements: [],
    suppliers: SEED_SUPPLIERS,
    tables: SEED_TABLES,
    orders: [],
    invoices: [],
    cashSessions: [],
    zReports: [],
    planning: [],
    attendance: [],
    leaves: [],
    reservations: [],
    logs: [],
    notifications: [],
    settings: DEFAULT_SETTINGS,
    counters: { invoiceSeq: 0, invoiceSeqByTerminal: {}, zSeq: 0, orderSeqByDay: {}, schema: SCHEMA_VERSION },
  };
}
