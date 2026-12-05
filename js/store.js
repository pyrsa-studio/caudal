// Almacén local de Caudal.
//
// - Funciona siempre sin red: es la fuente de verdad en el dispositivo.
// - "Espacios": sin cuenta se usa el espacio local; con sesión, uno por cuenta
//   (caudal:data:v1:u:<id>), para que los datos de personas distintas en el
//   mismo navegador no se mezclen.
// - En un espacio de cuenta, cada cambio queda registrado como pendiente
//   (sync.pending) hasta que la capa de sincronización lo confirma.
// - Las claves API de precios se guardan aparte, solo en este dispositivo, y
//   nunca forman parte de los datos sincronizados ni de la copia exportada.

import { DEFAULT_SETTINGS } from './config.js';
import { buildDemoData, buildDemoHistory } from './demo.js';
import { isoDate } from './dates.js';

const DATA_KEY = 'caudal:data:v1';
const KEYS_KEY = 'caudal:keys:v1';
const ACTIVE_KEY = 'caudal:active-space';
const E2EE_KEY = 'caudal:e2ee:v1';
export const COLLECTIONS = ['assets', 'debts', 'subscriptions', 'movements'];
export const SETTINGS_ID = 'preferences';

export const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

function merge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? merge(base[k], v) : v;
  }
  return out;
}

const emptySync = () => ({ pending: {}, tombstones: {}, cursor: null, lastSyncAt: null });

function normalize(p = {}) {
  return {
    version: 1,
    assets: Array.isArray(p.assets) ? p.assets : [],
    debts: Array.isArray(p.debts) ? p.debts : [],
    subscriptions: Array.isArray(p.subscriptions) ? p.subscriptions : [],
    movements: Array.isArray(p.movements) ? p.movements : [],
    history: Array.isArray(p.history) ? p.history : [],
    demoHistoryPending: !!p.demoHistoryPending,
    settings: merge(structuredClone(DEFAULT_SETTINGS), p.settings),
    settingsModifiedAt: p.settingsModifiedAt || 0,
    sync: { ...emptySync(), ...(p.sync || {}) },
  };
}

/** Preferencias sin claves API (lo que se sincroniza y exporta). */
export function publicSettings(settings) {
  const s = structuredClone(settings);
  for (const p of Object.values(s.providers || {})) delete p.apiKey;
  return s;
}

function stripKeys(settings) {
  const keys = {};
  for (const [id, p] of Object.entries(settings.providers || {})) if (p.apiKey) keys[id] = p.apiKey;
  return keys;
}

const clean = (item) => { const { modifiedAt, ...rest } = item; return rest; };
const recKey = (collection, id) => `${collection}/${id}`;

