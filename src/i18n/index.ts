/**
 * Traductions FR / EN / AR.
 * Le texte français sert de clé : tr('Plan de salle') → « Floor plan » / « مخطط القاعة ».
 * Variables : tr('Envoyer en préparation ({0})', [3]).
 * Sans traduction disponible, le texte français est affiché.
 */
import { en } from './en';
import { ar } from './ar';
import type { Names } from '../types';

export type Lang = 'fr' | 'en' | 'ar';

export const LANGS: { id: Lang; label: string; short: string }[] = [
  { id: 'fr', label: 'Français', short: 'FR' },
  { id: 'en', label: 'English', short: 'EN' },
  { id: 'ar', label: 'العربية', short: 'ع' },
];

const KEY = 'da-lang';
const DICTS: Record<Lang, Record<string, string>> = { fr: {}, en, ar };

// Ce module est aussi chargé par le serveur (Node) : accès navigateur protégés
const g = globalThis as unknown as {
  localStorage?: { getItem(k: string): string | null; setItem(k: string, v: string): void };
  document?: { documentElement: { lang: string; dir: string } };
};

let current: Lang = 'fr';
try {
  const saved = g.localStorage?.getItem(KEY);
  if (saved === 'fr' || saved === 'en' || saved === 'ar') current = saved;
} catch {
  /* stockage indisponible */
}

const listeners = new Set<() => void>();

export const getLang = () => current;

export function subscribeLang(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function applyDocumentLang() {
  if (!g.document) return;
  g.document.documentElement.lang = current;
  g.document.documentElement.dir = current === 'ar' ? 'rtl' : 'ltr';
}

export function setLang(lang: Lang) {
  current = lang;
  try {
    g.localStorage?.setItem(KEY, lang);
  } catch {
    /* ignoré */
  }
  applyDocumentLang();
  listeners.forEach((fn) => fn());
}

export function tr(key: string, vars?: (string | number)[] | Record<string, string | number>): string {
  let s = DICTS[current][key] ?? key;
  if (vars) {
    const v = vars as Record<string, string | number>;
    s = s.replace(/\{(\w+)\}/g, (m, k: string) => (v[k] === undefined ? m : String(v[k])));
  }
  return s;
}

export const locale = () => ({ fr: 'fr-FR', en: 'en-GB', ar: 'ar-TN' } as const)[current];

/** Nom affiché d'un élément du catalogue (produit, catégorie, option) selon la langue */
export function dn(e?: { name: string; names?: Names } | null) {
  if (!e) return '';
  if (current === 'fr') return e.name;
  return e.names?.[current] || e.name;
}
