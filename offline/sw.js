/*
 * DA Coffee — service worker : l'application se recharge même sans réseau (serveur ou Wi-Fi coupé).
 *
 * Modèle : `npm run build` le copie dans dist/sw.js en remplissant VERSION et FILES (offline/plugin.ts).
 * - Page : la plus récente si le serveur répond, sinon celle enregistrée sur la tablette.
 * - Scripts, styles, polices, photos : depuis la tablette (instantané), le réseau seulement s'il en manque.
 * - Données (/api, /sync…) : jamais interceptées, la synchro gère déjà le hors ligne.
 * - Nouvelle version sur le serveur : installée dès que la tablette le joint, l'ancienne est effacée.
 */
const VERSION = '__VERSION__';
const FILES = __FILES__;
const CACHE = `da-coffee-${VERSION}`;
const PAGE = '/index.html';
/** Toujours par le réseau : données, synchro, supervision */
const NETWORK_ONLY = /^\/(api\/|sync|healthz|metrics)/;
/** Fichiers récupérés en cours de route et gardés pour la suite */
const KEEP = /^\/(assets|products)\//;
/** Au-delà, la page enregistrée s'affiche (serveur éteint, Wi-Fi qui ne répond plus) */
const PAGE_TIMEOUT_MS = 3500;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('da-coffee-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** État affiché dans Réglages › Cet appareil */
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'status' || !event.ports[0]) return;
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.keys())
      .then((keys) => event.ports[0].postMessage({ version: VERSION, files: keys.length })),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || NETWORK_ONLY.test(url.pathname) || url.pathname === '/sw.js') return;
  event.respondWith(req.mode === 'navigate' ? page(req) : file(req));
});

/** Page : réseau d'abord (toujours la dernière version), la copie enregistrée si le serveur ne répond pas */
async function page(req) {
  const network = fetch(req).then((res) => (res.ok ? res : Promise.reject(new Error(`HTTP ${res.status}`))));
  const saved = () => caches.match(PAGE).then((res) => res || network);
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(resolve, PAGE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([network, slow.then(saved)]);
  } catch {
    return saved();
  } finally {
    clearTimeout(timer);
  }
}

/** Fichiers : depuis la tablette, sinon réseau (et gardés si ce sont des fichiers de l'application) */
async function file(req) {
  const saved = await caches.match(req);
  if (saved) return saved;
  const res = await fetch(req);
  const type = res.headers.get('Content-Type') || '';
  if (res.ok && res.type === 'basic' && !type.startsWith('text/html') && KEEP.test(new URL(req.url).pathname)) {
    const copy = res.clone();
    caches.open(CACHE).then((cache) => cache.put(req, copy));
  }
  return res;
}
