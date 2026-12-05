// Gastos: lo que gastas, lo que adelantas por otros (te deben) y lo que debes.

import { icon } from '../icons.js';
import { esc, money, monthShort, dayNum } from '../format.js';
import { pageHeader, emptyState, rowActions, demoTag, subnav } from '../components.js';
import { isConsumption, myCost } from '../../movements.js';
import { number } from '../format.js';
import { toNumber } from '../../valuation.js';

const dateOf = (iso) => new Date(`${iso || '1970-01-01'}T12:00:00`);
const monthLabel = (ym) => {
  const s = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(dateOf(`${ym}-01`));
  return s[0].toUpperCase() + s.slice(1);
};
const short = (iso) => new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' }).format(dateOf(iso)).replace('.', '');
const amt = (v, cur, base) => money(toNumber(v), { decimals: 2, currency: cur || base });

export function render(model, ctx) {
  const add = `<button class="btn btn-primary" data-action="add" data-collection="movements">${icon('plus', 16)} Añadir gasto</button>`;
  const more = `<button class="btn btn-ghost" data-action="add" data-collection="movements" data-kind="income">${icon('income', 16)} Ingreso</button>
    <button class="btn btn-ghost" data-action="add" data-collection="movements" data-kind="transfer">${icon('swap', 16)} <span class="hide-sm">Traspaso</span></button>`;
  const head = `${pageHeader('Gastos', { subtitle: 'Lo que gastas, lo que ingresas y lo que te deben', actions: more + add })}${subnav([['gastos', 'Movimientos'], ['flujo', 'Flujo mensual']], 'gastos')}`;
  const ms = model.movements;
  const undo = ctx.ui.undo ? `<div class="undo-bar" role="status"><span>${esc(ctx.ui.undo.label)}</span><button class="btn-link" data-action="undo">${icon('undo', 14)} Deshacer</button></div>` : '';

  if (!ms.length) {
    return `${head}${undo}<section class="card">${emptyState({
      ico: 'receipt',
      title: 'Todavía no hay movimientos',
      text: 'Apunta lo que pagas. Si pagas por un grupo, indica cuántos sois o cuál es tu parte: tu gasto será solo tu parte y el resto aparecerá en «Te deben» hasta que te lo devuelvan. Con el atajo de Apple Pay (en Ajustes) los pagos con el iPhone se apuntan solos.',
      actions: `${add}<a class="btn btn-ghost" href="#/ajustes">${icon('bolt', 16)} Configurar Apple Pay</a>`,
    })}</section>`;
  }

  const accounts = new Map(ctx.state.assets.map((a) => [a.id, a.name]));
  const r = model.receivables;
  const p = model.payables;
  const s = model.spend;

  return `${head}${undo}
  <section class="summary-strip">
    <div><p class="muted">Tu gasto este mes</p><p class="big">${money(s.total, { decimals: 2 })}</p></div>
    <div><p class="muted">Te deben</p><p class="big ${r.total ? 'pos-text' : ''}">${money(r.total, { decimals: 2 })}</p></div>
    <div><p class="muted">Debes</p><p class="big ${p.total ? 'warn-text' : ''}">${money(p.total, { decimals: 2 })}</p></div>
  </section>
  ${r.people.length || p.items.length ? `<section class="grid-2">
    ${r.people.length ? receivablesCard(r, model) : ''}
    ${p.items.length ? payablesCard(p, model) : ''}
  </section>` : ''}
  ${historyCard(ms, model, accounts)}`;
}

function receivablesCard(r, model) {
  return `<article class="card" id="te-deben">
    <div class="card-head"><h2>${icon('users', 18)} Te deben</h2><span class="num strong">${money(r.total, { decimals: 2 })}</span></div>
    <ul class="list">${r.people.map((person) => `
      <li class="owed">
        <div class="owed-head">
          <p class="row-title">${esc(person.name)}</p>
          <p class="row-title num">${money(person.amount, { decimals: 2 })}</p>
          ${person.items.length > 1 ? `<button class="btn btn-ghost btn-sm" data-action="settle-person" data-person="${esc(person.name)}">${icon('check', 15)} Todo cobrado</button>` : ''}
        </div>
        <ul class="owed-items">${person.items.map(({ movement: m, share }) => `
          <li>
            <span class="grow">${esc(m.merchant || 'Gasto')} <span class="muted nowrap">· ${short(m.date)}</span></span>
            <span class="num">${amt(share.amount, m.currency, model.base)}</span>
            <button class="btn btn-ghost btn-sm" data-action="settle-share" data-id="${esc(m.id)}" data-share="${esc(share.id)}">${icon('check', 15)} Cobrado</button>
          </li>`).join('')}</ul>
      </li>`).join('')}</ul>
    <p class="footnote">Al marcarlo como cobrado (por ejemplo, cuando llegue el Bizum), el dinero vuelve a la cuenta con la que pagaste.</p>
  </article>`;
}

function payablesCard(p, model) {
  return `<article class="card" id="debes">
    <div class="card-head"><h2>${icon('debt', 18)} Debes</h2><span class="num strong">${money(p.total, { decimals: 2 })}</span></div>
    <ul class="list">${p.items.map(({ movement: m }) => `
      <li class="item-row">
        <div class="grow">
          <p class="row-title">${esc(m.person || 'Alguien')}</p>
          <p class="row-sub">${esc(m.merchant || 'Gasto')} · ${short(m.date)}</p>
        </div>
        <p class="row-title num">${amt(m.amount, m.currency, model.base)}</p>
        <button class="btn btn-ghost btn-sm" data-action="settle-owe" data-id="${esc(m.id)}">${icon('check', 15)} Pagado</button>
      </li>`).join('')}</ul>
    <p class="footnote">Cuenta como tu gasto desde ya. Al marcarlo como pagado, sale de la cuenta que elijas.</p>
  </article>`;
}

