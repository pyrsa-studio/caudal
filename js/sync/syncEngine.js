// Motor de sincronización: sube los cambios pendientes del almacén local y
// descarga los del servidor. No sabe nada de Supabase ni de la interfaz.
//
// backend.data debe ofrecer:
//   push(rows)                       → sube filas { collection, id, data, deleted, modified_at }
//   pull(since, limit)               → filas con server_updated_at > since, en orden
//   subscribe(onRow, onStatus)?      → cambios en tiempo real; devuelve función para cancelar
//
// Estados: off · syncing · synced · pending · offline · error · auth · locked
//
// backend.prepare?() se llama antes de cada sincronización (p. ej. la capa de cifrado).

const OVERLAP_MS = 5000; // margen al pedir novedades (transacciones que terminan desordenadas)
const PAGE = 500;

export class SyncEngine extends EventTarget {
  constructor({ backend, store, isOnline = () => globalThis.navigator?.onLine !== false }) {
    super();
    this.backend = backend;
    this.store = store;
    this.isOnline = isOnline;
    this.state = 'off';
    this.error = null;
    this.running = false;
    this.again = false;
    this.timer = null;
    this.retry = 0;
    this.unsubscribe = null;
    this.offPending = null;
  }

  status() {
    return {
      state: this.state,
      error: this.error,
      pending: this.store.pendingCount(),
      lastSyncAt: this.store.syncMeta().lastSyncAt,
      realtime: !!this.realtimeUp,
    };
  }

  #set(state, error = null) {
    if (!this.active && state !== 'off') return; // resultados que llegan tras parar el motor
    this.state = state;
    this.error = error;
    this.dispatchEvent(new Event('change'));
  }

  start() {
    this.stop();
    this.active = true;
    this.space = this.store.space(); // la sincronización solo escribe en este espacio
    this.offPending = this.store.onPending(() => {
      if (!this.active) return;
      if (!this.running && this.state !== 'error' && this.state !== 'auth') this.#set(this.store.pendingCount() ? 'pending' : this.state);
      this.schedule(1500);
    });
    if (this.backend.data.subscribe) {
      this.unsubscribe = this.backend.data.subscribe(
        (row) => { if (this.active && this.store.space() === this.space) this.store.applyRemote([row]); },
        (up) => { this.realtimeUp = up; if (up) this.schedule(0); this.dispatchEvent(new Event('change')); },
      );
    }
    this.poll = setInterval(() => this.schedule(0), 60_000); // respaldo si el tiempo real se corta
    this.poll.unref?.();
    return this.syncNow();
  }

  stop() {
    this.active = false;
    clearTimeout(this.timer);
    clearInterval(this.poll);
    this.offPending?.();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.realtimeUp = false;
    this.state = 'off';
  }

  schedule(ms = 1500) {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.syncNow(), ms);
    this.timer.unref?.();
  }

  /** Espera a que termine lo que esté en curso y hace una sincronización completa. */
  async flush() {
    const idle = async () => { while (this.running) await new Promise((r) => setTimeout(r, 20)); };
    await idle();
    if (this.active) await this.syncNow();
    await idle();
  }

  async syncNow() {
    if (!this.active) return;
    if (this.running) { this.again = true; return; }
    if (!this.isOnline()) { this.#set('offline'); return; }
    this.running = true;
    this.#set('syncing');
    try {
      if (this.backend.prepare) await this.backend.prepare();
      await this.#push();
      await this.#pull();
      if (!this.active) return;
      this.store.markSynced(Date.now());
      this.retry = 0;
      const bad = this.backend.takeProblems?.() || 0;
      if (bad) this.#set('error', `${bad} ${bad === 1 ? 'elemento recibido no se pudo descifrar y se ha ignorado' : 'elementos recibidos no se pudieron descifrar y se han ignorado'} (dañado, manipulado o cifrado con otra clave)`);
      else this.#set(this.store.pendingCount() ? 'pending' : 'synced');
    } catch (e) {
      const offline = !this.isOnline() || /fetch|network|Failed to fetch|NetworkError|Load failed/i.test(e.message || '');
      if (e.code === 'LOCKED') {
        this.#set('locked', e.message);
      } else if (/E2EE_(REQUIRED|DISABLED)/.test(e.message || '')) {
        // El cifrado se activó o desactivó en otro dispositivo: se vuelve a preparar.
        this.#set('error', 'El cifrado de la cuenta ha cambiado en otro dispositivo; reintentando…');
        this.schedule(1500);
      } else if (e.status === 401 || e.status === 403 || e.code === 'PGRST301' || /JWT|session/i.test(e.message || '')) {
        this.#set('auth', 'La sesión ha caducado. Vuelve a iniciar sesión para seguir sincronizando.');
      } else if (offline) {
        this.#set('offline');
      } else {
        this.#set('error', e.message || String(e));
        // Reintento con espera creciente (máx. 5 min)
        this.retry = Math.min(this.retry + 1, 6);
        this.schedule(Math.min(300_000, 2000 * 2 ** this.retry));
      }
    } finally {
      this.running = false;
      if (this.again) { this.again = false; this.schedule(0); }
    }
  }

  async #push() {
    let rows = this.store.pendingRecords();
    while (rows.length) {
      const batch = rows.slice(0, PAGE);
      await this.backend.data.push(batch.map(({ _at, ...r }) => r));
      if (!this.active || this.store.space() !== this.space) return; // se cerró sesión mientras tanto
      this.store.ackPushed(batch);
      rows = rows.slice(PAGE);
    }
  }

  async #pull() {
    const { cursor } = this.store.syncMeta();
    let since = cursor ? new Date(Date.parse(cursor) - OVERLAP_MS).toISOString() : null;
    for (;;) {
      const rows = await this.backend.data.pull(since, PAGE);
      if (!this.active || this.store.space() !== this.space) return;
      if (!rows.length) break;
      const last = rows[rows.length - 1].server_updated_at;
      const max = !cursor || last > cursor ? last : cursor;
      this.store.applyRemote(rows, { cursor: max });
      if (rows.length < PAGE) break;
      since = last;
    }
  }
}
