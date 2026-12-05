// Lógica de valoración pura: no toca el DOM, ni la red, ni el almacenamiento.
// Recibe los datos y una función que resuelve cotizaciones, y devuelve cifras.

import { addDays, addMonths, isoDate, parseDate, startOfDay, daysBetween } from './dates.js';
import { accountDeltas, receivables, payables, monthSpend } from './movements.js';
import { isInvestment, positionOf, performance } from './investments.js';

export const ASSET_KINDS = {
  cash: { label: 'Efectivo', color: '#2F6B4F' },
  bank: { label: 'Cuentas bancarias', color: '#4E8C7A' },
  stock: { label: 'Acciones', color: '#8FA876' },
  fund: { label: 'Fondos', color: '#5B7FA3' },
  crypto: { label: 'Criptomonedas', color: '#C9A15F' },
  property: { label: 'Inmuebles', color: '#B4775A' },
  other: { label: 'Otros bienes', color: '#8A929B' },
};

// Grupo calculado (no se elige al crear un activo): dinero que te deben otras personas.
const EXTRA_KINDS = { receivable: { label: 'Te deben', color: '#7FA9A0' } };

// Tipos que pueden valorarse con precio de mercado (cantidad × cotización).
export const MARKET_KINDS = ['stock', 'fund', 'crypto'];

export const DEBT_KINDS = {
  mortgage: { label: 'Hipoteca' },
  loan: { label: 'Préstamo' },
  card: { label: 'Tarjeta de crédito' },
  other: { label: 'Otra obligación' },
};

export const FREQUENCIES = {
  weekly: { label: 'Semanal', perYear: 52, step: (d) => addDays(d, 7) },
  monthly: { label: 'Mensual', perYear: 12, months: 1 },
  quarterly: { label: 'Trimestral', perYear: 4, months: 3 },
  yearly: { label: 'Anual', perYear: 1, months: 12 },
};

