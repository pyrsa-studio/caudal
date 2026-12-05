// Registro de proveedores de cotizaciones.
//
// Para añadir o cambiar un proveedor, crea un módulo con esta forma y añádelo aquí:
//
// {
//   id, name, description,
//   kinds: ['stock' | 'fund' | 'crypto'],   // tipos de activo que cubre
//   requiresKey: boolean,
//   realtime: boolean,                      // true si implementa subscribe()
//   minIntervalSec: number,                 // no consultar más a menudo que esto
//   returnsCurrency: boolean,               // si false, se usa la moneda del activo
//   symbolLabel, symbolHint, keyUrl, testSymbol,
//   fetchQuotes(symbols, { apiKey, baseCurrency })
//       → { [symbol]: { price, currency?, time (ms) } | { error } }
//   search?(query, { apiKey }) → [{ symbol, name, detail, currency? }]
//   subscribe?(symbols, { apiKey }, onTrade(symbol, price, timeMs), onStatus) → { close(), isOpen() }
// }
//
// fetchQuotes nunca debe devolver un precio estimado: si no hay dato, { error }.

import { coingecko } from './coingecko.js';
import { finnhub } from './finnhub.js';
import { twelvedata } from './twelvedata.js';

export const PROVIDERS = [coingecko, finnhub, twelvedata];

export const getProvider = (id) => PROVIDERS.find((p) => p.id === id);
export const providersFor = (kind) => PROVIDERS.filter((p) => p.kinds.includes(kind));
