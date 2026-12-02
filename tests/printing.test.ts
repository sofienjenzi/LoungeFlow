/**
 * Bons imprimés par le serveur : encodage des accents (PC850), mise en page ESC/POS et HTML.
 *   npm test
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { encodeText, renderEscPos, renderHtml, wrap } from '../server/ticket-doc';
import { prepTicket } from '../server/printing';
import type { Order, OrderLine } from '../src/types';

describe('bons ESC/POS', () => {
  it('encode les accents français en PC850 et simplifie le reste', () => {
    assert.deepEqual(encodeText('é', 'pc850'), [0x82]);
    assert.deepEqual(encodeText('à ç', 'pc850'), [0x85, 0x20, 0x87]);
    assert.equal(Buffer.from(encodeText('Café crème', 'ascii')).toString('latin1'), 'Cafe creme');
    assert.equal(Buffer.from(encodeText('Thé – 2 €', 'pc850')).toString('latin1'), 'Th\x82 - 2 EUR');
    assert.equal(Buffer.from(encodeText('شاي', 'pc850')).toString('latin1'), '???');
  });

  it('coupe les lignes trop longues sur les espaces', () => {
    assert.deepEqual(wrap('Jus d’orange pressé maison', 12), ['Jus d’orange', 'pressé', 'maison']);
    assert.deepEqual(wrap('', 10), ['']);
    assert.deepEqual(wrap('ABCDEFGHIJKL', 5), ['ABCDE', 'FGHIJ', 'KL']);
  });

  it('produit un bon complet : réinitialisation, table PC850, aligné, coupe', () => {
    const buf = renderEscPos([{ kind: 'text', text: 'BAR', size: 'xl', align: 'center', invert: true }, { kind: 'row', left: 'Cmd #12', right: '14:05' }, { kind: 'sep' }], 80);
    const text = buf.toString('latin1');
    assert.ok(text.startsWith('\x1b@\x1bt\x02'));
    assert.ok(text.includes(`Cmd #12${' '.repeat(48 - 7 - 5)}14:05\n`), 'colonne de droite alignée (80 mm = 48 caractères)');
    assert.ok(text.includes(`${'-'.repeat(48)}\n`));
    assert.ok(text.endsWith('\x1dVB\x00'));
    assert.ok(renderEscPos([{ kind: 'sep' }], 58).toString('latin1').includes(`${'-'.repeat(32)}\n`), '58 mm = 32 caractères');
  });

  it('bon de préparation : poste, table, quantités, options et remarques', () => {
    const line = (p: Partial<OrderLine>): OrderLine =>
      ({ id: 'l', productId: 'p', name: 'Express', categoryId: 'c', station: 'bar', qty: 1, unitPrice: 0, basePrice: 0, options: [], note: '', status: 'en_attente', offered: false, paidQty: 0, sentAt: Date.UTC(2026, 0, 1, 9, 30), batch: 2, ...p }) as OrderLine;
    const order = { id: 'o', number: 7, type: 'sur_place', tableId: 't1', waiterId: 'u1', lines: [] } as unknown as Order;
    const doc = prepTicket(
      { tables: [{ id: 't1', label: 'T4' }] as never, users: [{ id: 'u1', name: 'Sami' }] as never },
      order,
      'bar',
      [line({ qty: 2, options: [{ groupId: 'g', choiceId: 'x', choiceName: 'Lait d’avoine', price: 0 }] as never, note: 'bien chaud' })],
      true,
    );
    const html = renderHtml(doc, 80);
    for (const part of ['BAR', 'RÉIMPRESSION', 'Table T4', 'Cmd #7 – envoi 2', 'Serveur : Sami', '2 x Express', 'Lait d&#39;avoine'.replace('&#39;', '’'), '» bien chaud']) {
      assert.ok(html.includes(part), `« ${part} » attendu`);
    }
    assert.ok(!html.includes('<script'), 'texte échappé');
  });
});
