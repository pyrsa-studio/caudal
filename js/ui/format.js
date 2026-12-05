// Formato de cifras y fechas (es-ES).

let baseCurrency = 'EUR';
export const setBaseCurrency = (c) => { baseCurrency = c; };

const nfCache = new Map();
function nf(opts) {
  const key = JSON.stringify(opts);
  if (!nfCache.has(key)) {
    try {
      nfCache.set(key, new Intl.NumberFormat('es-ES', { ...opts, useGrouping: 'always' }));
    } catch {
      nfCache.set(key, new Intl.NumberFormat('es-ES', { ...opts, useGrouping: true }));
    }
  }
  return nfCache.get(key);
}

export function money(v, { currency = baseCurrency, decimals } = {}) {
  if (v == null || !Number.isFinite(v)) return '—';
  const d = decimals ?? (Math.abs(v) >= 1000 ? 0 : 2);
  return nf({ style: 'currency', currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
}

/** Precio unitario: más decimales para importes pequeños. */
export function price(v, currency = baseCurrency) {
  if (v == null || !Number.isFinite(v)) return '—';
  const d = v >= 100 ? 2 : v >= 1 ? 2 : v >= 0.01 ? 4 : 8;
  return nf({ style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: d }).format(v);
}

export function number(v, max = 8) {
  if (v == null || !Number.isFinite(v)) return '—';
  return nf({ maximumFractionDigits: max }).format(v);
}

export function percent(v, digits = 1) {
  if (v == null || !Number.isFinite(v)) return '—';
  return nf({ style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
}

export function compact(v) {
  return nf({ notation: 'compact', maximumFractionDigits: 1, style: 'currency', currency: baseCurrency }).format(v);
}

const dtf = (o) => new Intl.DateTimeFormat('es-ES', o);
export const longDate = (d = new Date()) => { const s = dtf({ weekday: 'long', day: 'numeric', month: 'long' }).format(d); return s[0].toUpperCase() + s.slice(1); };
export const shortDate = (d) => dtf({ day: 'numeric', month: 'short' }).format(d);
export const monthShort = (d) => dtf({ month: 'short' }).format(d).replace('.', '').toUpperCase();
export const dayNum = (d) => String(d.getDate()).padStart(2, '0');

/** Hora de una cotización: "17:32" si es de hoy, "jue 4 dic, 22:00" si no. */
export function quoteTime(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? dtf({ hour: '2-digit', minute: '2-digit' }).format(d) : dtf({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
}

export function inDaysLabel(n) {
  if (n === 0) return 'Hoy';
  if (n === 1) return 'Mañana';
  return `En ${n} días`;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