export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v == null || v === '') return 0;
  // Acepta "1.234,56", "1234,56", "1234.56" y "12.500" (punto de miles, como en es-ES)
  let s = String(v).trim().replace(/\s|€|\$/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

// Tipos de cambio con forma { base: 'EUR', rates: { USD: 1.08, ... } }
// (1 unidad de base = rates[X] unidades de X).
export function convert(amount, from, to, fx) {
  if (amount == null) return null;
  if (!from || from === to) return amount;
  if (!fx || !fx.rates) return null;
  const rFrom = from === fx.base ? 1 : fx.rates[from];
  const rTo = to === fx.base ? 1 : fx.rates[to];
  if (!rFrom || !rTo) return null;
  return (amount / rFrom) * rTo;
}

/**
 * Valora un activo.
 * quote: resultado de PriceService.quoteFor(asset) →
 *   { state: 'live'|'delayed'|'stale'|'loading'|'unavailable', price, currency, time, reason }
 * Devuelve { asset, value (en moneda base) | null, status, ... }.
 * Un activo sin cotización devuelve value = null: nunca se estima un precio.
 */
export function valueAsset(asset, quote, fx, base) {
  if (asset.valuation !== 'market') {
    const value = convert(toNumber(asset.value), asset.currency || base, base, fx);
    if (value == null) {
      return { asset, value: null, status: 'unavailable', reason: `Sin tipo de cambio ${asset.currency}→${base}` };
    }
    return { asset, value, status: 'manual' };
  }
  const quantity = toNumber(asset.quantity);
  if (!quote || quote.price == null || quote.state === 'unavailable' || quote.state === 'loading') {
    return { asset, value: null, quantity, status: quote?.state === 'loading' ? 'loading' : 'unavailable', reason: quote?.reason || 'Sin cotización disponible', quote };
  }
  const unitInBase = convert(quote.price, quote.currency, base, fx);
  if (unitInBase == null) {
    return { asset, value: null, quantity, status: 'unavailable', reason: `Sin tipo de cambio ${quote.currency}→${base}`, quote };
  }
  return { asset, value: quantity * unitInBase, quantity, unitPrice: quote.price, unitCurrency: quote.currency, status: quote.state, quote };
}

export function debtValue(debt, fx, base) {
  return convert(toNumber(debt.balance), debt.currency || base, base, fx);
}

export function distribution(valued) {
  const groups = new Map();
  for (const v of valued) {
    if (v.value == null) continue;
    const kinds = { ...ASSET_KINDS, ...EXTRA_KINDS };
    const k = kinds[v.asset.kind] ? v.asset.kind : 'other';
    if (!groups.has(k)) groups.set(k, { kind: k, ...kinds[k], value: 0, items: [] });
    const g = groups.get(k);
    g.value += v.value;
    g.items.push(v);
  }
  const total = [...groups.values()].reduce((s, g) => s + Math.max(0, g.value), 0);
  return [...groups.values()]
    .map((g) => ({ ...g, pct: total > 0 ? Math.max(0, g.value) / total : 0 }))
    .sort((a, b) => b.value - a.value);
}

// ---------- Suscripciones ----------

export function nextChargeDate(sub, today = new Date()) {
  const t = startOfDay(today);
  let d = parseDate(sub.nextDate);
  if (!d) return null;
  const f = FREQUENCIES[sub.frequency] || FREQUENCIES.monthly;
  const anchor = d.getDate();
  let guard = 0;
  while (d < t && guard++ < 2000) d = f.months ? addMonths(d, f.months, anchor) : f.step(d);
  return d;
}

export function subscriptionCosts(subs, fx, base) {
  let monthly = 0;
  for (const s of subs) {
    if (s.active === false) continue;
    const amount = convert(toNumber(s.amount), s.currency || base, base, fx);
    if (amount == null) continue;
    const f = FREQUENCIES[s.frequency] || FREQUENCIES.monthly;
    monthly += (amount * f.perYear) / 12;
  }
  return { monthly, yearly: monthly * 12 };
}

export function upcomingCharges(subs, today = new Date(), limit = Infinity) {
  return subs
    .filter((s) => s.active !== false)
    .map((s) => {
      const date = nextChargeDate(s, today);
      return { sub: s, date, inDays: date ? daysBetween(today, date) : null };
    })
    .filter((x) => x.date)
    .sort((a, b) => a.date - b.date)
    .slice(0, limit);
}

// ---------- Histórico ----------

/** Cambio del patrimonio neto respecto al punto más cercano a hace `days` días. */
export function changeSince(history, currentNet, days, today = new Date()) {
  const target = isoDate(addDays(today, -days));
  const past = history.filter((h) => h.date <= target).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (!past || !past.net) return null;
  return { from: past, abs: currentNet - past.net, pct: (currentNet - past.net) / Math.abs(past.net) };
}

/** Une el histórico guardado con el valor actual (hoy) para dibujar la gráfica. */
export function seriesWithToday(history, totals, today = new Date()) {
  const t = isoDate(today);
  const pts = history.filter((h) => h.date !== t).map((h) => ({ ...h }));
  if (totals) pts.push({ date: t, assets: totals.assets, debts: totals.debts, net: totals.net, invest: totals.invest, live: true });
  return pts.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// ---------- Cartera completa ----------

/**
 * Calcula todo lo que muestra la interfaz a partir del estado y las cotizaciones.
 * quoteFor(asset) y fx los proporciona la capa de precios.
 */
export function buildPortfolio(state, { quoteFor, fx, today = new Date() }) {
  const base = state.settings.baseCurrency;
  const movements = state.movements || [];
  // Saldo de las cuentas = saldo fijado a mano + movimientos posteriores.
  const deltas = accountDeltas(movements, state.assets, fx);
  // Inversiones = lo que escribiste a mano + compras y ventas posteriores.
  const positions = new Map();
  const valued = state.assets.map((a) => {
    const delta = deltas.get(a.id) || 0;
    let effective = delta ? { ...a, value: toNumber(a.value) + delta } : a;
    if (isInvestment(a)) {
      const pos = positionOf(a, movements, fx, base);
      positions.set(a.id, pos);
      if (pos.trades.length) effective = { ...a, quantity: pos.quantity, value: pos.value };
    }
    const v = valueAsset(effective, a.valuation === 'market' ? quoteFor(a) : null, fx, base);
    return { ...v, asset: a, movementDelta: delta, position: positions.get(a.id) || null };
  });
  const perf = performance(valued, positions);
  const debts = state.debts.map((d) => ({ debt: d, value: debtValue(d, fx, base) }));
  const owedToMe = receivables(movements, fx, base);
  const iOwe = payables(movements, fx, base);
  const totalAssets = valued.reduce((s, v) => s + (v.value ?? 0), 0) + owedToMe.total;
  const totalDebts = debts.reduce((s, d) => s + (d.value ?? 0), 0) + iOwe.total;
  const unpriced = valued.filter((v) => v.status === 'unavailable');
  const loading = valued.filter((v) => v.status === 'loading');
  const totals = { assets: totalAssets, debts: totalDebts, net: totalAssets - totalDebts };
  // Para la gráfica de rendimiento: valor de las posiciones con coste conocido frente a ese coste.
  if (perf.gain != null) totals.invest = { value: perf.coveredValue, cost: perf.cost };
  const series = seriesWithToday(state.history, state.assets.length || state.debts.length || movements.length ? totals : null, today);

  return {
    base,
    valued,
    debts,
    totals,
    unpriced,
    pricesPending: loading.length > 0,
    marketCount: valued.filter((v) => v.asset.valuation === 'market').length,
    liveCount: valued.filter((v) => v.status === 'live').length,
    distribution: distribution(owedToMe.total > 0 ? [...valued, { asset: { kind: 'receivable', name: `${owedToMe.count} ${owedToMe.count === 1 ? 'parte pendiente' : 'partes pendientes'}` }, value: owedToMe.total }] : valued),
    movements,
    receivables: owedToMe,
    payables: iOwe,
    spend: monthSpend(movements, fx, base, today),
    performance: perf,
    fx,
    subscriptions: { ...subscriptionCosts(state.subscriptions, fx, base), upcoming: upcomingCharges(state.subscriptions, today) },
    change30: changeSince(state.history, totals.net, 30, today),
    series,
    hasDemo: state.assets.some((a) => a.demo) || state.debts.some((d) => d.demo) || state.subscriptions.some((s) => s.demo),
    isEmpty: !state.assets.length && !state.debts.length && !state.subscriptions.length && !movements.length,
  };
}
