// Cuenta opcional: une la autenticación, el almacén local y el motor de
// sincronización. Sin configuración de Supabase, Caudal funciona como siempre
// (solo en el navegador).

import { SyncEngine } from './syncEngine.js';
import { createE2EE, E2EEController } from './e2eeControl.js';

/** Rechaza claves de servidor: en el navegador solo puede ir la clave pública. */
export function isSecretKey(key = '') {
  if (key.startsWith('sb_secret_')) return true;
  try {
    const payload = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.role === 'service_role';
  } catch {
    return false;
  }
}

export class Account extends EventTarget {
  constructor({ store, askMerge }) {
    super();
    this.store = store;
    this.askMerge = askMerge; // (n) => Promise<boolean>
    this.configured = false;
    this.ready = false;
    this.backend = null;
    this.engine = null;
    this.user = null; // { id, email }
    this.recovery = false;
    this.sessionLost = false;
    this.configError = null;
  }

  #emit() { this.dispatchEvent(new Event('change')); }

  async init(env = {}) {
    const url = env.SUPABASE_URL?.trim();
    const key = env.SUPABASE_ANON_KEY?.trim();
    if (!url || !key) {
      // Sin sincronización configurada se usa siempre el espacio sin cuenta.
      if (this.store.space()) this.store.switchSpace(null);
      this.ready = true; this.#emit(); return;
    }
    if (isSecretKey(key)) {
      this.configError = 'La clave configurada es una clave secreta de servidor. Usa la clave pública (anon / publishable); la sincronización queda desactivada.';
      console.error(this.configError);
      this.ready = true; this.#emit(); return;
    }
    this.configured = true;
    try {
      const { createSupabaseBackend } = await import('./supabaseBackend.js');
      this.backend = await createSupabaseBackend({ url, anonKey: key });
    } catch (e) {
      this.configError = e.message;
      this.ready = true; this.#emit(); return;
    }
    // La capa de cifrado se sitúa entre el motor y el servidor (activa solo si la cuenta lo usa).
    const { layer, syncBackend } = createE2EE({ backend: this.backend, store: this.store });
    this.engine = new SyncEngine({ backend: syncBackend, store: this.store });
    this.e2ee = new E2EEController({ backend: this.backend, store: this.store, engine: this.engine, layer });
    this.engine.addEventListener('change', () => {
      if (this.engine.state === 'auth' && this.user) this.sessionLost = true;
      this.#emit();
    });
    addEventListener('online', () => this.engine.schedule(0));
    addEventListener('offline', () => { if (this.user) this.engine.syncNow(); });
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && this.user) this.engine.schedule(0); });
    this.backend.auth.onChange((event, user) => this.#onAuth(event, user));
  }

  async #onAuth(event, user) {
    if (/[?&](code|error)=/.test(location.search)) history.replaceState(null, '', location.pathname + location.hash);
    if (event === 'PASSWORD_RECOVERY') this.recovery = true;
    if (user) {
      this.sessionLost = false;
      const changed = this.user?.id !== user.id;
      this.user = { id: user.id, email: user.email };
      if (changed || this.store.space() !== user.id) await this.#enter(user);
      else if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') this.engine.schedule(0);
    } else if (event === 'SIGNED_OUT' || event === 'INITIAL_SESSION') {
      this.engine.stop();
      this.user = null;
      // Hay una copia de una cuenta en el dispositivo pero no sesión válida:
      // se conserva (puede tener cambios sin subir) y se pide volver a entrar.
      this.sessionLost = !!this.store.space();
    }
    this.ready = true;
    this.#emit();
  }

  async #enter(user) {
    const current = this.store.space();
    if (current && current !== user.id) {
      // Otra cuenta tenía copia en este navegador: no se mezclan.
      this.store.wipeSpace(current);
      this.store.switchSpace(null);
    }
    const local = this.store.space() === null ? this.store.localDataSummary() : { count: 0 };
    this.store.switchSpace(user.id);
    if (local.count && (await this.askMerge(local.count))) this.store.adoptLocalData();
    this.engine.start();
  }

  status() {
    return {
      configured: this.configured,
      configError: this.configError,
      ready: this.ready,
      user: this.user,
      recovery: this.recovery,
      sessionLost: this.sessionLost,
      sync: this.engine && this.user ? this.engine.status() : null,
      e2ee: this.e2ee && this.user ? this.e2ee.status() : null,
      pending: this.store.space() ? this.store.pendingCount() : 0,
    };
  }

  // ---------- acciones ----------
  signIn(email, password) { return this.backend.auth.signIn(email, password); }
  signUp(email, password) { return this.backend.auth.signUp(email, password); }
  sendReset(email) { return this.backend.auth.sendReset(email); }

  async updatePassword(password) {
    await this.backend.auth.updatePassword(password);
    this.recovery = false;
    this.#emit();
  }

  syncNow() { return this.engine?.syncNow(); }

  /** Cierra la sesión en este dispositivo y borra su copia local de la cuenta. */
  async signOut() {
    const uid = this.store.space();
    if (this.engine && this.user && navigator.onLine) await this.engine.syncNow();
    this.engine?.stop();
    try { await this.backend?.auth.signOut(); } catch (e) { console.warn(e); }
    this.user = null;
    this.sessionLost = false;
    this.recovery = false;
    this.store.switchSpace(null);
    this.store.wipeSpace(uid);
    this.#emit();
  }

  /** Elimina la cuenta y todos sus datos del servidor; después, la copia local. */
  async deleteAccount() {
    if (!navigator.onLine) throw new Error('Necesitas conexión para eliminar la cuenta.');
    const uid = this.store.space();
    this.engine.stop();
    try {
      await this.backend.auth.deleteAccount();
    } catch (e) {
      this.engine.start();
      throw e;
    }
    this.user = null;
    this.sessionLost = false;
    this.recovery = false;
    this.store.switchSpace(null);
    this.store.wipeSpace(uid);
    this.#emit();
  }
}
