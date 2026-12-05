// CoinGecko · criptomonedas. Funciona sin clave (límite público bajo);
// con una clave "Demo" gratuita el límite sube. Solo consulta, nunca opera.
// Documentación: https://docs.coingecko.com/reference/simple-price

const BASE = 'https://api.coingecko.com/api/v3';

export const coingecko = {
  id: 'coingecko',
  name: 'CoinGecko',
  description: 'Precios de criptomonedas. Sin clave funciona con límite público; con clave Demo gratuita, más estable.',
  kinds: ['crypto'],
  requiresKey: false,
  realtime: false,
  minIntervalSec: 60,
  returnsCurrency: true,
  symbolLabel: 'ID de CoinGecko',
  symbolHint: 'Ej.: bitcoin, ethereum, solana. Usa «Buscar» si no lo sabes.',
  keyUrl: 'https://www.coingecko.com/en/api/pricing',
  testSymbol: 'bitcoin',

  async fetchQuotes(symbols, { apiKey, baseCurrency }) {
    const cur = baseCurrency.toLowerCase();
    const ids = [...new Set(symbols.map((s) => s.trim().toLowerCase()))];
    const params = new URLSearchParams({ ids: ids.join(','), vs_currencies: cur, include_last_updated_at: 'true' });
    if (apiKey) params.set('x_cg_demo_api_key', apiKey);
    const res = await fetch(`${BASE}/simple/price?${params}`);
    if (res.status === 429) throw new Error('límite de consultas alcanzado; se reintentará');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const out = {};
    for (const s of symbols) {
      const d = data[s.trim().toLowerCase()];
      out[s] = d && d[cur] != null
        ? { price: d[cur], currency: baseCurrency, time: d.last_updated_at ? d.last_updated_at * 1000 : Date.now() }
        : { error: `«${s}» no existe en CoinGecko` };
    }
    return out;
  },

  async search(query, { apiKey }) {
    const params = new URLSearchParams({ query });
    if (apiKey) params.set('x_cg_demo_api_key', apiKey);
    const res = await fetch(`${BASE}/search?${params}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return (data.coins || []).slice(0, 8).map((c) => ({ symbol: c.id, name: c.name, detail: c.symbol?.toUpperCase() }));
  },
};
