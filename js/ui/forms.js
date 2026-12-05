// Formularios de alta y edición en un <dialog>, más un diálogo de confirmación.

import * as store from '../store.js';
import { icon } from './icons.js';
import { esc, number, money } from './format.js';
import { ASSET_KINDS, MARKET_KINDS, DEBT_KINDS, FREQUENCIES, toNumber } from '../valuation.js';
import { providersFor, getProvider } from '../prices/providers/index.js';
import { QUOTE_CURRENCIES } from '../config.js';
import { isoDate, addMonths } from '../dates.js';
import { splitShares, isPaymentAccount, accountDeltas, round2, EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../movements.js';
import { isInvestment, INVEST_KINDS, positionOf, hasCost } from '../investments.js';

const dialog = () => document.getElementById('modal');

// ---------- hoja fija en el móvil ----------
// En el iPhone, «overflow: hidden» no impide que la página de detrás se mueva, y
// con el teclado abierto se puede arrastrar todo. Se fija el fondo y se coloca la
// hoja justo encima del teclado.
let lockedY = null;
function lockPage() {
  if (lockedY !== null) return;
  lockedY = window.scrollY;
  Object.assign(document.body.style, { position: 'fixed', top: `-${lockedY}px`, left: '0', right: '0', width: '100%' });
}
function unlockPage() {
  if (lockedY === null) return;
  const y = lockedY;
  lockedY = null;
  Object.assign(document.body.style, { position: '', top: '', left: '', right: '', width: '' });
  window.scrollTo(0, y);
  requestAnimationFrame(() => { if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y); });
}
function fitToKeyboard() {
  const d = dialog();
  const vv = window.visualViewport;
  if (!d.open || !vv) return;
  // Hueco que tapa el teclado por abajo
  const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
  d.style.setProperty('--kb', `${covered}px`);
  d.style.setProperty('--vvh', `${vv.height}px`);
}
window.visualViewport?.addEventListener('resize', fitToKeyboard);
window.visualViewport?.addEventListener('scroll', fitToKeyboard);

function open(html, onMount) {
  const d = dialog();
  d.innerHTML = html;
  if (!d.open) {
    lockPage();
    d.showModal();
    d.addEventListener('close', () => { unlockPage(); d.style.removeProperty('--kb'); d.style.removeProperty('--vvh'); }, { once: true });
  }
  fitToKeyboard();
  // Al enfocar un campo, que quede a la vista dentro de la hoja (no moviendo la página)
  d.querySelector('.sheet-body')?.addEventListener('focusin', (e) => {
    setTimeout(() => { fitToKeyboard(); e.target.scrollIntoView?.({ block: 'nearest' }); }, 250);
  });
  d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => d.close()));
  onMount?.(d);
  d.querySelector('input:not([type=hidden]), select')?.focus();
}

