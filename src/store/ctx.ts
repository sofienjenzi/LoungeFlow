import { uid } from '../lib/id';

/**
 * Contexte d'exécution d'une action métier.
 *
 * Pour que tous les appareils (et le serveur) obtiennent exactement le même état en rejouant
 * les mêmes actions, chaque action enregistre l'heure, les identifiants générés, l'utilisateur
 * et le code caisse au moment où elle est faite. Le rejeu réutilise ces valeurs.
 */
export interface ActionCtx {
  now: number;
  ids: string[];
  userId: string | null;
  terminal: string;
}

interface Frame {
  ctx: ActionCtx;
  idx: number;
}

let frame: Frame | null = null;
let clockOffset = 0;
let terminal = 'C1';

/** Écart d'horloge appareil → serveur, corrigé à la connexion */
export const setClockOffset = (ms: number) => {
  clockOffset = Number.isFinite(ms) ? ms : 0;
};
export const setTerminal = (t: string) => {
  terminal = (t || 'C1').toUpperCase();
};
export const deviceNow = () => Date.now() + clockOffset;

export function now() {
  return frame ? frame.ctx.now : deviceNow();
}

export function nextId(prefix: string) {
  if (!frame) return uid(prefix);
  if (frame.idx < frame.ctx.ids.length) return frame.ctx.ids[frame.idx++];
  const id = uid(prefix);
  frame.ctx.ids.push(id);
  frame.idx++;
  return id;
}

/** Utilisateur de l'action en cours (undefined hors action) */
export function ctxUser(): string | null | undefined {
  return frame ? frame.ctx.userId : undefined;
}

export function ctxTerminal() {
  return frame ? frame.ctx.terminal : terminal;
}

export function newCtx(userId: string | null): ActionCtx {
  return { now: deviceNow(), ids: [], userId, terminal };
}

/** Exécute fn dans le contexte donné : les ids manquants sont générés et ajoutés à ctx.ids */
export function runInCtx<T>(ctx: ActionCtx, fn: () => T): T {
  const prev = frame;
  frame = { ctx, idx: 0 };
  try {
    return fn();
  } finally {
    frame = prev;
  }
}
