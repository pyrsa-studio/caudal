import { icon } from '../icons.js';
import { esc, money, number } from '../format.js';
import { pageHeader, demoBanner, emptyState, rowActions, demoTag } from '../components.js';
import { DEBT_KINDS, toNumber } from '../../valuation.js';

export function render(model) {
  const add = `<button class="btn btn-primary" data-action="add" data-collection="debts">${icon('plus', 16)} Añadir deuda</button>`;
  const head = pageHeader('Deudas', { subtitle: 'Hipotecas, préstamos, tarjetas y otras obligaciones', actions: add });

  if (!model.debts.length) {
    return `${head}${demoBanner(model)}<section class="card">${emptyState({
      ico: 'debt',
      title: 'No tienes deudas registradas',
      text: 'Si tienes hipoteca, préstamos o saldo pendiente en tarjetas, añádelos con el importe pendiente: se restarán de tu patrimonio neto.',
      actions: add,
    })}</section>`;
  }

  const monthly = model.debts.reduce((s, d) => s + toNumber(d.debt.monthlyPayment), 0);
  return `${head}${demoBanner(model)}
  <section class="summary-strip">
    <div><p class="muted">Total pendiente</p><p class="big">${money(model.totals.debts)}</p></div>
    <div><p class="muted">Cuotas mensuales</p><p class="big">${money(monthly, { decimals: 2 })}</p></div>
    <div><p class="muted">Peso sobre activos</p><p class="big">${model.totals.assets ? number((model.totals.debts / model.totals.assets) * 100, 1) + ' %' : '—'}</p></div>
  </section>
  <section class="card">
    <ul class="list">${model.debts.map(({ debt: d, value }) => `
      <li class="item-row">
        <div class="grow">
          <p class="row-title">${esc(d.name)} ${demoTag(d)}</p>
          <p class="row-sub">${esc(DEBT_KINDS[d.kind]?.label || 'Otra')}${toNumber(d.rate) ? ` · ${number(toNumber(d.rate), 2)} % interés` : ''}${toNumber(d.monthlyPayment) ? ` · ${money(toNumber(d.monthlyPayment), { decimals: 2, currency: d.currency || model.base })}/mes` : ''}${d.notes ? ` · ${esc(d.notes)}` : ''}</p>
        </div>
        <p class="row-title num">${money(value)}</p>
        ${rowActions('debts', d.id)}
      </li>`).join('')}</ul>
  </section>`;
}
