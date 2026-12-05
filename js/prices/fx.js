// Tipos de cambio de referencia del Banco Central Europeo vía Frankfurter.
// Sin clave. Se actualizan una vez por día laborable (~16:00 CET).
// Documentación: https://frankfurter.dev

export const FX_SOURCE = { name: 'Frankfurter (BCE)', url: 'https://frankfurter.dev' };

export async function fetchFxRates(base) {
  const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(base)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return { base: data.base, date: data.date, rates: { ...data.rates, [data.base]: 1 }, fetchedAt: Date.now() };
}
