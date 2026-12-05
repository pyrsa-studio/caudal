import { icon } from '../icons.js';
import { esc, money, percent, longDate, monthShort, dayNum, inDaysLabel } from '../format.js';
import { demoBanner, emptyState, priceStatusBar, addButtons, syncPill } from '../components.js';
import { mountAreaChart } from '../chart.js';
import { addDays, isoDate } from '../../dates.js';

const RANGES = { '3m': ['3 meses', 91], '6m': ['6 meses', 182], '12m': ['12 meses', 365], all: ['Todo', Infinity] };

export function render(model, ctx) {
  const { totals } = model;
  const range = ctx.ui.range || '12m';
  const debtsCount = model.debts.length;
  const assetsCount = model.valued.length;

  const change = model.change30
    ? `<p class="kpi-foot ${model.change30.abs >= 0 ? 'up' : 'down'}">${icon(model.change30.abs >= 0 ? 'arrowUp' : 'arrowDown', 14)} ${percent(Math.abs(model.change30.pct))} en 30 días <span>(${model.change30.abs >= 0 ? '+' : '−'}${money(Math.abs(model.change30.abs))})</span></p>`
    : `<p class="kpi-foot">Sin datos de hace 30 días todavía</p>`;

  const unpricedNote = model.unpriced.length ? ` · <span class="warn-text">${model.unpriced.length} sin cotización</span>` : '';

  return `
  <header class="topbar">
    <div class="topbar-left"><p class="muted">${longDate()}</p>${syncPill(ctx.account)}</div>
    <div class="page-actions">
      <button class="btn btn-ghost" data-action="export">${icon('export', 16)} <span class="hide-sm">Exportar</span></button>
      <div class="menu-wrap">
        <button class="btn btn-primary" data-action="toggle-add-menu" aria-haspopup="menu" aria-expanded="${ctx.ui.addMenu ? 'true' : 'false'}">${icon('plus', 16)} Añadir</button>
        ${ctx.ui.addMenu ? `<div class="menu" role="menu">
          <button role="menuitem" data-action="add" data-collection="movements">${icon('receipt', 16)} Gasto</button>
          <button role="menuitem" data-action="add" data-collection="movements" data-kind="income">${icon('income', 16)} Ingreso</button>
          <button role="menuitem" data-action="add" data-collection="assets">${icon('wallet', 16)} Activo</button>
          <button role="menuitem" data-action="add" data-collection="debts">${icon('debt', 16)} Deuda</button>
          <button role="menuitem" data-action="add" data-collection="subscriptions">${icon('repeat', 16)} Suscripción</button>
        </div>` : ''}
      </div>
    </div>
  </header>
  <h1 class="hero-title">Tu patrimonio, de un vistazo</h1>
  ${demoBanner(model)}
  ${model.isEmpty ? welcome() : ''}

  <section class="kpis">
    <article class="kpi kpi-hero">
      <p class="kpi-label">Patrimonio neto</p>
      <p class="kpi-value">${money(totals.net)}</p>
      ${change}
    </article>
    <a class="kpi" href="#/patrimonio">
      <p class="kpi-label">Activos</p>
      <p class="kpi-value">${money(totals.assets)}</p>
      <p class="kpi-foot">${assetsCount} ${assetsCount === 1 ? 'elemento' : 'elementos'}${model.receivables.total ? ` · incl. ${money(model.receivables.total)} que te deben` : ''}${unpricedNote}</p>
    </a>
    <a class="kpi" href="#/deudas">
      <p class="kpi-label">Deudas</p>
      <p class="kpi-value">${money(totals.debts)}</p>
      <p class="kpi-foot">${debtsCount} ${debtsCount === 1 ? 'obligación' : 'obligaciones'}${model.payables.total ? ` · incl. ${money(model.payables.total)} que debes` : ''}</p>
    </a>
  </section>

  ${priceStatusBar(model, ctx.summary)}

  ${model.movements.length ? spendCard(model) : ''}

  <section class="card">
    <div class="card-head">
      <h2>Evolución del patrimonio</h2>
      <div class="segmented" role="group" aria-label="Periodo">
        ${Object.entries(RANGES).map(([k, [label]]) => `<button data-action="range" data-range="${k}" class="${k === range ? 'on' : ''}">${label}</button>`).join('')}
      </div>
    </div>
    ${chartBody(model, range)}
  </section>

  <section class="grid-2">
    <article class="card">
      <div class="card-head"><h2>Distribución</h2><span class="muted">${assetsCount} activos</span></div>
      ${distributionBody(model)}
    </article>
    <article class="card">
      <div class="card-head"><h2>Próximos cobros</h2><a class="btn btn-ghost btn-sm" href="#/suscripciones">Ver todos ${icon('arrowRight', 15)}</a></div>
      ${upcomingBody(model)}
    </article>
  </section>`;
}

function welcome() {
  return `<section class="card welcome">
    ${emptyState({
      ico: 'shield',
      title: 'Empieza a registrar tu patrimonio',
      text: 'Añade tus cuentas, inversiones, bienes y deudas a mano. Nada se conecta a tu banco: los datos se quedan en este navegador.',
      actions: `${addButtons}<button class="btn-link" data-action="load-demo">Ver con datos de demostración</button>`,
    })}
  </section>`;
}

