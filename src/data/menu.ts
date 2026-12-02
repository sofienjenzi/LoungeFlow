import type { Category, Family, OptionGroup, Product, RecipeItem, Station } from '../types';
import { toMillimes } from '../lib/format';
import { nameCategory, nameOptionGroup, nameProduct } from './names';

// ---------------------------------------------------------------------------
// Options / variantes / suppléments
// ---------------------------------------------------------------------------
const c = (id: string, name: string, priceDT = 0, recipe?: RecipeItem[]) => ({ id, name, price: toMillimes(priceDT), recipe });

const RAW_OPTION_GROUPS: OptionGroup[] = [
  {
    id: 'og-cafe',
    name: 'Café au choix',
    required: true,
    multiple: false,
    choices: [c('express', 'Express'), c('creme', 'Café crème'), c('capucin', 'Capucin'), c('cappuccino', 'Cappuccino'), c('americain', 'Américain'), c('the', 'Thé')],
  },
  {
    id: 'og-viennoiserie',
    name: 'Croissant ou cake',
    required: true,
    multiple: false,
    choices: [c('croissant', 'Croissant'), c('cake', 'Cake')],
  },
  {
    id: 'og-soft-drinks',
    name: 'Soda au choix',
    required: true,
    multiple: false,
    choices: [
      c('coca', 'Coca'),
      c('coca-zero', 'Coca Zero'),
      c('fanta', 'Fanta'),
      c('apla', 'Apla'),
      c('orangina', 'Orangina'),
      c('boga-cidre', 'Boga Cidre'),
      c('boga-lim', 'Boga Lim'),
      c('sprite', 'Sprite'),
    ],
  },
  {
    id: 'og-supp',
    name: 'Suppléments',
    required: false,
    multiple: true,
    choices: [
      c('poulet', 'Poulet', 5, [{ stockItemId: 'st-poulet', qty: 100 }]),
      c('oeuf', 'Œuf', 2, [{ stockItemId: 'st-oeuf', qty: 1 }]),
      c('avocat', 'Avocat', 6),
      c('fromage', 'Fromage', 5, [{ stockItemId: 'st-fromage', qty: 30 }]),
      c('thon', 'Thon', 4, [{ stockItemId: 'st-thon', qty: 60 }]),
      c('fruits-secs', 'Fruits secs', 5.5),
      c('nutella', 'Nutella', 6, [{ stockItemId: 'st-nutella', qty: 40 }]),
      c('nestle', 'Nestlé (lait concentré)', 3),
    ],
  },
  {
    id: 'og-parfum',
    name: 'Parfum chicha',
    required: true,
    multiple: false,
    choices: [c('menthe', 'Menthe'), c('pomme', 'Pomme'), c('raisin', 'Raisin'), c('love', 'Love'), c('chewing-gum', 'Chewing Gum'), c('sheikh-money', 'Sheikh Money')],
  },
  {
    id: 'og-sauce',
    name: 'Sauce au choix',
    required: false,
    multiple: false,
    choices: [c('mayo', 'Mayonnaise'), c('harissa', 'Harissa'), c('algerienne', 'Algérienne'), c('bbq', 'Barbecue'), c('samourai', 'Samouraï'), c('blanche', 'Sauce blanche')],
  },
  {
    id: 'og-feculent',
    name: 'Pâtes ou riz',
    required: true,
    multiple: false,
    choices: [c('pates', 'Pâtes'), c('riz', 'Riz')],
  },
  {
    id: 'og-garniture',
    name: 'Légumes ou salade',
    required: true,
    multiple: false,
    choices: [c('legumes', 'Légumes sautés'), c('salade', 'Salade')],
  },
  {
    id: 'og-gaufre-pancake',
    name: 'Gaufre ou pancake',
    required: true,
    multiple: false,
    choices: [c('gaufre', 'Gaufre'), c('pancake', 'Pancake')],
  },
  {
    id: 'og-crepe-gaufre',
    name: 'Crêpe ou gaufre',
    required: true,
    multiple: false,
    choices: [c('crepe', 'Crêpe'), c('gaufre', 'Gaufre')],
  },
  {
    id: 'og-cuisson',
    name: 'Cuisson',
    required: false,
    multiple: false,
    choices: [c('saignant', 'Saignant'), c('a-point', 'À point'), c('bien-cuit', 'Bien cuit')],
  },
];

