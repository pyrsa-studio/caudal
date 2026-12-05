import { icon } from '../icons.js';
import { esc, quoteTime } from '../format.js';
import { pageHeader, syncInfo } from '../components.js';
import { PROVIDERS } from '../../prices/providers/index.js';
import { FX_SOURCE } from '../../prices/fx.js';
import { ASSET_KINDS } from '../../valuation.js';
import { isPaymentAccount } from '../../movements.js';
import { BASE_CURRENCIES } from '../../config.js';

const opt = (v, label, cur) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${label}</option>`;

export function render(model, ctx) {
  const st = ctx.state.settings;
  const sum = ctx.summary;
  const tests = ctx.ui.tests || {};
  const used = (pid) => ctx.state.assets.filter((a) => a.valuation === 'market' && a.provider === pid).length;

  return `${pageHeader('Ajustes', { subtitle: 'Cuenta, fuentes de precios, moneda y tus datos' })}

  ${accountCard(ctx.account)}

  ${paymentsCard(ctx)}

  <section class="card">
    <div class="card-head"><h2>General</h2></div>
    <div class="form-grid">
      <label class="field"><span>Moneda base</span>
        <select data-setting="baseCurrency">${BASE_CURRENCIES.map((c) => opt(c, c, st.baseCurrency)).join('')}</select>
        <small>Todos los totales se expresan en esta moneda.</small></label>
      <label class="field"><span>Consultar precios cada</span>
        <select data-setting="refreshIntervalSec" data-type="number">${[[30, '30 segundos'], [60, '1 minuto'], [300, '5 minutos'], [900, '15 minutos']].map(([v, l]) => opt(v, l, st.refreshIntervalSec)).join('')}</select>
        <small>Cada proveedor respeta además su propio límite mínimo.</small></label>
      <label class="field"><span>Marcar precio como desactualizado tras</span>
        <select data-setting="staleAfterMinutes" data-type="number">${[[15, '15 minutos'], [30, '30 minutos'], [120, '2 horas'], [1440, '24 horas']].map(([v, l]) => opt(v, l, st.staleAfterMinutes)).join('')}</select>
        <small>Con el mercado cerrado se mostrará la hora del último precio.</small></label>
    </div>
  </section>

  <section class="card">
    <div class="card-head"><h2>Fuentes de precios</h2><span class="muted">${sum.lastRun ? `Última consulta ${quoteTime(sum.lastRun)}` : ''}</span></div>
    <p class="muted intro">Caudal solo <strong>consulta</strong> cotizaciones públicas por símbolo. No se conecta a tu banco, bróker ni exchange y no puede comprar ni vender nada. Las claves API se guardan <strong>solo en este dispositivo</strong>: no se sincronizan con tu cuenta ni se incluyen en las copias. En cada dispositivo tendrás que introducirlas una vez.</p>
    <div class="providers">
      ${PROVIDERS.map((p) => {
        const cfg = st.providers[p.id] || {};
        const t = tests[p.id];
        const n = used(p.id);
        const err = sum.providerErrors[p.id];
        return `<article class="provider ${cfg.enabled ? 'on' : ''}">
          <div class="provider-head">
            <div>
              <h3>${esc(p.name)} ${p.realtime ? `<span class="tag tag-live">${icon('bolt', 12)} Tiempo real</span>` : '<span class="tag">Consulta periódica</span>'}</h3>
              <p class="muted">${esc(p.description)}</p>
              <p class="row-sub">Cubre: ${p.kinds.map((k) => ASSET_KINDS[k].label).join(', ')} · ${p.requiresKey ? 'Requiere clave' : 'Clave opcional'} · ${n} ${n === 1 ? 'activo lo usa' : 'activos lo usan'}</p>
            </div>
            <label class="switch" aria-label="Activar ${esc(p.name)}"><input type="checkbox" data-setting="providers.${p.id}.enabled" ${cfg.enabled ? 'checked' : ''}><span></span></label>
          </div>
          <div class="provider-key">
            <label class="field"><span>Clave API ${p.requiresKey ? '' : '(opcional)'}</span>
              <input type="password" autocomplete="off" spellcheck="false" data-setting="providers.${p.id}.apiKey" value="${esc(cfg.apiKey || '')}" placeholder="${p.requiresKey ? 'Pega aquí tu clave' : 'Sin clave: límite público'}"></label>
            <button class="btn btn-ghost btn-sm" data-action="test-provider" data-provider="${p.id}">Probar</button>
            <a class="btn-link" href="${p.keyUrl}" target="_blank" rel="noopener noreferrer">Obtener clave ${icon('export', 13)}</a>
          </div>
          ${t ? `<p class="test ${t.ok ? 'ok' : 'err'}">${esc(t.msg)}</p>` : ''}
          ${err && cfg.enabled ? `<p class="test err">${esc(err)}</p>` : ''}
        </article>`;
      }).join('')}
    </div>
    <p class="footnote">Tipos de cambio: ${FX_SOURCE.name}, sin clave. ${sum.fx ? `Referencia del ${esc(sum.fx.date)}.` : 'Aún no consultados.'} ${sum.fxError ? `<span class="warn-text">${esc(sum.fxError)}</span>` : ''}</p>
  </section>

  <section class="card">
    <div class="card-head"><h2>Tus datos</h2></div>
    <p class="muted intro">${ctx.account?.user ? 'Tus datos están en este dispositivo y sincronizados con tu cuenta. La copia JSON no incluye claves API.' : 'Todo se guarda en el almacenamiento local de este navegador. Haz copias de seguridad de vez en cuando: si borras los datos del navegador, se pierden.'}</p>
    <div class="data-actions">
      <button class="btn btn-ghost" data-action="export">${icon('export', 16)} Exportar copia (JSON)</button>
      <label class="btn btn-ghost">${icon('import', 16)} Importar copia<input type="file" accept="application/json,.json" data-action="import" hidden></label>
      ${model.hasDemo ? '<button class="btn btn-ghost" data-action="clear-demo">Quitar datos de demo</button>' : '<button class="btn btn-ghost" data-action="load-demo">Cargar datos de demo</button>'}
      <button class="btn btn-danger" data-action="reset-all">${icon('trash', 16)} Borrar todos mis datos</button>
    </div>
  </section>`;
}

function accountCard(acc) {
  const head = `<div class="card-head"><h2>${icon('shield', 18)} Cuenta y sincronización</h2></div>`;
  if (!acc || !acc.ready) return `<section class="card">${head}<p class="muted">Comprobando…</p></section>`;

  if (!acc.configured) {
    return `<section class="card">${head}
      <p class="muted intro">Estás usando Caudal <strong>sin cuenta</strong>: tus datos se guardan solo en este navegador. ${acc.configError ? `<span class="warn-text">${esc(acc.configError)}</span>` : 'La sincronización entre dispositivos no está configurada en esta instalación (consulta el README, apartado «Sincronización»).'}</p>
    </section>`;
  }

  const info = syncInfo(acc);

  if (!acc.user) {
    return `<section class="card">${head}
      ${acc.sessionLost ? `<div class="sync-box sync-warn"><p><strong>${esc(info.label)}.</strong> ${esc(info.detail)}</p></div>` : ''}
      <p class="muted intro">La cuenta es <strong>opcional</strong>. Con ella, tus activos, deudas, suscripciones, gastos, histórico y preferencias se sincronizan entre tus dispositivos. Sin ella, todo sigue funcionando solo en este navegador.</p>
      <div class="data-actions">
        <button class="btn btn-primary" data-action="auth" data-mode="signin">Iniciar sesión</button>
        ${acc.sessionLost ? '<button class="btn btn-ghost" data-action="forget-device">Salir y borrar la copia de este dispositivo</button>' : '<button class="btn btn-ghost" data-action="auth" data-mode="signup">Crear cuenta</button>'}
        <button class="btn-link" data-action="auth" data-mode="reset">¿Has olvidado tu contraseña?</button>
      </div>
    </section>`;
  }

  return `<section class="card">${head}
    <div class="account-row">
      <div class="avatar" aria-hidden="true">${esc(acc.user.email.slice(0, 1).toUpperCase())}</div>
      <div class="grow"><p class="row-title">${esc(acc.user.email)}</p><p class="row-sub">Sesión iniciada en este dispositivo</p></div>
      <button class="btn btn-ghost btn-sm" data-action="sign-out">Cerrar sesión</button>
    </div>
    <div class="sync-box sync-${info.cls}" role="status">
      <span class="sync-dot"></span>
      <div class="grow"><p><strong>${esc(info.label)}</strong></p><p class="row-sub">${esc(info.detail || '')}</p></div>
      <button class="btn btn-ghost btn-sm" data-action="sync-now" ${acc.sync?.state === 'syncing' ? 'disabled' : ''}>${icon('refresh', 15)} Sincronizar</button>
    </div>
    ${e2eeSection(acc)}
    ${acc.recovery ? '<div class="sync-box sync-warn"><p>Has entrado con un enlace de recuperación. <button class="btn-link" data-action="auth" data-mode="newpassword">Elige una contraseña nueva</button></p></div>' : ''}
    <details class="disclosure">
      <summary>Qué se sincroniza y cómo se protege</summary>
      <ul>
        <li><strong>Se sincroniza:</strong> activos, deudas, suscripciones, gastos, histórico de patrimonio y preferencias (moneda, intervalos, proveedores activos).</li>
        <li><strong>No se sincroniza:</strong> las claves API de precios ni los datos de demostración.</li>
        <li><strong>Protección:</strong> conexión cifrada (HTTPS) y reglas en el servidor que impiden a cualquier otra cuenta leer o modificar tus datos.</li>
        ${acc.e2ee?.mode === 'encrypted'
    ? `<li><strong>Cifrado de extremo a extremo activo:</strong> el contenido (nombres, importes, símbolos, preferencias) se cifra en tus dispositivos. Ni el proveedor ni quien administre la base de datos pueden leerlo ni modificarlo sin que se detecte.</li>
        <li><strong>Lo que el servidor sí ve:</strong> tu correo, cuántos elementos tienes de cada tipo, sus identificadores (en el histórico, las fechas), cuándo cambian y su tamaño aproximado. Podría borrar o retener datos, pero no leerlos ni falsificarlos.</li>
        <li><strong>En este dispositivo:</strong> los datos y la clave se guardan sin cifrar en el navegador para poder usarlos; se borran al cerrar sesión.</li>`
    : '<li><strong>Lo que puede ver el proveedor:</strong> sin el cifrado de extremo a extremo, quien administre la base de datos (tú en el panel de Supabase, y Supabase como proveedor) podría leer tus datos. Puedes activarlo arriba.</li>'}
      </ul>
    </details>
    <div class="danger-zone">
      <div><p class="row-title">Eliminar cuenta</p><p class="row-sub">Borra la cuenta y todos sus datos sincronizados del servidor, y la copia de este dispositivo. No se puede deshacer.</p></div>
      <button class="btn btn-danger btn-sm" data-action="delete-account">${icon('trash', 15)} Eliminar cuenta</button>
    </div>
  </section>`;
}

function e2eeSection(acc) {
  const e = acc.e2ee;
  if (!e) return '';
  const busy = e.busy ? `<p class="row-sub" role="status">${esc(e.busy)}</p>` : '';
  const dis = e.busy ? 'disabled' : '';
  const head = (tag) => `<div class="e2ee-head"><h3>${icon('lock', 16)} Cifrado de extremo a extremo</h3>${tag}</div>`;
  if (e.mode === 'unknown') {
    return `<div class="e2ee">${head('<span class="tag">Comprobando</span>')}<p class="row-sub">Se comprobará al conectar con el servidor.</p></div>`;
  }
  if (e.mode === 'plain') {
    return `<div class="e2ee">${head('<span class="tag">Desactivado</span>')}
      <p class="row-sub">Opcional. Cifra tus datos en tus dispositivos antes de subirlos, con una frase que solo conoces tú. Si pierdes la frase y el código de recuperación, los datos del servidor no se pueden recuperar.</p>
      ${busy}<div class="data-actions"><button class="btn btn-ghost btn-sm" data-action="e2ee" data-mode="enable" ${dis}>${icon('lock', 15)} Activar cifrado</button></div></div>`;
  }
  if (e.locked) {
    return `<div class="e2ee">${head('<span class="tag tag-warn">Bloqueado aquí</span>')}
      <p class="row-sub">Tu cuenta usa cifrado. Escribe tu frase (o el código de recuperación) para sincronizar este dispositivo.</p>
      ${busy}<div class="data-actions">
        <button class="btn btn-primary btn-sm" data-action="e2ee" data-mode="unlock" ${dis}>Desbloquear</button>
        <button class="btn-link" data-action="e2ee-reset" ${dis}>He perdido la frase y el código</button>
      </div></div>`;
  }
  return `<div class="e2ee">${head('<span class="tag tag-on">Activo</span>')}
    <p class="row-sub">El servidor solo guarda tus datos cifrados. En cada dispositivo nuevo te pediremos la frase una vez.</p>
    ${busy}<div class="data-actions">
      <button class="btn btn-ghost btn-sm" data-action="e2ee" data-mode="change" ${dis}>Cambiar frase</button>
      <button class="btn btn-ghost btn-sm" data-action="e2ee" data-mode="newcode" ${dis}>Nuevo código de recuperación</button>
      <button class="btn-link" data-action="e2ee" data-mode="disable" ${dis}>Desactivar</button>
    </div></div>`;
}

function paymentsCard(ctx) {
  const st = ctx.state.settings;
  const acc = ctx.account;
  const accounts = ctx.state.assets.filter(isPaymentAccount);
  const appUrl = `${location.origin}${location.pathname}`;
  const template = `${appUrl}#/pago?importe=[Importe]&comercio=[Comercio]&tarjeta=[Tarjeta]`;
  const needsLogin = !acc?.configured || !acc?.user;
  return `<section class="card" id="pagos">
    <div class="card-head"><h2>${icon('bolt', 18)} Pagos con Apple Pay</h2></div>
    <p class="muted intro">Con un atajo del iPhone, cada pago con Apple Pay abre Caudal y se apunta solo: importe, comercio y cuenta. Después puedes marcarlo como compartido. Caudal no se conecta a tu banco ni a Apple Pay: solo recibe lo que le envía tu atajo.</p>
    <label class="field"><span>Cuenta a la que se cargan</span>
      <select data-setting="payments.accountId">
        <option value="">Ninguna (solo apuntar el gasto)</option>
        ${accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === st.payments?.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
      </select>
      <small>${accounts.length ? 'Si una cuenta se llama como la tarjeta que envía el atajo, se usa esa.' : 'Añade en Patrimonio una cuenta bancaria o efectivo con valor manual para poder descontar los pagos.'}</small></label>
    ${needsLogin ? `<div class="sync-box sync-warn"><p><strong>Necesitas iniciar sesión.</strong> El atajo abre Caudal en Safari, que guarda sus datos aparte de la app instalada. Con tu cuenta iniciada en Safari (y la frase de cifrado introducida una vez, si la usas), los pagos llegan a todos tus dispositivos.</p></div>` : ''}
    <details class="disclosure" open>
      <summary>Cómo crear el atajo (una sola vez, en el iPhone)</summary>
      <ol class="steps">
        <li>Abre la app <strong>Atajos</strong> › pestaña <strong>Automatización</strong> › <strong>+</strong> (o «Nueva automatización»).</li>
        <li>Elige <strong>Transacción</strong>. Marca tus tarjetas, deja todas las categorías y elige <strong>Ejecutar inmediatamente</strong>. Pulsa <strong>Siguiente</strong> › <strong>Nueva automatización vacía</strong>.</li>
        <li>Añade la acción <strong>Codificar URL</strong> y en su campo elige la variable <strong>Entrada del atajo</strong> › <strong>Importe</strong>.</li>
        <li>Añade otra <strong>Codificar URL</strong> con <strong>Entrada del atajo</strong> › <strong>Comercio</strong>.</li>
        <li>Añade la acción <strong>Texto</strong> y pega la dirección de abajo. Sustituye <code>[Importe]</code> y <code>[Comercio]</code> por las dos variables «URL codificada» (en ese orden). <code>[Tarjeta]</code> es opcional: pon <strong>Entrada del atajo</strong> › <strong>Tarjeta o pase</strong> (codificada) o borra <code>&amp;tarjeta=[Tarjeta]</code>.</li>
        <li>Añade <strong>Abrir URL</strong> con la variable <strong>Texto</strong>. Listo.</li>
      </ol>
      <div class="copy-row"><code class="url-template">${esc(template)}</code><button class="btn btn-ghost btn-sm" data-action="copy-template" data-text="${esc(template)}">${icon('copy', 15)} Copiar</button></div>
      <p class="footnote">Los nombres de las acciones pueden variar un poco según la versión de iOS. Si el mismo pago llega dos veces en dos minutos, solo se apunta una vez. Puedes probarlo con <a href="#/pago?importe=1%2C00%20%E2%82%AC&comercio=Prueba%20del%20atajo">un pago de prueba de 1,00 €</a> y luego pulsar «Deshacer».</p>
    </details>
  </section>`;
}
