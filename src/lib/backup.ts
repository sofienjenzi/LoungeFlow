import { del, get, set } from 'idb-keyval';
import { useApp } from '../store/store';

const INDEX_KEY = 'da-snapshots';
const KEEP = 14;

export interface SnapshotInfo {
  key: string;
  at: number;
}

/** Sauvegarde locale automatique (à chaque clôture Z) – conserve les 14 dernières */
export async function saveSnapshot() {
  const at = Date.now();
  const key = `da-snapshot-${at}`;
  await set(key, useApp.getState().exportData());
  const index = (await get<SnapshotInfo[]>(INDEX_KEY)) ?? [];
  index.push({ key, at });
  while (index.length > KEEP) {
    const old = index.shift();
    if (old) await del(old.key);
  }
  await set(INDEX_KEY, index);
}

export async function listSnapshots() {
  return ((await get<SnapshotInfo[]>(INDEX_KEY)) ?? []).slice().reverse();
}

export async function readSnapshot(key: string) {
  return get<string>(key);
}
