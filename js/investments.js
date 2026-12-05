// Inversiones: posición (cantidad, valor y coste) y rendimiento. Lógica pura.
//
// Cada inversión guarda lo que indicaste a mano en un momento (`positionSetAt`):
//   quantity (con precio de mercado) o value (valor manual), y costBasis: lo que
//   te costó en total (vacío = desconocido).
// Las compras y ventas se guardan como movimientos { type: 'buy' | 'sell', assetId,
// amount (dinero pagado o recibido), currency, quantity, accountId, date, at } y se
// aplican encima, como los gastos sobre el saldo de una cuenta:
//   compra → +cantidad (o +valor) y +coste
//   venta  → −cantidad (o −valor) y −coste proporcional (coste medio); la diferencia
//            entre lo cobrado y el coste que sale es la ganancia realizada.
// Si el coste es desconocido sigue siéndolo: la rentabilidad queda pendiente,
// pero el valor de mercado sigue contando en el patrimonio.

import { toNumber, convert } from './valuation.js';

export const INVEST_KINDS = ['stock', 'fund', 'crypto'];
export const isInvestment = (a) => !!a && INVEST_KINDS.includes(a.kind);
export const isTrade = (m) => m && (m.type === 'buy' || m.type === 'sell');

const round2 = (n) => Math.round(n * 100) / 100;
const when = (m) => m.at || Date.parse(`${m.date}T12:00:00`) || 0;
export const hasCost = (a) => a && a.costBasis !== undefined && a.costBasis !== null && a.costBasis !== '';

/** Posición actual de una inversión. Importes de coste en la moneda base. */
export function positionOf(asset, movements = [], fx = null, base = 'EUR') {
  const market = asset.valuation === 'market';
  const assetCur = asset.currency || base;
  let quantity = toNumber(asset.quantity);
  let value = toNumber(asset.value);
  let cost = hasCost(asset) ? convert(toNumber(asset.costBasis), asset.costCurrency || base, base, fx) : null;
  let realized = 0;
  const trades = movements.filter((m) => isTrade(m) && m.assetId === asset.id).sort((a, b) => when(a) - when(b));
  const applied = [];
  for (const t of trades) {
    if (when(t) <= (asset.positionSetAt || 0)) continue; // ya incluida en lo que escribiste a mano
    const amountBase = convert(toNumber(t.amount), t.currency || base, base, fx);
    const amountAsset = convert(toNumber(t.amount), t.currency || base, assetCur, fx);
    if (amountBase == null || amountAsset == null) continue;
    const q = toNumber(t.quantity);
    if (t.type === 'buy') {
      if (market) quantity += q; else value += amountAsset;
      if (cost != null) cost += amountBase;
    } else {
      const share = market ? (quantity > 0 ? Math.min(1, q / quantity) : 1) : (value > 0 ? Math.min(1, amountAsset / value) : 1);
      if (cost != null) {
        const out = cost * share;
        realized += amountBase - out;
        cost -= out;
      }
      if (market) quantity = Math.max(0, quantity - q); else value = Math.max(0, value - amountAsset);
    }
    applied.push(t);
  }
  return {
    quantity: Math.round(quantity * 1e10) / 1e10,
    value: round2(value),
    cost: cost == null ? null : round2(cost),
    realized: cost == null ? null : round2(realized),
    trades: applied,
  };
}

/**
 * Rendimiento de la cartera a partir de las inversiones ya valoradas
 * (valued: [{ asset, value | null, status }]) y sus posiciones.
 */
export function performance(valued, positions) {
  const items = valued.filter((v) => isInvestment(v.asset)).map((v) => {
    const pos = positions.get(v.asset.id) || { cost: null, realized: null };
    const priced = v.value != null;
    const status = !priced ? (v.status === 'loading' ? 'loading' : 'unpriced') : pos.cost == null ? 'pending' : 'ok';
    const gain = status === 'ok' ? v.value - pos.cost : null;
    return {
      asset: v.asset, value: v.value, cost: pos.cost, realized: pos.realized, status,
      gain, pct: gain != null && pos.cost > 0 ? gain / pos.cost : null, reason: v.reason,
    };
  });
  const sum = (list, k) => list.reduce((s, x) => s + (x[k] || 0), 0);
  const ok = items.filter((x) => x.status === 'ok');
  const value = sum(items.filter((x) => x.value != null), 'value');
  const coveredValue = sum(ok, 'value');
  const cost = sum(ok, 'cost');
  const gain = coveredValue - cost;
  return {
    items: items.sort((a, b) => (b.value ?? -1) - (a.value ?? -1)),
    count: items.length,
    value: round2(value),
    coveredValue: round2(coveredValue),
    cost: round2(cost),
    gain: ok.length ? round2(gain) : null,
    pct: ok.length && cost > 0 ? gain / cost : null,
    pending: items.filter((x) => x.status === 'pending'),
    pendingValue: round2(sum(items.filter((x) => x.status === 'pending'), 'value')),
    unpriced: items.filter((x) => x.status === 'unpriced' || x.status === 'loading'),
    realized: round2(items.reduce((s, x) => s + (x.realized || 0), 0)),
  };
}
