// Configuración por defecto. Lo que el usuario cambie en Ajustes se guarda en
// localStorage y se combina con estos valores al arrancar.

export const APP_NAME = 'Caudal';

export const DEFAULT_SETTINGS = {
  baseCurrency: 'EUR',
  // Cada cuánto se consultan precios por HTTP (segundos). Los proveedores con
  // WebSocket envían además operaciones en tiempo real entre consultas.
  refreshIntervalSec: 60,
  // A partir de cuántos minutos un precio se marca como "desactualizado".
  staleAfterMinutes: 30,
  providers: {
    coingecko: { enabled: true, apiKey: '' },
    finnhub: { enabled: false, apiKey: '' },
    twelvedata: { enabled: false, apiKey: '' },
  },
  // Pagos con Apple Pay (atajo de iPhone): cuenta a la que se cargan por defecto.
  payments: { accountId: '' },
};

export const BASE_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF'];
export const QUOTE_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK'];
