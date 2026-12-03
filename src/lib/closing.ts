/**
 * Clôtures : on ne clôture pas une caisse (X) ni la journée (Z) avec des tables encore ouvertes.
 * Règles partagées par l'application et le serveur (store/core.ts).
 */
import type { CashSession, Order } from '../types';

/** Table ouverte puis quittée sans rien commander : elle ne retient pas la clôture, elle est libérée */
export const isEmptyOrder = (o: Order) => o.status === 'ouverte' && o.invoiceIds.length === 0 && o.lines.every((l) => l.status === 'annulee');

const ownerOf = (c: CashSession) => c.ownerId ?? c.openedBy;

/** Commandes concernées par la clôture d'une caisse : celles de son titulaire, ou toutes si c'est la dernière caisse ouverte */
export function closingScope(sessionId: string, sessions: CashSession[]) {
  const session = sessions.find((c) => c.id === sessionId);
  const open = sessions.filter((c) => !c.closedAt);
  const last = !!session && open.length === 1 && open[0].id === sessionId;
  const owner = session ? ownerOf(session) : null;
  return { owner, last, concerns: (o: Order) => last || o.waiterId === owner };
}

/** Tables et commandes à encaisser (ou à confier à un collègue) avant de clôturer cette caisse */
export function ordersBlockingCash(sessionId: string, sessions: CashSession[], orders: Order[]) {
  const { concerns } = closingScope(sessionId, sessions);
  return orders.filter((o) => o.status === 'ouverte' && !isEmptyOrder(o) && concerns(o));
}

/** Tables et commandes à encaisser avant la clôture de journée */
export const ordersBlockingDay = (orders: Order[]) => orders.filter((o) => o.status === 'ouverte' && !isEmptyOrder(o));