const options = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(v.label ?? v)}</option>`).join('');
const currencyOptions = (cur) => QUOTE_CURRENCIES.map((c) => `<option ${c === cur ? 'selected' : ''}>${c}</option>`).join('');
const numVal = (v) => (v === undefined || v === null || v === '' ? '' : number(toNumber(v), 8).replace(/\./g, ''));

function shell(title, body, { submit = 'Guardar' } = {}) {
  return `<form method="dialog" class="sheet" novalidate>
    <header class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Cerrar">${icon('x', 18)}</button></header>
    <div class="sheet-body">${body}</div>
    <p class="form-error" hidden></p>
    <footer class="sheet-foot"><button type="button" class="btn btn-ghost" data-close>Cancelar</button><button class="btn btn-primary" type="submit">${submit}</button></footer>
  </form>`;
}

function bindSubmit(d, collect) {
  d.querySelector('form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const err = d.querySelector('.form-error');
    try {
      collect(new FormData(ev.target));
      d.close();
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
    }
  });
}

const need = (cond, msg) => { if (!cond) throw new Error(msg); };

// ---------- Activos ----------

export function assetForm(asset, ctx) {
  const base = ctx.state.settings.baseCurrency;
  const a = asset || { kind: 'bank', valuation: 'manual', currency: base };
  const isEdit = !!asset;
  // Saldo actual = saldo fijado a mano + gastos y cobros apuntados después.
  const delta = asset ? accountDeltas(ctx.state.movements || [], [asset], ctx.fx).get(asset.id) || 0 : 0;
  // Inversiones: cantidad, valor y coste actuales = lo fijado a mano + compras y ventas posteriores.
  const pos = asset && isInvestment(asset) ? positionOf(asset, ctx.state.movements || [], ctx.fx, base) : null;
  const traded = !!pos?.trades.length;
  const shown = pos ? (a.valuation === 'market' ? a.value : pos.value) : a.value == null || a.value === '' ? a.value : round2(toNumber(a.value) + delta);
  const shownQty = pos && a.valuation === 'market' ? pos.quantity : a.quantity;
  const shownCost = pos ? pos.cost : hasCost(a) ? toNumber(a.costBasis) : null;

  const body = `
    <div class="form-grid">
      <label class="field"><span>Tipo</span><select name="kind">${options(ASSET_KINDS, a.kind)}</select></label>
      <label class="field"><span>Nombre</span><input name="name" required value="${esc(a.name || '')}" placeholder="Ej.: Cuenta nómina, Bitcoin, Piso centro"></label>
    </div>
    <div class="field" data-show="market-kind">
      <span>Cómo se valora</span>
      <div class="segmented wide" role="radiogroup">
        <label><input type="radio" name="valuation" value="market" ${a.valuation === 'market' ? 'checked' : ''}><span>Precio de mercado</span></label>
        <label><input type="radio" name="valuation" value="manual" ${a.valuation !== 'market' ? 'checked' : ''}><span>Valor manual</span></label>
      </div>
    </div>
    <div data-show="market">
      <div class="form-grid">
        <label class="field"><span>Fuente de precio</span><select name="provider"></select><small data-provider-note></small></label>
        <label class="field"><span>Cantidad que posees</span><input name="quantity" inputmode="decimal" value="${numVal(shownQty)}" placeholder="Ej.: 0,25"></label>
      </div>
      <label class="field"><span data-symbol-label>Símbolo</span>
        <div class="input-row"><input name="symbol" value="${esc(a.symbol || '')}" autocomplete="off" spellcheck="false"><button type="button" class="btn btn-ghost btn-sm" data-search>${icon('search', 15)} Buscar</button></div>
        <small data-symbol-hint></small>
      </label>
      <ul class="search-results" hidden></ul>
      <label class="field" data-show="quote-currency"><span>Moneda en que cotiza</span><select name="quoteCurrency">${currencyOptions(a.quoteCurrency || 'USD')}</select><small>Este proveedor no indica la moneda; se convierte a ${base} con el tipo del BCE.</small></label>
    </div>
    <div data-show="manual" class="form-grid">
      <label class="field"><span>Valor actual</span><input name="value" inputmode="decimal" value="${numVal(shown)}" placeholder="Ej.: 12.500">${delta ? `<small>Incluye ${esc(money(delta, { decimals: 2, currency: a.currency || base }))} de gastos y cobros apuntados desde la última vez que fijaste el saldo. Si escribes el saldo real del banco, los anteriores quedan incluidos.</small>` : ''}</label>
      <label class="field"><span>Moneda</span><select name="currency">${currencyOptions(a.currency || base)}</select></label>
    </div>
    <div data-show="invest" class="cost-box">
      <label class="field"><span>Coste de compra total en ${esc(base)} (opcional)</span><input name="costBasis" inputmode="decimal" value="${numVal(shownCost)}" placeholder="Ej.: 4.000">
        <small>Lo que pagaste en total por lo que tienes ahora, comisiones incluidas. Sirve para calcular la ganancia. Si lo dejas vacío, la rentabilidad quedará pendiente y no se inventa.</small></label>
      ${traded ? `<p class="footnote">Cantidad, valor y coste incluyen ${pos.trades.length} ${pos.trades.length === 1 ? 'compra o venta registrada' : 'compras y ventas registradas'}. Si los cambias aquí, pasan a ser el nuevo punto de partida.</p>` : ''}
    </div>
    <label class="field"><span>Nota (opcional)</span><input name="notes" value="${esc(a.notes || '')}" placeholder="Ej.: Banco, ubicación, broker donde lo tienes…"></label>
    ${a.demo ? '<p class="footnote">Este elemento es de demostración.</p>' : ''}`;

  open(shell(isEdit ? 'Editar activo' : 'Nuevo activo', body), (d) => {
    const f = d.querySelector('form');
    const providerSel = f.elements.provider;
    const results = d.querySelector('.search-results');

    const sync = () => {
      const kind = f.elements.kind.value;
      const marketKind = MARKET_KINDS.includes(kind);
      const valuation = marketKind ? f.elements.valuation.value : 'manual';
      d.querySelector('[data-show="market-kind"]').hidden = !marketKind;
      d.querySelector('[data-show="market"]').hidden = valuation !== 'market';
      d.querySelector('[data-show="manual"]').hidden = valuation === 'market';
      d.querySelector('[data-show="invest"]').hidden = !INVEST_KINDS.includes(kind);
      const provs = providersFor(kind);
      const cur = providerSel.value || a.provider;
      providerSel.innerHTML = provs.map((p) => {
        const cfg = ctx.state.settings.providers[p.id] || {};
        const ready = cfg.enabled && (!p.requiresKey || cfg.apiKey);
        return `<option value="${p.id}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}${ready ? '' : ' (sin configurar)'}</option>`;
      }).join('');
      const p = getProvider(providerSel.value);
      if (p) {
        const cfg = ctx.state.settings.providers[p.id] || {};
        const ready = cfg.enabled && (!p.requiresKey || cfg.apiKey);
        d.querySelector('[data-symbol-label]').textContent = p.symbolLabel;
        d.querySelector('[data-symbol-hint]').textContent = p.symbolHint;
        d.querySelector('[data-provider-note]').innerHTML = ready ? (p.realtime ? 'Admite tiempo real.' : 'Precio por consulta periódica.') : '<span class="warn-text">Actívalo en Ajustes; hasta entonces aparecerá «sin cotización».</span>';
        d.querySelector('[data-show="quote-currency"]').hidden = p.returnsCurrency;
      }
    };
    f.addEventListener('change', (e) => { if (['kind', 'valuation', 'provider'].includes(e.target.name)) sync(); });
    sync();

    d.querySelector('[data-search]').addEventListener('click', async () => {
      const p = getProvider(providerSel.value);
      const q = f.elements.symbol.value.trim() || f.elements.name.value.trim();
      results.hidden = false;
      if (!q) { results.innerHTML = '<li class="muted">Escribe un nombre o símbolo para buscar.</li>'; return; }
      if (!p.search) { results.innerHTML = '<li class="muted">Este proveedor no permite búsqueda.</li>'; return; }
      results.innerHTML = '<li class="muted">Buscando…</li>';
      try {
        const list = await p.search(q, { apiKey: ctx.state.settings.providers[p.id]?.apiKey });
        results.innerHTML = list.length ? list.map((r, i) => `<li><button type="button" data-i="${i}"><strong>${esc(r.symbol)}</strong> <span>${esc(r.name || '')}</span> <em>${esc(r.detail || '')}</em></button></li>`).join('') : '<li class="muted">Sin resultados.</li>';
        results.querySelectorAll('button[data-i]').forEach((b) => b.addEventListener('click', () => {
          const r = list[+b.dataset.i];
          f.elements.symbol.value = r.symbol;
          if (!f.elements.name.value.trim()) f.elements.name.value = r.name || r.symbol;
          if (r.currency && QUOTE_CURRENCIES.includes(r.currency)) f.elements.quoteCurrency.value = r.currency;
          results.hidden = true;
        }));
      } catch (e) {
        results.innerHTML = `<li class="warn-text">${esc(e.message)}</li>`;
      }
    });

    bindSubmit(d, (fd) => {
      const kind = fd.get('kind');
      const valuation = MARKET_KINDS.includes(kind) ? fd.get('valuation') : 'manual';
      const name = fd.get('name').trim();
      need(name, 'Pon un nombre al activo.');
      const item = { ...(asset || {}), kind, name, notes: fd.get('notes').trim(), valuation };
      const invest = INVEST_KINDS.includes(kind);
      const costText = invest ? fd.get('costBasis').trim() : '';
      const cost = costText === '' ? null : toNumber(costText);
      need(cost == null || cost >= 0, 'El coste de compra no puede ser negativo.');
      const costChanged = invest && (cost ?? null) !== (shownCost ?? null);
      const now = Date.now();
      if (valuation === 'market') {
        need(fd.get('symbol').trim(), 'Indica el símbolo del activo.');
        need(toNumber(fd.get('quantity')) >= 0 && fd.get('quantity').trim() !== '', 'Indica la cantidad que posees.');
        need(toNumber(fd.get('quantity')) > 0 || traded, 'La cantidad debe ser mayor que cero.');
        Object.assign(item, { provider: fd.get('provider'), symbol: fd.get('symbol').trim(), quoteCurrency: fd.get('quoteCurrency') });
        const qty = toNumber(fd.get('quantity'));
        // Las compras y ventas ya se suman solas: solo se fija de nuevo si cambias algo.
        if (!asset || asset.valuation !== 'market' || qty !== shownQty || costChanged) {
          Object.assign(item, { quantity: qty });
          if (invest) Object.assign(item, { costBasis: cost, costCurrency: base, positionSetAt: now });
        }
        delete item.value;
      } else {
        need(fd.get('value').trim() !== '', 'Indica el valor actual.');
        const value = toNumber(fd.get('value'));
        const currency = fd.get('currency');
        // Solo si cambias el saldo (o es nuevo) se fija de nuevo; si no, se mantienen los movimientos.
        if (!asset || asset.valuation === 'market' || value !== shown || currency !== a.currency || costChanged) {
          Object.assign(item, { value, currency, valueSetAt: now });
          if (invest) Object.assign(item, { costBasis: cost, costCurrency: base, positionSetAt: now });
        }
      }
      if (!invest) { delete item.costBasis; delete item.costCurrency; delete item.positionSetAt; }
      store.upsert('assets', item);
    });
  });
}

