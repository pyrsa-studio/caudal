// Arranque: une almacenamiento, servicio de precios, valoración e interfaz.

import * as store from './store.js';
import { PriceService } from './prices/priceService.js';
import { buildPortfolio } from './valuation.js';
import { setBaseCurrency } from './ui/format.js';
import { icon, LOGO } from './ui/icons.js';
import { assetForm, debtForm, subscriptionForm, movementForm, incomeForm, transferForm, tradeForm, settleOweDialog, paymentSheet, confirmDialog, authDialog, typedConfirm, e2eeDialog } from './ui/forms.js';
import { parsePaymentQuery, accountForCard, paymentRef, findDuplicatePayment, dueCharges } from './movements.js';
import { isoDate, addMonths } from './dates.js';
import { syncInfo } from './ui/components.js';
import { esc } from './ui/format.js';
import { Account } from './sync/account.js';
import * as dashboard from './ui/views/dashboard.js';
import * as assetsView from './ui/views/assets.js';
import * as debtsView from './ui/views/debts.js';
import * as movementsView from './ui/views/movements.js';
import * as subsView from './ui/views/subscriptions.js';
import * as settingsView from './ui/views/settings.js';
import * as performanceView from './ui/views/performance.js';
import * as flowView from './ui/views/flow.js';
import { APP_NAME } from './config.js';

const ROUTES = {
  resumen: { label: 'Resumen', icon: 'home', view: dashboard },
  patrimonio: { label: 'Patrimonio', icon: 'wallet', view: assetsView },
  gastos: { label: 'Gastos', icon: 'receipt', view: movementsView },
  suscripciones: { label: 'Suscripciones', icon: 'repeat', view: subsView },
  // En el móvil caben 5 pestañas: Deudas se abre desde Resumen.
  deudas: { label: 'Deudas', icon: 'debt', view: debtsView, mobile: false },
  ajustes: { label: 'Ajustes', icon: 'settings', view: settingsView, pref: true },
  // Subsecciones: no salen en el menú; marcan su sección.
  rendimiento: { label: 'Rendimiento', view: performanceView, parent: 'patrimonio' },
  flujo: { label: 'Flujo mensual', view: flowView, parent: 'gastos' },
};

const state = store.load();
const prices = new PriceService({ getSettings: () => store.get().settings });
const account = new Account({
  store: store.instance(),
  askMerge: (n) => confirmDialog({
    title: 'Datos de este navegador',
    text: `Este navegador tiene ${n} ${n === 1 ? 'elemento guardado' : 'elementos guardados'} sin cuenta. ¿Quieres pasarlos a tu cuenta para sincronizarlos? Si eliges «No», se quedan en este navegador para cuando uses Caudal sin cuenta.`,
    confirm: 'Pasar a mi cuenta', cancel: 'No', danger: false,
  }),
});
const ui = { range: '12m', addMenu: false, tests: {} };
let cleanup = null;

// La dirección puede llevar datos: #/pago?importe=…&comercio=…
const hashParts = () => {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { path, query };
};
const route = () => {
  const r = hashParts().path;
  return ROUTES[r] ? r : r === 'pago' ? 'gastos' : 'resumen';
};

function shell() {
  const nav = (pref) => Object.entries(ROUTES).filter(([, r]) => !r.parent && !!r.pref === pref)
    .map(([id, r]) => `<a href="#/${id}" data-route="${id}">${icon(r.icon, 19)}<span>${r.label}</span></a>`).join('');
  document.getElementById('app').innerHTML = `
    <aside class="sidebar">
      <a class="brand" href="#/resumen">${LOGO}<span>${APP_NAME.toLowerCase()}</span></a>
      <p class="nav-label">Tu espacio</p>
      <nav class="nav">${nav(false)}</nav>
      <p class="nav-label">Preferencias</p>
      <nav class="nav">${nav(true)}</nav>
      <a class="side-foot" id="side-foot" href="#/ajustes"></a>
    </aside>
    <main id="main" class="main" tabindex="-1"></main>
    <nav class="tabbar" aria-label="Navegación">${Object.entries(ROUTES).filter(([, r]) => !r.parent && r.mobile !== false).map(([id, r]) => `<a href="#/${id}" data-route="${id}">${icon(r.icon, 21)}<span>${r.label}</span></a>`).join('')}</nav>
    <dialog id="modal" aria-modal="true"></dialog>`;
}