export function createStore(storage) {
  let space = null; // null = sin cuenta; si no, id de usuario
  let state = null;
  const listeners = new Set();
  const pendingListeners = new Set();

  const dataKey = (s = space) => (s ? `${DATA_KEY}:u:${s}` : DATA_KEY);
  const keysKey = (s = space) => (s ? `${KEYS_KEY}:u:${s}` : KEYS_KEY);
  const tracking = () => space !== null;

  function readJSON(key) {
    try { const raw = storage.getItem(key); return raw ? JSON.parse(raw) : null; } catch { return null; }
  }

  function persist() {
    try {
      const keys = stripKeys(state.settings);
      storage.setItem(dataKey(), JSON.stringify({ ...state, settings: publicSettings(state.settings) }));
      storage.setItem(keysKey(), JSON.stringify(keys));
    } catch (e) {
      console.error('No se pudo guardar', e);
    }
  }

  function emit() {
    persist();
    listeners.forEach((fn) => fn(state));
  }

  function notifyPending() {
    pendingListeners.forEach((fn) => fn());
  }

  /** Marca un elemento como cambiado (para sincronizar). Los de demo nunca se sincronizan. */
  function touch(collection, id, { deleted = false, demo = false, at = Date.now() } = {}) {
    if (!tracking() || demo) return at;
    const k = recKey(collection, id);
    state.sync.pending[k] = at;
    if (deleted) state.sync.tombstones[k] = at;
    else delete state.sync.tombstones[k];
    return at;
  }

  function loadSpace(s) {
    space = s;
    const raw = readJSON(dataKey());
    if (raw) {
      state = normalize(raw);
      // Copias de una versión sin movimientos: se vuelve a descargar todo una vez,
      // por si otro dispositivo ya había subido movimientos que esta versión ignoró.
      if (s && !Array.isArray(raw.movements)) state.sync.cursor = null;
      // Migración: versiones anteriores guardaban las claves junto a los datos.
      const legacy = stripKeys(state.settings);
      const keys = { ...legacy, ...(readJSON(keysKey()) || {}) };
      for (const [id, k] of Object.entries(keys)) if (state.settings.providers[id]) state.settings.providers[id].apiKey = k;
    } else {
      // Primera vez: sin cuenta se muestran datos de demostración; en una cuenta, vacío.
      state = normalize(s ? {} : buildDemoData());
      const keys = readJSON(keysKey()) || (s ? readJSON(keysKey(null)) : null) || {};
      for (const [id, k] of Object.entries(keys)) if (state.settings.providers[id]) state.settings.providers[id].apiKey = k;
    }
    persist();
    return state;
  }

  const api = {
    // ---------- ciclo de vida ----------
    load(s = storage.getItem(ACTIVE_KEY) || null) {
      return loadSpace(s);
    },
    get: () => state,
    space: () => space,
    hasSpace: (s) => !!storage.getItem(dataKey(s)),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    onPending(fn) { pendingListeners.add(fn); return () => pendingListeners.delete(fn); },

    /** Cambia al espacio local (null) o al de una cuenta. */
    switchSpace(s) {
      storage.setItem(ACTIVE_KEY, s || '');
      if (!s) storage.removeItem(ACTIVE_KEY);
      loadSpace(s || null);
      listeners.forEach((fn) => fn(state));
    },

    /** Borra del dispositivo la copia local de una cuenta (al cerrar sesión o eliminarla). */
    wipeSpace(s) {
      if (!s) return;
      storage.removeItem(dataKey(s));
      storage.removeItem(keysKey(s));
      storage.removeItem(`${E2EE_KEY}:u:${s}`);
    },

    // ---------- elementos ----------
    upsert(collection, item) {
      if (!COLLECTIONS.includes(collection)) throw new Error('Colección desconocida');
      const list = state[collection];
      const i = item.id ? list.findIndex((x) => x.id === item.id) : -1;
      const id = item.id || uid();
      const at = touch(collection, id, { demo: item.demo });
      if (i >= 0) list[i] = { ...list[i], ...item, modifiedAt: at };
      else list.push({ ...item, id, createdAt: Date.now(), modifiedAt: at });
      emit();
      notifyPending();
    },

    remove(collection, id) {
      const item = state[collection].find((x) => x.id === id);
      state[collection] = state[collection].filter((x) => x.id !== id);
      if (item) touch(collection, id, { deleted: true, demo: item.demo });
      emit();
      notifyPending();
    },

    find: (collection, id) => state[collection].find((x) => x.id === id),

    updateSettings(patch) {
      const before = JSON.stringify(publicSettings(state.settings));
      state.settings = merge(state.settings, patch);
      if (JSON.stringify(publicSettings(state.settings)) !== before) {
        state.settingsModifiedAt = touch('settings', SETTINGS_ID);
      }
      emit();
      notifyPending();
    },

    clearDemo() {
      for (const c of COLLECTIONS) state[c] = state[c].filter((x) => !x.demo);
      state.history = state.history.filter((h) => !h.demo);
      state.demoHistoryPending = false;
      emit();
    },

    loadDemo() {
      const demo = buildDemoData();
      for (const c of COLLECTIONS) state[c] = [...state[c].filter((x) => !x.demo), ...(demo[c] || [])];
      state.history = state.history.filter((h) => !h.demo);
      state.demoHistoryPending = true;
      emit();
    },

    /** Borra activos, deudas, suscripciones e histórico. Con cuenta, también en el servidor. */
    resetAll() {
      for (const c of COLLECTIONS) for (const x of state[c]) touch(c, x.id, { deleted: true, demo: x.demo });
      for (const h of state.history) touch('history', h.date, { deleted: true, demo: h.demo });
      state = { ...normalize({ settings: state.settings, settingsModifiedAt: state.settingsModifiedAt }), sync: state.sync };
      emit();
      notifyPending();
    },

    /**
     * Guarda un punto diario del patrimonio (sustituye el de hoy). No redibuja
     * la interfaz para no provocar un bucle; sí avisa a la sincronización.
     */
    recordSnapshot(totals, { hasDemo }) {
      const today = isoDate();
      let generated = false;
      if (state.demoHistoryPending && hasDemo) {
        state.history = [...state.history.filter((h) => !h.demo), ...buildDemoHistory(totals)];
        state.demoHistoryPending = false;
        generated = true;
      }
      const round = (n) => Math.round(n * 100) / 100;
      const point = { date: today, assets: round(totals.assets), debts: round(totals.debts), net: round(totals.net) };
      if (totals.invest) point.invest = { value: round(totals.invest.value), cost: round(totals.invest.cost) };
      if (hasDemo) point.demo = true;
      const prev = state.history.find((h) => h.date === today);
      const sameInvest = JSON.stringify(prev?.invest ?? null) === JSON.stringify(point.invest ?? null);
      if (prev && sameInvest && prev.net === point.net && prev.assets === point.assets && prev.debts === point.debts && !!prev.demo === !!point.demo) {
        if (generated) persist();
        return generated;
      }
      point.modifiedAt = touch('history', today, { demo: hasDemo });
      state.history = [...state.history.filter((h) => h.date !== today), point].sort((a, b) => (a.date < b.date ? -1 : 1));
      persist();
      notifyPending();
      return generated;
    },

    // ---------- copia de seguridad ----------
    /** Copia en JSON. Sin claves API ni metadatos de sincronización. */
    exportData() {
      const { sync, ...rest } = state;
      return JSON.stringify({ app: 'caudal', exportedAt: new Date().toISOString(), ...rest, settings: publicSettings(state.settings) }, null, 2);
    },

    /** Sustituye los datos por los de una copia. Con cuenta, se sincroniza como cambios nuevos. */
    importData(text) {
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.assets) || !Array.isArray(parsed.debts)) {
        throw new Error('El archivo no parece una copia de Caudal');
      }
      const incoming = normalize(parsed);
      // Lo que desaparece con la importación se borra también en el servidor.
      for (const c of COLLECTIONS) {
        const keep = new Set(incoming[c].map((x) => x.id));
        for (const x of state[c]) if (!keep.has(x.id)) touch(c, x.id, { deleted: true, demo: x.demo });
      }
      const keepDates = new Set(incoming.history.map((h) => h.date));
      for (const h of state.history) if (!keepDates.has(h.date)) touch('history', h.date, { deleted: true, demo: h.demo });
      const keys = stripKeys(state.settings);
      const sync = state.sync;
      state = { ...incoming, sync };
      for (const [id, k] of Object.entries(keys)) if (state.settings.providers[id]) state.settings.providers[id].apiKey = k;
      for (const c of COLLECTIONS) for (const x of state[c]) x.modifiedAt = touch(c, x.id, { demo: x.demo });
      for (const h of state.history) h.modifiedAt = touch('history', h.date, { demo: h.demo });
      state.settingsModifiedAt = touch('settings', SETTINGS_ID);
      emit();
      notifyPending();
    },

    // ---------- interfaz para la sincronización ----------

    /** Datos propios (no demo) del espacio sin cuenta, para ofrecer pasarlos a la cuenta. */
    localDataSummary() {
      const raw = readJSON(dataKey(null));
      if (!raw) return { count: 0 };
      const d = normalize(raw);
      const count = COLLECTIONS.reduce((n, c) => n + d[c].filter((x) => !x.demo).length, 0);
      return { count, data: d };
    },

    /** Mueve los datos propios del espacio sin cuenta a la cuenta activa (quedan pendientes de subir). */
    adoptLocalData() {
      const { data } = api.localDataSummary();
      if (!data || !tracking()) return 0;
      let n = 0;
      for (const c of COLLECTIONS) {
        for (const x of data[c].filter((i) => !i.demo)) {
          const i = state[c].findIndex((y) => y.id === x.id);
          const item = { ...x, modifiedAt: touch(c, x.id) };
          if (i >= 0) state[c][i] = item; else state[c].push(item);
          n++;
        }
      }
      for (const h of data.history.filter((p) => !p.demo)) {
        if (state.history.some((p) => p.date === h.date)) continue;
        state.history.push({ ...h, modifiedAt: touch('history', h.date) });
      }
      state.history.sort((a, b) => (a.date < b.date ? -1 : 1));
      // Las preferencias también pasan a la cuenta (las claves de este dispositivo se mantienen).
      const keys = stripKeys(state.settings);
      state.settings = merge(structuredClone(DEFAULT_SETTINGS), publicSettings(data.settings));
      for (const [id, k] of Object.entries(keys)) if (state.settings.providers[id]) state.settings.providers[id].apiKey = k;
      state.settingsModifiedAt = touch('settings', SETTINGS_ID);
      // Los datos se han movido: el espacio sin cuenta queda vacío.
      const local = normalize({ settings: data.settings });
      storage.setItem(dataKey(null), JSON.stringify({ ...local, settings: publicSettings(local.settings) }));
      emit();
      notifyPending();
      return n;
    },

    pendingCount: () => Object.keys(state.sync.pending).length,
    syncMeta: () => ({ cursor: state.sync.cursor, lastSyncAt: state.sync.lastSyncAt }),

    /** Filas listas para subir: { collection, id, data, deleted, modified_at }. */
    pendingRecords() {
      const rows = [];
      for (const [k, at] of Object.entries(state.sync.pending)) {
        const [collection, ...rest] = k.split('/');
        const id = rest.join('/');
        let data = null;
        if (collection === 'settings') data = publicSettings(state.settings);
        else if (collection === 'history') { const h = state.history.find((p) => p.date === id); if (h && !h.demo) data = clean(h); }
        else { const x = state[collection]?.find((i) => i.id === id); if (x && !x.demo) data = clean(x); }
        rows.push({ collection, id, data, deleted: data === null, modified_at: new Date(at).toISOString(), _at: at });
      }
      return rows;
    },

    /** El servidor ha aceptado estas filas: dejan de estar pendientes si no han vuelto a cambiar. */
    ackPushed(rows) {
      for (const r of rows) {
        if (r.skip) continue; // fila que la capa de cifrado ha rechazado
        const k = recKey(r.collection, r.id);
        if (state.sync.pending[k] === r._at) delete state.sync.pending[k];
      }
      persist();
      notifyPending();
    },

    /**
     * Aplica filas descargadas del servidor con la regla "gana la última
     * modificación". Un cambio local pendiente más reciente se conserva.
     */
    applyRemote(rows, { cursor } = {}) {
      let changed = false;
      for (const r of rows) {
        if (r.skip) continue; // fila que la capa de cifrado ha rechazado
        const k = recKey(r.collection, r.id);
        const rAt = Date.parse(r.modified_at);
        const pendingAt = state.sync.pending[k];
        if (pendingAt && pendingAt > rAt) continue; // lo local es más nuevo: se subirá
        if (r.collection === 'settings') {
          if (rAt < state.settingsModifiedAt && !r.deleted) continue;
          if (!r.deleted && r.data) {
            const keys = stripKeys(state.settings);
            const next = merge(structuredClone(DEFAULT_SETTINGS), publicSettings(r.data));
            for (const [id, key] of Object.entries(keys)) if (next.providers[id]) next.providers[id].apiKey = key;
            if (JSON.stringify(next) !== JSON.stringify(state.settings)) { state.settings = next; changed = true; }
            state.settingsModifiedAt = rAt;
          }
        } else if (r.collection === 'history') {
          const i = state.history.findIndex((p) => p.date === r.id);
          const local = i >= 0 ? state.history[i] : null;
          const lAt = local?.modifiedAt ?? state.sync.tombstones[k] ?? 0;
          if (lAt > rAt) continue;
          if (r.deleted) { if (local && !local.demo) { state.history.splice(i, 1); changed = true; } state.sync.tombstones[k] = rAt; }
          else {
            const point = { ...r.data, date: r.id, modifiedAt: rAt };
            if (!local || local.demo || JSON.stringify(clean(local)) !== JSON.stringify(clean(point))) changed = true;
            if (i >= 0) state.history[i] = point; else state.history.push(point);
            delete state.sync.tombstones[k];
          }
        } else if (COLLECTIONS.includes(r.collection)) {
          const list = state[r.collection];
          const i = list.findIndex((x) => x.id === r.id);
          const local = i >= 0 ? list[i] : null;
          const lAt = local?.modifiedAt ?? state.sync.tombstones[k] ?? 0;
          if (lAt > rAt) continue;
          if (r.deleted) { if (local) { list.splice(i, 1); changed = true; } state.sync.tombstones[k] = rAt; }
          else {
            const item = { ...r.data, id: r.id, modifiedAt: rAt };
            if (!local || JSON.stringify(clean(local)) !== JSON.stringify(clean(item))) changed = true;
            if (i >= 0) list[i] = item; else list.push(item);
            delete state.sync.tombstones[k];
          }
        }
        if (pendingAt && pendingAt <= rAt) delete state.sync.pending[k];
      }
      state.history.sort((a, b) => (a.date < b.date ? -1 : 1));
      if (cursor) state.sync.cursor = cursor;
      if (changed) emit(); else persist();
      notifyPending();
      return changed;
    },

    /** Vuelve a subir todo (al activar o desactivar el cifrado). */
    markAllPending() {
      if (!tracking()) return;
      const at = Date.now();
      for (const c of COLLECTIONS) for (const x of state[c]) if (!x.demo) { x.modifiedAt = touch(c, x.id, { at }); }
      for (const h of state.history) if (!h.demo) { h.modifiedAt = touch('history', h.date, { at }); }
      state.settingsModifiedAt = touch('settings', SETTINGS_ID, { at });
      persist();
      notifyPending();
    },

    /** Olvida el cursor para volver a descargar todo. */
    resetCursor() { state.sync.cursor = null; persist(); },

    // Clave de cifrado de la cuenta activa, guardada solo en este dispositivo.
    // (Los datos locales ya están en claro en este navegador; la clave no añade
    // exposición frente a quien controle el dispositivo, y evita pedir la frase
    // en cada visita. Se borra al cerrar sesión.)
    localKey: {
      get: () => (space ? storage.getItem(`${E2EE_KEY}:u:${space}`) : null),
      set: (text) => { if (space) storage.setItem(`${E2EE_KEY}:u:${space}`, text); },
      clear: () => { if (space) storage.removeItem(`${E2EE_KEY}:u:${space}`); },
    },

    markSynced(at = Date.now()) {
      state.sync.lastSyncAt = at;
      persist();
    },
  };
  return api;
}

// Instancia de la app (en el navegador). Las pruebas crean las suyas con createStore().
const browserStore = typeof localStorage !== 'undefined' ? createStore(localStorage) : null;
const bind = (name) => (...args) => browserStore[name](...args);

export const load = bind('load');
export const get = bind('get');
export const space = bind('space');
export const hasSpace = bind('hasSpace');
export const subscribe = bind('subscribe');
export const onPending = bind('onPending');
export const switchSpace = bind('switchSpace');
export const wipeSpace = bind('wipeSpace');
export const upsert = bind('upsert');
export const remove = bind('remove');
export const find = bind('find');
export const updateSettings = bind('updateSettings');
export const clearDemo = bind('clearDemo');
export const loadDemo = bind('loadDemo');
export const resetAll = bind('resetAll');
export const recordSnapshot = bind('recordSnapshot');
export const exportData = bind('exportData');
export const importData = bind('importData');
export const localDataSummary = bind('localDataSummary');
export const adoptLocalData = bind('adoptLocalData');
export const pendingCount = bind('pendingCount');
export const instance = () => browserStore;