// ---------- Deudas ----------

export function debtForm(debt, ctx) {
  const base = ctx.state.settings.baseCurrency;
  const d0 = debt || { kind: 'loan', currency: base };
  const body = `
    <div class="form-grid">
      <label class="field"><span>Tipo</span><select name="kind">${options(DEBT_KINDS, d0.kind)}</select></label>
      <label class="field"><span>Nombre</span><input name="name" value="${esc(d0.name || '')}" placeholder="Ej.: Hipoteca, Préstamo coche"></label>
      <label class="field"><span>Importe pendiente</span><input name="balance" inputmode="decimal" value="${numVal(d0.balance)}" placeholder="Ej.: 95.000"></label>
      <label class="field"><span>Moneda</span><select name="currency">${currencyOptions(d0.currency || base)}</select></label>
      <label class="field"><span>Interés anual % (opcional)</span><input name="rate" inputmode="decimal" value="${numVal(d0.rate)}" placeholder="Ej.: 2,5"></label>
      <label class="field"><span>Cuota mensual (opcional)</span><input name="monthlyPayment" inputmode="decimal" value="${numVal(d0.monthlyPayment)}" placeholder="Ej.: 620"></label>
    </div>
    <label class="field"><span>Nota (opcional)</span><input name="notes" value="${esc(d0.notes || '')}"></label>`;
  open(shell(debt ? 'Editar deuda' : 'Nueva deuda', body), (d) => bindSubmit(d, (fd) => {
    const name = fd.get('name').trim();
    need(name, 'Pon un nombre a la deuda.');
    need(fd.get('balance').trim() !== '' && toNumber(fd.get('balance')) >= 0, 'Indica el importe pendiente.');
    store.upsert('debts', { ...(debt || {}), kind: fd.get('kind'), name, balance: toNumber(fd.get('balance')), currency: fd.get('currency'), rate: toNumber(fd.get('rate')), monthlyPayment: toNumber(fd.get('monthlyPayment')), notes: fd.get('notes').trim() });
  }));
}

// ---------- Suscripciones ----------

export function subscriptionForm(sub, ctx) {
  const base = ctx.state.settings.baseCurrency;
  const s = sub || { frequency: 'monthly', currency: base, active: true, nextDate: isoDate(addMonths(new Date(), 1)) };
  const cats = [...new Set(['Entretenimiento', 'Hogar', 'Salud', 'Tecnología', 'Transporte', 'Seguros', 'Información', ...ctx.state.subscriptions.map((x) => x.category).filter(Boolean)])];
  const body = `
    <div class="form-grid">
      <label class="field"><span>Nombre</span><input name="name" value="${esc(s.name || '')}" placeholder="Ej.: Netflix, Gimnasio"></label>
      <label class="field"><span>Categoría</span><input name="category" list="cats" value="${esc(s.category || '')}" placeholder="Ej.: Entretenimiento"><datalist id="cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <label class="field"><span>Importe</span><input name="amount" inputmode="decimal" value="${numVal(s.amount)}" placeholder="Ej.: 12,99"></label>
      <label class="field"><span>Moneda</span><select name="currency">${currencyOptions(s.currency || base)}</select></label>
      <label class="field"><span>Frecuencia</span><select name="frequency">${options(FREQUENCIES, s.frequency)}</select></label>
      <label class="field"><span>Próximo cobro</span><input type="date" name="nextDate" value="${esc(s.nextDate || '')}"></label>
    </div>
    <label class="field"><span>Se cobra de</span><select name="accountId">${accountOptions(ctx.state.assets, s.accountId, 'Ninguna cuenta (lo registro yo)')}</select>
      <small>Con una cuenta, cada fecha de cobro se apunta sola como gasto y se descuenta de esa cuenta. Empieza a contar desde hoy: los cobros anteriores no se descuentan.</small></label>
    <label class="check"><input type="checkbox" name="active" ${s.active !== false ? 'checked' : ''}> Activa (desmárcala para pausarla sin borrarla)</label>
    <p class="footnote">Cuando pase la fecha, el próximo cobro se calcula solo según la frecuencia.</p>`;
  open(shell(sub ? 'Editar suscripción' : 'Nueva suscripción', body), (d) => bindSubmit(d, (fd) => {
    const name = fd.get('name').trim();
    need(name, 'Pon un nombre a la suscripción.');
    need(toNumber(fd.get('amount')) > 0, 'El importe debe ser mayor que cero.');
    need(fd.get('nextDate'), 'Indica la fecha del próximo cobro.');
    const accountId = fd.get('accountId') || '';
    const item = { ...(sub || {}), name, category: fd.get('category').trim(), amount: toNumber(fd.get('amount')), currency: fd.get('currency'), frequency: fd.get('frequency'), nextDate: fd.get('nextDate'), active: fd.get('active') === 'on', accountId };
    // Cobro automático desde ahora (al elegir o cambiar la cuenta, o al reactivarla).
    if (accountId && (accountId !== sub?.accountId || !sub?.autoFromAt || (sub?.active === false && item.active))) item.autoFromAt = Date.now();
    if (!accountId) delete item.autoFromAt;
    store.upsert('subscriptions', item);
  }));
}

// ---------- Gastos ----------

