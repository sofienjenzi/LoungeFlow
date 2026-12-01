/**
 * Thème de l'interface (clair / sombre), choisi sur chaque appareil.
 * « auto » suit le réglage de la tablette. Les couleurs sont dans index.css ([data-theme='dark']).
 */
import { useSyncExternalStore } from 'react';

export type ThemePref = 'auto' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'da-coffee-theme';
const media = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const listeners = new Set<() => void>();

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'auto' || v === 'light' || v === 'dark') return v;
  } catch {
    /* stockage indisponible : thème par défaut */
  }
  return 'auto';
}

let pref: ThemePref = readPref();

export const effectiveTheme = (p: ThemePref = pref): Theme => (p === 'auto' ? (media?.matches ? 'dark' : 'light') : p);

/** Applique le thème au document (à appeler avant le premier rendu pour éviter un éclair blanc) */
export function applyTheme() {
  const t = effectiveTheme();
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#15100e' : '#8b3a2b');
}

const notify = () => listeners.forEach((l) => l());

export function setThemePref(p: ThemePref) {
  pref = p;
  try {
    localStorage.setItem(KEY, p);
  } catch {
    /* choix gardé pour la session */
  }
  applyTheme();
  notify();
}

media?.addEventListener?.('change', () => {
  if (pref !== 'auto') return;
  applyTheme();
  notify();
});

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useTheme() {
  const snapshot = useSyncExternalStore(subscribe, () => `${pref}|${effectiveTheme()}`);
  const [p, t] = snapshot.split('|') as [ThemePref, Theme];
  return { pref: p, theme: t, setPref: setThemePref };
}