let lastHtml = '';
let lastRoute = '';

// ---------- redibujado sin tirones ----------
// Los cambios que llegan solos (precios, sincronización) esperan a que dejes de
// desplazarte o tocar la pantalla, y se agrupan en un solo redibujado por fotograma.
let lastScrollAt = 0;
let touching = false;
let bgQueued = false;
addEventListener('scroll', () => { lastScrollAt = performance.now(); }, { passive: true });
addEventListener('touchstart', () => { touching = true; }, { passive: true });
addEventListener('touchend', () => { touching = false; lastScrollAt = performance.now(); }, { passive: true });
addEventListener('touchcancel', () => { touching = false; }, { passive: true });
const userBusy = () => touching || performance.now() - lastScrollAt < 450;
function renderSoon() {
  if (bgQueued) return;
  bgQueued = true;
  const tick = () => {
    if (userBusy() || document.hidden) { setTimeout(tick, 250); return; }
    requestAnimationFrame(() => { bgQueued = false; render(); });
  };
  tick();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderSoon(); });

function render() {
  const s = store.get();
  setBaseCurrency(s.settings.baseCurrency);
  prices.setHoldings(s.assets);
  const model = buildPortfolio(s, { quoteFor: (a) => prices.quoteFor(a), fx: prices.fx });

  // Un punto diario del histórico, solo con todos los precios resueltos.
  if (!model.pricesPending && !model.isEmpty && store.recordSnapshot(model.totals, { hasDemo: model.hasDemo })) {
    queueMicrotask(render);
    return;
  }

  const id = route();
  const acc = account.status();
  const ctx = { state: s, ui, summary: prices.summary(), prices, account: acc };
  const main = document.getElementById('main');
  const html = syncAlert(acc, id) + ROUTES[id].view.render(model, ctx);
  renderAccountChrome(acc);
  // Si no ha cambiado nada visible, no se toca la página (ni la gráfica).
  if (html !== lastHtml || id !== lastRoute) {
    const scroll = window.scrollY;
    cleanup?.();
    main.innerHTML = html;
    cleanup = ROUTES[id].view.after?.(main, model, ctx) || null;
    if (id === lastRoute && window.scrollY !== scroll) window.scrollTo(0, scroll);
    lastHtml = html;
    lastRoute = id;
  }
  document.querySelectorAll('[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === (ROUTES[id].parent || id)));
  document.title = `${ROUTES[id].label} · ${APP_NAME}`;
}

// ---------- cuenta: piezas fijas de la interfaz ----------

function syncAlert(acc, id) {
  const i = syncInfo(acc);
  if (!i || id === 'ajustes' || !['err', 'warn'].includes(i.cls) || acc.sync?.state === 'pending') return '';
  return `<a class="sync-alert sync-${i.cls}" href="#/ajustes" role="status"><span class="sync-dot"></span><span><strong>${esc(i.label)}.</strong> ${esc(i.detail || '')}</span></a>`;
}

function renderAccountChrome(acc) {
  const i = syncInfo(acc);
  const foot = document.getElementById('side-foot');
  foot.innerHTML = acc.user || i
    ? `<span class="sync-dot sync-${i?.cls || 'muted'}"></span><div><p>${esc(acc.user?.email || 'Sin sesión')}</p><span>${esc(i?.label || '')}</span></div>`
    : `${icon('shield', 18)}<div><p>Datos solo tuyos</p><span>${acc.configured ? 'Sin cuenta · solo este navegador' : 'Guardados en este navegador'}</span></div>`;
  // Aviso en la pestaña Ajustes (móvil y escritorio) si hay algo pendiente o fallido
  document.querySelectorAll('[data-route="ajustes"]').forEach((a) => {
    a.classList.toggle('has-badge', !!i && i.cls !== 'ok' && i.cls !== 'muted');
    a.dataset.badge = i?.cls || '';
  });
}

// ---------- acciones ----------

// Movimientos: cada tipo tiene su formulario.
const movementForms = { income: incomeForm, transfer: transferForm, buy: tradeForm, sell: tradeForm };
const anyMovementForm = (m, ctx, opts = {}) => (movementForms[m?.type || opts.kind] || movementForm)(m, ctx, opts);
const forms = { assets: assetForm, debts: debtForm, subscriptions: subscriptionForm, movements: anyMovementForm };
const nouns = { assets: 'el activo', debts: 'la deuda', subscriptions: 'la suscripción', movements: 'el movimiento' };
const formCtx = () => ({ state: store.get(), fx: prices.fx });

/** Cambios con «Deshacer» (cobros y pagos marcados por error). */
function withUndo(label, before) {
  ui.undo = { label, item: structuredClone(before) };
  clearTimeout(ui.undoTimer);
  ui.undoTimer = setTimeout(() => { ui.undo = null; render(); }, 12000);
}

// ---------- Apple Pay: el atajo abre #/pago?importe=…&comercio=…&tarjeta=… ----------

function handlePayment() {
  const { path, query } = hashParts();
  if (path !== 'pago') return;
  const acc = account.status();
  // Con cuenta, esperar a que se cargue su espacio (si no, iría al de «sin cuenta»).
  if (!acc.ready) return;
  history.replaceState(null, '', `${location.pathname}${location.search}#/gastos`);
  const p = parsePaymentQuery(query);
  if (!(p.amount > 0)) {
    confirmDialog({ title: 'No se pudo apuntar el pago', text: 'El atajo no ha enviado un importe válido. Revisa en Ajustes › Pagos con Apple Pay que la dirección incluye <code>importe=</code> con la variable «Importe».', confirm: 'Entendido', cancel: 'Cerrar', danger: false });
    render();
    return;
  }
  const s = store.get();
  const ref = paymentRef(p);
  const existing = findDuplicatePayment(s.movements, p);
  let mov = existing;
  if (!existing) {
    const id = crypto.randomUUID();
    store.upsert('movements', {
      id, type: 'expense', source: 'applepay', ref,
      merchant: p.merchant || 'Pago con Apple Pay', card: p.card || '',
      amount: p.amount, currency: p.currency || s.settings.baseCurrency,
      date: isoDate(new Date()), at: Date.now(),
      accountId: accountForCard(s.assets, p.card, s.settings.payments?.accountId),
      myShare: p.amount, shares: [],
    });
    mov = store.find('movements', id);
  }
  render();
  paymentSheet(mov, formCtx(), {
    duplicate: !!existing,
    onShared: () => movementForm(store.find('movements', mov.id), formCtx(), { focusShared: true }),
    onUndo: () => store.remove('movements', mov.id),
  });
}

// ---------- suscripciones: cobro automático en su fecha ----------
let charging = false;
function applyDueCharges() {
  if (charging || !account.status().ready) return;
  const s = store.get();
  const due = dueCharges(s.subscriptions, s.movements, new Date());
  if (!due.length) return;
  charging = true;
  try {
    const last = new Map();
    for (const d of due) {
      if (!store.find('movements', d.movement.id)) store.upsert('movements', d.movement);
      if (!last.has(d.sub.id) || d.chargeDate > last.get(d.sub.id)) last.set(d.sub.id, d.chargeDate);
    }
    for (const [id, date] of last) {
      const sub = store.find('subscriptions', id);
      if (sub && (!sub.chargedThrough || sub.chargedThrough < date)) store.upsert('subscriptions', { ...sub, chargedThrough: date });
    }
  } finally {
    charging = false;
  }
}
setInterval(applyDueCharges, 15 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) applyDueCharges(); });

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const actions = {
  'toggle-add-menu': () => { ui.addMenu = !ui.addMenu; render(); },
  add: (el) => { ui.addMenu = false; render(); forms[el.dataset.collection](null, formCtx(), { kind: el.dataset.kind }); },
  trade: (el) => tradeForm(null, formCtx(), { assetId: el.dataset.id || null }),
  'perf-range': (el) => { ui.perfRange = el.dataset.range; render(); },
  'flow-span': (el) => { ui.flowSpan = Number(el.dataset.span) || 1; render(); },
  'flow-month': (el) => {
    const cur = ui.flowMonth || isoDate(new Date()).slice(0, 7);
    const next = isoDate(addMonths(new Date(`${cur}-01T12:00:00`), Number(el.dataset.step), 1)).slice(0, 7);
    if (next > isoDate(new Date()).slice(0, 7)) return;
    ui.flowMonth = next;
    render();
  },
  'pay-sub': (el) => {
    const s = store.find('subscriptions', el.dataset.id);
    if (!s) return;
    movementForm(null, formCtx(), { prefill: {
      merchant: s.name, amount: Number(s.amount), currency: s.currency || store.get().settings.baseCurrency,
      date: el.dataset.date, chargeDate: el.dataset.date, subscriptionId: s.id, category: 'Suscripciones',
      ...(s.demo ? { demo: true } : {}),
    } });
  },
  edit: (el) => forms[el.dataset.collection](store.find(el.dataset.collection, el.dataset.id), formCtx()),
  'settle-share': (el) => {
    const m = store.find('movements', el.dataset.id);
    const sh = m?.shares?.find((x) => x.id === el.dataset.share);
    if (!sh) return;
    withUndo(`Cobrado: ${sh.name || 'parte sin nombre'} · ${m.merchant || 'gasto'}`, m);
    store.upsert('movements', { ...m, shares: m.shares.map((x) => (x.id === sh.id ? { ...x, settledAt: Date.now() } : x)) });
  },
  'settle-person': (el) => {
    const who = el.dataset.person.toLowerCase();
    const touched = store.get().movements.filter((m) => m.type !== 'owe' && m.shares?.some((x) => !x.settledAt && (x.name || 'Sin nombre').toLowerCase() === who));
    if (!touched.length) return;
    ui.undo = null;
    withUndo(`Cobrado todo lo de ${el.dataset.person}`, touched);
    const now = Date.now();
    for (const m of touched) store.upsert('movements', { ...m, shares: m.shares.map((x) => (!x.settledAt && (x.name || 'Sin nombre').toLowerCase() === who ? { ...x, settledAt: now } : x)) });
  },
  'settle-owe': (el) => {
    const m = store.find('movements', el.dataset.id);
    if (m) settleOweDialog(m, formCtx());
  },
  'copy-template': async (el) => {
    try { await navigator.clipboard.writeText(el.dataset.text); el.textContent = 'Copiada'; } catch { prompt('Copia esta dirección:', el.dataset.text); }
  },
  undo: () => {
    const u = ui.undo;
    if (!u) return;
    ui.undo = null;
    for (const m of [].concat(u.item)) if (store.find('movements', m.id)) store.upsert('movements', m);
    render();
  },
  delete: async (el) => {
    const item = store.find(el.dataset.collection, el.dataset.id);
    if (!item) return;
    const ok = await confirmDialog({ title: `Eliminar ${nouns[el.dataset.collection]}`, text: `Se eliminará «${esc(item.name || item.merchant || item.person || 'sin nombre')}». Esta acción no se puede deshacer salvo que tengas una copia exportada.` });
    if (ok) store.remove(el.dataset.collection, el.dataset.id);
  },
  range: (el) => { ui.range = el.dataset.range; render(); },
  'refresh-prices': () => prices.refresh({ force: true }),
  export: () => download(`caudal-copia-${new Date().toISOString().slice(0, 10)}.json`, store.exportData()),
  'clear-demo': async () => {
    if (await confirmDialog({ title: 'Quitar datos de demostración', text: 'Se eliminarán todos los elementos marcados como «Demo» y su histórico. Tus propios datos se mantienen.', confirm: 'Quitar demo' })) store.clearDemo();
  },
  'load-demo': () => store.loadDemo(),
  'reset-all': async () => {
    const text = account.status().user
      ? 'Se eliminarán activos, deudas, suscripciones, gastos e histórico de tu cuenta y de todos tus dispositivos sincronizados. Los ajustes, las claves y la cuenta se conservan. No se puede deshacer.'
      : 'Se eliminarán activos, deudas, suscripciones, gastos e histórico de este navegador. Los ajustes y claves se conservan. No se puede deshacer.';
    if (await confirmDialog({ title: 'Borrar todos los datos', text, confirm: 'Borrar todo' })) store.resetAll();
  },
  auth: (el) => authDialog(el.dataset.mode, account),
  'sync-now': () => account.syncNow(),
  e2ee: (el) => e2eeDialog(el.dataset.mode, account),
  'e2ee-reset': async () => {
    const ok = await typedConfirm({
      title: 'Restablecer sin frase ni código',
      text: 'Sin la frase ni el código nadie puede descifrar los datos del servidor. Puedes <strong>borrarlos</strong> y volver a subir, <strong>sin cifrar</strong>, lo que tienes en este dispositivo. Lo que solo esté en otros dispositivos y no aquí se perderá en el servidor (esos dispositivos conservan su copia local hasta que cierres sesión en ellos). Después podrás activar el cifrado de nuevo con una frase nueva.',
      word: 'RESTABLECER',
      confirm: 'Borrar y subir los datos de aquí',
    });
    if (!ok) return;
    try {
      await account.e2ee.resetWithLocalData();
    } catch (e) {
      await confirmDialog({ title: 'No se pudo restablecer', text: esc(e.message), confirm: 'Entendido', cancel: 'Cerrar', danger: false });
    }
  },
  'sign-out': async () => {
    const n = store.pendingCount();
    const offline = !navigator.onLine;
    const text = n && offline
      ? `Hay ${n} ${n === 1 ? 'cambio' : 'cambios'} sin sincronizar y no hay conexión. Si cierras sesión ahora, <strong>se perderán</strong>. Tus datos ya sincronizados siguen en tu cuenta.`
      : 'Se cerrará la sesión en este dispositivo y se borrará su copia local de la cuenta. Tus datos siguen en tu cuenta y en tus otros dispositivos. Después verás los datos que tenías sin cuenta en este navegador.';
    if (await confirmDialog({ title: 'Cerrar sesión', text, confirm: 'Cerrar sesión', danger: !!(n && offline) })) await account.signOut();
  },
  'forget-device': async () => {
    const n = store.pendingCount();
    if (await confirmDialog({ title: 'Borrar la copia de este dispositivo', text: `Se borrará de este navegador la copia de la cuenta${n ? `, incluidos ${n} cambios que no llegaron a sincronizarse` : ''}. Lo que ya esté en tu cuenta no se toca.`, confirm: 'Borrar copia' })) await account.signOut();
  },
  'delete-account': async () => {
    const email = account.status().user?.email || '';
    const ok = await typedConfirm({
      title: 'Eliminar cuenta',
      text: `Se eliminará la cuenta <strong>${esc(email)}</strong> y todos sus datos sincronizados del servidor, y la copia de este dispositivo. Tus otros dispositivos perderán el acceso. Si quieres conservar algo, exporta antes una copia JSON. No se puede deshacer.`,
      word: 'ELIMINAR',
      confirm: 'Eliminar definitivamente',
    });
    if (!ok) return;
    try {
      await account.deleteAccount();
      await confirmDialog({ title: 'Cuenta eliminada', text: 'Tu cuenta y sus datos sincronizados se han eliminado. Puedes seguir usando Caudal sin cuenta en este navegador.', confirm: 'Entendido', cancel: 'Cerrar', danger: false });
    } catch (e) {
      await confirmDialog({ title: 'No se pudo eliminar la cuenta', text: esc(e.message), confirm: 'Entendido', cancel: 'Cerrar', danger: false });
    }
  },
  'test-provider': async (el) => {
    const pid = el.dataset.provider;
    const input = document.querySelector(`[data-setting="providers.${pid}.apiKey"]`);
    ui.tests[pid] = { ok: true, msg: 'Probando…' };
    render();
    try {
      const r = await prices.test(pid, input?.value.trim() ?? store.get().settings.providers[pid].apiKey);
      ui.tests[pid] = { ok: true, msg: `Conexión correcta. Precio de prueba recibido (${new Date(r.time).toLocaleString('es-ES')}).` };
    } catch (e) {
      ui.tests[pid] = { ok: false, msg: `No funciona: ${e.message}` };
    }
    render();
  },
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-action]');
  if (!el) {
    if (ui.addMenu && !ev.target.closest('.menu')) { ui.addMenu = false; render(); }
    return;
  }
  if (el.tagName === 'INPUT') return; // inputs de archivo se gestionan en 'change'
  const fn = actions[el.dataset.action];
  if (fn) { ev.preventDefault(); fn(el); }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && ui.addMenu) { ui.addMenu = false; render(); }
});

