// Movimientos: gastos (también compartidos) y lo que te deben o debes.
// Lógica pura, sin DOM ni almacenamiento.
//
// Un movimiento:
//   type 'expense' → lo pagué yo. Sale `amount` de la cuenta `accountId` (si hay).
//                    `myShare` es mi parte; el resto se reparte en `shares`
//                    ({ id, name, amount, settledAt }) y es dinero que me deben.
//                    Al cobrar una parte (settledAt), vuelve a la misma cuenta.
//   type 'owe'     → lo pagó otra persona (`person`) y le debo `amount`.
//                    Al pagarlo (settledAt) sale de la cuenta `settleAccountId`.
//   type 'income'  → ingreso (`category`). Entra en la cuenta `accountId` (si hay).
//   type 'transfer'→ traspaso entre cuentas propias: sale de `fromAccountId` y entra
//                    en `toAccountId`. No es ingreso ni gasto.
//   type 'buy' / 'sell' → compra o venta de una inversión (ver investments.js).
//                    El dinero sale o entra en `accountId`. No es gasto ni ingreso.
//
// Gasto real (consumo) = tu parte de 'expense' + lo que debes en 'owe'.
//
// Los saldos de las cuentas no se modifican: se calculan. Cada cuenta guarda el
// momento en que fijaste su saldo a mano (`valueSetAt`); solo cuentan los
// movimientos posteriores. Así, si escribes el saldo real del banco, ese saldo
// ya incluye lo anterior y no se cuenta dos veces.

import { convert, toNumber } from './valuation.js';
import { isoDate, addMonths, addDays, parseDate } from './dates.js';
import { nextChargeDate, FREQUENCIES } from './valuation.js';

export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const newId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

/** Cuentas en las que pueden cargarse pagos: efectivo y cuentas bancarias con valor manual. */
export const isPaymentAccount = (a) => a && (a.kind === 'bank' || a.kind === 'cash') && a.valuation !== 'market';

/**
 * Reparte un gasto compartido.
 *   { people: 5 }            → a partes iguales entre 5 (tú incluido)
 *   { mine: 20 }             → tu parte exacta; el resto lo ponen los demás
 *   names: ['Ana', 'Luis']   → opcional: a quién reclamar (lo de los demás, a partes iguales)
 * Devuelve { myShare, shares }. Los céntimos sobrantes van a las primeras partes.
 */
export function splitShares(total, { people, mine, names = [] } = {}) {
  const cents = Math.round(toNumber(total) * 100);
  if (!(cents > 0)) throw new Error('El importe debe ser mayor que cero.');
  let myCents;
  if (mine != null && mine !== '') {
    myCents = Math.round(toNumber(mine) * 100);
    if (myCents < 0 || myCents > cents) throw new Error('Tu parte no puede ser mayor que el total.');
  } else {
    const n = Math.floor(toNumber(people));
    if (!(n >= 2)) throw new Error('Indica cuántas personas sois en total (tú incluido).');
    myCents = Math.floor(cents / n);
  }
  const othersCents = cents - myCents;
  const list = names.map((s) => String(s).trim()).filter(Boolean);
  let shares = [];
  if (othersCents > 0) {
    const parts = list.length || 1;
    const each = Math.floor(othersCents / parts);
    let rest = othersCents - each * parts;
    for (let i = 0; i < parts; i++) {
      const c = each + (rest-- > 0 ? 1 : 0);
      shares.push({ id: newId(), name: list[i] || '', amount: c / 100, settledAt: null });
    }
  }
  shares = shares.filter((s) => s.amount > 0);
  return { myShare: myCents / 100, shares };
}

/** Lee importes como «12,40 €», «€12.40», «1.234,56 EUR», «12.40». */
export function parseAmount(text) {
  const raw = String(text ?? '').trim();
  let currency = null;
  if (/€|EUR/i.test(raw)) currency = 'EUR';
  else if (/US\$|USD|\$/i.test(raw)) currency = 'USD';
  else if (/£|GBP/i.test(raw)) currency = 'GBP';
  else if (/CHF/i.test(raw)) currency = 'CHF';
  let s = raw.replace(/[^\d.,-]/g, '');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // El último separador es el decimal
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    s = s.split(',').length > 2 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (lastDot >= 0 && (s.split('.').length > 2 || s.length - lastDot - 1 === 3)) {
    s = s.replace(/\./g, ''); // «1.234» → miles
  }
  const amount = Math.abs(Number(s));
  return { amount: Number.isFinite(amount) ? round2(amount) : 0, currency };
}

