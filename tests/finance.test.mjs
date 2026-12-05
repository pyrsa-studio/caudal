// Rendimiento de inversiones, ingresos y flujo mensual. Datos ficticios (de ejemplo).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolio } from '../js/valuation.js';
import { positionOf } from '../js/investments.js';
import { accountDeltas, flowReport, lastMonths, monthSpend, pendingCharges, receivables } from '../js/movements.js';
import { createStore } from '../js/store.js';
import { MemoryStorage } from './pgBackend.mjs';

const T0 = Date.parse('2026-06-01T10:00:00Z');
const TODAY = new Date('2026-12-15T12:00:00Z');
const settings = { baseCurrency: 'EUR' };
const bank = { id: 'b1', kind: 'bank', name: 'Cuenta ejemplo', valuation: 'manual', value: 1000, currency: 'EUR', valueSetAt: T0 };
const quotes = {};
const build = ({ assets = [], movements = [], subscriptions = [] } = {}) =>
  buildPortfolio({ settings, assets, debts: [], subscriptions, history: [], movements }, { quoteFor: (a) => quotes[a.symbol] || null, fx: null, today: TODAY });

test('cifras del boceto: cartera 36.180 €, aportado 33.000 €, +3.180 € (9,6 %)', () => {
  const p = build({ assets: [
    { id: 'f', kind: 'fund', name: 'Fondo indexado global', valuation: 'manual', value: 31240, currency: 'EUR', costBasis: 29000 },
    { id: 'c', kind: 'crypto', name: 'Bitcoin', valuation: 'manual', value: 4940, currency: 'EUR', costBasis: 4000 },
  ] }).performance;
  assert.equal(p.value, 36180);
  assert.equal(p.cost, 33000);
  assert.equal(p.gain, 3180);
  assert.equal(p.pct.toFixed(3), '0.096');
  const by = Object.fromEntries(p.items.map((x) => [x.asset.name, [x.gain, +(x.pct * 100).toFixed(1)]]));
  assert.deepEqual(by['Fondo indexado global'], [2240, 7.7]);
  assert.deepEqual(by.Bitcoin, [940, 23.5]);
});

test('sin coste de compra: rentabilidad pendiente, pero el valor sigue contando', () => {
  quotes.ETH = { state: 'delayed', price: 2000, currency: 'EUR', time: T0 };
  const m = build({ assets: [
    { id: 'f', kind: 'fund', name: 'Fondo', valuation: 'manual', value: 1100, currency: 'EUR', costBasis: 1000 },
    { id: 'e', kind: 'crypto', name: 'Ethereum', valuation: 'market', provider: 'x', symbol: 'ETH', quantity: 1.5 },
    { id: 'a', kind: 'stock', name: 'Acción sin precio', valuation: 'market', provider: 'x', symbol: 'NOPE', quantity: 3, costBasis: 500 },
  ] });
  const p = m.performance;
  const st = Object.fromEntries(p.items.map((x) => [x.asset.name, x.status]));
  assert.deepEqual(st, { Fondo: 'ok', Ethereum: 'pending', 'Acción sin precio': 'unpriced' });
  assert.equal(p.items.find((x) => x.status === 'pending').gain, null, 'no se inventa una rentabilidad');
  assert.equal(p.value, 4100, 'valor de la cartera: todo lo que tiene precio');
  assert.equal(p.pendingValue, 3000);
  assert.equal(p.gain, 100, 'la ganancia solo usa posiciones con coste');
  assert.equal(p.cost, 1000);
  assert.equal(m.totals.assets, 4100, 'el valor de mercado cuenta en el patrimonio');
  assert.equal(p.unpriced.length, 1);
});