const accountOptions = (assets, cur, none = 'Ninguna (no descontar de una cuenta)') =>
  `<option value="">${esc(none)}</option>${assets.filter(isPaymentAccount).map((a) => `<option value="${esc(a.id)}" ${a.id === cur ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}`;

/** Gasto: lo pagaste tú (y quizá compartido) o lo pagó otra persona por ti. */
export function movementForm(mov, ctx, { focusShared = false, prefill = null } = {}) {
  const st = ctx.state;
  const base = st.settings.baseCurrency;
  const m = mov || { type: 'expense', currency: base, date: isoDate(new Date()), accountId: st.settings.payments?.accountId || '', ...(prefill || {}) };
  const oldShares = m.shares || [];
  const shared = oldShares.length > 0 || focusShared;
  const named = oldShares.map((s) => s.name).filter(Boolean);
  const body = `
    <div class="segmented wide" role="radiogroup" aria-label="Quién pagó">
      <label><input type="radio" name="type" value="expense" ${m.type !== 'owe' ? 'checked' : ''}><span>Lo pagué yo</span></label>
      <label><input type="radio" name="type" value="owe" ${m.type === 'owe' ? 'checked' : ''}><span>Lo pagó otra persona</span></label>
    </div>
    <div class="form-grid">
      <label class="field"><span>Concepto</span><input name="merchant" value="${esc(m.merchant || '')}" placeholder="Ej.: Cena, Supermercado"></label>
      <label class="field"><span data-amount-label>Importe total</span><input name="amount" inputmode="decimal" value="${numVal(m.amount)}" placeholder="Ej.: 100"></label>
      <label class="field"><span>Moneda</span><select name="currency">${currencyOptions(m.currency || base)}</select></label>
      <label class="field"><span>Fecha</span><input type="date" name="date" value="${esc(m.date || isoDate(new Date()))}"></label>
      <label class="field"><span>Categoría</span><select name="category">${categoryOptions(EXPENSE_CATEGORIES, st.movements, ['expense', 'owe'], m.category)}</select></label>
    </div>
    <div data-show="expense">
      <label class="field"><span>Pagado con</span><select name="accountId">${accountOptions(st.assets, m.accountId)}</select>
        <small>Se descuenta de esa cuenta. Solo aparecen cuentas bancarias y efectivo con valor manual.</small></label>
      <label class="check"><input type="checkbox" name="shared" ${shared ? 'checked' : ''}> Es compartido: pagué por más gente</label>
      <div data-show="shared" class="shared-box">
        <div class="segmented wide" role="radiogroup" aria-label="Cómo se reparte">
          <label><input type="radio" name="split" value="equal" ${!shared || !oldShares.length ? 'checked' : ''}><span>A partes iguales</span></label>
          <label><input type="radio" name="split" value="mine" ${oldShares.length ? 'checked' : ''}><span>Sé cuál es mi parte</span></label>
        </div>
        <div class="form-grid">
          <label class="field" data-show="equal"><span>Sois (contándote a ti)</span><input name="people" inputmode="numeric" value="${named.length ? named.length + 1 : ''}" placeholder="Ej.: 5"></label>
          <label class="field" data-show="mine"><span>Mi parte</span><input name="mine" inputmode="decimal" value="${oldShares.length ? numVal(m.myShare) : ''}" placeholder="Ej.: 20"></label>
          <label class="field"><span>Quién te lo debe (opcional)</span><input name="names" value="${esc(named.join(', '))}" placeholder="Ej.: Ana, Luis, Eva, Leo"><small>Separados por comas. Así sabrás a quién reclamar cada parte.</small></label>
        </div>
        <p class="split-preview" aria-live="polite"></p>
      </div>
    </div>
    <div data-show="owe" class="form-grid">
      <label class="field"><span>Quién lo pagó</span><input name="person" value="${esc(m.person || '')}" placeholder="Ej.: Luis"></label>
      <label class="field"><span>Se lo devolveré desde</span><select name="settleAccountId">${accountOptions(st.assets, m.settleAccountId || st.settings.payments?.accountId, 'Ya veré (lo eliges al pagar)')}</select></label>
    </div>
    <label class="field"><span>Nota (opcional)</span><input name="notes" value="${esc(m.notes || '')}"></label>
    ${m.source === 'applepay' ? '<p class="footnote">Apuntado automáticamente por el atajo de Apple Pay.</p>' : ''}
    ${m.subscriptionId ? '<p class="footnote">Pago de una suscripción: cuenta como gasto desde que lo registras.</p>' : ''}`;

  open(shell(mov ? 'Editar gasto' : prefill ? 'Registrar pago' : 'Nuevo gasto', body), (d) => {
    const f = d.querySelector('form');
    const preview = d.querySelector('.split-preview');
    const names = () => f.elements.names.value.split(',').map((x) => x.trim()).filter(Boolean);
    const compute = () => {
      const split = f.elements.split.value;
      return splitShares(f.elements.amount.value, split === 'mine'
        ? { mine: f.elements.mine.value, names: names() }
        : { people: f.elements.people.value || (names().length ? names().length + 1 : ''), names: names() });
    };
    const sync = () => {
      const owe = f.elements.type.value === 'owe';
      d.querySelector('[data-show="expense"]').hidden = owe;
      d.querySelector('[data-show="owe"]').hidden = !owe;
      d.querySelector('[data-amount-label]').textContent = owe ? 'Lo que le debes (tu parte)' : 'Importe total';
      const isShared = f.elements.shared.checked;
      d.querySelector('[data-show="shared"]').hidden = !isShared;
      const mine = f.elements.split.value === 'mine';
      d.querySelector('[data-show="equal"]').hidden = mine;
      d.querySelector('[data-show="mine"]').hidden = !mine;
      if (owe || !isShared) return;
      const cur = f.elements.currency.value;
      const fmt = (v) => money(v, { decimals: 2, currency: cur });
      try {
        const r = compute();
        const owed = r.shares.reduce((s, x) => s + x.amount, 0);
        preview.innerHTML = `Tu gasto: <strong>${fmt(r.myShare)}</strong> · Te deben: <strong>${fmt(round2(owed))}</strong>${r.shares.length ? ` <span class="muted">(${r.shares.map((s) => `${esc(s.name || 'Sin nombre')} ${fmt(s.amount)}`).join(' · ')})</span>` : ''}`;
      } catch (e) {
        preview.innerHTML = `<span class="muted">${esc(e.message)}</span>`;
      }
    };
    f.addEventListener('input', sync);
    f.addEventListener('change', sync);
    sync();
    if (focusShared) f.elements.people.focus();

    bindSubmit(d, (fd) => {
      const type = fd.get('type');
      const amount = toNumber(fd.get('amount'));
      need(amount > 0, 'El importe debe ser mayor que cero.');
      need(fd.get('date'), 'Indica la fecha.');
      const item = { ...(mov || prefill || {}), type, merchant: fd.get('merchant').trim(), amount: round2(amount), currency: fd.get('currency'), date: fd.get('date'), category: fd.get('category') || '', notes: fd.get('notes').trim() };
      if (!item.at) item.at = Date.now();
      if (type === 'owe') {
        need(fd.get('person').trim(), 'Indica quién lo pagó.');
        Object.assign(item, { person: fd.get('person').trim(), settleAccountId: fd.get('settleAccountId') || null, settledAt: mov?.type === 'owe' ? mov.settledAt || null : null });
        delete item.accountId; delete item.myShare; delete item.shares;
      } else {
        let myShare = round2(amount);
        let shares = [];
        if (fd.get('shared') === 'on') ({ myShare, shares } = compute());
        // Conserva lo ya cobrado (por nombre o, sin nombre, por posición).
        shares.forEach((s, i) => {
          const old = oldShares.find((o) => o.name && o.name.toLowerCase() === s.name.toLowerCase()) || (!s.name ? oldShares[i] : null);
          if (old) { s.id = old.id; s.settledAt = old.settledAt || null; }
        });
        Object.assign(item, { accountId: fd.get('accountId') || null, myShare, shares });
        delete item.person; delete item.settleAccountId; delete item.settledAt;
      }
      store.upsert('movements', item);
    });
  });
}

const categoryOptions = (defaults, movements = [], types, cur) => {
  const used = movements.filter((x) => types.includes(x.type || 'expense')).map((x) => x.category).filter(Boolean);
  const all = [...new Set([...defaults, ...used, ...(cur ? [cur] : [])])];
  return `<option value="">Sin categoría</option>${all.map((c) => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('')}`;
};

/** Ingreso manual: entra en la cuenta elegida con la misma regla que los gastos. */
export function incomeForm(mov, ctx) {
  const st = ctx.state;
  const base = st.settings.baseCurrency;
  const m = mov || { type: 'income', currency: base, date: isoDate(new Date()), accountId: st.settings.payments?.accountId || '' };
  const body = `
    <div class="form-grid">
      <label class="field"><span>Concepto</span><input name="merchant" value="${esc(m.merchant || '')}" placeholder="Ej.: Nómina, Venta de la bici"></label>
      <label class="field"><span>Importe</span><input name="amount" inputmode="decimal" value="${numVal(m.amount)}" placeholder="Ej.: 1.850"></label>
      <label class="field"><span>Moneda</span><select name="currency">${currencyOptions(m.currency || base)}</select></label>
      <label class="field"><span>Fecha</span><input type="date" name="date" value="${esc(m.date || isoDate(new Date()))}"></label>
      <label class="field"><span>Categoría</span><select name="category">${categoryOptions(INCOME_CATEGORIES, st.movements, ['income'], m.category)}</select></label>
      <label class="field"><span>Cuenta</span><select name="accountId">${accountOptions(st.assets, m.accountId, 'Ninguna (no sumar a una cuenta)')}</select></label>
    </div>
    <p class="footnote">Se suma al saldo de esa cuenta. Si después escribes a mano el saldo real del banco, este ingreso queda incluido en él.</p>
    <label class="field"><span>Nota (opcional)</span><input name="notes" value="${esc(m.notes || '')}"></label>`;
  open(shell(mov ? 'Editar ingreso' : 'Nuevo ingreso', body), (d) => bindSubmit(d, (fd) => {
    const amount = toNumber(fd.get('amount'));
    need(fd.get('merchant').trim(), 'Indica el concepto.');
    need(amount > 0, 'El importe debe ser mayor que cero.');
    need(fd.get('date'), 'Indica la fecha.');
    store.upsert('movements', {
      ...(mov || {}), type: 'income', merchant: fd.get('merchant').trim(), amount: round2(amount), currency: fd.get('currency'),
      date: fd.get('date'), category: fd.get('category') || '', accountId: fd.get('accountId') || null, notes: fd.get('notes').trim(),
      at: mov?.at || Date.now(),
    });
  }));
}

/** Traspaso entre tus cuentas: no es ingreso ni gasto. */
export function transferForm(mov, ctx) {
  const st = ctx.state;
  const base = st.settings.baseCurrency;
  const m = mov || { type: 'transfer', currency: base, date: isoDate(new Date()) };
  const body = `
    <div class="form-grid">
      <label class="field"><span>Desde</span><select name="fromAccountId">${accountOptions(st.assets, m.fromAccountId, 'Elige una cuenta')}</select></label>
      <label class="field"><span>A</span><select name="toAccountId">${accountOptions(st.assets, m.toAccountId, 'Elige una cuenta')}</select></label>
      <label class="field"><span>Importe</span><input name="amount" inputmode="decimal" value="${numVal(m.amount)}" placeholder="Ej.: 500"></label>
      <label class="field"><span>Fecha</span><input type="date" name="date" value="${esc(m.date || isoDate(new Date()))}"></label>
    </div>
    <label class="field"><span>Nota (opcional)</span><input name="notes" value="${esc(m.notes || '')}"></label>
    <p class="footnote">Mueve dinero entre tus cuentas. No cuenta como ingreso ni como gasto.</p>`;
  open(shell(mov ? 'Editar traspaso' : 'Nuevo traspaso', body), (d) => bindSubmit(d, (fd) => {
    const from = fd.get('fromAccountId');
    const to = fd.get('toAccountId');
    const amount = toNumber(fd.get('amount'));
    need(from && to, 'Elige las dos cuentas.');
    need(from !== to, 'Las cuentas de origen y destino deben ser distintas.');
    need(amount > 0, 'El importe debe ser mayor que cero.');
    const fromAcc = st.assets.find((a) => a.id === from);
    store.upsert('movements', {
      ...(mov || {}), type: 'transfer', fromAccountId: from, toAccountId: to, amount: round2(amount), currency: fromAcc?.currency || base,
      date: fd.get('date') || isoDate(new Date()), notes: fd.get('notes').trim(), merchant: 'Traspaso', at: mov?.at || Date.now(),
    });
  }));
}

/** Compra o venta de una inversión: mueve dinero entre una cuenta y la inversión. No es gasto. */
export function tradeForm(mov, ctx, { assetId = null } = {}) {
  const st = ctx.state;
  const base = st.settings.baseCurrency;
  const invs = st.assets.filter(isInvestment);
  if (!invs.length) {
    confirmDialog({ title: 'No hay inversiones', text: 'Primero añade la inversión (acción, fondo o cripto) en Patrimonio. Después podrás registrar sus compras y ventas.', confirm: 'Entendido', cancel: 'Cerrar', danger: false });
    return;
  }
  const m = mov || { type: 'buy', assetId: assetId || invs[0].id, currency: base, date: isoDate(new Date()), accountId: st.settings.payments?.accountId || '' };
  const others = (st.movements || []).filter((x) => x.id !== m.id);
  const body = `
    <div class="segmented wide" role="radiogroup" aria-label="Operación">
      <label><input type="radio" name="type" value="buy" ${m.type !== 'sell' ? 'checked' : ''}><span>Compra</span></label>
      <label><input type="radio" name="type" value="sell" ${m.type === 'sell' ? 'checked' : ''}><span>Venta</span></label>
    </div>
    <div class="form-grid">
      <label class="field"><span>Inversión</span><select name="assetId">${invs.map((a) => `<option value="${esc(a.id)}" ${a.id === m.assetId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label class="field" data-show="qty"><span>Cantidad</span><input name="quantity" inputmode="decimal" value="${numVal(m.quantity)}" placeholder="Ej.: 0,05"></label>
      <label class="field"><span data-amount-label>Importe pagado</span><input name="amount" inputmode="decimal" value="${numVal(m.amount)}" placeholder="Ej.: 1.000"><small>Total con comisiones.</small></label>
      <label class="field"><span>Moneda</span><select name="currency">${currencyOptions(m.currency || base)}</select></label>
      <label class="field"><span>Fecha</span><input type="date" name="date" value="${esc(m.date || isoDate(new Date()))}"></label>
      <label class="field"><span data-account-label>Pagado desde</span><select name="accountId">${accountOptions(st.assets, m.accountId, 'Ninguna cuenta')}</select></label>
    </div>
    <p class="split-preview" aria-live="polite"></p>
    <label class="field"><span>Nota (opcional)</span><input name="notes" value="${esc(m.notes || '')}"></label>
    <p class="footnote">No cuenta como gasto ni como ingreso: el dinero pasa de tu cuenta a la inversión (o al revés). La cantidad y el coste de la inversión se actualizan solos.</p>`;
  open(shell(mov ? 'Editar operación' : 'Compra o venta', body), (d) => {
    const f = d.querySelector('form');
    const preview = d.querySelector('.split-preview');
    const current = () => {
      const a = invs.find((x) => x.id === f.elements.assetId.value);
      return { a, pos: positionOf(a, others, ctx.fx, base) };
    };
    const sync = () => {
      const sell = f.elements.type.value === 'sell';
      const { a, pos } = current();
      const market = a.valuation === 'market';
      d.querySelector('[data-show="qty"]').hidden = !market;
      d.querySelector('[data-amount-label]').textContent = sell ? 'Importe cobrado' : 'Importe pagado';
      d.querySelector('[data-account-label]').textContent = sell ? 'Cobrado en' : 'Pagado desde';
      const fmt = (v) => money(v, { decimals: 2, currency: base });
      const have = market ? `Tienes ${number(pos.quantity)} ${esc(a.symbol || 'uds')}` : `Valor actual ${fmt(pos.value)}`;
      const cost = pos.cost == null ? 'coste desconocido (rentabilidad pendiente)' : `coste ${fmt(pos.cost)}`;
      const q = toNumber(f.elements.quantity.value);
      const amt = toNumber(f.elements.amount.value);
      const unit = market && q > 0 && amt > 0 ? ` · ${money(amt / q, { decimals: 2, currency: f.elements.currency.value })} por unidad` : '';
      preview.innerHTML = `${have} · ${cost}${unit}`;
    };
    f.addEventListener('input', sync);
    f.addEventListener('change', sync);
    sync();
    bindSubmit(d, (fd) => {
      const type = fd.get('type');
      const { a, pos } = current();
      const market = a.valuation === 'market';
      const amount = toNumber(fd.get('amount'));
      const quantity = market ? toNumber(fd.get('quantity')) : null;
      need(amount > 0, 'El importe debe ser mayor que cero.');
      if (market) need(quantity > 0, 'Indica la cantidad.');
      if (type === 'sell' && market) need(quantity <= pos.quantity + 1e-9, `No puedes vender más de lo que tienes (${number(pos.quantity)}).`);
      store.upsert('movements', {
        ...(mov || {}), type, assetId: a.id, amount: round2(amount), currency: fd.get('currency'),
        quantity: market ? quantity : null, date: fd.get('date') || isoDate(new Date()),
        accountId: fd.get('accountId') || null, notes: fd.get('notes').trim(), merchant: a.name, at: mov?.at || Date.now(),
      });
    });
  });
}

/** Marcar como pagado lo que debes: elige la cuenta de la que sale. */
export function settleOweDialog(mov, ctx) {
  const st = ctx.state;
  const body = `
    <p>Vas a marcar como devuelto <strong>${esc(money(toNumber(mov.amount), { decimals: 2, currency: mov.currency || st.settings.baseCurrency }))}</strong> a <strong>${esc(mov.person || 'otra persona')}</strong>${mov.merchant ? ` (${esc(mov.merchant)})` : ''}.</p>
    <label class="field"><span>Sale de</span><select name="account">${accountOptions(st.assets, mov.settleAccountId || st.settings.payments?.accountId)}</select></label>`;
  open(shell('Marcar como pagado', body, { submit: 'Marcar pagado' }), (d) => bindSubmit(d, (fd) => {
    store.upsert('movements', { ...mov, settleAccountId: fd.get('account') || null, settledAt: Date.now() });
  }));
}

/** Hoja que aparece al llegar un pago de Apple Pay. */
export function paymentSheet(mov, ctx, { duplicate = false, onShared, onUndo } = {}) {
  const st = ctx.state;
  const acc = st.assets.find((a) => a.id === mov.accountId);
  const amount = money(toNumber(mov.amount), { decimals: 2, currency: mov.currency || st.settings.baseCurrency });
  open(`<form method="dialog" class="sheet sheet-sm">
    <header class="sheet-head"><h2>${duplicate ? 'Este pago ya estaba apuntado' : 'Pago apuntado'}</h2><button type="button" class="icon-btn" data-close aria-label="Cerrar">${icon('x', 18)}</button></header>
    <div class="sheet-body">
      <div class="pay-card"><p class="pay-amount">${esc(amount)}</p><p class="row-title">${esc(mov.merchant || 'Sin comercio')}</p></div>
      <p class="muted">${acc ? `Descontado de <strong>${esc(acc.name)}</strong>.` : 'No se ha descontado de ninguna cuenta. Elige una cuenta por defecto en Ajustes › Pagos con Apple Pay.'}</p>
      <p class="muted">¿Pagaste por más gente? Indícalo y el resto aparecerá en «Te deben».</p>
    </div>
    <footer class="sheet-foot">
      ${duplicate ? '' : `<button type="button" class="btn btn-ghost" data-undo>${icon('undo', 15)} Deshacer</button>`}
      <button type="button" class="btn btn-ghost" data-shared>${icon('users', 15)} Es compartido…</button>
      <button type="button" class="btn btn-primary" data-close>Listo</button>
    </footer>
  </form>`, (d) => {
    d.querySelector('[data-shared]').addEventListener('click', () => onShared?.());
    d.querySelector('[data-undo]')?.addEventListener('click', () => { d.close(); onUndo?.(); });
    d.querySelector('[data-close]:not(.icon-btn)')?.focus();
  });
}

// ---------- Confirmación ----------

export function confirmDialog({ title, text, confirm = 'Eliminar', cancel = 'Cancelar', danger = true }) {
  return new Promise((resolve) => {
    open(`<form method="dialog" class="sheet sheet-sm">
      <header class="sheet-head"><h2>${esc(title)}</h2></header>
      <div class="sheet-body"><p>${text}</p></div>
      <footer class="sheet-foot"><button type="button" class="btn btn-ghost" data-no>${esc(cancel)}</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${esc(confirm)}</button></footer>
    </form>`, (d) => {
      const done = (v) => { d.close(); resolve(v); };
      d.querySelector('[data-yes]').addEventListener('click', () => done(true));
      d.querySelector('[data-no]').addEventListener('click', () => done(false));
      d.addEventListener('cancel', () => resolve(false), { once: true });
    });
  });
}

// ---------- Cuenta ----------

const AUTH_MODES = {
  signin: { title: 'Iniciar sesión', submit: 'Entrar', password: 'current-password' },
  signup: { title: 'Crear cuenta', submit: 'Crear cuenta', password: 'new-password' },
  reset: { title: 'Recuperar el acceso', submit: 'Enviar enlace' },
  newpassword: { title: 'Nueva contraseña', submit: 'Guardar contraseña', password: 'new-password', noEmail: true },
};

/** Diálogo de cuenta. account: instancia de Account. */
export function authDialog(mode, account, { email = '' } = {}) {
  const m = AUTH_MODES[mode];
  const intro = {
    signin: 'Entra para sincronizar tus datos entre dispositivos.',
    signup: 'La cuenta es opcional. Sirve para tener tus datos en varios dispositivos; sin ella, Caudal sigue funcionando solo en este navegador.',
    reset: 'Te enviaremos un enlace para crear una contraseña nueva. Ábrelo en este mismo navegador.',
    newpassword: 'Elige una contraseña nueva para tu cuenta.',
  }[mode];
  const body = `
    <p class="muted">${intro}</p>
    ${m.noEmail ? '' : `<label class="field"><span>Correo electrónico</span><input type="email" name="email" autocomplete="email" required value="${esc(email)}" placeholder="tu@correo.com"></label>`}
    ${m.password ? `<label class="field"><span>Contraseña</span><input type="password" name="password" autocomplete="${m.password}" required minlength="${mode === 'signin' ? 1 : 10}">${mode === 'signin' ? '' : '<small>Mínimo 10 caracteres. Mejor una frase larga que no uses en otros sitios.</small>'}</label>` : ''}
    <p class="form-ok" hidden></p>
    ${mode === 'signin' ? '<p class="auth-links"><button type="button" class="btn-link" data-switch="reset">¿Has olvidado tu contraseña?</button><button type="button" class="btn-link" data-switch="signup">Crear cuenta</button></p>' : ''}
    ${mode === 'signup' ? '<p class="auth-links"><button type="button" class="btn-link" data-switch="signin">Ya tengo cuenta</button></p>' : ''}
    ${mode === 'reset' ? '<p class="auth-links"><button type="button" class="btn-link" data-switch="signin">Volver a iniciar sesión</button></p>' : ''}`;

  open(shell(m.title, body, { submit: m.submit }), (d) => {
    const form = d.querySelector('form');
    const err = d.querySelector('.form-error');
    const ok = d.querySelector('.form-ok');
    const btn = form.querySelector('[type=submit]');
    d.querySelectorAll('[data-switch]').forEach((b) => b.addEventListener('click', () => {
      authDialog(b.dataset.switch, account, { email: form.elements.email?.value || '' });
    }));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      err.hidden = true; ok.hidden = true;
      const email = form.elements.email?.value.trim();
      const password = form.elements.password?.value || '';
      try {
        if (!m.noEmail) need(/^\S+@\S+\.\S+$/.test(email || ''), 'Escribe un correo válido.');
        if (m.password && mode !== 'signin') need(password.length >= 10, 'La contraseña debe tener al menos 10 caracteres.');
        if (!navigator.onLine) throw new Error('Sin conexión. Inténtalo cuando vuelvas a tener red.');
        btn.disabled = true;
        if (mode === 'signin') { await account.signIn(email, password); d.close(); }
        else if (mode === 'signup') {
          const r = await account.signUp(email, password);
          if (r.needsConfirmation) {
            ok.textContent = `Te hemos enviado un correo a ${email}. Ábrelo en este navegador para confirmar la cuenta y entrar.`;
            ok.hidden = false;
            form.querySelectorAll('.field').forEach((f) => { f.hidden = true; });
            btn.hidden = true;
          } else d.close();
        } else if (mode === 'reset') {
          await account.sendReset(email);
          ok.textContent = `Si existe una cuenta con ${email}, recibirás un enlace para crear una contraseña nueva.`;
          ok.hidden = false;
          btn.hidden = true;
        } else if (mode === 'newpassword') {
          await account.updatePassword(password);
          d.close();
        }
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });
  });
}

/** Confirmación que obliga a escribir una palabra (acciones irreversibles). */
export function typedConfirm({ title, text, word, confirm }) {
  return new Promise((resolve) => {
    open(`<form method="dialog" class="sheet sheet-sm">
      <header class="sheet-head"><h2>${esc(title)}</h2></header>
      <div class="sheet-body"><p>${text}</p>
        <label class="field"><span>Escribe <strong>${esc(word)}</strong> para confirmar</span><input name="word" autocomplete="off" autocapitalize="characters"></label></div>
      <p class="form-error" hidden></p>
      <footer class="sheet-foot"><button type="button" class="btn btn-ghost" data-no>Cancelar</button><button type="submit" class="btn btn-danger" data-yes disabled>${esc(confirm)}</button></footer>
    </form>`, (d) => {
      const input = d.querySelector('[name=word]');
      const yes = d.querySelector('[data-yes]');
      input.addEventListener('input', () => { yes.disabled = input.value.trim().toUpperCase() !== word; });
      const done = (v) => { d.close(); resolve(v); };
      d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); if (!yes.disabled) done(true); });
      d.querySelector('[data-no]').addEventListener('click', () => done(false));
      d.addEventListener('cancel', () => resolve(false), { once: true });
    });
  });
}

