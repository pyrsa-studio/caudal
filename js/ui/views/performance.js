// Patrimonio › Rendimiento: cuánto vale tu cartera, cuánto pusiste y cuánto ganas.

import { icon } from '../icons.js';
import { esc, money, percent, monthShort, dayNum, number } from '../format.js';
import { pageHeader, demoBanner, emptyState, subnav, signedMoney, demoTag, rowActions } from '../components.js';
import { mountLineChart } from '../chart.js';
import { ASSET_KINDS, toNumber } from '../../valuation.js';
import { isTrade } from '../../investments.js';
import { addDays, isoDate } from '../../dates.js';

const RANGES = { '6m': ['6 meses', 182], '12m': ['12 meses', 365], all: ['Todo', Infinity] };
const tabs = (id) => subnav([['patrimonio', 'Activos'], ['rendimiento', 'Rendimiento']], id);
const sign = (v) => (v > 0 ? 'pos-text' : v < 0 ? 'neg-text' : '');
const pctText = (p) => (p == null ? '' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${percent(Math.abs(p))}`);

export function render(model, ctx) {
  const actions = `<button class="btn btn-primary" data-action="trade">${icon('swap', 16)} Compra o venta</button>`;
  const head = `${pageHeader('Patrimonio', { subtitle: 'Rendimiento de tus inversiones', actions })}${tabs('rendimiento')}`;
  const p = model.performance;

  if (!p.count) {
    return `${head}${demoBanner(model)}<section class="card">${emptyState({
      ico: 'trend',
      title: 'Todavía no hay inversiones',
      text: 'Añade acciones, fondos o criptomonedas en Patrimonio e indica cuánto te costaron. Aquí verás el valor actual, lo que aportaste y lo que ganas o pierdes.',
      actions: '<button class="btn btn-primary" data-action="add" data-collection="assets">Añadir inversión</button>',
    })}</section>`;
  }

  const range = ctx.ui.perfRange || '12m';
  return `${head}${demoBanner(model)}
  ${hero(p, model)}
  <section class="card">
    <div class="card-head">
      <h2>Valor y capital aportado</h2>
      <div class="segmented" role="group" aria-label="Periodo">
        ${Object.entries(RANGES).map(([k, [label]]) => `<button data-action="perf-range" data-range="${k}" class="${k === range ? 'on' : ''}">${label}</button>`).join('')}
      </div>
    </div>
    ${chartBody(model, range)}
  </section>
  <section class="card">
    <div class="card-head"><h2>Resultado por inversión</h2><span class="muted">${p.count} ${p.count === 1 ? 'inversión' : 'inversiones'}</span></div>
    <ul class="list">${p.items.map((it) => itemRow(it, model)).join('')}</ul>
  </section>
  ${tradesCard(model, ctx)}
  <p class="footnote">${icon('info', 14)} Ganancia = valor actual − coste de compra, solo en las inversiones con coste registrado. Las compras suman cantidad y coste; las ventas restan coste a precio medio y la diferencia con lo cobrado es la ganancia realizada. Las compras y ventas no son gastos ni ingresos: solo mueven dinero entre tu cuenta y la inversión. Nunca se estima un precio ni un coste que no tengas.</p>`;
}

function hero(p, model) {
  const notes = [];
  if (p.pending.length) notes.push(`<li>${icon('info', 14)} <span><strong>${money(p.pendingValue)}</strong> en ${p.pending.length} ${p.pending.length === 1 ? 'inversión' : 'inversiones'} sin coste registrado: su rentabilidad está pendiente, pero su valor sí cuenta en tu patrimonio.</span></li>`);
  if (p.unpriced.length) notes.push(`<li>${icon('info', 14)} <span>${p.unpriced.length} sin cotización (${p.unpriced.map((x) => esc(x.asset.name)).join(', ')}): no se suman hasta tener precio.</span></li>`);
  const hasGain = p.gain != null;
  return `<section class="perf-hero">
    <div class="perf-main">
      <p class="kpi-label">Valor actual de la cartera</p>
      <p class="kpi-value">${money(p.value)}</p>
      ${hasGain
        ? `<p class="perf-gain ${p.gain >= 0 ? 'up' : 'down'}">${icon(p.gain >= 0 ? 'arrowUp' : 'arrowDown', 15)} ${signedMoney(p.gain)} <span>${pctText(p.pct)}</span></p>`
        : '<p class="perf-gain">Rentabilidad pendiente: añade el coste de compra</p>'}
    </div>
    <dl class="perf-stats">
      <div><dt>Aportado</dt><dd>${hasGain ? money(p.cost) : '—'}</dd></div>
      <div><dt>Ganancia / pérdida</dt><dd class="${hasGain ? sign(p.gain) : ''}">${hasGain ? signedMoney(p.gain) : '—'}</dd></div>
      <div><dt>Rentabilidad</dt><dd class="${hasGain ? sign(p.gain) : ''}">${hasGain && p.pct != null ? pctText(p.pct) : '—'}</dd></div>
      ${p.realized ? `<div><dt>Realizada en ventas</dt><dd class="${sign(p.realized)}">${signedMoney(p.realized)}</dd></div>` : ''}
    </dl>
    ${hasGain && p.coveredValue !== p.value ? `<p class="perf-note">Ganancia calculada sobre ${money(p.coveredValue)} con coste conocido.</p>` : ''}
    ${notes.length ? `<ul class="perf-notes">${notes.join('')}</ul>` : ''}
  </section>`;
}

function seriesFor(model, range) {
  const days = RANGES[range][1];
  const from = Number.isFinite(days) ? isoDate(addDays(new Date(), -days)) : '0000';
  return model.series.filter((pt) => pt.date >= from && pt.invest && Number.isFinite(pt.invest.value) && Number.isFinite(pt.invest.cost));
}

function chartBody(model, range) {
  const s = seriesFor(model, range);
  if (s.length < 2) {
    return `<div class="chart-empty">${emptyState({
      ico: 'calendar',
      title: 'La evolución se irá dibujando sola',
      text: 'Cada día que abres Caudal se guarda el valor de las inversiones con coste conocido y lo que aportaste. Con dos días verás aquí las dos líneas.',
    })}</div>`;
  }
  const demo = s.some((pt) => pt.demo);
  return `<div class="legend"><span><i style="background:var(--brand)"></i>Valor</span><span><i style="background:#B8A27A"></i>Capital aportado</span></div>
    <div class="chart" data-perf-chart></div>
    ${demo ? '<p class="footnote">Datos de ejemplo: la curva anterior a hoy es un histórico de demostración.</p>' : ''}`;
}

export function after(root, model, ctx) {
  const el = root.querySelector('[data-perf-chart]');
  if (!el) return null;
  return mountLineChart(el, seriesFor(model, ctx.ui.perfRange || '12m'), [
    { key: (pt) => pt.invest.cost, color: '#B8A27A', label: 'Aportado', width: 2 },
    { key: (pt) => pt.invest.value, color: '#2F6B4F', label: 'Valor' },
  ]);
}

function itemRow(it, model) {
  const a = it.asset;
  const kind = ASSET_KINDS[a.kind]?.label || 'Inversión';
  const qty = a.valuation === 'market' && it.asset ? model.valued.find((v) => v.asset.id === a.id)?.position?.quantity : null;
  const detail = [kind, qty != null ? `${number(qty)} ${esc(a.symbol || '')}`.trim() : 'valor manual'].join(' · ');
  let right;
  let sub;
  if (it.status === 'ok') {
    right = `<p class="row-title">${money(it.value)}</p><p class="row-sub ${sign(it.gain)}">${signedMoney(it.gain)} · ${pctText(it.pct)}</p>`;
    sub = `${detail} · coste ${money(it.cost)}`;
  } else if (it.status === 'pending') {
    right = `<p class="row-title">${money(it.value)}</p><p class="row-sub"><span class="tag tag-warn">Rentabilidad pendiente</span></p>`;
    sub = `${detail} · sin coste de compra`;
  } else {
    right = `<p class="row-title"><span class="muted">—</span></p><p class="row-sub"><span class="tag">${it.status === 'loading' ? 'Consultando' : 'Sin cotización'}</span></p>`;
    sub = `${detail} · ${esc(it.reason || 'sin precio')}: no se puede calcular el valor ni la rentabilidad`;
  }
  return `<li class="item-row perf-row">
    <div class="grow">
      <p class="row-title">${esc(a.name)} ${demoTag(a)}</p>
      <p class="row-sub">${sub}</p>
      <div class="row-links">
        ${it.status === 'pending' ? `<button class="btn-link" data-action="edit" data-collection="assets" data-id="${esc(a.id)}">${icon('plus', 14)} Añadir coste</button>` : ''}
        <button class="btn-link" data-action="trade" data-id="${esc(a.id)}">${icon('swap', 14)} Comprar o vender</button>
      </div>
    </div>
    <div class="num">${right}</div>
    <div class="row-actions"><button class="icon-btn" data-action="edit" data-collection="assets" data-id="${esc(a.id)}" aria-label="Editar">${icon('edit', 16)}</button></div>
  </li>`;
}

function tradesCard(model, ctx) {
  const names = new Map(ctx.state.assets.map((a) => [a.id, a.name]));
  const accounts = names;
  const trades = model.movements.filter(isTrade).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.at || 0) - (a.at || 0)).slice(0, 12);
  if (!trades.length) {
    return `<section class="card"><div class="card-head"><h2>Compras y ventas</h2></div>
      <p class="muted">Cuando compres o vendas, regístralo con «Compra o venta»: la cantidad y el coste se actualizan solos y el dinero sale o entra en la cuenta que elijas. No cuenta como gasto.</p></section>`;
  }
  return `<section class="card"><div class="card-head"><h2>Compras y ventas</h2></div>
    <ul class="list">${trades.map((m) => {
      const d = new Date(`${m.date}T12:00:00`);
      const buy = m.type === 'buy';
      return `<li class="item-row">
        <div class="datebox"><span>${monthShort(d)}</span><strong>${dayNum(d)}</strong></div>
        <div class="grow">
          <p class="row-title">${esc(names.get(m.assetId) || 'Inversión eliminada')} <span class="tag ${buy ? 'tag-on' : 'tag-warn'}">${buy ? 'Compra' : 'Venta'}</span>${demoTag(m)}</p>
          <p class="row-sub">${m.quantity ? `${number(toNumber(m.quantity))} uds · ` : ''}${m.accountId ? `${buy ? 'desde' : 'a'} ${esc(accounts.get(m.accountId) || 'cuenta eliminada')}` : 'sin cuenta'}</p>
        </div>
        <p class="row-title num">${buy ? '−' : '+'}${money(toNumber(m.amount), { decimals: 2, currency: m.currency || model.base })}</p>
        ${rowActions('movements', m.id)}
      </li>`;
    }).join('')}</ul></section>`;
}