test('compras y ventas: mueven cantidad, coste y cuenta; no son gasto ni ingreso', () => {
  quotes.BTC = { state: 'delayed', price: 1500, currency: 'EUR', time: T0 };
  const btc = { id: 'x', kind: 'crypto', name: 'Bitcoin', valuation: 'market', provider: 'x', symbol: 'BTC', quantity: 1, costBasis: 1000, positionSetAt: T0 };
  const movements = [
    { id: 't0', type: 'buy', assetId: 'x', amount: 999, quantity: 5, date: '2026-05-01', at: T0 - 1000, accountId: 'b1' }, // anterior: ya incluida
    { id: 't1', type: 'buy', assetId: 'x', amount: 1200, quantity: 1, currency: 'EUR', date: '2026-12-02', at: T0 + 1000, accountId: 'b1' },
    { id: 't2', type: 'sell', assetId: 'x', amount: 1500, quantity: 1, currency: 'EUR', date: '2026-12-10', at: T0 + 2000, accountId: 'b1' },
  ];
  const pos = positionOf(btc, movements);
  assert.equal(pos.quantity, 1);
  assert.equal(pos.cost, 1100, 'coste medio: vender la mitad saca la mitad del coste');
  assert.equal(pos.realized, 400);
  assert.equal(pos.trades.length, 2);
  assert.equal(accountDeltas(movements, [bank]).get('b1'), 300, 'la cuenta paga 1.200 y cobra 1.500');
  const m = build({ assets: [bank, btc], movements });
  assert.equal(m.valued.find((v) => v.asset.id === 'x').value, 1500);
  assert.equal(m.performance.gain, 400);
  assert.equal(m.performance.realized, 400);
  assert.equal(monthSpend(movements, null, 'EUR', TODAY).total, 0, 'comprar no es gastar');
  const f = flowReport(movements, null, 'EUR', { month: '2026-12' });
  assert.deepEqual([f.income, f.expense], [0, 0], 'ni la compra es gasto ni la venta ingreso');
});

test('fondo con valor manual: una aportación suma al valor y al coste; sin coste sigue pendiente', () => {
  const fund = { id: 'f', kind: 'fund', name: 'Fondo', valuation: 'manual', value: 1000, currency: 'EUR', costBasis: 900, positionSetAt: T0 };
  const buy = { type: 'buy', assetId: 'f', amount: 300, date: '2026-12-01', at: T0 + 1 };
  assert.deepEqual([positionOf(fund, [buy]).value, positionOf(fund, [buy]).cost], [1300, 1200]);
  const noCost = { ...fund, costBasis: null };
  assert.equal(positionOf(noCost, [buy]).cost, null);
  assert.equal(positionOf(noCost, [buy]).value, 1300);
});

test('ingresos: entran en la cuenta elegida, como los gastos salen de ella', () => {
  const movements = [
    { type: 'income', merchant: 'Nómina', category: 'Nómina', amount: 2000, currency: 'EUR', date: '2026-12-01', at: T0 + 10, accountId: 'b1' },
    { type: 'income', merchant: 'Venta', amount: 50, currency: 'EUR', date: '2026-12-02', at: T0 + 20, accountId: null },
    { type: 'expense', merchant: 'Compra', amount: 30, myShare: 30, shares: [], currency: 'EUR', date: '2026-12-03', at: T0 + 30, accountId: 'b1' },
    { type: 'income', amount: 500, date: '2026-05-01', at: T0 - 10, accountId: 'b1' }, // antes de fijar el saldo: ya incluido
  ];
  assert.equal(accountDeltas(movements, [bank]).get('b1'), 1970);
  assert.equal(build({ assets: [bank], movements }).valued[0].value, 2970);
  assert.equal(receivables(movements).total, 0, 'un ingreso no es dinero que te deben');
});

test('traspasos entre cuentas propias: mueven saldos, no cuentan en el flujo', () => {
  const sav = { ...bank, id: 'b2', name: 'Ahorro', value: 0 };
  const movements = [{ type: 'transfer', amount: 400, currency: 'EUR', date: '2026-12-05', at: T0 + 5, fromAccountId: 'b1', toAccountId: 'b2' }];
  const d = accountDeltas(movements, [bank, sav]);
  assert.deepEqual([d.get('b1'), d.get('b2')], [-400, 400]);
  assert.equal(build({ assets: [bank, sav], movements }).totals.net, 1000, 'el patrimonio no cambia');
  const f = flowReport(movements, null, 'EUR', { month: '2026-12' });
  assert.deepEqual([f.income, f.expense, f.balance], [0, 0, 0]);
});

