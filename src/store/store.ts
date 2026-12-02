import { create, type StateCreator } from 'zustand';
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware';
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval';
import { createAppState, migrateData, pickData, STORE_KEY, SYNCED_ACTIONS, type AppState, type Data, type SyncedAction } from './core';
import { newCtx, runInCtx, type ActionCtx } from './ctx';

export type { AppState, Data, PayParams } from './core';
export { openCashSession, STORE_KEY } from './core';

// ---------------------------------------------------------------------------
// Écoute des actions locales (branchée par le client de synchronisation)
// ---------------------------------------------------------------------------
type ActionListener = (name: SyncedAction, args: unknown[], ctx: ActionCtx) => void;
let actionListener: ActionListener | null = null;
export const setActionListener = (fn: ActionListener | null) => {
  actionListener = fn;
};

/** Enveloppe chaque action : exécution immédiate (optimiste) + enregistrement pour la synchro */
const recordingCreator: StateCreator<AppState> = (set, get, api) => {
  const base = createAppState(set, get, api);
  const wrapped: Record<string, unknown> = { ...base };
  for (const name of SYNCED_ACTIONS) {
    const fn = base[name] as (...a: unknown[]) => unknown;
    wrapped[name] = (...args: unknown[]) => {
      const ctx = newCtx(get().currentUserId);
      const result = runInCtx(ctx, () => fn(...args));
      actionListener?.(name, args, ctx);
      return result;
    };
  }
  return wrapped as unknown as AppState;
};

// ---------------------------------------------------------------------------
// Persistance locale (IndexedDB), écriture regroupée pour ménager la tablette
// ---------------------------------------------------------------------------
let pendingWrite: { name: string; value: StorageValue<Data> } | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

const whenIdle = (fn: () => void) =>
  typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 0);

function flushWrite() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  const w = pendingWrite;
  pendingWrite = null;
  if (w) void idbSet(w.name, JSON.stringify(w.value));
}

const storage: PersistStorage<Data> = {
  getItem: async (name) => {
    const raw = await idbGet<string>(name);
    return raw ? (JSON.parse(raw) as StorageValue<Data>) : null;
  },
  setItem: (name, value) => {
    pendingWrite = { name, value };
    // Écriture regroupée (une série d'actions = une seule écriture) et faite quand l'écran est au repos :
    // l'historique grossit avec les mois, la sérialiser à chaque toucher ralentirait la tablette
    if (!writeTimer) writeTimer = setTimeout(() => whenIdle(flushWrite), 1500);
  },
  removeItem: (name) => idbDel(name),
};

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushWrite);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushWrite());
}

export const useApp = create<AppState>()(
  persist(recordingCreator, {
    name: STORE_KEY,
    // Chaque nouvelle version des données (SCHEMA_VERSION) relance migrateData sur les tablettes :
    // 3 : codes PIN chiffrés (v4) ; 4 : choix de soda (v5) et photos de la carte (v6)
    version: 4,
    storage,
    partialize: (s) => pickData(s),
    migrate: (persisted) => migrateData(persisted as Data),
  }),
);

export const useCurrentUser = () => useApp((s) => s.users.find((u) => u.id === s.currentUserId) ?? null);
