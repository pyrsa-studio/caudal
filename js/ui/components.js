// Piezas de interfaz reutilizadas por varias vistas.

import { icon } from './icons.js';
import { esc, money, price, number, quoteTime } from './format.js';
import { ASSET_KINDS } from '../valuation.js';

export function pageHeader(title, { subtitle = '', actions = '' } = {}) {
  return `<header class="page-head">
    <div><h1>${esc(title)}</h1>${subtitle ? `<p class="muted">${subtitle}</p>` : ''}</div>
    <div class="page-actions">${actions}</div>
  </header>`;
}

export function demoBanner(model) {
  if (!model.hasDemo) return '';
  return `<div class="banner" role="status">
    <span class="banner-tag">Demo</span>
    <p>Estás viendo <strong>datos de demostración</strong>. Los elementos marcados con «Demo» no son tuyos; elimínalos cuando empieces a introducir los tuyos.</p>
    <button class="btn btn-ghost btn-sm" data-action="clear-demo">Quitar datos de demo</button>
  </div>`;
}

/** Pestañas dentro de una sección (Activos | Rendimiento, Movimientos | Flujo). */
export function subnav(items, current) {
  return `<nav class="subnav" aria-label="Secciones">${items.map(([id, label]) => `<a href="#/${id}" class="${id === current ? 'on' : ''}" ${id === current ? 'aria-current="page"' : ''}>${esc(label)}</a>`).join('')}</nav>`;
}

