import type { Family, PaymentMethod, Privilege, Role, Station, StockArea, User, Zone } from '../types';
import { tr } from '../i18n';

export type Perm =
  | 'floor' // plan de salle, prise de commande
  | 'orders:all' // ouvrir les tables des autres serveurs
  | 'cashout' // encaisser
  | 'station:bar'
  | 'station:cuisine'
  | 'station:chicha'
  | 'reservations'
  | 'cash' // ouverture / clôture de caisse
  | 'catalog' // consulter le catalogue, disponibilité
  | 'catalog:edit' // prix, recettes, taxes
  | 'stock'
  | 'stock:all'
  | 'staff' // pointage, planning, congés
  | 'users' // gestion des comptes
  | 'history'
  | 'reports'
  | 'reports:finance'
  | 'settings'
  | 'approve'; // valider annulations / remises

const ALL: Perm[] = [
  'floor', 'orders:all', 'cashout', 'station:bar', 'station:cuisine', 'station:chicha', 'reservations', 'cash',
  'catalog', 'catalog:edit', 'stock', 'stock:all', 'staff', 'users', 'history', 'reports', 'reports:finance',
  'settings', 'approve',
];

export const ROLE_PERMS: Record<Role, Perm[]> = {
  admin: ALL,
  gerant: [
    'floor', 'orders:all', 'cashout', 'station:bar', 'station:cuisine', 'station:chicha', 'reservations', 'cash',
    'catalog', 'stock', 'stock:all', 'staff', 'history', 'reports', 'approve',
  ],
  serveur: ['floor', 'reservations'],
  barman: ['station:bar', 'stock'],
  chicha: ['station:chicha', 'stock'],
  cuisine: ['station:cuisine', 'stock'],
};

export function can(user: User | null | undefined, perm: Perm) {
  if (!user) return false;
  if (perm === 'cashout' && user.role === 'serveur') return hasPrivilege(user, 'cashout');
  return ROLE_PERMS[user.role].includes(perm);
}

/**
 * Droit d'agir sans code du gérant : toujours vrai pour gérant / admin,
 * selon les droits accordés pour un serveur, jamais pour les postes (bar, cuisine, chicha).
 */
export function hasPrivilege(user: User | null | undefined, p: Privilege) {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'gerant') return true;
  if (user.role !== 'serveur') return false;
  const v = user.privileges?.[p];
  if (v !== undefined) return v;
  return p === 'cashout' ? user.canCashOut : false;
}

export const PRIVILEGES: Privilege[] = ['transfer', 'cancel', 'discount', 'offer', 'cashout'];

export const PRIVILEGE_LABEL_FR: Record<Privilege, string> = {
  transfer: 'Transférer tables et articles',
  cancel: 'Annuler articles et commandes',
  discount: 'Faire des remises',
  offer: 'Offrir des articles',
  cashout: 'Encaisser (avec sa propre caisse)',
};

/** Page d'accueil selon le rôle */
export function homeFor(user: User) {
  switch (user.role) {
    case 'barman':
      return '/poste/bar';
    case 'chicha':
      return '/poste/chicha';
    case 'cuisine':
      return '/poste/cuisine';
    default:
      return '/salle';
  }
}

/** Zone de stock visible par un rôle de poste */
export function stockAreaForRole(role: Role): StockArea | null {
  if (role === 'barman') return 'bar';
  if (role === 'chicha') return 'chicha';
  if (role === 'cuisine') return 'cuisine';
  return null;
}

export const ROLE_LABEL_FR: Record<Role, string> = {
  admin: 'Admin / Propriétaire',
  gerant: 'Gérant',
  serveur: 'Serveur',
  barman: 'Barman',
  chicha: 'Chicha',
  cuisine: 'Cuisine',
};

export const STATION_LABEL_FR: Record<Station, string> = { bar: 'Bar', cuisine: 'Cuisine', chicha: 'Chicha' };

export const STATION_COLOR: Record<Station, string> = {
  bar: 'bg-sky-100 text-sky-800 border-sky-200',
  cuisine: 'bg-amber-100 text-amber-800 border-amber-200',
  chicha: 'bg-violet-100 text-violet-800 border-violet-200',
};

export const STATION_DOT: Record<Station, string> = { bar: 'bg-sky-500', cuisine: 'bg-amber-500', chicha: 'bg-violet-500' };

export const ZONE_LABEL_FR: Record<Zone, string> = { salle: 'Salle', terrasse: 'Terrasse', vip: 'Salon VIP' };

export const FAMILY_LABEL_FR: Record<Family, string> = {
  'petit-dejeuner': 'Petit déjeuner',
  'boissons-chaudes': 'Boissons chaudes',
  'boissons-froides': 'Boissons froides',
  cocktails: 'Cocktails & mojitos',
  plats: 'Plats & pâtes',
  snacks: 'Snacks',
  desserts: 'Desserts',
  chicha: 'Chicha',
};

export const PAYMENT_LABEL_FR: Record<PaymentMethod, string> = {
  especes: 'Espèces',
  carte: 'Carte bancaire',
  mobile: 'Mobile money',
};

export const AREA_LABEL_FR: Record<StockArea, string> = {
  bar: 'Bar',
  cuisine: 'Cuisine',
  chicha: 'Chicha',
  consommable: 'Consommables',
};

// ---------------------------------------------------------------------------
// Libellés traduits pour l'affichage (les versions _FR restent pour les données enregistrées)
// ---------------------------------------------------------------------------
export function translated<K extends string>(m: Record<K, string>): Record<K, string> {
  return new Proxy(m, { get: (o, k) => (typeof k === 'string' && k in o ? tr(o[k as K]) : undefined) });
}

export const ROLE_LABEL = translated(ROLE_LABEL_FR);
export const STATION_LABEL = translated(STATION_LABEL_FR);
export const ZONE_LABEL = translated(ZONE_LABEL_FR);
export const FAMILY_LABEL = translated(FAMILY_LABEL_FR);
export const PAYMENT_LABEL = translated(PAYMENT_LABEL_FR);
export const AREA_LABEL = translated(AREA_LABEL_FR);
export const PRIVILEGE_LABEL = translated(PRIVILEGE_LABEL_FR);
