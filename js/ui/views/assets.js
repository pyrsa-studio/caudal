import { icon } from '../icons.js';
import { esc, money, percent } from '../format.js';
import { pageHeader, subnav, demoBanner, emptyState, priceStatusBar, quoteChip, assetDetail, rowActions, demoTag } from '../components.js';
import { ASSET_KINDS } from '../../valuation.js';

export function render(model, ctx) {
  const add = `<button class="btn btn-primary" data-action="add" data-collection="assets">${icon('plus', 16)} Añadir activo</button>`;
  const head = `${pageHeader('Patrimonio', { subtitle: `Activos valorados en ${model.base}`, actions: add })}${subnav([['patrimonio', 'Activos'], ['rendimiento', 'Rendimiento']], 'patrimonio')}`;

  if (!model.valued.length) {
    return `${head}${demoBanner(model)}<section class="card">${emptyState({
      ico: 'wallet',
      title: 'Todavía no hay activos',
      text: 'Añade efectivo, cuentas bancarias, acciones, fondos, criptomonedas, inmuebles u otros bienes. Para las inversiones basta con indicar el símbolo y la cantidad: el precio se consulta automáticamente.',
      actions: add,
    })}</section>`;
  }

  const groups = Object.keys(ASSET_KINDS).map((kind) => ({ kind, ...ASSET_KINDS[kind], items: model.valued.filter((v) => (ASSET_KINDS[v.asset.kind] ? v.asset.kind : 'other') === kind) })).filter((g) => g.items.length);

  return `${head}${demoBanner(model)}
  <section class="summary-strip">
    <div><p class="muted">Total activos</p><p class="big">${money(model.totals.assets)}</p></div>
    <div><p class="muted">Inversiones con precio de mercado</p><p class="big">${model.marketCount}</p></div>
    <div><p class="muted">Sin cotización</p><p class="big ${model.unpriced.length ? 'warn-text' : ''}">${model.unpriced.length}</p></div>
  </section>
  ${priceStatusBar(model, ctx.summary)}
  ${groups.map((g) => {
    const priced = g.items.filter((v) => v.value != null);
    const sum = priced.length ? priced.reduce((s, v) => s + v.value, 0) : null;
    return `<section class="card">
      <div class="card-head"><h2><span class="swatch" style="background:${g.color}"></span>${esc(g.label)}</h2><span class="num strong">${money(sum)}</span></div>
      <ul class="list">${g.items.map((v) => `
        <li class="item-row">
          <div class="grow">
            <p class="row-title">${esc(v.asset.name)} ${demoTag(v.asset)}</p>
            <p class="row-sub">${assetDetail(v)}</p>
          </div>
          <div class="num">
            <p class="row-title">${v.value == null ? '<span class="muted">—</span>' : money(v.value)}</p>
            <p class="row-sub">${quoteChip(v)}</p>
          </div>
          ${rowActions('assets', v.asset.id)}
        </li>`).join('')}</ul>
    </section>`;
  }).join('')}
  ${model.unpriced.length ? `<p class="footnote">${icon('info', 14)} Los activos sin cotización no se suman al total hasta que el proveedor devuelva un precio. Nunca se estima un precio. Pasa el cursor sobre «Sin cotización» para ver el motivo.</p>` : ''}`;
}