// ---------- Cifrado de extremo a extremo ----------

const MIN_PASS = 12;
const passField = (name, label, auto, hint = '') => `<label class="field"><span>${label}</span><input type="password" name="${name}" autocomplete="${auto}" spellcheck="false" required>${hint ? `<small>${hint}</small>` : ''}</label>`;

const E2EE_MODES = {
  enable: {
    title: 'Activar el cifrado de extremo a extremo',
    submit: 'Activar cifrado',
    busy: 'Cifrando y subiendo…',
    body: () => `
      <p class="muted">Tus datos se cifrarán en este dispositivo antes de enviarse. El servidor (y quien lo administre) solo guardará datos ilegibles. En cada dispositivo nuevo tendrás que escribir esta frase una vez.</p>
      ${passField('pass', 'Frase de cifrado', 'new-password', `Mínimo ${MIN_PASS} caracteres. Distinta de tu contraseña de la cuenta: una frase larga de varias palabras es ideal.`)}
      ${passField('pass2', 'Repite la frase', 'new-password')}
      <label class="check"><input type="checkbox" name="ack"> <span>Entiendo que si pierdo la frase <strong>y</strong> el código de recuperación, nadie podrá recuperar los datos guardados en el servidor.</span></label>`,
    run: async (a, f) => {
      need(f.pass.length >= MIN_PASS, `La frase debe tener al menos ${MIN_PASS} caracteres.`);
      need(f.pass === f.pass2, 'Las dos frases no coinciden.');
      need(f.ack, 'Marca la casilla para confirmar que lo entiendes.');
      return { code: await a.e2ee.enable(f.pass) };
    },
  },
  unlock: {
    title: 'Desbloquear este dispositivo',
    submit: 'Desbloquear',
    busy: 'Comprobando…',
    body: () => `
      <p class="muted">Tu cuenta tiene el cifrado activado. Escribe tu frase de cifrado para sincronizar en este dispositivo. Solo hace falta una vez.</p>
      <div data-by="pass">${passField('pass', 'Frase de cifrado', 'current-password')}</div>
      <div data-by="code" hidden>
        <label class="field"><span>Código de recuperación</span><input name="code" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" class="mono"></label>
        ${passField('newpass', 'Nueva frase de cifrado', 'new-password', `El código sirve una vez para elegir frase nueva. Mínimo ${MIN_PASS} caracteres.`)}
        ${passField('newpass2', 'Repite la nueva frase', 'new-password')}
      </div>
      <p class="auth-links"><button type="button" class="btn-link" data-toggle-code>Usar el código de recuperación</button></p>`,
    mount: (d) => {
      const t = d.querySelector('[data-toggle-code]');
      t.addEventListener('click', () => {
        const byCode = d.querySelector('[data-by=code]').hidden;
        d.querySelector('[data-by=code]').hidden = !byCode;
        d.querySelector('[data-by=pass]').hidden = byCode;
        t.textContent = byCode ? 'Usar la frase de cifrado' : 'Usar el código de recuperación';
        d.querySelector(byCode ? '[name=code]' : '[name=pass]').focus();
      });
    },
    run: async (a, f, d) => {
      if (!d.querySelector('[data-by=code]').hidden) {
        need(f.code.trim(), 'Escribe el código de recuperación.');
        need(f.newpass.length >= MIN_PASS, `La nueva frase debe tener al menos ${MIN_PASS} caracteres.`);
        need(f.newpass === f.newpass2, 'Las dos frases no coinciden.');
        await a.e2ee.unlock({ recoveryCode: f.code, newPassphrase: f.newpass });
      } else {
        need(f.pass, 'Escribe tu frase de cifrado.');
        await a.e2ee.unlock({ passphrase: f.pass });
      }
    },
  },
  change: {
    title: 'Cambiar la frase de cifrado',
    submit: 'Cambiar frase',
    busy: 'Cambiando…',
    body: () => `
      <p class="muted">Tus otros dispositivos siguen funcionando sin pedir nada; la frase nueva se usará al desbloquear dispositivos nuevos. El código de recuperación no cambia.</p>
      ${passField('pass', 'Frase actual', 'current-password')}
      ${passField('newpass', 'Frase nueva', 'new-password', `Mínimo ${MIN_PASS} caracteres.`)}
      ${passField('newpass2', 'Repite la frase nueva', 'new-password')}`,
    run: async (a, f) => {
      need(f.newpass.length >= MIN_PASS, `La frase nueva debe tener al menos ${MIN_PASS} caracteres.`);
      need(f.newpass === f.newpass2, 'Las dos frases no coinciden.');
      await a.e2ee.changePassphrase(f.pass, f.newpass);
      return { done: 'Frase cambiada.' };
    },
  },
  newcode: {
    title: 'Generar un código de recuperación nuevo',
    submit: 'Generar código',
    busy: 'Generando…',
    body: () => `
      <p class="muted">Úsalo si has perdido el código o crees que alguien lo ha visto. <strong>El código anterior dejará de funcionar.</strong></p>
      ${passField('pass', 'Frase de cifrado', 'current-password')}`,
    run: async (a, f) => ({ code: await a.e2ee.newRecoveryCode(f.pass) }),
  },
  disable: {
    title: 'Desactivar el cifrado',
    submit: 'Desactivar cifrado',
    busy: 'Descifrando y subiendo…',
    danger: true,
    body: () => `
      <p class="muted">Tus datos se volverán a guardar en el servidor <strong>sin cifrado de extremo a extremo</strong>: quien administre la base de datos podrá leerlos. Tus otros dispositivos lo detectarán solos y seguirán sincronizando.</p>
      ${passField('pass', 'Frase de cifrado', 'current-password')}`,
    run: async (a, f) => { await a.e2ee.disable(f.pass); return { done: 'Cifrado desactivado.' }; },
  },
};