/** Datos que envía el atajo de Apple Pay en la dirección #/pago?importe=…&comercio=…&tarjeta=… */
export function parsePaymentQuery(query) {
  const q = query instanceof URLSearchParams ? query : new URLSearchParams(query);
  const get = (...keys) => { for (const k of keys) { const v = q.get(k); if (v != null && v.trim() !== '') return v.trim(); } return ''; };
  const { amount, currency } = parseAmount(get('importe', 'amount'));
  const merchant = get('comercio', 'merchant').slice(0, 120);
  const card = get('tarjeta', 'card').slice(0, 80);
  return { amount, currency, merchant, card };
}

/** Elige la cuenta de un pago: la que se llame como la tarjeta, o la cuenta por defecto. */
export function accountForCard(assets, card, defaultId) {
  const accounts = assets.filter(isPaymentAccount);
  const c = String(card || '').toLowerCase().trim();
  if (c) {
    const hit = accounts.find((a) => a.name && (a.name.toLowerCase().includes(c) || c.includes(a.name.toLowerCase())));
    if (hit) return hit.id;
  }
  return accounts.some((a) => a.id === defaultId) ? defaultId : null;
}

/** Huella de un pago del atajo (importe, comercio y tarjeta). */
export function paymentRef({ amount, merchant, card }) {
  return `ap:${round2(amount)}|${String(merchant || '').toLowerCase()}|${String(card || '').toLowerCase()}`;
}

/** El mismo pago abierto dos veces en menos de 2 minutos se apunta una sola vez. */
export function findDuplicatePayment(movements, payment, now = Date.now(), windowMs = 120000) {
  const ref = paymentRef(payment);
  return movements.find((m) => m.source === 'applepay' && m.ref === ref && Math.abs(now - (m.at || 0)) < windowMs) || null;
}

/**
 * Cuánto cambia el saldo de cada cuenta por los movimientos posteriores a la
 * última vez que se fijó a mano. Devuelve Map(id de cuenta → cambio, en su moneda).
 */
export function accountDeltas(movements = [], assets = [], fx = null) {
  const byId = new Map(assets.filter(isPaymentAccount).map((a) => [a.id, a]));
  const deltas = new Map();
  const add = (accountId, amount, currency, at) => {
    const a = byId.get(accountId);
    if (!a || !at || at <= (a.valueSetAt || 0)) return;
    const v = convert(toNumber(amount), currency || a.currency, a.currency, fx);
    if (v == null) return;
    deltas.set(a.id, round2((deltas.get(a.id) || 0) + v));
  };
  for (const m of movements) {
    const at = m.at || m.createdAt;
    if (m.type === 'owe') {
      if (m.settledAt) add(m.settleAccountId, -toNumber(m.amount), m.currency, m.settledAt);
    } else if (m.type === 'income' || m.type === 'sell') {
      add(m.accountId, toNumber(m.amount), m.currency, at);
    } else if (m.type === 'buy') {
      add(m.accountId, -toNumber(m.amount), m.currency, at);
    } else if (m.type === 'transfer') {
      add(m.fromAccountId, -toNumber(m.amount), m.currency, at);
      add(m.toAccountId, toNumber(m.amount), m.currency, at);
    } else {
      add(m.accountId, -toNumber(m.amount), m.currency, m.at || m.createdAt);
      for (const s of m.shares || []) if (s.settledAt) add(m.accountId, toNumber(s.amount), m.currency, s.settledAt);
    }
  }
  return deltas;
}

/** Lo que te deben: partes pendientes de gastos compartidos, agrupadas por persona. */
export function receivables(movements = [], fx = null, base = 'EUR') {
  const people = new Map();
  let total = 0;
  let count = 0;
  for (const m of movements) {
    if (m.type !== 'expense' && m.type != null) continue;
    for (const s of m.shares || []) {
      if (s.settledAt) continue;
      const v = convert(toNumber(s.amount), m.currency || base, base, fx);
      if (v == null) continue;
      const name = s.name || 'Sin nombre';
      const key = name.toLowerCase();
      if (!people.has(key)) people.set(key, { name, amount: 0, items: [] });
      const p = people.get(key);
      p.amount = round2(p.amount + v);
      p.items.push({ movement: m, share: s, value: v });
      total += v;
      count++;
    }
  }
  return { total: round2(total), count, people: [...people.values()].sort((a, b) => b.amount - a.amount) };
}

