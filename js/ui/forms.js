// Formularios de alta y edición en un <dialog>, más un diálogo de confirmación.

import * as store from '../store.js';
import { icon } from './icons.js';
import { esc, number } from './format.js';
import { ASSET_KINDS, MARKET_KINDS, DEBT_KINDS, FREQUENCIES, toNumber } from '../valuation.js';
import { providersFor, getProvider } from '../prices/providers/index.js';
import { QUOTE_CURRENCIES } from '../config.js';
import { isoDate, addMonths } from '../dates.js';

const dialog = () => document.getElementById('modal');

function open(html, onMount) {
  const d = dialog();
  d.innerHTML = html;
  if (!d.open) d.showModal();
  d.querySelector('[data-close]')?.addEventListener('click', () => d.close());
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
        <label class="field"><span>Cantidad que posees</span><input name="quantity" inputmode="decimal" value="${numVal(a.quantity)}" placeholder="Ej.: 0,25"></label>
      </div>
      <label class="field"><span data-symbol-label>Símbolo</span>
        <div class="input-row"><input name="symbol" value="${esc(a.symbol || '')}" autocomplete="off" spellcheck="false"><button type="button" class="btn btn-ghost btn-sm" data-search>${icon('search', 15)} Buscar</button></div>
        <small data-symbol-hint></small>
      </label>
      <ul class="search-results" hidden></ul>
      <label class="field" data-show="quote-currency"><span>Moneda en que cotiza</span><select name="quoteCurrency">${currencyOptions(a.quoteCurrency || 'USD')}</select><small>Este proveedor no indica la moneda; se convierte a ${base} con el tipo del BCE.</small></label>
    </div>
    <div data-show="manual" class="form-grid">
      <label class="field"><span>Valor actual</span><input name="value" inputmode="decimal" value="${numVal(a.value)}" placeholder="Ej.: 12.500"></label>
      <label class="field"><span>Moneda</span><select name="currency">${currencyOptions(a.currency || base)}</select></label>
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
      if (valuation === 'market') {
        need(fd.get('symbol').trim(), 'Indica el símbolo del activo.');
        need(toNumber(fd.get('quantity')) > 0, 'La cantidad debe ser mayor que cero.');
        Object.assign(item, { provider: fd.get('provider'), symbol: fd.get('symbol').trim(), quantity: toNumber(fd.get('quantity')), quoteCurrency: fd.get('quoteCurrency') });
        delete item.value;
      } else {
        need(fd.get('value').trim() !== '', 'Indica el valor actual.');
        Object.assign(item, { value: toNumber(fd.get('value')), currency: fd.get('currency') });
      }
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
    <label class="check"><input type="checkbox" name="active" ${s.active !== false ? 'checked' : ''}> Activa (desmárcala para pausarla sin borrarla)</label>
    <p class="footnote">Cuando pase la fecha, el próximo cobro se calcula solo según la frecuencia.</p>`;
  open(shell(sub ? 'Editar suscripción' : 'Nueva suscripción', body), (d) => bindSubmit(d, (fd) => {
    const name = fd.get('name').trim();
    need(name, 'Pon un nombre a la suscripción.');
    need(toNumber(fd.get('amount')) > 0, 'El importe debe ser mayor que cero.');
    need(fd.get('nextDate'), 'Indica la fecha del próximo cobro.');
    store.upsert('subscriptions', { ...(sub || {}), name, category: fd.get('category').trim(), amount: toNumber(fd.get('amount')), currency: fd.get('currency'), frequency: fd.get('frequency'), nextDate: fd.get('nextDate'), active: fd.get('active') === 'on' });
  }));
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
