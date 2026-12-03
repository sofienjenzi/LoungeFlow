/**
 * Règles métier (src/store/core.ts) : ce que l'application garantit à chaque encaissement.
 *   npm test
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { createAppState, migrateData, pickData, type AppState, type SyncedAction } from '../src/store/core';
import { verifyPin } from '../src/lib/pin';
import { newCtx, runInCtx, type ActionCtx } from '../src/store/ctx';
import { orderRemaining } from '../src/lib/totals';
import { cashSummary, salesDetails } from '../src/lib/reports';

type Recorded = { name: SyncedAction; args: unknown[]; ctx: ActionCtx };

let store: StoreApi<AppState>;
let recorded: Recorded[];
let clock: number;

/** Exécute une action comme l'application (heure et identifiants enregistrés pour le rejeu) */
function act<K extends SyncedAction>(name: K, userId: string, ...args: Parameters<AppState[K]>): ReturnType<AppState[K]> {
  clock += 60_000;
  const ctx: ActionCtx = { ...newCtx(userId), now: clock };
  const fn = store.getState()[name] as (...a: unknown[]) => ReturnType<AppState[K]>;
  const result = runInCtx(ctx, () => fn(...args));
  recorded.push({ name, args, ctx: structuredClone(ctx) });
  return result;
}

const S = () => store.getState();
const product = (id: string) => S().products.find((p) => p.id === id)!;
const stock = (id: string) => S().stockItems.find((s) => s.id === id)!.qty;
const order = (id: string) => S().orders.find((o) => o.id === id)!;
const due = (orderId: string) => orderRemaining(order(orderId), S().settings, S().invoices);
const cash = (amount: number) => ({ tenders: [{ method: 'especes' as const, amount }], cashGiven: amount, tip: 0 });

/** Table avec 2 cappuccinos et 1 tacos, envoyée aux postes */
function tableOrder(waiter = 'u-serveur1', tableId = 't-1') {
  const id = act('createOrder', waiter, { type: 'table', tableId });
  act('addLine', waiter, id, product('cafe-cappuccino'), [], 2, '');
  act('addLine', waiter, id, product('tacos-poulet'), [], 1, '');
  act('sendOrder', waiter, id);
  return id;
}

beforeEach(() => {
  store = createStore<AppState>()(createAppState);
  recorded = [];
  clock = new Date(2026, 10, 3, 9, 0).getTime();
  act('openCash', 'u-serveur1', 50_000);
  act('openCash', 'u-gerant', 100_000);
});

describe('commande et encaissement', () => {
  it('encaisse le total exact et décompte le stock des recettes', () => {
    const coffeeBefore = stock('st-cafe');
    const milkBefore = stock('st-lait');
    const id = tableOrder();
    assert.equal(stock('st-cafe'), coffeeBefore - 2 * 8);
    assert.equal(stock('st-lait'), milkBefore - 2 * 150);
    const amount = due(id);
    assert.equal(amount, 2 * 6_500 + 15_000);
    const r = act('pay', 'u-serveur1', id, { mode: 'all', ...cash(amount) });
    assert.ok(r.ok);
    assert.equal(order(id).status, 'payee');
    assert.equal(S().invoices.length, 1);
    assert.equal(S().invoices[0].total, amount);
  });

  it('refuse un montant qui ne correspond pas au dû', () => {
    const id = tableOrder();
    const r = act('pay', 'u-serveur1', id, { mode: 'all', ...cash(1_000) });
    assert.equal(r.ok, false);
    assert.equal(order(id).status, 'ouverte');
  });

  it('paiement individuel : la part payée sort de l’addition, le reste se paie ensuite', () => {
    const id = tableOrder();
    const total = due(id);
    const tacos = order(id).lines.find((l) => l.productId === 'tacos-poulet')!;
    const part = act('pay', 'u-serveur1', id, { mode: 'items', items: { [tacos.id]: 1 }, ...cash(15_000) });
    assert.ok(part.ok);
    assert.equal(order(id).status, 'ouverte');
    assert.equal(due(id), total - 15_000);
    act('pay', 'u-serveur1', id, { mode: 'all', ...cash(due(id)) });
    assert.equal(order(id).status, 'payee');
    assert.equal(S().invoices.reduce((a, i) => a + i.total, 0), total);
  });

  it('remises par article et par table : le détail des ventes totalise l’encaissé', () => {
    const id = tableOrder();
    const coffee = order(id).lines.find((l) => l.productId === 'cafe-cappuccino')!;
    act('setLineDiscount', 'u-gerant', id, coffee.id, { kind: 'percent', value: 10, reason: 'test', approvedBy: 'u-gerant' }, 'u-gerant');
    act('setDiscount', 'u-gerant', id, { kind: 'amount', value: 2_000, reason: 'test', approvedBy: 'u-gerant' });
    const amount = due(id);
    assert.equal(amount, 2 * 6_500 - 1_300 + 15_000 - 2_000);
    act('pay', 'u-serveur1', id, { mode: 'all', ...cash(amount) });
    const details = salesDetails(S().invoices, S());
    for (const key of ['categories', 'products', 'waiters', 'stations'] as const) {
      const sum = details[key].reduce((a, r) => a + r.amount, 0);
      assert.ok(Math.abs(sum - amount) <= 2, `${key} : ${sum} au lieu de ${amount}`);
    }
  });

  it('annulation avant préparation : l’article sort de l’addition et le stock revient', () => {
    const coffeeBefore = stock('st-cafe');
    const id = tableOrder();
    const coffee = order(id).lines.find((l) => l.productId === 'cafe-cappuccino')!;
    act('cancelLine', 'u-serveur1', id, coffee.id, 1, 'Erreur de saisie', 'u-gerant');
    assert.equal(stock('st-cafe'), coffeeBefore - 8);
    assert.equal(due(id), 6_500 + 15_000);
  });

  it('remboursement : la facture est annulée et les espèces attendues diminuent', () => {
    const id = tableOrder();
    const amount = due(id);
    const inv = act('pay', 'u-serveur1', id, { mode: 'all', ...cash(amount) });
    assert.ok(inv.ok);
    const session = S().cashSessions.find((c) => c.ownerId === 'u-serveur1' && !c.closedAt)!;
    const before = cashSummary(session, S().invoices).expectedCash;
    act('cancelInvoice', 'u-serveur1', inv.value.id, 'Client mécontent', 'u-gerant');
    const after = cashSummary(S().cashSessions.find((c) => c.id === session.id)!, S().invoices).expectedCash;
    assert.equal(S().invoices[0].status, 'annulee');
    assert.equal(after, before - amount);
  });
});

