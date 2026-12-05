// Gastos › Flujo mensual: ingresos, gastos y balance de cada mes.

import { icon } from '../icons.js';
import { esc, money, percent, monthShort, dayNum } from '../format.js';
import { pageHeader, subnav, signedMoney } from '../components.js';
import { mountBarChart } from '../chart.js';
import { flowReport, pendingCharges, CATEGORY_COLORS, lastMonths } from '../../movements.js';
import { isoDate } from '../../dates.js';

const thisMonth = () => isoDate(new Date()).slice(0, 7);
const dateOf = (ym) => new Date(`${ym}-15T12:00:00`);
const monthLabel = (ym) => {
  const s = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(dateOf(ym));
  return s[0].toUpperCase() + s.slice(1);
};
const tabs = (id) => subnav([['gastos', 'Movimientos'], ['flujo', 'Flujo mensual']], id);

export function report(model, ctx) {
  const month = ctx.ui.flowMonth || thisMonth();
  const span = ctx.ui.flowSpan || 1;
  return flowReport(model.movements, model.fx, model.base, { month, span, months: 6 });
}

export function render(model, ctx) {
  const actions = `<button class="btn btn-ghost" data-action="add" data-collection="movements" data-kind="income">${icon('income', 16)} Añadir ingreso</button>
    <button class="btn btn-primary" data-action="add" data-collection="movements">${icon('plus', 16)} Añadir gasto</button>`;
  const head = `${pageHeader('Gastos', { subtitle: 'Lo que entra, lo que sale y lo que te queda cada mes', actions })}${tabs('flujo')}`;
  const r = report(model, ctx);
  const span = r.span;
  const now = thisMonth();
  const period = span === 1 ? monthLabel(r.month) : `${monthLabel(lastMonths(r.month, span)[0])} – ${monthLabel(r.month)}`;
  const demo = model.movements.some((m) => m.demo && (m.type === 'income' || m.type === 'expense'));

  const filter = `<div class="flow-filter">
    <div class="segmented" role="group" aria-label="Periodo">
      <button data-action="flow-span" data-span="1" class="${span === 1 ? 'on' : ''}">Este mes</button>
      <button data-action="flow-span" data-span="6" class="${span === 6 ? 'on' : ''}">Últimos 6 meses</button>
    </div>
    <div class="month-nav">
      <button class="icon-btn" data-action="flow-month" data-step="-1" aria-label="Mes anterior">${icon('arrowLeft', 16)}</button>
      <span>${period}</span>
      <button class="icon-btn" data-action="flow-month" data-step="1" aria-label="Mes siguiente" ${r.month >= now ? 'disabled' : ''}>${icon('arrowRight', 16)}</button>
    </div>
  </div>`;

  const empty = !r.income && !r.expense;
  return `${head}
  ${demo ? '<div class="banner" role="status"><span class="banner-tag">Ejemplo</span><p>Los ingresos y gastos marcados «Demo» son <strong>datos de ejemplo</strong>, no tuyos. Quítalos desde Resumen o Ajustes.</p></div>' : ''}
  ${filter}
  <section class="flow-cards">
    <article class="flow-balance">
      <p class="kpi-label">Balance neto · ${span === 1 ? 'este periodo' : `${span} meses`}</p>
      <p class="kpi-value">${signedMoney(r.balance)}</p>
      <p class="kpi-foot">${empty ? 'Sin ingresos ni gastos registrados en este periodo' : r.income ? `Ahorras el ${percent(Math.max(0, r.balance) / r.income, 0)} de lo que ingresas` : 'Sin ingresos registrados'}</p>
    </article>
    <article class="flow-stat"><p class="muted">${icon('arrowDown', 15)} Ingresos</p><p class="big pos-text">${money(r.income, { decimals: 2 })}</p></article>
    <article class="flow-stat"><p class="muted">${icon('arrowUp', 15)} Gastos</p><p class="big">${money(r.expense, { decimals: 2 })}</p></article>
  </section>
  <section class="grid-2 flow-grid">
    <article class="card">
      <div class="card-head"><h2>Evolución mensual</h2><div class="legend"><span><i class="in"></i>Ingresos</span><span><i class="out"></i>Gastos</span></div></div>
      ${r.series.some((s) => s.income || s.expense)
        ? `<div class="chart bars" data-flow-chart></div>`
        : '<p class="muted">Cuando apuntes ingresos y gastos verás aquí los últimos 6 meses.</p>'}
    </article>
    <article class="card">
      <div class="card-head"><h2>Gastos por categoría</h2><span class="muted">${span === 1 ? monthLabel(r.month) : `${span} meses`}</span></div>
      ${categoriesBody(r)}
    </article>
  </section>
  ${chargesCard(model, ctx)}
  <p class="footnote">${icon('info', 14)} Ingresos = ingresos registrados. Gastos = tu parte de cada gasto más lo que debes a otros. No cuentan los traspasos entre tus cuentas, las compras y ventas de inversiones ni lo que te devuelven de gastos compartidos. Una suscripción cuenta cuando se registra el pago: solo, el día del cobro, si le elegiste una cuenta.${r.skipped ? ` ${r.skipped} movimientos en otra moneda no se incluyen por falta de tipo de cambio.` : ''}</p>`;
}

