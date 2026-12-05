// Gráfica de área en SVG, sin dependencias, con tooltip al pasar el puntero.

import { parseDate } from '../dates.js';
import { money, compact, shortDate, monthShort } from './format.js';

// Curva monótona (Fritsch–Carlson): suave sin "inventar" picos entre puntos.
function monotonePath(pts) {
  const n = pts.length;
  if (n < 2) return '';
  const dx = [], dy = [], m = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1].x - pts[i].x;
    dy[i] = pts[i + 1].y - pts[i].y;
    m[i] = dx[i] ? dy[i] / dx[i] : 0;
  }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  t[n - 1] = m[n - 2];
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
    if (h > 9) { const s = 3 / Math.sqrt(h); t[i] = s * a * m[i]; t[i + 1] = s * b * m[i]; }
  }
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < n - 1; i++) {
    const c = dx[i] / 3;
    d += ` C${pts[i].x + c},${pts[i].y + c * t[i]} ${pts[i + 1].x - c},${pts[i + 1].y - c * t[i + 1]} ${pts[i + 1].x},${pts[i + 1].y}`;
  }
  return d;
}

export function mountAreaChart(el, series) {
  const data = series.map((p) => ({ ...p, d: parseDate(p.date) })).filter((p) => p.d);
  let ro;

  const draw = () => {
    const W = Math.max(280, el.clientWidth);
    const H = el.clientWidth < 520 ? 200 : 260;
    const pad = { t: 16, r: 8, b: 30, l: 8 };
    const xs = data.map((p) => +p.d);
    const ys = data.map((p) => p.net);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    const span = y1 - y0 || Math.abs(y1) * 0.1 || 1;
    y0 -= span * 0.35; y1 += span * 0.15;
    const sx = (x) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r);
    const sy = (y) => pad.t + (1 - (y - y0) / (y1 - y0)) * (H - pad.t - pad.b);
    const pts = data.map((p) => ({ x: +sx(+p.d).toFixed(2), y: +sy(p.net).toFixed(2) }));
    const line = monotonePath(pts);
    const floor = H - pad.b;
    const area = `${line} L${pts.at(-1).x},${floor} L${pts[0].x},${floor} Z`;

    // Etiquetas de mes, espaciadas según el ancho disponible
    const labels = [];
    const first = new Date(data[0].d.getFullYear(), data[0].d.getMonth() + 1, 1);
    const months = [];
    for (let d = first; +d <= x1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(d);
    const maxLabels = Math.max(2, Math.floor(W / 90));
    const step = Math.max(1, Math.ceil(months.length / maxLabels));
    months.forEach((d, i) => { if (i % step === 0) labels.push(`<text x="${sx(+d)}" y="${H - 8}" text-anchor="middle">${monthShort(d)}</text>`); });

    const demoFrom = data.findIndex((p) => !p.demo);
    el.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Evolución del patrimonio neto">
        <defs><linearGradient id="g-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--brand)" stop-opacity=".16"/><stop offset="1" stop-color="var(--brand)" stop-opacity="0"/>
        </linearGradient></defs>
        <line x1="${pad.l}" x2="${W - pad.r}" y1="${floor}" y2="${floor}" class="axis"/>
        <path d="${area}" fill="url(#g-area)"/>
        <path d="${line}" fill="none" stroke="var(--brand)" stroke-width="2.25" stroke-linecap="round"/>
        ${demoFrom > 0 ? '' : ''}
        <g class="labels">${labels.join('')}</g>
        <line class="cursor" y1="${pad.t}" y2="${floor}" x1="-10" x2="-10"/>
        <circle class="dot" r="4.5" cx="-10" cy="-10"/>
      </svg>
      <div class="tip" hidden></div>`;

    const svgEl = el.querySelector('svg');
    const tip = el.querySelector('.tip');
    const cursor = el.querySelector('.cursor');
    const dot = el.querySelector('.dot');
    const move = (ev) => {
      const r = svgEl.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * W;
      let best = 0;
      pts.forEach((p, i) => { if (Math.abs(p.x - x) < Math.abs(pts[best].x - x)) best = i; });
      const p = pts[best], d = data[best];
      cursor.setAttribute('x1', p.x); cursor.setAttribute('x2', p.x);
      dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y);
      tip.hidden = false;
      tip.innerHTML = `<strong>${money(d.net)}</strong><span>${d.live ? 'Hoy (en vivo)' : shortDate(d.d)}${d.demo ? ' · demo' : ''}</span>`;
      const left = (p.x / W) * r.width;
      tip.style.left = `${Math.min(Math.max(left, 70), r.width - 70)}px`;
      tip.style.top = `${(p.y / H) * r.height - 12}px`;
    };
    svgEl.addEventListener('pointermove', move);
    svgEl.addEventListener('pointerdown', move);
    svgEl.addEventListener('pointerleave', () => { tip.hidden = true; cursor.setAttribute('x1', -10); cursor.setAttribute('x2', -10); dot.setAttribute('cx', -10); });
  };

  draw();
  let lastW = el.clientWidth;
  ro = new ResizeObserver(() => { if (Math.abs(el.clientWidth - lastW) > 4) { lastW = el.clientWidth; draw(); } });
  ro.observe(el);
  return () => ro.disconnect();
}

export { compact };

const shortMoney = (v) => {
  const a = Math.abs(v);
  return a >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : a >= 1000 ? `${+(v / 1000).toFixed(a >= 1e4 ? 0 : 1)}k` : `${Math.round(v)}`;
};
function niceTicks(lo, hi, n = 3) {
  const raw = (hi - lo) / n || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw) || raw;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}
function observe(el, draw) {
  draw();
  let lastW = el.clientWidth;
  const ro = new ResizeObserver(() => { if (Math.abs(el.clientWidth - lastW) > 4) { lastW = el.clientWidth; draw(); } });
  ro.observe(el);
  return () => ro.disconnect();
}

/** Varias líneas en el tiempo. series: [{ date, ... }]; lines: [{ key: (p) => número, color, label, width }] */
export function mountLineChart(el, series, lines) {
  const data = series.map((p) => ({ ...p, d: parseDate(p.date) })).filter((p) => p.d);
  return observe(el, () => {
    const W = Math.max(280, el.clientWidth);
    const H = el.clientWidth < 520 ? 190 : 240;
    const pad = { t: 12, r: 8, b: 28, l: 40 };
    const xs = data.map((p) => +p.d);
    const all = data.flatMap((p) => lines.map((l) => l.key(p))).filter(Number.isFinite);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...all), y1 = Math.max(...all);
    const span = y1 - y0 || Math.abs(y1) * 0.1 || 1;
    y0 -= span * 0.12; y1 += span * 0.12;
    const ticks = niceTicks(y0, y1, 3).filter((v) => v >= y0 && v <= y1);
    const sx = (x) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r);
    const sy = (y) => pad.t + (1 - (y - y0) / (y1 - y0)) * (H - pad.t - pad.b);
    const paths = lines.map((l) => {
      const pts = data.filter((p) => Number.isFinite(l.key(p))).map((p) => ({ x: +sx(+p.d).toFixed(2), y: +sy(l.key(p)).toFixed(2) }));
      return pts.length > 1 ? `<path d="${monotonePath(pts)}" fill="none" stroke="${l.color}" stroke-width="${l.width || 2.25}" stroke-linecap="round"/>` : '';
    });
    const months = [];
    for (let d = new Date(data[0].d.getFullYear(), data[0].d.getMonth() + 1, 1); +d <= x1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(d);
    const step = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor((W - pad.l) / 70))));
    const labels = months.filter((_, i) => i % step === 0).map((d) => `<text x="${sx(+d)}" y="${H - 8}" text-anchor="middle">${monthShort(d)}</text>`);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${lines.map((l) => l.label).join(' y ')} en el tiempo">
      ${ticks.map((v) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${sy(v)}" y2="${sy(v)}"/><text class="ylab" x="${pad.l - 8}" y="${sy(v) + 4}" text-anchor="end">${shortMoney(v)}</text>`).join('')}
      ${paths.join('')}
      <g class="labels">${labels.join('')}</g>
      <line class="cursor" y1="${pad.t}" y2="${H - pad.b}" x1="-10" x2="-10"/>
    </svg><div class="tip" hidden></div>`;
    const svgEl = el.querySelector('svg'); const tip = el.querySelector('.tip'); const cursor = el.querySelector('.cursor');
    const move = (ev) => {
      const r = svgEl.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * W;
      let best = 0;
      data.forEach((p, i) => { if (Math.abs(sx(+p.d) - x) < Math.abs(sx(+data[best].d) - x)) best = i; });
      const p = data[best]; const px = sx(+p.d);
      cursor.setAttribute('x1', px); cursor.setAttribute('x2', px);
      tip.hidden = false;
      tip.innerHTML = `${lines.map((l) => `<span><i style="background:${l.color}"></i>${l.label}: <strong>${money(l.key(p))}</strong></span>`).join('')}<span>${p.live ? 'Hoy' : shortDate(p.d)}${p.demo ? ' · ejemplo' : ''}</span>`;
      tip.style.left = `${Math.min(Math.max((px / W) * r.width, 90), r.width - 90)}px`;
      tip.style.top = `${pad.t}px`;
    };
    svgEl.addEventListener('pointermove', move);
    svgEl.addEventListener('pointerdown', move);
    svgEl.addEventListener('pointerleave', () => { tip.hidden = true; cursor.setAttribute('x1', -10); cursor.setAttribute('x2', -10); });
  });
}

/** Barras agrupadas por mes. series: [{ month: 'YYYY-MM', income, expense }] */
export function mountBarChart(el, series, { selected } = {}) {
  return observe(el, () => {
    const W = Math.max(280, el.clientWidth);
    const H = el.clientWidth < 520 ? 170 : 210;
    const pad = { t: 10, r: 4, b: 26, l: 4 };
    const max = Math.max(1, ...series.flatMap((s) => [s.income, s.expense]));
    const slot = (W - pad.l - pad.r) / series.length;
    const bw = Math.min(26, slot * 0.3);
    const h = (v) => (v / max) * (H - pad.t - pad.b);
    const floor = H - pad.b;
    const bars = series.map((s, i) => {
      const cx = pad.l + slot * i + slot / 2;
      const d = new Date(`${s.month}-15T12:00:00`);
      const dim = selected && s.month !== selected ? ' dim' : '';
      return `<g class="bar-group${dim}" data-i="${i}">
        <rect x="${cx - slot / 2}" y="0" width="${slot}" height="${H}" fill="transparent"/>
        <rect class="bar-in" x="${cx - bw - 2}" y="${floor - h(s.income)}" width="${bw}" height="${Math.max(0, h(s.income))}" rx="${Math.min(6, bw / 3)}"/>
        <rect class="bar-out" x="${cx + 2}" y="${floor - h(s.expense)}" width="${bw}" height="${Math.max(0, h(s.expense))}" rx="${Math.min(6, bw / 3)}"/>
        <text x="${cx}" y="${H - 7}" text-anchor="middle">${monthShort(d)}</text>
      </g>`;
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Ingresos y gastos por mes">
      <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${floor}" y2="${floor}"/>${bars.join('')}</svg><div class="tip" hidden></div>`;
    const tip = el.querySelector('.tip'); const svgEl = el.querySelector('svg');
    el.querySelectorAll('.bar-group').forEach((g) => {
      const show = () => {
        const s = series[+g.dataset.i];
        const r = svgEl.getBoundingClientRect();
        tip.hidden = false;
        tip.innerHTML = `<span><i class="in"></i>Ingresos: <strong>${money(s.income)}</strong></span><span><i class="out"></i>Gastos: <strong>${money(s.expense)}</strong></span><span>Balance: <strong>${money(s.income - s.expense)}</strong></span>`;
        const cx = ((pad.l + slot * +g.dataset.i + slot / 2) / W) * r.width;
        tip.style.left = `${Math.min(Math.max(cx, 90), r.width - 90)}px`;
        tip.style.top = '0px';
      };
      g.addEventListener('pointerenter', show);
      g.addEventListener('pointerdown', show);
    });
    svgEl.addEventListener('pointerleave', () => { tip.hidden = true; });
  });
}