/** Lo que debes: pagos que hizo otra persona por ti y aún no le has devuelto. */
export function payables(movements = [], fx = null, base = 'EUR') {
  const items = [];
  let total = 0;
  for (const m of movements) {
    if (m.type !== 'owe' || m.settledAt) continue;
    const v = convert(toNumber(m.amount), m.currency || base, base, fx);
    if (v == null) continue;
    items.push({ movement: m, value: v });
    total += v;
  }
  return { total: round2(total), items: items.sort((a, b) => (a.movement.date < b.movement.date ? -1 : 1)) };
}

/** Tu gasto real de un mes: tu parte de cada gasto (no lo que adelantaste por otros). */
export function monthSpend(movements = [], fx = null, base = 'EUR', today = new Date()) {
  const month = isoDate(today).slice(0, 7);
  let total = 0;
  let count = 0;
  const byMerchant = new Map();
  for (const m of movements) {
    if (!isConsumption(m) || !String(m.date || '').startsWith(month)) continue;
    const mine = myCost(m);
    const v = convert(toNumber(mine), m.currency || base, base, fx);
    if (v == null) continue;
    total += v;
    count++;
    const k = (m.merchant || 'Sin concepto').trim();
    byMerchant.set(k, (byMerchant.get(k) || 0) + v);
  }
  return {
    month,
    total: round2(total),
    count,
    byMerchant: [...byMerchant.entries()].map(([name, v]) => ({ name, total: round2(v) })).sort((a, b) => b.total - a.total),
  };
}

// ---------- Ingresos y flujo mensual ----------

export const EXPENSE_CATEGORIES = ['Vivienda', 'Alimentación', 'Restaurantes', 'Transporte', 'Ocio', 'Compras', 'Salud', 'Suscripciones', 'Viajes', 'Otros'];
export const INCOME_CATEGORIES = ['Nómina', 'Trabajo por cuenta propia', 'Alquileres', 'Intereses y dividendos', 'Ventas', 'Regalos', 'Otros'];
export const CATEGORY_COLORS = ['#8FB09E', '#C9A77A', '#94A8A8', '#7F8C74', '#B88B7A', '#9C9AB8', '#A7B87F', '#C2A1B5', '#7FA2B8', '#B5AE96'];

/** Cuenta como gasto real: lo que pagaste tú (tu parte) y lo que debes a otros. */
export const isConsumption = (m) => m.type === 'expense' || m.type === 'owe' || m.type == null;
/** Tu coste en un gasto (en su moneda). */
export const myCost = (m) => (m.type === 'owe' ? toNumber(m.amount) : (m.myShare ?? toNumber(m.amount)));

const ym = (d) => isoDate(d).slice(0, 7);
/** Los n meses que terminan en `month` ('YYYY-MM'), del más antiguo al más reciente. */
export function lastMonths(month, n = 6) {
  const [y, mo] = month.split('-').map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(ym(new Date(y, mo - 1 - i, 1, 12)));
  return out;
}

/**
 * Flujo de dinero: ingresos y gastos reales por mes y gastos por categoría.
 * No cuentan: traspasos entre cuentas propias, compras y ventas de inversión,
 * ni las partes que te devuelven (no son ingreso: tu gasto ya era solo tu parte).
 * Las suscripciones solo cuentan cuando registras el pago (como gasto).
 */
export function flowReport(movements = [], fx = null, base = 'EUR', { month, span = 1, months = 6 } = {}) {
  const list = lastMonths(month, Math.max(months, span));
  const per = new Map(list.map((k) => [k, { month: k, income: 0, expense: 0, count: 0 }]));
  const inRange = new Set(list.slice(-span));
  const cats = new Map();
  let skipped = 0;
  for (const m of movements) {
    const k = String(m.date || '').slice(0, 7);
    const p = per.get(k);
    if (!p) continue;
    if (m.type === 'income') {
      const v = convert(toNumber(m.amount), m.currency || base, base, fx);
      if (v == null) { skipped++; continue; }
      p.income += v; p.count++;
    } else if (isConsumption(m)) {
      const v = convert(toNumber(myCost(m)), m.currency || base, base, fx);
      if (v == null) { skipped++; continue; }
      p.expense += v; p.count++;
      if (inRange.has(k)) {
        const c = (m.category || 'Sin categoría').trim();
        cats.set(c, (cats.get(c) || 0) + v);
      }
    }
  }
  const series = [...per.values()].slice(-months).map((p) => ({ ...p, income: round2(p.income), expense: round2(p.expense) }));
  const range = [...per.values()].filter((p) => inRange.has(p.month));
  const income = round2(range.reduce((s, p) => s + p.income, 0));
  const expense = round2(range.reduce((s, p) => s + p.expense, 0));
  return {
    month, span, series, income, expense, balance: round2(income - expense), skipped,
    categories: [...cats.entries()].map(([name, total]) => ({ name, total: round2(total) })).sort((a, b) => b.total - a.total),
  };
}