function categoriesBody(r) {
  if (!r.categories.length) return '<p class="muted">Sin gastos en este periodo.</p>';
  const total = r.expense || 1;
  const bar = r.categories.map((c, i) => `<span style="flex:${Math.max(c.total / total, 0.004)};background:${CATEGORY_COLORS[i % CATEGORY_COLORS.length]}" title="${esc(c.name)}"></span>`).join('');
  return `<div class="stackbar">${bar}</div><ul class="list">${r.categories.map((c, i) => `
    <li class="dist-row">
      <span class="swatch" style="background:${CATEGORY_COLORS[i % CATEGORY_COLORS.length]}"></span>
      <div class="grow"><p class="row-title">${esc(c.name)}</p></div>
      <div class="num"><p class="row-title">${money(c.total, { decimals: 2 })}</p><p class="row-sub">${percent(c.total / total, 0)}</p></div>
    </li>`).join('')}</ul>`;
}

function chargesCard(model, ctx) {
  const list = pendingCharges(ctx.state.subscriptions, model.movements, new Date(), { back: 31, ahead: 31 }).slice(0, 8);
  if (!list.length) return '';
  const accounts = new Map(ctx.state.assets.map((a) => [a.id, a.name]));
  return `<section class="card">
    <div class="card-head"><h2>Próximos cargos</h2><span class="muted">No cuentan hasta registrarlos</span></div>
    <ul class="list">${list.map(({ sub, date, chargeDate, past }) => `
      <li class="item-row">
        <div class="datebox"><span>${monthShort(date)}</span><strong>${dayNum(date)}</strong></div>
        <div class="grow"><p class="row-title">${esc(sub.name)}${sub.demo ? ' <span class="tag tag-demo">Demo</span>' : ''}</p><p class="row-sub">${past ? '<span class="warn-text">Fecha pasada · sin registrar</span>' : esc(sub.category || 'Suscripción')}</p></div>
        <p class="row-title num">${money(Number(sub.amount), { decimals: 2, currency: sub.currency || model.base })}</p>
        ${sub.accountId && sub.autoFromAt && !past
          ? `<span class="tag tag-on" title="Se descontará de ${esc(accounts.get(sub.accountId) || 'la cuenta')} ese día">${icon('bolt', 12)} Automático</span>`
          : `<button class="btn btn-ghost btn-sm" data-action="pay-sub" data-id="${esc(sub.id)}" data-date="${chargeDate}">${icon('check', 15)} Registrar pago</button>`}
      </li>`).join('')}</ul>
  </section>`;
}

export function after(root, model, ctx) {
  const el = root.querySelector('[data-flow-chart]');
  if (!el) return null;
  const r = report(model, ctx);
  return mountBarChart(el, r.series, { selected: r.span === 1 ? r.month : null });
}