export const OPTION_GROUPS: OptionGroup[] = RAW_OPTION_GROUPS.map(nameOptionGroup);

// ---------------------------------------------------------------------------
// Catégories & produits (menu DA Coffee)
// ---------------------------------------------------------------------------
type P = [id: string, name: string, priceDT: number, description?: string, recipe?: RecipeItem[], extraOptions?: string[]];

interface CatSeed {
  id: string;
  name: string;
  family: Family;
  station: Station;
  options?: string[];
  products: P[];
}

const r = (...pairs: [string, number][]): RecipeItem[] => pairs.map(([stockItemId, qty]) => ({ stockItemId: `st-${stockItemId}`, qty }));

const CAFE = r(['cafe', 8]);
const CHICHA = r(['charbon', 3], ['tabac', 20], ['embout', 1]);

const CATS: CatSeed[] = [
  {
    id: 'cat-petit-dej', name: 'Petit déjeuner', family: 'petit-dejeuner', station: 'cuisine', options: ['og-cafe', 'og-supp'],
    products: [
      ['pdj-classic', 'Classic', 9.5, 'Café au choix, jus frais, croissant ou cake, eau', r(['cafe', 8], ['orange', 300], ['croissant', 1], ['eau05', 1]), ['og-viennoiserie']],
      ['pdj-tunisien-solo', 'Tunisien (solo)', 25, 'Café au choix, jus, eau, viennoiseries, charcuterie, omelette, ojja, mini salé, pancake, toast, miel, beurre, chocolat', r(['cafe', 8], ['orange', 300], ['croissant', 2], ['oeuf', 3], ['jambon', 40], ['fromage', 30], ['eau05', 1])],
      ['pdj-tunisien-duo', 'Tunisien (duo)', 44, 'Pour 2 personnes – café au choix, jus, eau, viennoiseries, charcuterie, omelette, ojja, mini salé, pancake, toast, miel, beurre, chocolat', r(['cafe', 16], ['orange', 600], ['croissant', 4], ['oeuf', 6], ['jambon', 80], ['fromage', 60], ['eau05', 2])],
      ['pdj-healthy', 'Healthy', 20, 'Café au choix, jus détox, omelette, granola, croissant ou cake, eau', r(['cafe', 8], ['oeuf', 2], ['croissant', 1], ['eau05', 1]), ['og-viennoiserie']],
      ['pdj-more-solo', 'DA Coffee More (solo)', 25, 'Café au choix, jus, viennoiseries, charcuterie, omelette, ojja, mini salé, pancake, toast, miel, beurre, bsissa, dattes farcies, chocolat, eau 0,5 L', r(['cafe', 8], ['orange', 300], ['croissant', 2], ['oeuf', 3], ['jambon', 40], ['eau05', 1])],
      ['pdj-more-duo', 'DA Coffee More (duo)', 42, 'Pour 2 personnes – café au choix, jus, viennoiseries, charcuterie, omelette, ojja, mini salé, pancake, toast, miel, beurre, bsissa, dattes farcies, chocolat, eau 0,5 L', r(['cafe', 16], ['orange', 600], ['croissant', 4], ['oeuf', 6], ['jambon', 80], ['eau05', 2])],
    ],
  },
  {
    id: 'cat-cafe', name: 'Café classic', family: 'boissons-chaudes', station: 'bar',
    products: [
      ['cafe-express', 'Express', 3.5, undefined, CAFE],
      ['cafe-macchiato', 'Macchiato', 4.8, undefined, r(['cafe', 8], ['lait', 30])],
      ['cafe-creme', 'Café crème', 4.5, undefined, r(['cafe', 8], ['lait', 100])],
      ['cafe-capucin', 'Capucin', 4.0, undefined, r(['cafe', 8], ['lait', 60])],
      ['cafe-cappuccino', 'Cappuccino', 6.5, undefined, r(['cafe', 8], ['lait', 150])],
      ['cafe-americain', 'Américain', 4.0, undefined, CAFE],
    ],
  },
  {
    id: 'cat-gourmand', name: 'Café gourmand', family: 'boissons-chaudes', station: 'bar',
    products: [
      ['gourmand-toffee', 'Toffee Nut Noisette', 7.5, undefined, r(['cafe', 8], ['lait', 150], ['sirop', 20])],
      ['gourmand-caramel', 'Caramel', 8.0, undefined, r(['cafe', 8], ['lait', 150], ['sirop', 20])],
      ['gourmand-pistachio', 'Pistachio', 9.5, undefined, r(['cafe', 8], ['lait', 150], ['pistache', 25])],
      ['gourmand-popcorn', 'Pop Corn', 8.5, undefined, r(['cafe', 8], ['lait', 150], ['sirop', 20])],
      ['gourmand-cookies', 'Choco Cookies', 7.0, undefined, r(['cafe', 8], ['lait', 150], ['choco', 15])],
    ],
  },
  {
    id: 'cat-choco-chaud', name: 'Chocolat chaud', family: 'boissons-chaudes', station: 'bar',
    products: [
      ['choco-classic', 'Chocolat chaud Classic', 3.5, undefined, r(['lait', 200], ['choco', 25])],
      ['choco-nutella', 'Chocolat chaud Nutella', 4.8, undefined, r(['lait', 200], ['nutella', 30])],
      ['choco-speculoos', 'Chocolat chaud Speculoos', 4.5, undefined, r(['lait', 200], ['speculoos', 30])],
    ],
  },
  {
    id: 'cat-the', name: 'Thé', family: 'boissons-chaudes', station: 'bar',
    products: [
      ['the-vert', 'Thé vert', 5.0, undefined, r(['the', 5], ['menthe', 5])],
      ['the-amandes', 'Thé aux amandes', 9.0, undefined, r(['the', 5])],
      ['the-pignons', 'Thé aux pignons', 11.0, undefined, r(['the', 5])],
      ['the-speciale', 'Thé spécial', 13.5, undefined, r(['the', 5])],
      ['the-infusion', 'Infusion', 4.5],
    ],
  },
  {
    id: 'cat-milkshake', name: 'Milkshake', family: 'boissons-froides', station: 'bar',
    products: [
      ['ms-oreo', 'Milkshake Oreo', 14.5, 'Crémeux aux éclats de biscuit chocolaté', r(['lait', 200], ['glace', 100], ['oreo', 40])],
      ['ms-nutella', 'Milkshake Nutella', 14.5, 'Riche en chocolat et noisette', r(['lait', 200], ['glace', 100], ['nutella', 40])],
      ['ms-speculoos', 'Milkshake Speculoos', 15.0, 'Saveur caramélisée et épicée', r(['lait', 200], ['glace', 100], ['speculoos', 40])],
      ['ms-berries', 'Milkshake Mixed Berries', 14.5, 'Fruits rouges mélangés', r(['lait', 200], ['glace', 100], ['fruits-rouges', 100])],
      ['ms-vanilla', 'Milkshake Vanilla', 12.0, 'Onctueux à la vanille', r(['lait', 200], ['glace', 120])],
    ],
  },
  {
    id: 'cat-choco-froid', name: 'Chocolat froid', family: 'boissons-froides', station: 'bar',
    products: [
      ['cf-black-white', 'Black & White', 14.5, 'Frappé chocolat blanc', r(['lait', 200], ['choco', 30], ['glace', 80])],
      ['cf-foret-noire', 'Forêt Noire', 14.5, 'Chocolat noir et coulis de fruits rouges', r(['lait', 200], ['choco', 30], ['fruits-rouges', 50])],
      ['cf-dubai', 'Dubai', 15.0, 'Frappé pistache, chocolat noir, touche de kunafa', r(['lait', 200], ['choco', 25], ['pistache', 30])],
    ],
  },
  {
    id: 'cat-frappuccino', name: 'Frappuccino', family: 'boissons-froides', station: 'bar',
    products: [
      ['frap-nutella', 'Frappuccino Nutella', 14.0, undefined, r(['cafe', 8], ['lait', 150], ['glace', 60], ['nutella', 30])],
      ['frap-oreo', 'Frappuccino Oreo', 14.0, undefined, r(['cafe', 8], ['lait', 150], ['glace', 60], ['oreo', 30])],
      ['frap-caramel', 'Frappuccino Caramel Toffee', 13.5, undefined, r(['cafe', 8], ['lait', 150], ['glace', 60], ['sirop', 30])],
      ['frap-speculoos', 'Frappuccino Speculoos', 14.0, undefined, r(['cafe', 8], ['lait', 150], ['glace', 60], ['speculoos', 30])],
      ['frap-banana', 'Frappuccino Banana Fudge', 15.5, undefined, r(['cafe', 8], ['lait', 150], ['glace', 60], ['banane', 120])],
    ],
  },
  {
    id: 'cat-icelatte', name: 'Ice Cream Latte', family: 'boissons-froides', station: 'bar',
    products: [
      ['icl-vanilla', 'Ice Latte Vanilla', 12.0, undefined, r(['cafe', 8], ['lait', 150], ['glace', 100])],
      ['icl-toffee', 'Ice Latte Toffee Nut', 12.0, undefined, r(['cafe', 8], ['lait', 150], ['glace', 100], ['sirop', 20])],
      ['icl-nutella-oreo', 'Ice Latte Nutella Oreo', 13.0, undefined, r(['cafe', 8], ['lait', 150], ['glace', 100], ['nutella', 20], ['oreo', 20])],
      ['icl-matcha', 'Ice Latte White Matcha', 13.5, undefined, r(['lait', 200], ['glace', 100])],
    ],
  },
  {
    id: 'cat-jus', name: 'Jus', family: 'boissons-froides', station: 'bar',
    products: [
      ['jus-orange', 'Jus d’orange', 6.0, undefined, r(['orange', 500])],
      ['jus-fraise', 'Jus de fraise', 8.0, undefined, r(['fraise', 250])],
      ['jus-mangue', 'Jus de mangue', 14.0, undefined, r(['mangue', 250])],
      ['jus-banane', 'Jus de banane', 15.5, undefined, r(['banane', 200], ['lait', 150])],
      ['jus-citronade', 'Citronade', 7.0, undefined, r(['citron', 200])],
      ['jus-citronade-menthe', 'Citronade à la menthe', 7.5, undefined, r(['citron', 200], ['menthe', 10])],
      ['jus-citronade-amandes', 'Citronade aux amandes', 9.0, undefined, r(['citron', 200])],
      ['jus-bombe', 'Bombe énergétique', 16.5, 'Banane, datte, miel, fruits secs', r(['banane', 200], ['lait', 150])],
    ],
  },
  {
    id: 'cat-mojito', name: 'Mojito', family: 'cocktails', station: 'bar',
    products: [
      ['moj-virgin', 'Virgin Classic', 11.0, undefined, r(['citron', 100], ['menthe', 15], ['sirop', 20])],
      ['moj-blue', 'Blue Lagon', 12.0, undefined, r(['citron', 100], ['menthe', 15], ['sirop', 30])],
      ['moj-mango', 'Mango Oriental blended', 12.5, undefined, r(['citron', 80], ['menthe', 10], ['mangue', 120])],
      ['moj-red', 'Red Mojito', 12.5, undefined, r(['citron', 80], ['menthe', 10], ['fruits-rouges', 80])],
      ['moj-passion', 'Mojito Fruit de la passion', 12.5, undefined, r(['citron', 80], ['menthe', 10], ['sirop', 30])],
    ],
  },
  {
    id: 'cat-detox', name: 'Détox', family: 'boissons-froides', station: 'bar',
    products: [
      ['detox-green', 'Healthy Green', 12.5, 'Kiwi, pomme verte, menthe', r(['menthe', 10])],
      ['detox-summer', 'Summer Time', 13.0, 'Ananas, menthe, gingembre', r(['menthe', 10])],
      ['detox-tropical', 'Détox Tropical', 12.0, 'Orange, carotte, gingembre', r(['orange', 300])],
    ],
  },
  {
    id: 'cat-smoothie', name: 'Smoothie', family: 'boissons-froides', station: 'bar',
    products: [
      ['smo-pina', 'Pina Colada', 15.0, 'Ananas, noix de coco'],
      ['smo-rosa', 'La Rosa', 15.0, 'Fruits rouges, ananas, betterave', r(['fruits-rouges', 100])],
      ['smo-tropical', 'Smoothie Tropical', 16.0, 'Orange, ananas, mangue, fruit de la passion', r(['orange', 200], ['mangue', 100])],
      ['smo-red', 'The Red', 16.0, 'Mangue, mûre, cassis, fraise', r(['mangue', 80], ['fraise', 100], ['fruits-rouges', 60])],
    ],
  },
  {
    id: 'cat-bowl', name: 'Smoothie bowl', family: 'desserts', station: 'bar',
    products: [
      ['bowl-tropical', 'Bowl Tropical', 16.0, 'Ananas, pêche, banane, graines de chia et tournesol, yaourt', r(['banane', 100])],
      ['bowl-prota', 'Bowl Prota', 15.5, 'Pomme, avocat, beurre de cacahuète, granola, yaourt'],
      ['bowl-strawberry', 'Strawberry Bowl', 16.0, 'Fraise, fruits rouges, pêche, graines de chia, granola, yaourt', r(['fraise', 100], ['fruits-rouges', 60])],
    ],
  },
  {
    id: 'cat-iced-tea', name: 'Iced tea', family: 'boissons-froides', station: 'bar',
    products: [
      ['it-peche', 'Iced tea Pêche framboise', 9.0, undefined, r(['the', 5], ['sirop', 30])],
      ['it-passion', 'Iced tea Passion', 8.5, undefined, r(['the', 5], ['sirop', 30])],
      ['it-mangue', 'Iced tea Mangue', 8.5, undefined, r(['the', 5], ['mangue', 60])],
    ],
  },
  {
    id: 'cat-boissons', name: 'Boissons & eaux', family: 'boissons-froides', station: 'bar',
    products: [
      ['bo-soda', 'Soda au choix', 5.0, undefined, r(['soda', 1]), ['og-soft-drinks']],
      ['bo-schweppes', 'Schweppes', 6.0, undefined, r(['schweppes', 1])],
      ['bo-redbull', 'Red Bull / Shark', 11.0, undefined, r(['redbull', 1])],
      ['bo-eau1', 'Eau 1 L', 4.0, undefined, r(['eau1', 1])],
      ['bo-eau05', 'Eau 0,5 L', 2.5, undefined, r(['eau05', 1])],
      ['bo-eaugaz', 'Eau gazeuse', 2.5, undefined, r(['eaugaz', 1])],
    ],
  },
  {
    id: 'cat-crepes', name: 'Crêpes sucrées', family: 'desserts', station: 'cuisine',
    products: [
      ['crepe-nutella', 'Crêpe Nutella', 14.0, undefined, r(['pate-crepe', 150], ['nutella', 50])],
      ['crepe-nutella-banane', 'Crêpe Nutella banane', 17.0, undefined, r(['pate-crepe', 150], ['nutella', 50], ['banane', 100])],
      ['crepe-nutella-fs', 'Crêpe Nutella fruits secs', 16.0, undefined, r(['pate-crepe', 150], ['nutella', 50])],
      ['crepe-glamour', 'Crêpe Glamour', 17.0, 'Chocolat blanc, framboise, crème pistache', r(['pate-crepe', 150], ['pistache', 30], ['fruits-rouges', 50])],
      ['crepe-pistache', 'Crêpe Pistache', 17.0, undefined, r(['pate-crepe', 150], ['pistache', 50])],
      ['crepe-speculoos', 'Crêpe Speculoos', 15.0, undefined, r(['pate-crepe', 150], ['speculoos', 50])],
      ['crepe-oreo', 'Crêpe Oreo', 15.0, undefined, r(['pate-crepe', 150], ['oreo', 40], ['nutella', 30])],
    ],
  },
  {
    id: 'cat-gaufres', name: 'Gaufre & pancake', family: 'desserts', station: 'cuisine', options: ['og-gaufre-pancake'],
    products: [
      ['gp-nutella', 'Gaufre/Pancake Nutella', 15.0, undefined, r(['pate-crepe', 180], ['nutella', 50])],
      ['gp-nutella-banane', 'Gaufre/Pancake Nutella banane', 16.0, undefined, r(['pate-crepe', 180], ['nutella', 50], ['banane', 100])],
      ['gp-nutella-fs', 'Gaufre/Pancake Nutella fruits secs', 16.0, undefined, r(['pate-crepe', 180], ['nutella', 50])],
      ['gp-glamour', 'Gaufre/Pancake Glamour', 17.0, 'Chocolat blanc, framboise, crème pistache', r(['pate-crepe', 180], ['pistache', 30], ['fruits-rouges', 50])],
      ['gp-pistache', 'Gaufre/Pancake Pistache', 15.5, undefined, r(['pate-crepe', 180], ['pistache', 50])],
      ['gp-speculoos', 'Gaufre/Pancake Speculoos', 15.0, undefined, r(['pate-crepe', 180], ['speculoos', 50])],
      ['gp-oreo', 'Gaufre/Pancake Oreo', 15.0, undefined, r(['pate-crepe', 180], ['oreo', 40], ['nutella', 30])],
    ],
  },
  {
    id: 'cat-sale', name: 'Crêpe / gaufre salée', family: 'snacks', station: 'cuisine', options: ['og-crepe-gaufre', 'og-supp'],
    products: [
      ['sale-thon', 'Salée Thon fromage', 14.0, undefined, r(['pate-crepe', 150], ['thon', 80], ['fromage', 40])],
      ['sale-jambon', 'Salée Jambon fromage', 12.5, undefined, r(['pate-crepe', 150], ['jambon', 60], ['fromage', 40])],
      ['sale-poulet', 'Salée Suprême de poulet', 15.0, undefined, r(['pate-crepe', 150], ['poulet', 120], ['creme', 30])],
      ['sale-mexicaine', 'Salée Mexicaine', 16.0, undefined, r(['pate-crepe', 150], ['viande', 120], ['legumes', 50])],
    ],
  },
  {
    id: 'cat-omelettes', name: 'Omelettes', family: 'snacks', station: 'cuisine', options: ['og-supp'],
    products: [
      ['om-nature', 'Omelette nature', 9.0, undefined, r(['oeuf', 3])],
      ['om-jambon', 'Omelette jambon fromage', 12.0, undefined, r(['oeuf', 3], ['jambon', 50], ['fromage', 30])],
      ['om-thon', 'Omelette thon fromage', 14.0, undefined, r(['oeuf', 3], ['thon', 70], ['fromage', 30])],
      ['om-ricotta', 'Omelette ricotta épinard', 13.0, undefined, r(['oeuf', 3], ['legumes', 60])],
      ['om-poulet', 'Omelette poulet champignons', 15.5, undefined, r(['oeuf', 3], ['poulet', 100], ['legumes', 40])],
    ],
  },
  {
    id: 'cat-tacos', name: 'Tacos', family: 'snacks', station: 'cuisine', options: ['og-sauce'],
    products: [
      ['tacos-poulet', 'Tacos poulet', 15.0, 'Poulet à la crème, frites, sauce fromagère', r(['pain-tacos', 1], ['poulet', 150], ['creme', 30], ['frites', 150], ['fromage', 40])],
      ['tacos-crispy', 'Tacos crispy', 16.0, 'Poulet pané, frites, sauce fromagère', r(['pain-tacos', 1], ['poulet', 150], ['frites', 150], ['fromage', 40])],
      ['tacos-viande', 'Tacos viande hachée', 17.0, 'Viande hachée, légumes sautés, frites, sauce fromagère', r(['pain-tacos', 1], ['viande', 150], ['legumes', 50], ['frites', 150], ['fromage', 40])],
    ],
  },
  {
    id: 'cat-ciabatta', name: 'Ciabatta', family: 'snacks', station: 'cuisine', options: ['og-sauce'],
    products: [
      ['cia-poulet', 'Ciabatta poulet', 15.0, 'Poulet grillé, salade fraîche, fromage', r(['pain-ciabatta', 1], ['poulet', 120], ['legumes', 50], ['fromage', 30])],
      ['cia-crispy', 'Ciabatta crispy', 15.5, 'Poulet pané, salade fraîche, fromage', r(['pain-ciabatta', 1], ['poulet', 120], ['legumes', 50], ['fromage', 30])],
      ['cia-viande', 'Ciabatta viande hachée', 16.5, 'Viande hachée, légumes sautés, salade, fromage', r(['pain-ciabatta', 1], ['viande', 120], ['legumes', 60], ['fromage', 30])],
      ['cia-tunisienne', 'Ciabatta tunisienne', 14.0, 'Thon, œuf, olive, salade, fromage', r(['pain-ciabatta', 1], ['thon', 80], ['oeuf', 1], ['legumes', 50], ['fromage', 30])],
      ['cia-jambon', 'Ciabatta jambon', 12.5, 'Jambon, salade fraîche, fromage', r(['pain-ciabatta', 1], ['jambon', 60], ['legumes', 50], ['fromage', 30])],
    ],
  },
  {
    id: 'cat-burger', name: 'Burger', family: 'snacks', station: 'cuisine',
    products: [
      ['burger-beef', 'Burger beef', 17.0, 'Steak haché, œuf, laitue, tomate, oignons caramélisés, sauce burger, fromage', r(['pain-burger', 1], ['steak', 1], ['oeuf', 1], ['legumes', 60], ['fromage', 30]), ['og-cuisson']],
      ['burger-crispy', 'Burger crispy', 16.5, 'Poulet pané, laitue, tomate, oignons caramélisés, sauce burger, fromage', r(['pain-burger', 1], ['poulet', 150], ['legumes', 60], ['fromage', 30])],
    ],
  },
  {
    id: 'cat-plats', name: 'Plats', family: 'plats', station: 'cuisine', options: ['og-feculent', 'og-garniture'],
    products: [
      ['plat-poulet-grille', 'Poulet grillé', 20.0, 'Pâtes ou riz, légumes sautés ou salade, frites', r(['poulet', 250], ['frites', 150], ['pates', 100], ['legumes', 100])],
      ['plat-poulet-pane', 'Poulet pané', 21.0, 'Pâtes ou riz, légumes sautés ou salade, frites', r(['poulet', 250], ['frites', 150], ['pates', 100], ['legumes', 100])],
      ['plat-cordon-bleu', 'Cordon bleu', 22.0, 'Pâtes ou riz, légumes sautés ou salade, frites', r(['poulet', 200], ['jambon', 40], ['fromage', 40], ['frites', 150], ['pates', 100])],
      ['plat-emince', 'Émincé de poulet', 24.0, 'Pâtes ou riz, légumes sautés ou salade, frites', r(['poulet', 250], ['creme', 60], ['frites', 150], ['pates', 100])],
      ['plat-grillade', 'Grillade mixte', 44.0, 'Pâtes ou riz, légumes sautés ou salade, frites', r(['poulet', 250], ['viande', 200], ['steak', 1], ['frites', 200], ['pates', 100])],
    ],
  },
  {
    id: 'cat-pates', name: 'Pâtes', family: 'plats', station: 'cuisine',
    products: [
      ['pates-carbonara', 'Carbonara', 16.0, 'Poulet, champignons, sauce blanche', r(['pates', 150], ['poulet', 100], ['creme', 60])],
      ['pates-alfredo', 'Alfredo', 20.0, 'Poulet, champignons, sauce blanche', r(['pates', 150], ['poulet', 120], ['creme', 60])],
      ['pates-pesto', 'Penne poulet pesto', 22.0, 'Poulet, sauce pesto, sauce blanche', r(['pates', 150], ['poulet', 120], ['creme', 50])],
      ['pates-bolo', 'Bolognaise', 25.0, 'Sauce rouge, viande hachée', r(['pates', 150], ['viande', 150])],
      ['pates-putanesca', 'Putanesca', 21.0, 'Thon, piment de Cayenne, olives, basilic, sauce rouge', r(['pates', 150], ['thon', 80])],
    ],
  },
  {
    id: 'cat-chicha', name: 'Chichas', family: 'chicha', station: 'chicha', options: ['og-parfum'],
    products: [
      ['chi-aluminium', 'Chicha Aluminium', 10.0, undefined, CHICHA],
      ['chi-kaloud', 'Chicha Kaloud', 12.0, undefined, CHICHA],
      ['chi-quasar', 'Chicha Quasar', 20.0, undefined, CHICHA],
      ['chi-turki', 'Chicha Turki', 12.0, undefined, CHICHA],
      ['chi-charge', 'Charge (recharge)', 8.0, 'Changement de tête / recharge', r(['charbon', 2], ['tabac', 15])],
    ],
  },
];