// Ajustes: cada control con data-setting="ruta.a.la.clave" se guarda al cambiar.
document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.dataset.action === 'import' && el.files?.[0]) {
    try {
      store.importData(await el.files[0].text());
    } catch (e) {
      alert(`No se pudo importar: ${e.message}`);
    }
    return;
  }
  const path = el.dataset.setting;
  if (!path) return;
  let value = el.type === 'checkbox' ? el.checked : el.value.trim();
  if (el.dataset.type === 'number') value = Number(value);
  const patch = path.split('.').reduceRight((acc, k) => ({ [k]: acc }), value);
  store.updateSettings(patch);
  prices.restart();
});

// Cambios tuyos: al momento. Los que llegan de otro dispositivo: sin interrumpir el desplazamiento.
store.subscribe(() => { (userBusy() ? renderSoon() : render()); queueMicrotask(applyDueCharges); });
// Sin redibujar mientras se escribe en Ajustes (para no perder el foco).
const typing = () => route() === 'ajustes' && document.activeElement?.matches('#main input');
account.addEventListener('change', () => {
  if (account.status().recovery && !document.getElementById('modal').open) authDialog('newpassword', account);
  if (!typing()) renderSoon();
  handlePayment();
  applyDueCharges();
});
// Los cambios de precio no redibujan Ajustes (evita perder el foco al escribir claves).
prices.addEventListener('change', () => { if (route() !== 'ajustes' || !document.activeElement?.matches('input')) renderSoon(); });
window.addEventListener('hashchange', () => { ui.addMenu = false; if (hashParts().path === 'pago') { handlePayment(); return; } render(); document.getElementById('main').focus({ preventScroll: true }); window.scrollTo(0, 0); });

shell();
prices.setHoldings(state.assets);
render();
handlePayment();
prices.start();
// Configuración pública de Supabase (opcional). Sin ella: modo solo navegador.
// App instalable y disponible sin conexión (solo con HTTPS o en localhost).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Sin modo sin conexión:', e.message)));
}

import('./env.js').then((env) => account.init(env), () => account.init({}));
