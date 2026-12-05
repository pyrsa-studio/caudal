// Gastos y gastos compartidos: reparto, saldos de cuentas, «te deben» y «debo».
// Datos ficticios.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitShares, parseAmount, parsePaymentQuery, accountDeltas, receivables, payables, monthSpend, accountForCard, paymentRef, findDuplicatePayment } from '../js/movements.js';
import { buildPortfolio } from '../js/valuation.js';
import { createServer, MemoryStorage } from './pgBackend.mjs';
import { createStore } from '../js/store.js';
import { SyncEngine } from '../js/sync/syncEngine.js';

const T0 = Date.parse('2026-12-01T10:00:00Z');
const bank = { id: 'b1', kind: 'bank', name: 'Cuenta prueba', valuation: 'manual', value: 1000, currency: 'EUR', valueSetAt: T0 };
const settings = { baseCurrency: 'EUR' };
const portfolio = (movements, assets = [bank]) => buildPortfolio({ settings, assets, debts: [], subscriptions: [], history: [], movements }, { quoteFor: () => null, fx: null, today: new Date('2026-12-05T12:00:00Z') });

test('reparto: a partes iguales, con tu parte exacta y con nombres (céntimos incluidos)', () => {
  const a = splitShares(100, { people: 5 });
  assert.equal(a.myShare, 20);
  assert.deepEqual(a.shares.map((s) => s.amount), [80]);
  const b = splitShares(100, { people: 5, names: ['Ana', 'Luis', 'Eva', 'Leo'] });
  assert.deepEqual(b.shares.map((s) => [s.name, s.amount]), [['Ana', 20], ['Luis', 20], ['Eva', 20], ['Leo', 20]]);
  const c = splitShares('10', { people: 3, names: ['Ana', 'Luis'] });
  assert.equal(c.myShare, 3.33);
  assert.equal(c.shares.reduce((s, x) => s + x.amount, 0) + c.myShare, 10, 'no se pierde ni un céntimo');
  const d = splitShares(100, { mine: '35,50' });
  assert.equal(d.myShare, 35.5);
  assert.equal(d.shares[0].amount, 64.5);
  assert.throws(() => splitShares(100, { mine: 120 }), /mayor que el total/);
  assert.throws(() => splitShares(100, { people: 1 }), /cuántas personas/);
  assert.deepEqual(splitShares(50, { mine: 50 }).shares, [], 'todo es tuyo: nadie te debe nada');
});

test('importes de Apple Pay en distintos formatos', () => {
  assert.deepEqual(parseAmount('12,40 €'), { amount: 12.4, currency: 'EUR' });
  assert.deepEqual(parseAmount('€12.40'), { amount: 12.4, currency: 'EUR' });
  assert.deepEqual(parseAmount('1.234,56 EUR'), { amount: 1234.56, currency: 'EUR' });
  assert.deepEqual(parseAmount('$1,234.56'), { amount: 1234.56, currency: 'USD' });
  assert.deepEqual(parseAmount('1.234'), { amount: 1234, currency: null });
  assert.deepEqual(parseAmount('-7,5'), { amount: 7.5, currency: null });
  const p = parsePaymentQuery('importe=12%2C40%20%E2%82%AC&comercio=Caf%C3%A9%20Prueba&tarjeta=Tarjeta%20prueba');
  assert.deepEqual(p, { amount: 12.4, currency: 'EUR', merchant: 'Café Prueba', card: 'Tarjeta prueba' });
  assert.equal(accountForCard([bank, { id: 'c2', kind: 'bank', name: 'Tarjeta prueba', valuation: 'manual', value: 0, currency: 'EUR' }], 'tarjeta prueba', 'b1'), 'c2');
  assert.equal(accountForCard([bank], 'otra', 'b1'), 'b1');
  assert.equal(accountForCard([bank], '', 'no-existe'), null);
  const prev = [{ id: 'x', source: 'applepay', ref: paymentRef(p), at: T0 }];
  assert.equal(findDuplicatePayment(prev, p, T0 + 30_000)?.id, 'x', 'la misma dirección abierta dos veces es el mismo pago');
  assert.equal(findDuplicatePayment(prev, p, T0 + 5 * 60_000), null, 'un pago igual más tarde es otro pago');
  assert.equal(findDuplicatePayment(prev, { ...p, amount: 3 }, T0 + 1000), null);
});

test('tu ejemplo: pagas 100 €, 20 son tuyos y te deben 80 € por Bizum', () => {
  const { myShare, shares } = splitShares(100, { people: 5, names: ['Ana', 'Luis', 'Eva', 'Leo'] });
  const m = { id: 'm1', type: 'expense', date: '2026-12-05', at: T0 + 1000, merchant: 'Cena prueba', amount: 100, currency: 'EUR', accountId: 'b1', myShare, shares };

  let p = portfolio([m]);
  assert.equal(p.valued[0].value, 900, 'el banco baja 100');
  assert.equal(p.receivables.total, 80);
  assert.equal(p.totals.net, 980, 'tu patrimonio baja solo tu parte');
  assert.equal(p.spend.total, 20, 'tu gasto del mes es 20, no 100');
  assert.equal(p.distribution.find((g) => g.kind === 'receivable').value, 80);

  // Llegan dos Bizum
  m.shares[0].settledAt = T0 + 5000;
  m.shares[1].settledAt = T0 + 6000;
  p = portfolio([m]);
  assert.equal(p.valued[0].value, 940);
  assert.equal(p.receivables.total, 40);
  assert.deepEqual(p.receivables.people.map((x) => x.name), ['Eva', 'Leo']);
  assert.equal(p.totals.net, 980, 'cobrar no cambia el patrimonio');
});

