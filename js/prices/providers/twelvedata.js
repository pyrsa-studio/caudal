// Twelve Data · acciones, ETF y fondos de muchos mercados (incl. Europa).
// Requiere clave gratuita (8 consultas/min en el plan gratuito; cada símbolo
// cuenta como una). Solo consulta, nunca opera.
// Documentación: https://twelvedata.com/docs#quote

const BASE = 'https://api.twelvedata.com';

export const twelvedata = {
  id: 'twelvedata',
  name: 'Twelve Data',
  description: 'Acciones, ETF y fondos de mercados internacionales. Precio con retraso en el plan gratuito.',
  kinds: ['stock', 'fund', 'crypto'],
  requiresKey: true,
  realtime: false,
  minIntervalSec: 300,
  returnsCurrency: true,
  symbolLabel: 'Símbolo',
  symbolHint: 'Ej.: AAPL, o con mercado: SAN:BME, VWCE:XETR. Usa «Buscar».',
  keyUrl: 'https://twelvedata.com/pricing',
  testSymbol: 'AAPL',

  async fetchQuotes(symbols, { apiKey }) {
    const list = [...new Set(symbols.map((s) => s.trim()))];
    const res = await fetch(`${BASE}/quote?symbol=${encodeURIComponent(list.join(','))}&apikey=${encodeURIComponent(apiKey)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.status === 'error' && data.code && list.length > 1) throw new Error(data.message || 'error del proveedor');
    const map = list.length === 1 ? { [list[0]]: data } : data;
    const out = {};
    for (const s of symbols) {
      const d = map[s.trim()];
      if (!d || d.status === 'error' || d.close == null) {
        out[s] = { error: d?.message || `Twelve Data no tiene cotización para «${s}»` };
        continue;
      }
      const ts = d.last_quote_at || d.timestamp;
      out[s] = { price: parseFloat(d.close), currency: d.currency, time: ts ? ts * 1000 : Date.now() };
    }
    return out;
  },

  async search(query) {
    const res = await fetch(`${BASE}/symbol_search?symbol=${encodeURIComponent(query)}&outputsize=8`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return (data.data || []).slice(0, 8).map((r) => ({
      symbol: `${r.symbol}:${r.exchange}`,
      name: r.instrument_name,
      detail: `${r.exchange} · ${r.currency}`,
      currency: r.currency,
    }));
  },
};