test('flujo del boceto: ingresos 3.450 €, gastos 2.180 €, balance +1.270 €', () => {
  const e = (category, amount, extra = {}) => ({ type: 'expense', category, amount, myShare: amount, shares: [], currency: 'EUR', date: '2026-12-04', ...extra });
  const movements = [
    { type: 'income', category: 'Nómina', amount: 3200, currency: 'EUR', date: '2026-12-01' },
    { type: 'income', category: 'Ventas', amount: 250, currency: 'EUR', date: '2026-12-09' },
    e('Vivienda', 1050), e('Alimentación', 470),
    // Cena de 160 € entre 4: solo cuentan tus 40 €; lo que te devuelvan no es ingreso
    e('Alimentación', 160, { myShare: 40, shares: [{ id: 's', name: 'Ana', amount: 120, settledAt: Date.now() }] }),
    { type: 'owe', category: 'Transporte', amount: 20, currency: 'EUR', date: '2026-12-06', person: 'Luis' },
    e('Transporte', 200), e('Suscripciones y otros', 400),
    { type: 'transfer', amount: 999, date: '2026-12-07', fromAccountId: 'a', toAccountId: 'b' },
    { type: 'buy', assetId: 'x', amount: 500, date: '2026-12-08' },
    { type: 'income', amount: 3000, date: '2026-11-28' }, e('Vivienda', 1050, { date: '2026-11-03' }),
    e('Otros', 99, { date: '2026-05-31' }), // fuera de los últimos 6 meses
  ];
  const f = flowReport(movements, null, 'EUR', { month: '2026-12', span: 1 });
  assert.deepEqual([f.income, f.expense, f.balance], [3450, 2180, 1270]);
  assert.deepEqual(f.categories.map((c) => [c.name, c.total]), [['Vivienda', 1050], ['Alimentación', 510], ['Suscripciones y otros', 400], ['Transporte', 220]]);
  assert.deepEqual(f.series.map((s) => s.month), ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  const six = flowReport(movements, null, 'EUR', { month: '2026-12', span: 6 });
  assert.deepEqual([six.income, six.expense, six.balance], [6450, 3230, 3220]);
  assert.deepEqual(lastMonths('2027-02', 4), ['2026-11', '2026-12', '2027-01', '2027-02']);
});

test('suscripciones: no son gasto hasta registrar el pago, y no se duplican', () => {
  const subs = [{ id: 's1', name: 'Música', amount: 10, frequency: 'monthly', nextDate: '2026-12-20', active: true }];
  const pend = pendingCharges(subs, [], TODAY);
  assert.deepEqual(pend.map((p) => p.chargeDate), ['2026-12-20'], 'próximos 31 días');
  assert.deepEqual(pendingCharges(subs, [], TODAY, { ahead: 40 }).map((p) => p.chargeDate), ['2026-12-20', '2027-01-20']);
  assert.equal(flowReport([], null, 'EUR', { month: '2026-12' }).expense, 0);
  const paid = { type: 'expense', subscriptionId: 's1', chargeDate: '2026-12-20', category: 'Suscripciones', amount: 10, myShare: 10, shares: [], date: '2026-12-20' };
  assert.deepEqual(pendingCharges(subs, [paid], TODAY, { ahead: 40 }).map((p) => p.chargeDate), ['2027-01-20']);
  assert.equal(flowReport([paid], null, 'EUR', { month: '2026-12' }).expense, 10);
});

test('la copia JSON incluye ingresos, compras y costes; sin claves de proveedores', () => {
  const store = createStore(new MemoryStorage());
  store.load(null);
  store.upsert('assets', { id: 'f', kind: 'fund', name: 'Fondo', valuation: 'manual', value: 10, currency: 'EUR', costBasis: 8 });
  store.upsert('movements', { type: 'income', merchant: 'Nómina', amount: 1, date: '2026-12-01' });
  store.upsert('movements', { type: 'buy', assetId: 'f', amount: 2, date: '2026-12-01' });
  store.updateSettings({ providers: { finnhub: { enabled: true, apiKey: 'CLAVE-SECRETA' } } });
  const json = store.exportData();
  const data = JSON.parse(json);
  assert.equal(data.assets.find((a) => a.id === 'f').costBasis, 8);
  assert.deepEqual(data.movements.filter((m) => !m.demo).map((m) => m.type).sort(), ['buy', 'income']);
  assert.doesNotMatch(json, /CLAVE-SECRETA/);
  const other = createStore(new MemoryStorage()); other.load(null);
  other.importData(json);
  assert.deepEqual(other.get().movements.filter((m) => !m.demo).map((m) => m.type).sort(), ['buy', 'income']);
});
