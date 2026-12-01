import type { Order, OrderLine, Table, User } from '../types';
import { tr } from '../i18n';

/** Libellé enregistré dans les données (toujours en français, identique sur tous les appareils) */
export function orderLabelFr(order: Order, tables: Table[]) {
  if (order.type === 'emporter') return `Emporter #${order.number}${order.customerName ? ` · ${order.customerName}` : ''}`;
  const t = tables.find((x) => x.id === order.tableId);
  return t ? `Table ${t.label}` : 'Table ?';
}

/** Libellé affiché, dans la langue de l'appareil */
export function orderLabel(order: Order, tables: Table[]) {
  if (order.type === 'emporter') return `${tr('Emporter')} #${order.number}${order.customerName ? ` · ${order.customerName}` : ''}`;
  const t = tables.find((x) => x.id === order.tableId);
  return `${tr('Table')} ${t ? t.label : '?'}`;
}

export function userName(users: User[], id?: string) {
  if (!id) return '—';
  if (id === 'system') return tr('Système');
  return users.find((u) => u.id === id)?.name ?? tr('Inconnu');
}

export function linesSummary(lines: OrderLine[]) {
  return lines.map((l) => `${l.qty}× ${l.name}`).join(', ');
}