/** «+1.234 €» / «−56 €» con signo explícito. */
export const signedMoney = (v, opts) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${money(Math.abs(v), opts)}`;

export const demoTag = (item) => (item.demo ? '<span class="tag tag-demo">Demo</span>' : '');

export function emptyState({ ico = 'info', title, text, actions = '' }) {
  return `<div class="empty">
    <div class="empty-ico">${icon(ico, 22)}</div>
    <h3>${esc(title)}</h3>
    <p>${text}</p>
    ${actions ? `<div class="empty-actions">${actions}</div>` : ''}
  </div>`;
}

const STATUS = {
  live: { cls: 'live', label: () => 'En tiempo real' },
  delayed: { cls: 'ok', label: (q) => `Actualizado ${quoteTime(q.time)}` },
  stale: { cls: 'warn', label: (q) => `Último precio: ${quoteTime(q.time)}` },
  loading: { cls: 'muted', label: () => 'Consultando…' },
  unavailable: { cls: 'err', label: () => 'Sin cotización' },
};

/** Chip con el estado de la cotización de un activo valorado. */
export function quoteChip(v) {
  if (v.status === 'manual') return '<span class="chip chip-muted">Valor manual</span>';
  const s = STATUS[v.status] || STATUS.unavailable;
  const q = v.quote || {};
  const title = v.status === 'unavailable' || v.status === 'loading'
    ? v.reason
    : `${q.source} · precio de ${new Date(q.time).toLocaleString('es-ES')} · consultado ${new Date(q.fetchedAt).toLocaleTimeString('es-ES')}${q.warning ? ` · Aviso: ${q.warning}` : ''}`;
  return `<span class="chip chip-${s.cls}" title="${esc(title)}"><i></i>${esc(s.label(q))}</span>`;
}

/** Línea secundaria de un activo: "0,085 × 41.901 €" o el motivo de no tener precio. */
export function assetDetail(v) {
  const a = v.asset;
  if (a.valuation !== 'market') return esc(a.notes || ASSET_KINDS[a.kind]?.label || '');
  if (v.status === 'unavailable' || v.status === 'loading') return `${number(v.quantity)} · ${esc(a.symbol)} · <span class="reason">${esc(v.reason)}</span>`;
  return `${number(v.quantity)} × ${price(v.unitPrice, v.unitCurrency)} <span class="muted">· ${esc(a.symbol)}</span>`;
}

export function priceStatusBar(model, summary) {
  if (!model.marketCount) return '';
  const parts = [];
  if (summary.loading) parts.push('Consultando precios…');
  else if (summary.lastRun) parts.push(`Última consulta ${quoteTime(summary.lastRun)}`);
  if (model.liveCount) parts.push(`<span class="live-dot"></span>${model.liveCount} en tiempo real`);
  if (model.unpriced.length) parts.push(`<a href="#/ajustes" class="warn-text">${model.unpriced.length} sin cotización (no suman)</a>`);
  const errs = Object.values(summary.providerErrors);
  if (errs.length) parts.push(`<span class="warn-text" title="${esc(errs.join(' · '))}">Error de proveedor</span>`);
  return `<div class="pricebar">
    <span class="pricebar-ico">${icon('bolt', 15)}</span>
    <span>${parts.join('<span class="sep">·</span>')}</span>
    <button class="btn-link" data-action="refresh-prices" ${summary.loading ? 'disabled' : ''}>${icon('refresh', 14)} Actualizar</button>
  </div>`;
}

export function rowActions(collection, id) {
  return `<div class="row-actions">
    <button class="icon-btn" data-action="edit" data-collection="${collection}" data-id="${esc(id)}" aria-label="Editar">${icon('edit', 16)}</button>
    <button class="icon-btn danger" data-action="delete" data-collection="${collection}" data-id="${esc(id)}" aria-label="Eliminar">${icon('trash', 16)}</button>
  </div>`;
}

export const addButtons = `
  <button class="btn btn-primary btn-sm" data-action="add" data-collection="assets">${icon('plus', 16)} Activo</button>
  <button class="btn btn-ghost btn-sm" data-action="add" data-collection="debts">${icon('plus', 16)} Deuda</button>
  <button class="btn btn-ghost btn-sm" data-action="add" data-collection="subscriptions">${icon('plus', 16)} Suscripción</button>`;

export { money };

/** Estado de la sincronización para mostrar en pantalla, o null si no hay cuenta. */
export function syncInfo(acc) {
  if (!acc || !acc.configured) return null;
  if (acc.sessionLost && !acc.user) {
    return { cls: 'warn', label: 'Sesión cerrada', detail: `Inicia sesión para sincronizar.${acc.pending ? ` ${acc.pending} ${acc.pending === 1 ? 'cambio pendiente' : 'cambios pendientes'} en este dispositivo.` : ''}` };
  }
  if (!acc.user) return null;
  const s = acc.sync;
  const n = s?.pending ?? acc.pending;
  const pend = n ? `${n} ${n === 1 ? 'cambio pendiente' : 'cambios pendientes'}` : '';
  const last = s?.lastSyncAt ? `Última sincronización ${quoteTime(s.lastSyncAt)}` : 'Aún no sincronizado';
  switch (s?.state) {
    case 'synced': return { cls: 'ok', label: 'Sincronizado', detail: last };
    case 'syncing': return { cls: 'muted', label: 'Sincronizando…', detail: last };
    case 'pending': return { cls: 'warn', label: pend || 'Pendiente', detail: `Se subirán en unos segundos. ${last}` };
    case 'offline': return { cls: 'warn', label: 'Sin conexión', detail: `${pend ? `${pend}; se subirán al reconectar. ` : 'Tus datos locales siguen disponibles. '}${last}` };
    case 'locked': return { cls: 'warn', label: 'Falta tu frase de cifrado', detail: `Tu cuenta usa cifrado de extremo a extremo: escribe la frase en Ajustes para sincronizar este dispositivo. Tus datos locales siguen disponibles.${pend ? ` ${pend}.` : ''}` };
    case 'auth': return { cls: 'err', label: 'Sesión caducada', detail: s.error };
    case 'error': return { cls: 'err', label: 'Error de sincronización', detail: `${s.error}${pend ? ` · ${pend}` : ''}. Se reintentará automáticamente.` };
    default: return { cls: 'muted', label: 'Conectando…', detail: last };
  }
}

export function syncPill(acc) {
  const i = syncInfo(acc);
  if (!i) return '';
  return `<a class="sync-pill sync-${i.cls}" href="#/ajustes" title="${esc(i.detail || '')}"><i></i>${esc(i.label)}</a>`;
}