describe('caisses et clôtures', () => {
  it('clôture de journée refusée tant qu’une caisse n’est pas clôturée et validée', () => {
    const id = tableOrder();
    act('pay', 'u-serveur1', id, { mode: 'all', ...cash(due(id)) });
    assert.equal(act('closeDay', 'u-gerant', '').ok, false);
    for (const owner of ['u-serveur1', 'u-gerant']) {
      const session = S().cashSessions.find((c) => c.ownerId === owner && !c.closedAt)!;
      const expected = cashSummary(session, S().invoices).expectedCash;
      assert.ok(act('closeCash', owner, session.id, expected, expected, '').ok);
    }
    assert.equal(act('closeDay', 'u-gerant', '').ok, false, 'caisses pas encore validées');
    for (const c of S().cashSessions) act('validateCash', 'u-gerant', c.id, c.countedCash ?? 0, '');
    const z = act('closeDay', 'u-gerant', '');
    assert.ok(z.ok);
    assert.equal(z.value.number, 1);
    assert.equal(z.value.sessionIds.length, 2);
  });

  it('clôture de caisse refusée tant que les tables du titulaire sont ouvertes ; dernière caisse : toutes les tables', () => {
    const session = (owner: string) => S().cashSessions.find((c) => c.ownerId === owner && !c.closedAt)!;
    const close = (owner: string) => {
      const c = session(owner);
      const expected = cashSummary(c, S().invoices).expectedCash;
      return act('closeCash', owner, c.id, expected, expected, '');
    };
    const id = tableOrder('u-serveur1');
    // Articles notés mais pas envoyés : la table est occupée, elle retient aussi la clôture
    const draft = act('createOrder', 'u-serveur1', { type: 'table', tableId: 't-3' });
    act('addLine', 'u-serveur1', draft, product('cafe-cappuccino'), [], 1, '');
    assert.equal(close('u-serveur1').ok, false);
    act('updateDraftLine', 'u-serveur1', draft, order(draft).lines[0].id, { qty: 0 });
    assert.equal(close('u-serveur1').ok, false, 'la table envoyée reste à encaisser');
    // Confiée au gérant : la caisse du serveur peut se clôturer, la commande vide est libérée
    act('updateOrderInfo', 'u-gerant', id, { waiterId: 'u-gerant' });
    assert.ok(close('u-serveur1').ok);
    assert.equal(order(draft).status, 'annulee');
    // Dernière caisse ouverte : plus personne ne pourrait encaisser, toutes les tables doivent être réglées
    const other = tableOrder('u-serveur2', 't-4');
    assert.equal(close('u-gerant').ok, false);
    act('pay', 'u-gerant', id, { mode: 'all', ...cash(due(id)) });
    assert.equal(close('u-gerant').ok, false, 'la table du serveur 2 est encore ouverte');
    act('pay', 'u-gerant', other, { mode: 'all', ...cash(due(other)) });
    assert.ok(close('u-gerant').ok);
  });

  it('clôture de journée refusée tant qu’une table est ouverte ; les tables vides sont libérées', () => {
    for (const owner of ['u-serveur1', 'u-gerant']) {
      const c = S().cashSessions.find((x) => x.ownerId === owner && !x.closedAt)!;
      assert.ok(act('closeCash', owner, c.id, c.openingFloat, c.openingFloat, '').ok);
      act('validateCash', 'u-gerant', c.id, c.openingFloat, '');
    }
    const late = tableOrder('u-serveur1', 't-5');
    const empty = act('createOrder', 'u-serveur1', { type: 'table', tableId: 't-6' });
    const refused = act('closeDay', 'u-gerant', '');
    assert.equal(refused.ok, false);
    act('cancelOrder', 'u-gerant', late, 'Client parti', 'u-gerant');
    assert.ok(act('closeDay', 'u-gerant', '').ok);
    assert.equal(order(empty).status, 'annulee');
  });

  it('rapport X : espèces attendues = fond + ventes en espèces', () => {
    const id = tableOrder();
    const amount = due(id);
    act('pay', 'u-serveur1', id, { mode: 'all', ...cash(amount) });
    const session = S().cashSessions.find((c) => c.ownerId === 'u-serveur1')!;
    assert.equal(cashSummary(session, S().invoices).expectedCash, 50_000 + amount);
  });
});