/** Diálogos del cifrado. account: instancia de Account. */
export function e2eeDialog(mode, account) {
  const m = E2EE_MODES[mode];
  open(`<form method="dialog" class="sheet" novalidate>
    <header class="sheet-head"><h2>${esc(m.title)}</h2><button type="button" class="icon-btn" data-close aria-label="Cerrar">${icon('x', 18)}</button></header>
    <div class="sheet-body">${m.body()}</div>
    <p class="form-error" hidden></p>
    <footer class="sheet-foot"><button type="button" class="btn btn-ghost" data-close>Cancelar</button><button class="btn ${m.danger ? 'btn-danger' : 'btn-primary'}" type="submit">${esc(m.submit)}</button></footer>
  </form>`, (d) => {
    m.mount?.(d);
    const form = d.querySelector('form');
    const err = d.querySelector('.form-error');
    const btn = form.querySelector('[type=submit]');
    let running = false;
    d.addEventListener('cancel', (e) => { if (running) e.preventDefault(); });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (running) return;
      err.hidden = true;
      const f = Object.fromEntries([...form.elements].filter((x) => x.name).map((x) => [x.name, x.type === 'checkbox' ? x.checked : x.value]));
      try {
        if (!navigator.onLine) throw new Error('Necesitas conexión para esta operación.');
        running = true;
        btn.disabled = true;
        form.querySelectorAll('[data-close]').forEach((b) => { b.disabled = true; });
        btn.textContent = m.busy;
        const r = await m.run(account, f, d);
        if (r?.code) recoveryCodeDialog(r.code, { first: mode === 'enable' });
        else d.close();
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
      } finally {
        running = false;
        btn.disabled = false;
        btn.textContent = m.submit;
        form.querySelectorAll('[data-close]').forEach((b) => { b.disabled = false; });
      }
    });
  });
}

