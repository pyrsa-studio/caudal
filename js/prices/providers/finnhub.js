// Finnhub · acciones y ETF (plan gratuito: mercado de EE. UU.) con tiempo real
// por WebSocket. Requiere clave gratuita. Solo consulta, nunca opera.
// Documentación: https://finnhub.io/docs/api/quote · https://finnhub.io/docs/api/websocket-trades

const BASE = 'https://finnhub.io/api/v1';

export const finnhub = {
  id: 'finnhub',
  name: 'Finnhub',
  description: 'Acciones y ETF. Tiempo real por WebSocket cuando el mercado está abierto (el plan gratuito cubre EE. UU.).',
  kinds: ['stock', 'fund', 'crypto'],
  requiresKey: true,
  realtime: true,
  minIntervalSec: 60,
  // /quote no indica la moneda: se usa la "moneda de cotización" del activo.
  returnsCurrency: false,
  symbolLabel: 'Símbolo (ticker)',
  symbolHint: 'Ej.: AAPL, MSFT, VOO. Cripto: BINANCE:BTCUSDT.',
  keyUrl: 'https://finnhub.io/register',
  testSymbol: 'AAPL',

  async fetchQuotes(symbols, { apiKey }) {
    const out = {};
    await Promise.all(symbols.map(async (s) => {
      const res = await fetch(`${BASE}/quote?symbol=${encodeURIComponent(s.trim().toUpperCase())}&token=${encodeURIComponent(apiKey)}`);
      if (res.status === 401 || res.status === 403) throw new Error('clave no válida o sin acceso a este mercado');
      if (res.status === 429) throw new Error('límite de consultas alcanzado; se reintentará');
      if (!res.ok) { out[s] = { error: `HTTP ${res.status}` }; return; }
      const d = await res.json();
      out[s] = d && d.c && d.t ? { price: d.c, time: d.t * 1000 } : { error: `Finnhub no tiene cotización para «${s}»` };
    }));
    return out;
  },

  async search(query, { apiKey }) {
    if (!apiKey) throw new Error('Añade la clave de Finnhub en Ajustes para buscar');
    const res = await fetch(`${BASE}/search?q=${encodeURIComponent(query)}&token=${encodeURIComponent(apiKey)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return (data.result || []).slice(0, 8).map((r) => ({ symbol: r.symbol, name: r.description, detail: r.type }));
  },

  /**
   * Suscripción en tiempo real. onTrade(symbol, price, timeMs) por cada operación.
   * Devuelve { close(), isOpen() }.
   */
  subscribe(symbols, { apiKey }, onTrade, onStatus) {
    const ws = new WebSocket(`wss://ws.finnhub.io?token=${encodeURIComponent(apiKey)}`);
    const wanted = symbols.map((s) => s.trim().toUpperCase());
    const original = new Map(symbols.map((s) => [s.trim().toUpperCase(), s]));
    ws.addEventListener('open', () => {
      wanted.forEach((s) => ws.send(JSON.stringify({ type: 'subscribe', symbol: s })));
      onStatus?.('open');
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'trade') for (const t of msg.data || []) onTrade(original.get(t.s) || t.s, t.p, t.t);
      } catch { /* mensajes de ping u otros */ }
    });
    ws.addEventListener('close', () => onStatus?.('closed'));
    ws.addEventListener('error', () => onStatus?.('error'));
    return {
      close: () => { try { ws.close(); } catch { /* ya cerrado */ } },
      isOpen: () => ws.readyState === WebSocket.OPEN,
    };
  },
};
