import { create } from 'zustand';
import { useSync } from '../sync/client';

/**
 * Mode hors ligne (service worker, voir offline/sw.js) : l'application reste enregistrée sur la tablette
 * et se recharge même si le serveur ou le Wi-Fi est coupé. Les données, elles, sont déjà gardées
 * sur la tablette et envoyées au serveur dès son retour (synchro).
 */
export type OfflineMode =
  /** npm run dev : désactivé (le code change à chaque sauvegarde) */
  | 'dev'
  /** Application Windows : le serveur est sur ce PC, rien à recharger depuis le réseau */
  | 'desktop'
  /** Adresse http://192.168.… : le navigateur interdit le mode hors ligne sans réglage */
  | 'insecure'
  | 'unsupported'
  | 'installing'
  | 'ready'
  | 'error';

interface OfflineState {
  mode: OfflineMode;
  version?: string;
  files?: number;
  /** 'interrupted' : première installation coupée par le réseau ; sinon message du navigateur */
  error?: string;
}

export const useOffline = create<OfflineState>(() => ({ mode: 'installing' }));

/** Nouvelle version installée : rechargée après une minute sans toucher l'écran, jamais en pleine saisie */
const IDLE_BEFORE_RELOAD_MS = 60_000;
const UPDATE_CHECK_MS = 30 * 60_000;

let registration: ServiceWorkerRegistration | undefined;
let reloadPlanned = false;

export function startOffline() {
  if (!import.meta.env.PROD) return useOffline.setState({ mode: 'dev' });
  if (/\bElectron\//.test(navigator.userAgent)) return useOffline.setState({ mode: 'desktop' });
  if (!window.isSecureContext) return useOffline.setState({ mode: 'insecure' });
  if (!('serviceWorker' in navigator)) return useOffline.setState({ mode: 'unsupported' });

  const sw = navigator.serviceWorker;
  // Déjà contrôlée : un changement de service worker est une mise à jour (sinon, c'est la première installation)
  const isUpdate = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    void readStatus();
    if (isUpdate) reloadWhenIdle();
  });
  sw.register('/sw.js')
    .then((reg) => {
      registration = reg;
      reg.addEventListener('updatefound', () => {
        const next = reg.installing;
        useOffline.setState({ mode: 'installing' });
        next?.addEventListener('statechange', () => {
          if (next.state !== 'redundant') return;
          // Téléchargement coupé : l'ancienne version reste en place, nouvel essai au retour du réseau
          if (reg.active) void readStatus();
          else useOffline.setState({ mode: 'error', error: 'interrupted' });
        });
      });
    })
    .catch((e: Error) => useOffline.setState({ mode: 'error', error: e.message }));
  void sw.ready.then(() => readStatus());

  // Nouvelle version sur le serveur ? Vérifié au retour de la connexion et toutes les 30 min
  useSync.subscribe((s, prev) => {
    if (s.status === 'online' && prev.status !== 'online') checkForUpdate();
  });
  window.addEventListener('online', checkForUpdate);
  window.setInterval(checkForUpdate, UPDATE_CHECK_MS);
}

function checkForUpdate() {
  registration?.update().catch(() => undefined);
}

/** Version et nombre de fichiers enregistrés, demandés au service worker actif */
async function readStatus() {
  const reg = await navigator.serviceWorker.ready;
  const worker = navigator.serviceWorker.controller ?? reg.active;
  if (!worker) return;
  const channel = new MessageChannel();
  channel.port1.onmessage = (e: MessageEvent<{ version: string; files: number }>) =>
    useOffline.setState({ mode: 'ready', version: e.data.version, files: e.data.files, error: undefined });
  worker.postMessage({ type: 'status' }, [channel.port2]);
}

function reloadWhenIdle() {
  if (reloadPlanned) return;
  reloadPlanned = true;
  const reload = () => window.location.reload();
  let timer = window.setTimeout(reload, IDLE_BEFORE_RELOAD_MS);
  const wait = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(reload, IDLE_BEFORE_RELOAD_MS);
  };
  for (const e of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(e, wait, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) reload();
  });
}

/** Copie un texte, y compris sur une adresse http (où l'accès au presse-papiers moderne est refusé) */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* repli ci-dessous */
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}