/** Muestra el código de recuperación una sola vez. */
export function recoveryCodeDialog(code, { first = false } = {}) {
  open(`<form method="dialog" class="sheet sheet-sm">
    <header class="sheet-head"><h2>${first ? 'Cifrado activado: guarda tu código' : 'Tu nuevo código de recuperación'}</h2></header>
    <div class="sheet-body">
      <p>Si olvidas la frase de cifrado, este código es la <strong>única</strong> forma de recuperar tus datos sincronizados. No se volverá a mostrar y no lo guardamos en ningún sitio.</p>
      <p class="recovery-code mono" aria-label="Código de recuperación">${esc(code)}</p>
      <p class="auth-links"><button type="button" class="btn btn-ghost btn-sm" data-copy>${icon('copy', 14)} Copiar</button></p>
      <p class="muted">Guárdalo fuera de este dispositivo: en tu gestor de contraseñas o en papel.</p>
      <label class="check"><input type="checkbox" name="saved"> <span>Lo he guardado en un lugar seguro.</span></label>
    </div>
    <footer class="sheet-foot"><button type="submit" class="btn btn-primary" data-ok disabled>Hecho</button></footer>
  </form>`, (d) => {
    const ok = d.querySelector('[data-ok]');
    d.querySelector('[name=saved]').addEventListener('change', (e) => { ok.disabled = !e.target.checked; });
    d.addEventListener('cancel', (e) => { if (ok.disabled) e.preventDefault(); });
    const copy = d.querySelector('[data-copy]');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(code); copy.textContent = 'Copiado'; } catch { copy.textContent = 'Selecciónalo y cópialo a mano'; }
    });
    d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); if (!ok.disabled) d.close(); });
  });
}
