import { icon } from '../icons.js';
import { esc, money, monthShort, dayNum, inDaysLabel } from '../format.js';
import { pageHeader, demoBanner, emptyState, rowActions, demoTag } from '../components.js';
import { FREQUENCIES, toNumber } from '../../valuation.js';

export function render(model, ctx) {
  const add = `<button class="btn btn-primary" data-action="add" data-collection="subscriptions">${icon('plus', 16)} Añadir suscripción</button>`;
  const head = pageHeader('Suscripciones', { subtitle: 'Pagos recurrentes y su próximo cobro', actions: add });
  const subs = ctx.state.subscriptions;

  if (!subs.length) {
    return `${head}${demoBanner(model)}<section class="card">${emptyState({
      ico: 'repeat',
      title: 'Sin suscripciones registradas',
      text: 'Añade servicios, cuotas o seguros con su importe, frecuencia y próxima fecha de cobro. Calcularemos el coste mensual y anual y te avisaremos de los próximos cobros.',
      actions: add,
    })}</section>`;
  }

  const s = model.subscriptions;
  const upcoming = s.upcoming;
  const paused = subs.filter((x) => x.active === false);
  const byCat = {};
  for (const x of subs) {
    if (x.active === false) continue;
    const f = FREQUENCIES[x.frequency] || FREQUENCIES.monthly;
    const k = x.category || 'Sin categoría';
    byCat[k] = (byCat[k] || 0) + (toNumber(x.amount) * f.perYear) / 12;
  }
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);

  const accounts = new Map(ctx.state.assets.map((a) => [a.id, a.name]));
  const row = (sub, date, inDays) => `
    <li class="item-row">
      ${date ? `<div class="datebox"><span>${monthShort(date)}</span><strong>${dayNum(date)}</strong></div>` : '<div class="datebox off"><span>—</span></div>'}
      <div class="grow">
        <p class="row-title">${esc(sub.name)} ${demoTag(sub)}${sub.active === false ? '<span class="tag">En pausa</span>' : ''}</p>
        <p class="row-sub">${esc(sub.category || 'Sin categoría')} · ${FREQUENCIES[sub.frequency]?.label || 'Mensual'}${date ? ` · ${inDaysLabel(inDays)}` : ''}${sub.accountId ? ` · ${icon('bolt', 12)} se cobra de ${esc(accounts.get(sub.accountId) || 'una cuenta eliminada')}` : ''}</p>
      </div>
      <p class="row-title num">${money(toNumber(sub.amount), { decimals: 2, currency: sub.currency || model.base })}</p>
      ${rowActions('subscriptions', sub.id)}
    </li>`;

  return `${head}${demoBanner(model)}
  <section class="summary-strip">
    <div><p class="muted">Coste mensual</p><p class="big">${money(s.monthly, { decimals: 2 })}</p></div>
    <div><p class="muted">Coste anual</p><p class="big">${money(s.yearly, { decimals: 2 })}</p></div>
    <div><p class="muted">Activas</p><p class="big">${subs.length - paused.length}</p></div>
  </section>
  <section class="grid-2 grid-2-wide">
    <article class="card">
      <div class="card-head"><h2>Por fecha de cobro</h2></div>
      <ul class="list">${upcoming.map(({ sub, date, inDays }) => row(sub, date, inDays)).join('')}${paused.map((p) => row(p, null)).join('')}</ul>
    </article>
    <article class="card">
      <div class="card-head"><h2>Coste mensual por categoría</h2></div>
      <ul class="list">${cats.map(([k, v]) => `<li class="dist-row"><div class="grow"><p class="row-title">${esc(k)}</p><div class="meter"><span style="width:${s.monthly ? (v / s.monthly) * 100 : 0}%"></span></div></div><p class="row-title num">${money(v, { decimals: 2 })}</p></li>`).join('')}</ul>
      <p class="footnote">Importes anuales, trimestrales y semanales prorrateados a su equivalente mensual.</p>
      <p class="footnote">Si eliges en una suscripción la cuenta de la que se cobra, el día del cobro se apunta sola como gasto y se descuenta de esa cuenta.</p>
    </article>
  </section>`;
}
