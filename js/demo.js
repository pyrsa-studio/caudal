// Datos de demostración. Todos llevan demo: true para poder identificarlos y
// eliminarlos de una vez. Los activos de mercado de la demo NO llevan precio:
// se valoran con la cotización real del proveedor, o aparecen "sin cotización".

import { addDays, addMonths, isoDate } from './dates.js';

export function buildDemoData(today = new Date()) {
  const day = (n) => isoDate(addDays(today, n));
  const now = today.getTime();
  // Fecha del mes que está `back` meses atrás (sin pasar de hoy en el mes actual).
  const md = (back, d) => isoDate(new Date(today.getFullYear(), today.getMonth() - back, back ? Math.min(d, 28) : Math.min(d, today.getDate()), 12));
  // Momento del movimiento: anterior a cuando se fijó el saldo de la demo, para no alterarlo.
  const at = (iso) => Math.min(Date.parse(`${iso}T12:00:00`), now - 60000);
  let n = 0;
  const mv = (o) => ({ id: `demo-m${++n}`, demo: true, currency: 'EUR', at: at(o.date), ...o });
  // Ingresos y gastos de ejemplo: el mes actual reproduce el ejemplo de la imagen
  // (3.450 € de ingresos, 2.180 € de gastos, balance +1.270 €).
  const months = [
    { back: 0, income: [['Nómina', 3200, 'Nómina'], ['Venta de la bici', 250, 'Ventas']], spend: { Vivienda: 1050, 'Alimentación': 510, Transporte: 220, Ocio: 250, Suscripciones: 150 } },
    { back: 1, income: [['Nómina', 3200, 'Nómina']], spend: { Vivienda: 1050, 'Alimentación': 540, Transporte: 190, Ocio: 310, Suscripciones: 150, Compras: 260 } },
    { back: 2, income: [['Nómina', 3200, 'Nómina'], ['Intereses cuenta ahorro', 31, 'Intereses y dividendos']], spend: { Vivienda: 1050, 'Alimentación': 495, Transporte: 240, Ocio: 180, Suscripciones: 150 } },
    { back: 3, income: [['Nómina', 3200, 'Nómina']], spend: { Vivienda: 1050, 'Alimentación': 530, Transporte: 205, Viajes: 640, Suscripciones: 150 } },
    { back: 4, income: [['Nómina', 3200, 'Nómina'], ['Trabajo freelance', 600, 'Trabajo por cuenta propia']], spend: { Vivienda: 1050, 'Alimentación': 470, Transporte: 230, Ocio: 220, Suscripciones: 150 } },
    { back: 5, income: [['Nómina', 3150, 'Nómina']], spend: { Vivienda: 1050, 'Alimentación': 505, Transporte: 215, Ocio: 260, Suscripciones: 150, Salud: 90 } },
  ];
  const names = { Vivienda: 'Alquiler', 'Alimentación': 'Supermercado', Transporte: 'Abono y gasolina', Ocio: 'Cenas y planes', Suscripciones: 'Suscripciones del mes', Compras: 'Ropa', Viajes: 'Escapada a Lisboa', Salud: 'Farmacia' };
  const movements = [];
  for (const m of months) {
    for (const [merchant, amount, category] of m.income) movements.push(mv({ type: 'income', merchant, amount, category, date: md(m.back, 1), accountId: 'demo-a1' }));
    Object.entries(m.spend).forEach(([category, amount], i) => movements.push(mv({ type: 'expense', merchant: names[category] || category, amount, myShare: amount, shares: [], category, date: md(m.back, 2 + i), accountId: 'demo-a1' })));
  }
  // Ni el traspaso ni la compra de inversión cuentan como gasto.
  movements.push(mv({ type: 'transfer', merchant: 'Traspaso', fromAccountId: 'demo-a1', toAccountId: 'demo-a2', amount: 400, date: md(1, 26) }));
  movements.push(mv({ type: 'buy', merchant: 'Fondo indexado global', assetId: 'demo-a4', amount: 500, quantity: null, date: md(1, 3), accountId: 'demo-a1' }));
  movements.push(mv({ type: 'buy', merchant: 'Bitcoin', assetId: 'demo-a6', amount: 300, quantity: null, date: md(2, 14), accountId: 'demo-a1' }));

  const monthDay = (d) => isoDate(addMonths(new Date(today.getFullYear(), today.getMonth(), 1), today.getDate() > d ? 1 : 0, d));

  return {
    assets: [
      { id: 'demo-a1', demo: true, kind: 'bank', name: 'Cuenta corriente', notes: 'Banco principal', valuation: 'manual', value: 4820, currency: 'EUR', valueSetAt: now },
      { id: 'demo-a2', demo: true, kind: 'bank', name: 'Cuenta de ahorro', notes: 'Remunerada al 2 %', valuation: 'manual', value: 18500, currency: 'EUR', valueSetAt: now },
      { id: 'demo-a3', demo: true, kind: 'cash', name: 'Efectivo en casa', notes: '', valuation: 'manual', value: 350, currency: 'EUR', valueSetAt: now },
      { id: 'demo-a4', demo: true, kind: 'fund', name: 'Fondo indexado global', notes: 'Valor introducido a mano', valuation: 'manual', value: 31240, currency: 'EUR', costBasis: 29000, costCurrency: 'EUR', valueSetAt: now, positionSetAt: now },
      { id: 'demo-a5', demo: true, kind: 'stock', name: 'Apple', notes: 'Necesita Finnhub activado', valuation: 'market', provider: 'finnhub', symbol: 'AAPL', quantity: 12, quoteCurrency: 'USD' },
      { id: 'demo-a6', demo: true, kind: 'crypto', name: 'Bitcoin', notes: 'Valor de ejemplo introducido a mano', valuation: 'manual', value: 4940, currency: 'EUR', costBasis: 4000, costCurrency: 'EUR', valueSetAt: now, positionSetAt: now },
      { id: 'demo-a7', demo: true, kind: 'crypto', name: 'Ethereum', notes: 'Sin coste de compra: rentabilidad pendiente', valuation: 'market', provider: 'coingecko', symbol: 'ethereum', quantity: 1.4 },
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
    movements,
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
    const p = { date: isoDate(addDays(today, -7 * i)), assets: net + debts, debts, net, demo: true };
    if (totals.invest?.cost > 0) {
      // Capital aportado que sube a saltos cada mes y un valor que oscila por encima.
      const { value, cost } = totals.invest;
      const c = Math.round(cost * (0.82 + 0.18 * Math.min(1, Math.floor((weeks - i) / 4.33) / 12)));
      const gain = (value / cost - 1) * (0.25 + 0.75 * t) + wobble * 2.2;
      p.invest = { value: Math.round(c * (1 + gain)), cost: c };
    }
    points.push(p);
  }
  return points;
}