test('lo pagó otra persona: le debes tu parte hasta que se la devuelves', () => {
  const m = { id: 'm2', type: 'owe', date: '2026-12-04', at: T0 + 1000, merchant: 'Entradas prueba', person: 'Luis', amount: 20, currency: 'EUR', settleAccountId: 'b1', settledAt: null };
  let p = portfolio([m]);
  assert.equal(p.payables.total, 20);
  assert.equal(p.valued[0].value, 1000, 'aún no ha salido dinero');
  assert.equal(p.totals.net, 980);
  assert.equal(p.spend.total, 20);
  m.settledAt = T0 + 9000;
  p = portfolio([m]);
  assert.equal(p.payables.total, 0);
  assert.equal(p.valued[0].value, 980);
  assert.equal(p.totals.net, 980);
});

test('fijar el saldo real del banco absorbe los movimientos anteriores (no se cuentan dos veces)', () => {
  const m = { id: 'm3', type: 'expense', date: '2026-12-05', at: T0 + 1000, amount: 30, currency: 'EUR', accountId: 'b1', myShare: 30, shares: [] };
  assert.equal(accountDeltas([m], [bank]).get('b1'), -30);
  const updated = { ...bank, value: 970, valueSetAt: T0 + 2000 };
  assert.equal(accountDeltas([m], [updated]).get('b1'), undefined);
  assert.equal(portfolio([m], [updated]).valued[0].value, 970);
  // Un gasto sin cuenta no toca ningún saldo
  assert.equal(accountDeltas([{ ...m, accountId: null }], [bank]).size, 0);
});

test('el gasto del mes solo cuenta este mes y agrupa por comercio', () => {
  const ms = [
    { type: 'expense', date: '2026-12-01', amount: 10, myShare: 10, shares: [], merchant: 'Café' },
    { type: 'expense', date: '2026-12-03', amount: 100, myShare: 20, shares: [], merchant: 'Cena' },
    { type: 'expense', date: '2026-12-04', amount: 5, myShare: 5, shares: [], merchant: 'Café' },
    { type: 'expense', date: '2026-11-30', amount: 999, myShare: 999, shares: [], merchant: 'Otro mes' },
  ];
  const s = monthSpend(ms, null, 'EUR', new Date('2026-12-05T12:00:00Z'));
  assert.equal(s.total, 35);
  assert.deepEqual(s.byMerchant[0], { name: 'Cena', total: 20 });
  assert.deepEqual(s.byMerchant[1], { name: 'Café', total: 15 });
  assert.equal(receivables([], null).total, 0);
  assert.equal(payables([], null).total, 0);
});

test('los movimientos se sincronizan entre dispositivos (y el servidor los acepta)', async () => {
  const server = await createServer();
  const uid = await server.createUser('mov@example.test');
  const dev = () => {
    const store = createStore(new MemoryStorage());
    store.load(null); store.switchSpace(uid);
    const engine = new SyncEngine({ backend: server.backendFor(uid), store, isOnline: () => true });
    engine.active = true; engine.space = uid;
    return { store, sync: () => engine.syncNow(), engine };
  };
  const A = dev(), B = dev();
  const { myShare, shares } = splitShares(100, { people: 5 });
  A.store.upsert('movements', { id: 'mv1', type: 'expense', date: '2026-12-05', at: Date.now(), merchant: 'Cena prueba', amount: 100, currency: 'EUR', accountId: null, myShare, shares });
  await A.sync();
  assert.equal(A.engine.state, 'synced');
  await B.sync();
  assert.equal(B.store.get().movements.length, 1);
  assert.equal(B.store.get().movements[0].shares[0].amount, 80);
  // B marca la parte como cobrada y A lo recibe
  const m = structuredClone(B.store.find('movements', 'mv1'));
  m.shares[0].settledAt = Date.now();
  await new Promise((r) => setTimeout(r, 5));
  B.store.upsert('movements', m);
  await B.sync(); await A.sync();
  assert.ok(A.store.find('movements', 'mv1').shares[0].settledAt);
  await server.db.close();
});

test('los importes con punto de miles se leen como en España', async () => {
  const { toNumber } = await import('../js/valuation.js');
  assert.equal(toNumber('5.000'), 5000);
  assert.equal(toNumber('12.500'), 12500);
  assert.equal(toNumber('1.234.567'), 1234567);
  assert.equal(toNumber('1.234,56'), 1234.56);
  assert.equal(toNumber('0.085'), 0.085, 'cantidades pequeñas con punto decimal siguen funcionando');
  assert.equal(toNumber('12.5'), 12.5);
  assert.equal(toNumber('3,20'), 3.2);
});
