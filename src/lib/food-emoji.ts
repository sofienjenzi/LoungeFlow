import { normalize } from './format';
import type { Family } from '../types';

/**
 * Illustration d'un produit ou d'une catégorie sans photo : un émoji choisi d'après son nom
 * (« Jus d'orange » → 🍊, « Chocolat chaud » → 🍫…), sinon d'après la famille.
 * L'ordre compte : les règles les plus précises d'abord (« Ice Cream Latte » est une glace, pas un café).
 */
const RULES: [RegExp, string][] = [
  [/chicha|narguil|shisha|charge/, '💨'],
  [/mojito|cocktail|spritz|virgin|pina/, '🍹'],
  [/detox|healthy green|vert detox/, '🥬'],
  [/smoothie|fraise|fruits rouges/, '🍓'],
  [/citron|limonade|citronnade/, '🍋'],
  [/jus|orange|pressé|presse/, '🍊'],
  [/milkshake|shake/, '🥤'],
  [/ice cream|glace|sorbet|sundae|coupe/, '🍨'],
  [/frappuccino|frappe|iced|ice latte|cold brew|ice tea|iced tea|the glace/, '🧋'],
  [/chocolat/, '🍫'],
  [/\bthe\b|infusion|tisane|matcha/, '🍵'],
  [/cafe|espresso|express|cappuccino|capucin|latte|macchiato|americain|direct|ristretto|nespresso|turc|mocha|moka/, '☕'],
  [/crepe|pancake/, '🥞'],
  [/gaufre|waffle/, '🧇'],
  [/croissant|viennoiserie|petit dej|pain au|brioche/, '🥐'],
  [/burger/, '🍔'],
  [/pizza/, '🍕'],
  [/pate|pasta|spaghetti|lasagne|penne|tagliatelle/, '🍝'],
  [/salade|bowl|healthy|granola|acai/, '🥗'],
  [/sandwich|panini|wrap|tacos|baguette|croque|toast|club/, '🥪'],
  [/omelette|oeuf|ojja|brunch/, '🍳'],
  [/frite/, '🍟'],
  [/poulet|chicken|escalope|nugget/, '🍗'],
  [/poisson|fish|thon|saumon/, '🐟'],
  [/steak|viande|boeuf|entrecote/, '🥩'],
  [/cheesecake|tarte|gateau|cake|dessert|patisserie|fondant|tiramisu|brownie|muffin/, '🍰'],
  [/cookie|biscuit/, '🍪'],
  [/donut|beignet/, '🍩'],
  [/eau|water|minerale/, '💧'],
  [/soda|coca|boisson|canette|schweppes|red bull|energy/, '🥤'],
  [/tunisien|formule|menu/, '🥐'],
];

const FAMILY_EMOJI: Record<Family, string> = {
  'petit-dejeuner': '🥐',
  'boissons-chaudes': '☕',
  'boissons-froides': '🥤',
  cocktails: '🍹',
  plats: '🍽️',
  snacks: '🥪',
  desserts: '🍰',
  chicha: '💨',
};

/** Premier nom reconnu (produit, puis catégorie), sinon l'émoji de la famille */
export function foodEmoji(names: (string | undefined)[], family: Family): string {
  for (const name of names) {
    if (!name) continue;
    const n = normalize(name);
    const hit = RULES.find(([re]) => re.test(n));
    if (hit) return hit[1];
  }
  return FAMILY_EMOJI[family] ?? '🍽️';
}