function historyCard(ms, model, accounts) {
  const sorted = [...ms].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.at || 0) - (a.at || 0));
  const months = new Map();
  for (const m of sorted) {
    const k = (m.date || '').slice(0, 7);
    if (!months.has(k)) months.set(k, []);
    months.get(k).push(m);
  }
  return `<section class="card">
    <div class="card-head"><h2>Movimientos</h2></div>
    ${[...months.entries()].map(([ym, list]) => {
      const spent = list.filter(isConsumption);
      const sameCur = spent.every((m) => (m.currency || model.base) === model.base);
      const total = spent.reduce((acc, m) => acc + toNumber(myCost(m)), 0);
      return `<h3 class="month-head"><span>${monthLabel(ym)}</span>${sameCur ? `<span class="muted">Tu gasto ${money(total, { decimals: 2 })}</span>` : ''}</h3>
      <ul class="list">${list.map((m) => row(m, model, accounts)).join('')}</ul>`;
    }).join('')}
    <p class="footnote">«Tu gasto» suma solo tu parte de cada pago. Lo que adelantaste por otros no cuenta como gasto: está en «Te deben». Los ingresos, traspasos y compras o ventas de inversiones no cuentan como gasto.</p>
  </section>`;
}

function row(m, model, accounts) {
  const d = dateOf(m.date);
  const cur = m.currency || model.base;
  const acc = (id) => (id ? esc(accounts.get(id) || 'Cuenta eliminada') : 'Sin cuenta');
  const simple = { income: ['Ingreso', 'tag-on', '+'], transfer: ['Traspaso', '', ''], buy: ['Compra', 'tag-on', '−'], sell: ['Venta', 'tag-warn', '+'] }[m.type];
  if (simple) {
    const [label, cls, signChar] = simple;
    const title = m.type === 'transfer' ? 'Traspaso' : m.type === 'income' ? m.merchant || 'Ingreso' : esc(accounts.get(m.assetId) || m.merchant || 'Inversión');
    const sub = m.type === 'transfer' ? `${acc(m.fromAccountId)} → ${acc(m.toAccountId)}`
      : m.type === 'income' ? `${esc(m.category || 'Sin categoría')} · ${acc(m.accountId)}`
      : `${m.quantity ? `${number(toNumber(m.quantity))} uds · ` : ''}${m.type === 'buy' ? 'desde' : 'a'} ${acc(m.accountId)} · no es gasto`;
    return `<li class="item-row">
      <div class="datebox"><span>${monthShort(d)}</span><strong>${dayNum(d)}</strong></div>
      <div class="grow">
        <p class="row-title">${m.type === 'income' ? esc(title) : title} <span class="tag ${cls}">${label}</span>${demoTag(m)}</p>
        <p class="row-sub">${sub}${m.notes ? ` · ${esc(m.notes)}` : ''}</p>
      </div>
      <div class="num"><p class="row-title ${m.type === 'income' ? 'pos-text' : ''}">${signChar}${amt(m.amount, cur, model.base)}</p></div>
      ${rowActions('movements', m.id)}
    </li>`;
  }
  const tags = [
    m.source === 'applepay' ? '<span class="tag">Apple Pay</span>' : '',
    m.source === 'subscription' ? '<span class="tag tag-on">Suscripción</span>' : '',
    m.shares?.length ? '<span class="tag tag-on">Compartido</span>' : '',
    m.type === 'owe' ? `<span class="tag tag-warn">${m.settledAt ? 'Devuelto' : 'Pagó otra persona'}</span>` : '',
  ].join('');
  let sub;
  let right;
  if (m.type === 'owe') {
    sub = `Pagó ${esc(m.person || 'otra persona')}${m.settledAt && m.settleAccountId ? ` · devuelto desde ${esc(accounts.get(m.settleAccountId) || 'una cuenta')}` : ''}`;
    right = `<p class="row-title">${amt(m.amount, cur, model.base)}</p><p class="row-sub">tu parte</p>`;
  } else {
    const shares = m.shares || [];
    const done = shares.filter((s) => s.settledAt).length;
    const acc = m.accountId ? esc(accounts.get(m.accountId) || 'Cuenta eliminada') : 'Sin cuenta';
    sub = shares.length
      ? `${acc} · ${done === shares.length ? 'todo cobrado' : `${done} de ${shares.length} ${shares.length === 1 ? 'parte cobrada' : 'partes cobradas'}`}`
      : acc;
    right = shares.length
      ? `<p class="row-title">${amt(m.myShare, cur, model.base)}</p><p class="row-sub">de ${amt(m.amount, cur, model.base)}</p>`
      : `<p class="row-title">${amt(m.amount, cur, model.base)}</p>`;
  }
  return `<li class="item-row">
    <div class="datebox"><span>${monthShort(d)}</span><strong>${dayNum(d)}</strong></div>
    <div class="grow">
      <p class="row-title">${esc(m.merchant || 'Sin concepto')} ${tags}${demoTag(m)}</p>
      <p class="row-sub">${m.category ? `${esc(m.category)} · ` : ''}${sub}${m.notes ? ` · ${esc(m.notes)}` : ''}</p>
    </div>
    <div class="num">${right}</div>
    ${rowActions('movements', m.id)}
  </li>`;
}