function chartBody(model, range) {
  const days = RANGES[range][1];
  const from = Number.isFinite(days) ? isoDate(addDays(new Date(), -days)) : '0000';
  const series = model.series.filter((p) => p.date >= from);
  if (series.length < 2) {
    return `<div class="chart-empty">${emptyState({
      ico: 'calendar',
      title: model.isEmpty ? 'Aún no hay evolución que mostrar' : 'La evolución se irá dibujando sola',
      text: 'Caudal guarda un punto con tu patrimonio neto cada día que abres la app. Con dos días de datos verás aquí la curva.',
    })}</div>`;
  }
  const demo = series.some((p) => p.demo);
  return `<div class="chart" data-chart></div>${demo ? '<p class="footnote">La curva anterior a hoy es un histórico de demostración generado para ilustrar la gráfica.</p>' : ''}`;
}

export function after(root, model, ctx) {
  const el = root.querySelector('[data-chart]');
  if (!el) return null;
  const days = RANGES[ctx.ui.range || '12m'][1];
  const from = Number.isFinite(days) ? isoDate(addDays(new Date(), -days)) : '0000';
  return mountAreaChart(el, model.series.filter((p) => p.date >= from));
}

function distributionBody(model) {
  const groups = model.distribution;
  if (!groups.length) {
    return emptyState({ ico: 'wallet', title: 'Sin activos valorados', text: model.unpriced.length ? 'Tus activos todavía no tienen cotización. Revisa los proveedores en Ajustes.' : 'Añade efectivo, cuentas, inversiones o bienes para ver cómo se reparte tu patrimonio.', actions: '<button class="btn btn-primary btn-sm" data-action="add" data-collection="assets">Añadir activo</button>' });
  }
  const bar = groups.map((g) => `<span style="flex:${Math.max(g.pct, 0.004)};background:${g.color}" title="${esc(g.label)} ${percent(g.pct)}"></span>`).join('');
  const rows = groups.map((g) => {
    const names = g.items.slice(0, 3).map((v) => esc(v.asset.name)).join(' · ') + (g.items.length > 3 ? ` · +${g.items.length - 3}` : '');
    return `<li class="dist-row">
      <span class="swatch" style="background:${g.color}"></span>
      <div class="grow"><p class="row-title">${esc(g.label)}</p><p class="row-sub">${names}</p></div>
      <div class="num"><p class="row-title">${money(g.value)}</p><p class="row-sub">${percent(g.pct)}</p></div>
    </li>`;
  }).join('');
  return `<div class="stackbar">${bar}</div><ul class="list">${rows}</ul>`;
}

function upcomingBody(model) {
  const s = model.subscriptions;
  const list = s.upcoming.slice(0, 4);
  const totals = `<div class="cost-strip">
      <div><p class="muted">Coste mensual</p><p class="cost">${money(s.monthly, { decimals: 2 })}</p></div>
      <div><p class="muted">Coste anual</p><p class="cost">${money(s.yearly, { decimals: 2 })}</p></div>
    </div>`;
  if (!list.length) {
    return emptyState({ ico: 'repeat', title: 'Sin suscripciones', text: 'Registra tus pagos recurrentes para ver aquí el próximo cobro y cuánto te cuestan al mes y al año.', actions: '<button class="btn btn-primary btn-sm" data-action="add" data-collection="subscriptions">Añadir suscripción</button>' });
  }
  return `<ul class="list">${list.map(({ sub, date, inDays }) => `
    <li class="charge-row">
      <div class="datebox"><span>${monthShort(date)}</span><strong>${dayNum(date)}</strong></div>
      <div class="grow"><p class="row-title">${esc(sub.name)}</p><p class="row-sub">${esc(sub.category || 'Sin categoría')} · ${inDaysLabel(inDays)}</p></div>
      <p class="row-title num">${money(Number(sub.amount), { decimals: 2, currency: sub.currency || model.base })}</p>
    </li>`).join('')}</ul>${totals}`;
}

function spendCard(model) {
  const s = model.spend;
  const r = model.receivables;
  const p = model.payables;
  const top = s.byMerchant.slice(0, 3);
  return `<section class="card">
    <div class="card-head"><h2>Gastos de este mes</h2><a class="btn btn-ghost btn-sm" href="#/gastos">Ver gastos ${icon('arrowRight', 15)}</a></div>
    <div class="cost-strip cost-strip-3">
      <div><p class="muted">Tu gasto</p><p class="cost">${money(s.total, { decimals: 2 })}</p></div>
      <a href="#/gastos"><p class="muted">Te deben</p><p class="cost ${r.total ? 'pos-text' : ''}">${money(r.total, { decimals: 2 })}</p>${r.people.length ? `<p class="row-sub">${r.people.slice(0, 3).map((x) => esc(x.name)).join(', ')}${r.people.length > 3 ? '…' : ''}</p>` : ''}</a>
      <a href="#/gastos"><p class="muted">Debes</p><p class="cost ${p.total ? 'warn-text' : ''}">${money(p.total, { decimals: 2 })}</p></a>
    </div>
    ${top.length ? `<ul class="list">${top.map((x) => `<li class="dist-row"><div class="grow"><p class="row-title">${esc(x.name)}</p><div class="meter"><span style="width:${s.total ? (x.total / s.total) * 100 : 0}%"></span></div></div><p class="row-title num">${money(x.total, { decimals: 2 })}</p></li>`).join('')}</ul>` : ''}
  </section>`;
}