/**
 * Cobros de suscripciones de los próximos (y últimos) días que aún no has
 * registrado como pagados. Un cobro registrado es un gasto con subscriptionId
 * y chargeDate: así no se cuenta dos veces.
 */
export function pendingCharges(subs = [], movements = [], today = new Date(), { back = 31, ahead = 31 } = {}) {
  const done = new Set(movements.filter((m) => m.subscriptionId).map((m) => `${m.subscriptionId}|${m.chargeDate}`));
  const from = addDays(today, -back);
  const to = addDays(today, ahead);
  const out = [];
  for (const s of subs) {
    if (s.active === false) continue;
    let d = nextChargeDate(s, from);
    const f = FREQUENCIES[s.frequency] || FREQUENCIES.monthly;
    const anchor = parseDate(s.nextDate)?.getDate();
    let guard = 0;
    while (d && d <= to && guard++ < 60) {
      const key = `${s.id}|${isoDate(d)}`;
      if (!done.has(key)) out.push({ sub: s, date: d, chargeDate: isoDate(d), past: d < new Date(today.getFullYear(), today.getMonth(), today.getDate()) });
      d = f.months ? addMonths(d, f.months, anchor) : f.step(d);
    }
  }
  return out.sort((a, b) => a.date - b.date);
}

/**
 * Cobros automáticos de suscripciones. Una suscripción con cuenta (accountId)
 * genera, al llegar cada fecha de cobro, un gasto que sale de esa cuenta.
 * - Solo desde que elegiste la cuenta (autoFromAt) y nunca antes de hoy.
 * - chargedThrough recuerda el último cobro generado: si borras uno, no vuelve.
 * - Un cobro ya registrado a mano (mismo subscriptionId y fecha) no se repite.
 * - El id es fijo (auto-<suscripción>-<fecha>): si dos dispositivos lo generan
 *   a la vez, es el mismo elemento y no se duplica al sincronizar.
 */
export const autoChargeId = (subId, chargeDate) => `auto-${subId}-${chargeDate}`;

export function dueCharges(subs = [], movements = [], today = new Date()) {
  const done = new Set(movements.filter((m) => m.subscriptionId).map((m) => `${m.subscriptionId}|${m.chargeDate}`));
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const out = [];
  for (const s of subs) {
    if (s.active === false || !s.accountId || !s.autoFromAt || !(toNumber(s.amount) > 0)) continue;
    const from = new Date(s.autoFromAt);
    let start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const after = parseDate(s.chargedThrough);
    if (after && addDays(after, 1) > start) start = addDays(after, 1);
    const f = FREQUENCIES[s.frequency] || FREQUENCIES.monthly;
    const anchor = parseDate(s.nextDate)?.getDate();
    let d = nextChargeDate(s, start);
    let guard = 0;
    while (d && d <= end && guard++ < 400) {
      const chargeDate = isoDate(d);
      if (!done.has(`${s.id}|${chargeDate}`)) {
        out.push({
          sub: s,
          chargeDate,
          movement: {
            id: autoChargeId(s.id, chargeDate), type: 'expense', source: 'subscription',
            subscriptionId: s.id, chargeDate, date: chargeDate,
            merchant: s.name || 'Suscripción', category: 'Suscripciones',
            amount: round2(toNumber(s.amount)), myShare: round2(toNumber(s.amount)), shares: [],
            currency: s.currency || 'EUR', accountId: s.accountId,
            // Cuenta desde el inicio del día del cobro (o desde que elegiste la cuenta).
            at: Math.max(d.getTime() + 1000, s.autoFromAt + 1),
            ...(s.demo ? { demo: true } : {}),
          },
        });
      }
      d = f.months ? addMonths(d, f.months, anchor) : f.step(d);
    }
  }
  return out;
}