describe('codes PIN', () => {
  it('ne sont jamais stockés en clair et se vérifient sur l’appareil', () => {
    assert.ok(S().users.every((u) => u.pin === undefined && /^pbkdf2-sha256\$/.test(u.pinHash)));
    assert.equal(S().verifyManagerPin('1111')?.id, 'u-gerant');
    assert.equal(S().verifyManagerPin('2222'), null, 'un serveur n’est pas responsable');
    assert.equal(S().verifyManagerPin('9999'), null);
  });

  it('migration : les anciens PIN en clair deviennent la même empreinte sur tous les appareils', () => {
    const legacy = { counters: { invoiceSeq: 0, zSeq: 0, orderSeqByDay: {}, schema: 3 }, users: [{ ...S().users[0], pinHash: undefined, pin: '4321' }] };
    const a = migrateData(structuredClone(legacy) as never) as { users: { pin?: string; pinHash: string }[] };
    const b = migrateData(structuredClone(legacy) as never) as { users: { pin?: string; pinHash: string }[] };
    assert.equal(a.users[0].pin, undefined);
    assert.equal(a.users[0].pinHash, b.users[0].pinHash);
    assert.ok(verifyPin({ id: S().users[0].id, pinHash: a.users[0].pinHash }, '4321'));
  });

  it('la connexion ne transmet pas le PIN (les anciennes actions avec PIN restent vérifiées)', () => {
    act('login', 'u-serveur1', 'u-serveur1');
    assert.equal(S().currentUserId, 'u-serveur1');
    assert.equal(recorded.at(-1)!.args.length, 1, 'seul l’identifiant circule');
    assert.equal(act('login', 'u-serveur1', 'u-serveur1', '0000'), false, 'ancienne action avec un mauvais PIN');
  });
});

describe('synchronisation', () => {
  it('rejouer les mêmes actions donne exactement le même état (base de la synchro multi-appareils)', () => {
    const id = tableOrder();
    const coffee = order(id).lines.find((l) => l.productId === 'cafe-cappuccino')!;
    act('setLinesStatus', 'u-barman', id, [coffee.id], 'servie');
    act('pay', 'u-serveur1', id, { mode: 'all', ...cash(due(id)) });
    const original = JSON.stringify(pickData(S()));
    // Un autre appareil part du même état initial et rejoue les actions reçues du serveur
    const fresh = createStore<AppState>()(createAppState);
    for (const a of recorded) {
      const fn = fresh.getState()[a.name] as (...x: unknown[]) => unknown;
      runInCtx(structuredClone(a.ctx), () => fn(...a.args));
    }
    const strip = (json: string) => JSON.parse(json, (k, v) => (k === 'createdAt' ? 0 : v));
    assert.deepEqual(strip(JSON.stringify(pickData(fresh.getState()))), strip(original));
  });
});
