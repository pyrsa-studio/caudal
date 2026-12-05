// Datos de demostración. Todos llevan demo: true para poder identificarlos y
// eliminarlos de una vez. Los activos de mercado de la demo NO llevan precio:
// se valoran con la cotización real del proveedor, o aparecen "sin cotización".

import { addDays, addMonths, isoDate } from './dates.js';

export function buildDemoData(today = new Date()) {
  const day = (n) => isoDate(addDays(today, n));
  const monthDay = (d) => isoDate(addMonths(new Date(today.getFullYear(), today.getMonth(), 1), today.getDate() > d ? 1 : 0, d));

  return {
    assets: [
      { id: 'demo-a1', demo: true, kind: 'bank', name: 'Cuenta corriente', notes: 'Banco principal', valuation: 'manual', value: 4820, currency: 'EUR' },
      { id: 'demo-a2', demo: true, kind: 'bank', name: 'Cuenta de ahorro', notes: 'Remunerada al 2 %', valuation: 'manual', value: 18500, currency: 'EUR' },
      { id: 'demo-a3', demo: true, kind: 'cash', name: 'Efectivo en casa', notes: '', valuation: 'manual', value: 350, currency: 'EUR' },
      { id: 'demo-a4', demo: true, kind: 'fund', name: 'Fondo indexado global', notes: 'Valor introducido a mano', valuation: 'manual', value: 31240, currency: 'EUR' },
      { id: 'demo-a5', demo: true, kind: 'stock', name: 'Apple', notes: 'Necesita Finnhub activado', valuation: 'market', provider: 'finnhub', symbol: 'AAPL', quantity: 12, quoteCurrency: 'USD' },
      { id: 'demo-a6', demo: true, kind: 'crypto', name: 'Bitcoin', notes: '', valuation: 'market', provider: 'coingecko', symbol: 'bitcoin', quantity: 0.085 },
      { id: 'demo-a7', demo: true, kind: 'crypto', name: 'Ethereum', notes: '', valuation: 'market', provider: 'coingecko', symbol: 'ethereum', quantity: 1.4 },
      { id: 'demo-a8', demo: true, kind: 'property', name: 'Vivienda habitual', notes: 'Tasación 2025', valuation: 'manual', value: 215000, currency: 'EUR' },
      { id: 'demo-a9', demo: true, kind: 'other', name: 'Coche', notes: 'Valor de mercado aproximado', valuation: 'manual', value: 11500, currency: 'EUR' },
    ],
    debts: [
      { id: 'demo-d1', demo: true, kind: 'mortgage', name: 'Hipoteca vivienda', balance: 132400, rate: 2.35, monthlyPayment: 712, currency: 'EUR', notes: 'Fija, hasta 2047' },
      { id: 'demo-d2', demo: true, kind: 'loan', name: 'Préstamo coche', balance: 6300, rate: 6.9, monthlyPayment: 245, currency: 'EUR', notes: '' },
      { id: 'demo-d3', demo: true, kind: 'card', name: 'Tarjeta de crédito', balance: 860, rate: 0, monthlyPayment: 0, currency: 'EUR', notes: 'Se liquida a fin de mes' },
    ],
    subscriptions: [
      { id: 'demo-s1', demo: true, name: 'Netflix', amount: 12.99, frequency: 'monthly', category: 'Entretenimiento', nextDate: monthDay(8), currency: 'EUR', active: true },
      { id: 'demo-s2', demo: true, name: 'Gimnasio', amount: 39.9, frequency: 'monthly', category: 'Salud', nextDate: monthDay(12), currency: 'EUR', active: true },
      { id: 'demo-s3', demo: true, name: 'Spotify', amount: 10.99, frequency: 'monthly', category: 'Entretenimiento', nextDate: monthDay(18), currency: 'EUR', active: true },
      { id: 'demo-s4', demo: true, name: 'Almacenamiento en la nube', amount: 2.99, frequency: 'monthly', category: 'Tecnología', nextDate: monthDay(22), currency: 'EUR', active: true },
      { id: 'demo-s5', demo: true, name: 'Seguro de hogar', amount: 264, frequency: 'yearly', category: 'Hogar', nextDate: day(47), currency: 'EUR', active: true },
      { id: 'demo-s6', demo: true, name: 'Prensa digital', amount: 29.99, frequency: 'quarterly', category: 'Información', nextDate: day(26), currency: 'EUR', active: true },
    ],
    history: [],
    // El histórico de demo se genera la primera vez que se conoce el valor
    // actual, para que la curva termine en el patrimonio real de la demo.
    demoHistoryPending: true,
  };
}

/** Curva semanal de un año que termina cerca del valor actual. Marcada como demo. */
export function buildDemoHistory(totals, today = new Date()) {
  const points = [];
  const weeks = 52;
  for (let i = weeks; i >= 1; i--) {
    const t = 1 - i / weeks; // 0 → 1
    const wobble = Math.sin(i * 0.9) * 0.008 + Math.sin(i * 0.37) * 0.012;
    const debts = totals.debts * (1.045 - 0.045 * t);
    const net = totals.net * (0.88 + 0.12 * t + wobble);
    points.push({ date: isoDate(addDays(today, -7 * i)), assets: net + debts, debts, net, demo: true });
  }
  return points;
}
