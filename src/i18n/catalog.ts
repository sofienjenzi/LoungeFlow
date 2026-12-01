import { useApp } from '../store/store';
import type { LineOption } from '../types';
import { dn, getLang, tr } from './index';

/** Nom traduit d'un article de commande / de facture (retrouvé via le produit du catalogue) */
export function lineName(l: { productId?: string; name: string }) {
  if (getLang() === 'fr' || !l.productId) return l.name;
  const p = useApp.getState().products.find((x) => x.id === l.productId);
  return p ? dn(p) : l.name;
}

/** Notes : les notes rapides (« Sans sucre »…) sont enregistrées en français et affichées traduites */
export function noteText(note: string) {
  return note
    .split(', ')
    .map((part) => tr(part))
    .join(', ');
}

/** Nom traduit d'une option choisie */
export function optionName(o: LineOption) {
  if (getLang() === 'fr') return o.choiceName;
  const g = useApp.getState().optionGroups.find((x) => x.id === o.groupId);
  const c = g?.choices.find((x) => x.id === o.choiceId);
  return c ? dn(c) : o.choiceName;
}
