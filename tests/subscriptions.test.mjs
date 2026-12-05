// Cobros automáticos de suscripciones desde una cuenta. Datos ficticios.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueCharges, accountDeltas, flowReport, pendingCharges } from '../js/movements.js';

const at = (s) => new Date(`${s}T10:00:00`).getTime();
const bank = { id: 'b1', kind: 'bank', name: 'Cuenta ejemplo', valuation: 'manual', value: 1000, currency: 'EUR', valueSetAt: at('2026-01-01') };
const sub = { id: 's1', name: 'Servicio ejemplo', amount: 12.99, currency: 'EUR', frequency: 'monthly', nextDate: '2026-03-10', active: true, accountId: 'b1', autoFromAt: at('2026-03-01') };

test('al llegar cada fecha de cobro se genera el gasto en la cuenta elegida', () => {
  const due = dueCharges([sub], [], new Date('2026-05-10T09:00:00'));
  assert.deepEqual(due.map((d) => d.chargeDate), ['2026-03-10', '2026-04-10', '2026-05-10']);
  const m = due[0].movement;
  assert.equal(m.id, 'auto-s1-2026-03-10');
  assert.equal(m.type, 'expense');
  assert.equal(m.accountId, 'b1');
  assert.equal(m.category, 'Suscripciones');
  const movements = due.map((d) => d.movement);
  assert.equal(accountDeltas(movements, [bank]).get('b1'), -38.97);
  const flow = flowReport(movements, null, 'EUR', { month: '2026-05', span: 1 });
  assert.equal(flow.expense, 12.99);
  // Ya registrados: no aparecen como pendientes ni se vuelven a generar
  assert.equal(dueCharges([sub], movements, new Date('2026-05-10T09:00:00')).length, 0);
  assert.equal(pendingCharges([sub], movements, new Date('2026-05-10T09:00:00'), { back: 70, ahead: 0 }).length, 0);
});

test('no cobra antes de elegir la cuenta, ni en el futuro, ni lo borrado', () => {
  const late = { ...sub, autoFromAt: at('2026-04-20') };
  assert.deepEqual(dueCharges([late], [], new Date('2026-05-09T09:00:00')).map((d) => d.chargeDate), []);
  assert.deepEqual(dueCharges([late], [], new Date('2026-05-10T09:00:00')).map((d) => d.chargeDate), ['2026-05-10']);
  // chargedThrough: el usuario borró el de abril; no vuelve
  assert.deepEqual(dueCharges([{ ...sub, chargedThrough: '2026-04-10' }], [], new Date('2026-05-10T09:00:00')).map((d) => d.chargeDate), ['2026-05-10']);
  // Sin cuenta, en pausa o sin importe: nada
  assert.equal(dueCharges([{ ...sub, accountId: '' }], [], new Date('2026-05-10')).length, 0);
  assert.equal(dueCharges([{ ...sub, active: false }], [], new Date('2026-05-10')).length, 0);
});

test('un pago registrado a mano no se cobra dos veces', () => {
  const manual = { id: 'x', type: 'expense', subscriptionId: 's1', chargeDate: '2026-04-10', amount: 12.99, date: '2026-04-10', accountId: 'b1', at: at('2026-04-10') };
  const due = dueCharges([sub], [manual], new Date('2026-04-30T09:00:00'));
  assert.deepEqual(due.map((d) => d.chargeDate), ['2026-03-10']);
});

test('si el saldo del banco se fijó después del cobro, no se descuenta dos veces', () => {
  const due = dueCharges([sub], [], new Date('2026-03-10T09:00:00')).map((d) => d.movement);
  const fresh = { ...bank, valueSetAt: at('2026-03-11') };
  assert.equal(accountDeltas(due, [fresh]).get('b1') || 0, 0);
});
