// Servicio de cotizaciones: decide qué pedir a cada proveedor, cuándo, guarda
// la última cotización real conocida (con su hora) y expone un estado claro
// por activo. No sabe nada de la interfaz ni de cómo se calcula el patrimonio.

import { getProvider } from './providers/index.js';
import { fetchFxRates } from './fx.js';

const CACHE_KEY = 'caudal:quotes:v1';
const LIVE_WINDOW_MS = 2 * 60 * 1000; // una operación por WebSocket cuenta como "tiempo real" durante 2 min

const keyOf = (provider, symbol) => `${provider}:${String(symbol).trim().toLowerCase()}`;

export class PriceService extends EventTarget {
  constructor({ getSettings }) {
    super();
    this.getSettings = getSettings;
    const cache = this.#readCache();
    this.quotes = cache.quotes || {}; // key → { price, currency, time, fetchedAt, source, live }
    this.fx = cache.fx || null;
    this.errors = {}; // key → mensaje
    this.attempted = new Set(); // claves ya consultadas en esta sesión
    this.providerErrors = {}; // providerId → mensaje
    this.fxError = null;
    this.lastFetch = {}; // providerId → ms
    this.lastRun = null;
    this.loading = false;
    this.holdings = [];
    this.sockets = {}; // providerId → { handle, symbolsKey }
    this.timer = null;
    this.#emitSoon = this.#throttle(() => this.dispatchEvent(new Event('change')), 800);
  }

  #emitSoon;

  // ---------- configuración ----------

  providerStatus(id) {
    const p = getProvider(id);
    const cfg = this.getSettings().providers?.[id] || {};
    if (!p) return { ok: false, reason: 'Proveedor desconocido' };
    if (!cfg.enabled) return { ok: false, reason: `${p.name} está desactivado en Ajustes` };
    if (p.requiresKey && !cfg.apiKey) return { ok: false, reason: `Falta la clave API de ${p.name} en Ajustes` };
    return { ok: true, provider: p, apiKey: cfg.apiKey || '' };
  }

  setHoldings(assets) {
    this.holdings = assets.filter((a) => a.valuation === 'market' && a.provider && a.symbol);
    this.#syncRealtime();
    // Un activo nuevo (o con símbolo cambiado) se consulta en el momento.
    const isNew = this.holdings.some((h) => this.providerStatus(h.provider).ok && !this.attempted.has(keyOf(h.provider, h.symbol)));
    if (isNew && this.timer) queueMicrotask(() => this.refresh());
  }