const CATEGORY_PHOTOS: Record<string, string> = {
  'cat-petit-dej': '/products/croissant.webp',
  'cat-cafe': '/products/espresso.webp',
  'cat-gourmand': '/products/latte-macchiato.webp',
  'cat-the': '/products/tea-mint.webp',
  'cat-milkshake': '/products/milkshake-oreo.webp',
};

const PRODUCT_PHOTOS: Record<string, string> = {
  'cafe-express': '/products/espresso.webp',
  'cafe-cappuccino': '/products/cappuccino.webp',
  'cafe-macchiato': '/products/latte-macchiato.webp',
  'cafe-creme': '/products/cappuccino.webp',
  'the-vert': '/products/tea-mint.webp',
  'ms-oreo': '/products/milkshake-oreo.webp',
  'ms-nutella': '/products/milkshake-nutella.webp',
  'jus-orange': '/products/orange-juice.webp',
  'smo-rosa': '/products/strawberry-smoothie.webp',
  'pdj-classic': '/products/croissant.webp',
};

export const CATEGORIES: Category[] = CATS.map((cat, i) =>
  nameCategory({
    id: cat.id,
    name: cat.name,
    family: cat.family,
    station: cat.station,
    order: i,
    image: CATEGORY_PHOTOS[cat.id],
  }),
);

export const PRODUCTS: Product[] = CATS.flatMap((cat) =>
  cat.products.map(([id, name, priceDT, description, recipe, extra]) =>
    nameProduct({
      id,
      name,
      description,
      categoryId: cat.id,
      price: toMillimes(priceDT),
      station: cat.station,
      available: true,
      image: PRODUCT_PHOTOS[id],
      optionGroupIds: [...(extra ?? []), ...(cat.options ?? [])].filter((v, i, a) => a.indexOf(v) === i),
      recipe: recipe ?? [],
    }),
  ),
);

/** Notes rapides proposées lors de l'ajout d'un article */
export const QUICK_NOTES = ['Sans sucre', 'Peu sucré', 'Bien cuit', 'Sans oignon', 'Sans glaçons', 'Sauce à part', 'Bien chaud', 'À emporter', 'Allergie'];