  start() {
    this.stop();
    this.refresh();
    const sec = Math.max(15, Number(this.getSettings().refreshIntervalSec) || 60);
    this.timer = setInterval(() => this.refresh(), sec * 1000);
    if (!this._vis) {
      this._vis = () => document.visibilityState === 'visible' && this.refresh();
      document.addEventListener('visibilitychange', this._vis);
    }
    this.#syncRealtime(true);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /** Reinicia tras un cambio de ajustes (claves, proveedores, intervalo). */
  restart() {
    this.lastFetch = {};
    this.errors = {};
    this.attempted.clear();
    this.providerErrors = {};
    for (const s of Object.values(this.sockets)) s.handle.close();
    this.sockets = {};
    this.start();
    this.dispatchEvent(new Event('change'));
  }

  // ---------- consultas HTTP ----------

  async refresh({ force = false } = {}) {
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    this.dispatchEvent(new Event('change'));
    const settings = this.getSettings();
    const base = settings.baseCurrency;
    const now = Date.now();

    const groups = new Map();
    for (const h of this.holdings) {
      const st = this.providerStatus(h.provider);
      if (!st.ok) continue;
      if (!groups.has(h.provider)) groups.set(h.provider, new Set());
      groups.get(h.provider).add(h.symbol.trim());
    }

    const tasks = [...groups].map(async ([pid, set]) => {
      const p = getProvider(pid);
      const symbols = [...set];
      const missing = symbols.some((s) => !this.attempted.has(keyOf(pid, s)));
      const due = now - (this.lastFetch[pid] || 0) >= p.minIntervalSec * 1000;
      // Ni siquiera «Actualizar» salta el intervalo mínimo del proveedor (límites de su API).
      if (!due && !missing) return;
      this.lastFetch[pid] = now;
      symbols.forEach((s) => this.attempted.add(keyOf(pid, s)));
      try {
        const res = await p.fetchQuotes(symbols, { apiKey: this.providerStatus(pid).apiKey, baseCurrency: base });
        delete this.providerErrors[pid];
        for (const s of symbols) {
          const k = keyOf(pid, s);
          const r = res[s];
          if (r && Number.isFinite(r.price) && r.price > 0) {
            const prev = this.quotes[k];
            // No pisar un precio en tiempo real más reciente
            if (prev?.live && Date.now() - prev.fetchedAt < LIVE_WINDOW_MS && prev.time >= r.time) continue;
            this.quotes[k] = { price: r.price, currency: r.currency || null, time: r.time || Date.now(), fetchedAt: Date.now(), source: pid, live: false };
            delete this.errors[k];
          } else {
            this.errors[k] = r?.error || `Sin cotización en ${p.name}`;
          }
        }
      } catch (e) {
        this.providerErrors[pid] = `No se pudo consultar ${p.name}: ${e.message}`;
      }
    });

    const fxTask = (async () => {
      const fresh = this.fx && this.fx.base === base && now - this.fx.fetchedAt < 6 * 3600 * 1000;
      if (fresh && !force) return;
      try {
        this.fx = await fetchFxRates(base);
        this.fxError = null;
      } catch (e) {
        this.fxError = `Tipos de cambio no disponibles: ${e.message}`;
      }
    })();

    await Promise.allSettled([...tasks, fxTask]);
    this.lastRun = Date.now();
    this.loading = false;
    this.#writeCache();
    this.dispatchEvent(new Event('change'));
    if (this.again) { this.again = false; this.refresh(); }
  }

  // ---------- estado por activo ----------

  /**
   * Estado de la cotización de un activo:
   *  live        recibido por WebSocket hace < 2 min
   *  delayed     consulta periódica, dentro del umbral de frescura
   *  stale       último precio real conocido, más antiguo que el umbral
   *  loading     aún no se ha consultado
   *  unavailable no hay precio (proveedor desactivado, sin clave, símbolo desconocido…)
   */
  quoteFor(asset) {
    const st = this.providerStatus(asset.provider);
    if (!st.ok) return { state: 'unavailable', reason: st.reason };
    const k = keyOf(asset.provider, asset.symbol);
    const q = this.quotes[k];
    const err = this.errors[k] || this.providerErrors[asset.provider];
    if (!q) {
      if (err) return { state: 'unavailable', reason: err };
      if (!this.attempted.has(k) || this.loading) return { state: 'loading', reason: 'Consultando precio…' };
      return { state: 'unavailable', reason: 'Sin cotización disponible' };
    }
    const p = st.provider;
    const currency = p.returnsCurrency ? q.currency : asset.quoteCurrency || 'USD';
    const now = Date.now();
    const socketOpen = this.sockets[asset.provider]?.handle.isOpen();
    const staleMs = (Number(this.getSettings().staleAfterMinutes) || 30) * 60000;
    let state = 'delayed';
    if (q.live && socketOpen && now - q.fetchedAt < LIVE_WINDOW_MS) state = 'live';
    else if (now - q.time > staleMs) state = 'stale';
    return { state, price: q.price, currency, time: q.time, fetchedAt: q.fetchedAt, source: p.name, warning: err || null };
  }

  summary() {
    return {
      loading: this.loading,
      lastRun: this.lastRun,
      fx: this.fx,
      fxError: this.fxError,
      providerErrors: { ...this.providerErrors },
      realtime: Object.entries(this.sockets).filter(([, s]) => s.handle.isOpen()).map(([id]) => getProvider(id)?.name),
    };
  }

  /** Prueba una clave sin guardarla. */
  async test(providerId, apiKey) {
    const p = getProvider(providerId);
    if (p.requiresKey && !apiKey) throw new Error(`${p.name} necesita una clave API; pégala en el campo de arriba`);
    const res = await p.fetchQuotes([p.testSymbol], { apiKey, baseCurrency: this.getSettings().baseCurrency });
    const r = res[p.testSymbol];
    if (!r || r.error) throw new Error(r?.error || 'Respuesta vacía');
    return r;
  }

  // ---------- tiempo real ----------

  #syncRealtime(forceReopen = false) {
    const wanted = new Map();
    for (const h of this.holdings) {
      const p = getProvider(h.provider);
      if (!p?.realtime || !this.providerStatus(h.provider).ok) continue;
      if (!wanted.has(p.id)) wanted.set(p.id, new Set());
      wanted.get(p.id).add(h.symbol.trim());
    }
    for (const [pid, s] of Object.entries(this.sockets)) {
      if (!wanted.has(pid)) { s.handle.close(); delete this.sockets[pid]; }
    }
    for (const [pid, set] of wanted) {
      const symbols = [...set].sort();
      const symbolsKey = symbols.join(',');
      const cur = this.sockets[pid];
      if (cur && cur.symbolsKey === symbolsKey && !forceReopen && cur.handle.isOpen()) continue;
      cur?.handle.close();
      const p = getProvider(pid);
      const handle = p.subscribe(symbols, { apiKey: this.providerStatus(pid).apiKey }, (symbol, price, time) => {
        const k = keyOf(pid, symbol);
        const prev = this.quotes[k];
        this.quotes[k] = { price, currency: prev?.currency || null, time: time || Date.now(), fetchedAt: Date.now(), source: pid, live: true };
        delete this.errors[k];
        this.#emitSoon();
      }, () => this.#emitSoon());
      this.sockets[pid] = { handle, symbolsKey };
    }
  }

  // ---------- caché ----------

  #readCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch { return {}; }
  }

  #writeCache() {
    try {
      const quotes = Object.fromEntries(Object.entries(this.quotes).map(([k, q]) => [k, { ...q, live: false }]));
      localStorage.setItem(CACHE_KEY, JSON.stringify({ quotes, fx: this.fx }));
    } catch { /* almacenamiento lleno o bloqueado */ }
  }

  #throttle(fn, ms) {
    let t = null;
    return () => { if (!t) t = setTimeout(() => { t = null; fn(); }, ms); };
  }
}
