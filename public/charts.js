// Grafici SVG senza librerie. Ogni grafico si ridisegna sulla larghezza reale del contenitore.
import { ICONS } from './icons.js';

const NS = 'http://www.w3.org/2000/svg';
function build(el, attrs, kids) {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  // I testi passano sempre da createTextNode: i dati non diventano mai HTML.
  el.append(...kids.flat(Infinity).filter(x => x != null && x !== false));
  return el;
}
export const h = (tag, attrs, ...kids) => build(document.createElement(tag), attrs, kids);
export const s = (tag, attrs, ...kids) => build(document.createElementNS(NS, tag), attrs, kids);
export const icon = name => s('svg', { class: 'i', viewBox: '0 -960 960 960', 'aria-hidden': 'true' }, s('path', { d: ICONS[name] }));

const resizer = new ResizeObserver(entries => { for (const e of entries) e.target.redraw(e.contentRect.width); });
export function plot(height, label, draw) {
  const box = h('div', { class: 'plot' });
  let last = 0;
  box.redraw = w => {
    w = Math.round(w);
    if (!w || w === last) return;
    last = w;
    box.replaceChildren(s('svg', { height, viewBox: `0 0 ${w} ${height}`, role: 'group', 'aria-label': label }, draw(w, height)));
  };
  resizer.observe(box);
  return box;
}

function tip(x, y, title, sub) {
  const el = document.getElementById('tip');
  // Un <dialog> modale sta nel top layer: il tooltip deve starci dentro per essere visibile.
  (document.querySelector('dialog[open]') ?? document.body).append(el);
  el.replaceChildren(h('b', {}, title), h('span', {}, sub));
  el.hidden = false;
  const r = el.getBoundingClientRect();
  el.style.transform = `translate(${Math.max(6, Math.min(innerWidth - r.width - 6, x - r.width / 2))}px, ${y - r.height - 12 < 6 ? y + 18 : y - r.height - 12}px)`;
}
export const hideTip = () => { document.getElementById('tip').hidden = true; };
const hit = (attrs, title, sub) => s('rect', {
  class: 'hit', ...attrs, 'aria-label': `${sub}: ${title}`, role: 'img',
  onpointermove: e => tip(e.clientX, e.clientY, title, sub), onpointerleave: hideTip,
  onfocus: e => { const r = e.target.getBoundingClientRect(); tip(r.x + r.width / 2, r.y, title, sub); }, onblur: hideTip,
});

const nice = max => {
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map(m => m * p).find(v => v >= max);
};

/**
 * Barre nel tempo.
 * labels[i]: etichetta sotto l'asse ('' per saltarla); tips[i]: [titolo, sottotitolo].
 */
export function bars({ values, labels, tips, color, goal, goalLabel, height, axis = false, label, highlight }) {
  return plot(height, label, (w, hh) => {
    const top = goal && axis ? 16 : 8;
    const bottom = hh - 20;
    const right = w - (axis ? 48 : 2);
    const slot = right / values.length;
    const bw = Math.min(axis ? 24 : 16, Math.max(2, slot - 2));
    const x = i => slot * (i + 0.5);
    const max = nice(Math.max(...values, goal ?? 0, 1));
    const y = v => bottom - v / max * (bottom - top);
    const out = [];
    if (axis) {
      for (const v of [0, max / 2, max]) {
        out.push(s('line', { x1: 0, x2: right, y1: y(v), y2: y(v), stroke: 'var(--line)' }),
          s('text', { x: right + 8, y: y(v) + 4 }, v.toLocaleString('it-IT', { maximumFractionDigits: max < 10 ? 1 : 0 })));
      }
    }
    values.forEach((v, i) => {
      if (!v) {
        if (slot > 8) out.push(s('circle', { cx: x(i), cy: bottom - 3, r: 2.5, fill: 'var(--track)' }));
        return;
      }
      out.push(s('rect', { x: x(i) - bw / 2, width: bw, y: y(v), height: Math.max(1.5, bottom - y(v)), rx: Math.min(bw / 2, 8), fill: color }));
    });
    if (goal) {
      out.push(s('line', { x1: 0, x2: right, y1: y(goal), y2: y(goal), stroke: 'var(--ink-2)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4', opacity: 0.7 }));
      if (axis) out.push(s('text', { x: 2, y: y(goal) - 5 }, goalLabel));
    }
    labels.forEach((l, i) => { if (l) out.push(s('text', { x: x(i), y: hh - 3, 'text-anchor': 'middle', class: i === highlight ? 'on' : null }, l)); });
    values.forEach((v, i) => out.push(hit({ x: slot * i, width: slot, y: 0, height: hh, tabindex: axis ? 0 : null }, ...tips[i])));
    return out;
  });
}

/** Linea su date reali: points = [{ date, value }] in ordine di tempo. */
export function line({ points, color, label, format, dateLabel, height = 110 }) {
  return plot(height, label, (w, hh) => {
    const time = p => Date.parse(p.date);
    const t0 = time(points[0]);
    const span = time(points.at(-1)) - t0;
    const values = points.map(p => p.value);
    const pad = (Math.max(...values) - Math.min(...values)) * 0.15 || 1;
    const lo = Math.min(...values) - pad;
    const hi = Math.max(...values) + pad;
    const x = p => (span ? 6 + (time(p) - t0) / span * (w - 12) : w / 2);
    const y = p => 6 + (hi - p.value) / (hi - lo) * (hh - 34);
    const dots = points.length <= w / 14 ? points : [points.at(-1)];
    return [
      s('path', { d: `M${points.map(p => `${x(p)} ${y(p)}`).join('L')}`, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
      dots.map(p => s('circle', { cx: x(p), cy: y(p), r: 4, fill: color, stroke: 'var(--card)', 'stroke-width': 1.5 })),
      span ? [s('text', { x: 0, y: hh - 3 }, dateLabel(points[0].date)), s('text', { x: w, y: hh - 3, 'text-anchor': 'end' }, dateLabel(points.at(-1).date))]
        : s('text', { x: w / 2, y: hh - 3, 'text-anchor': 'middle' }, dateLabel(points[0].date)),
      points.map((p, i) => {
        const from = i ? (x(points[i - 1]) + x(p)) / 2 : 0;
        const to = i < points.length - 1 ? (x(p) + x(points[i + 1])) / 2 : w;
        return hit({ x: from, width: to - from, y: 0, height: hh }, format(p.value), dateLabel(p.date));
      }),
    ];
  });
}

const STAGES = [['AWAKE', 'Veglia', 'var(--awake)'], ['REM', 'REM', 'var(--rem)'], ['LIGHT', 'Leggero', 'var(--light)'], ['DEEP', 'Profondo', 'var(--deep)']];
let gradientId = 0;

/** Ipnogramma: quattro corsie, blocchi per fase e raccordi verticali sfumati. */
export function hypnogram(sleep, duration) {
  return plot(262, 'Fasi del sonno', w => {
    const t0 = Date.parse(`${sleep.start}Z`);
    const span = Date.parse(`${sleep.end}Z`) - t0;
    const x = iso => (Date.parse(`${iso}Z`) - t0) / span * w;
    const lane = k => 22 + k * 58;
    const segs = sleep.segments.map(g => ({ ...g, k: STAGES.findIndex(([t]) => t === g.type) })).filter(g => g.k >= 0);
    const defs = s('defs');
    const out = [defs];
    STAGES.forEach((_, k) => out.push(s('rect', { x: 0, y: lane(k), width: w, height: 20, rx: 7, fill: 'var(--track)', opacity: 0.6 })));
    segs.forEach((g, i) => {
      const prev = segs[i - 1];
      if (!prev || prev.k === g.k) return;
      const [a, b] = prev.k < g.k ? [prev.k, g.k] : [g.k, prev.k];
      const id = `g${gradientId++}`;
      defs.append(s('linearGradient', { id, x1: 0, x2: 0, y1: lane(a) + 10, y2: lane(b) + 10, gradientUnits: 'userSpaceOnUse' },
        s('stop', { offset: 0, 'stop-color': STAGES[a][2] }), s('stop', { offset: 1, 'stop-color': STAGES[b][2] })));
      out.push(s('rect', { x: x(g.start) - 0.75, y: lane(a) + 10, width: 1.5, height: lane(b) - lane(a), fill: `url(#${id})` }));
    });
    for (const g of segs) {
      const width = Math.max(2, x(g.end) - x(g.start));
      out.push(s('rect', { x: x(g.start), y: lane(g.k), width, height: 20, rx: Math.min(6, width / 2), fill: STAGES[g.k][2] }));
    }
    STAGES.forEach(([type, name], k) => out.push(s('text', { class: 'name', x: 0, y: lane(k) - 7 }, `${name} · ${duration(sleep.stages[type] ?? 0)}`)));
    for (const g of segs) {
      const min = (Date.parse(`${g.end}Z`) - Date.parse(`${g.start}Z`)) / 60_000;
      out.push(hit({ x: x(g.start), y: lane(g.k) - 4, width: Math.max(4, x(g.end) - x(g.start)), height: 28 }, `${STAGES[g.k][1]} · ${duration(min)}`, `${g.start.slice(11, 16)} – ${g.end.slice(11, 16)}`));
    }
    out.push(s('text', { x: 0, y: 252 }, sleep.start.slice(11, 16)), s('text', { x: w, y: 252, 'text-anchor': 'end' }, sleep.end.slice(11, 16)));
    return out;
  });
}

/** Anello con testo curvo; come nell'app, il riempimento parte dal basso in senso orario. */
export function ring(fraction, top, bottom) {
  const r = 84;
  const c = 2 * Math.PI * r;
  const f = Math.min(1, fraction || 0);
  return s('svg', { viewBox: '0 0 200 200', 'aria-hidden': 'true' },
    s('defs', {}, s('path', { id: 'arc-top', d: 'M50 100a50 50 0 0 1 100 0' }), s('path', { id: 'arc-bottom', d: 'M39 100a61 61 0 0 0 122 0' })),
    s('circle', { cx: 100, cy: 100, r, fill: 'none', stroke: 'var(--track)', 'stroke-width': 32 }),
    f > 0 && s('circle', { cx: 100, cy: 100, r, fill: 'none', stroke: 'var(--blue)', 'stroke-width': 32, 'stroke-linecap': f < 1 ? 'round' : 'butt', 'stroke-dasharray': `${c * f} ${c}`, transform: 'rotate(90 100 100)' }),
    s('text', { class: 'arc' }, s('textPath', { href: '#arc-top', startOffset: '50%', 'text-anchor': 'middle' }, top)),
    s('text', { class: 'arc on' }, s('textPath', { href: '#arc-bottom', startOffset: '50%', 'text-anchor': 'middle' }, bottom)));
}

/** Ciambella: parts = [{ share, color, title, sub }], con share da 0 a 1. Il testo al centro lo mette chi la usa. */
export function donut(parts, label) {
  const r = 84;
  const shown = parts.filter(p => p.share > 0);
  const gap = shown.length > 1 ? 3 / r : 0; // stacco fra gli spicchi
  const at = a => `${100 + r * Math.sin(a)} ${100 - r * Math.cos(a)}`;
  let turn = 0;
  return s('svg', { viewBox: '0 0 200 200', role: 'group', 'aria-label': label },
    !shown.length && s('circle', { cx: 100, cy: 100, r, fill: 'none', stroke: 'var(--track)', 'stroke-width': 26 }),
    shown.map(p => {
      const from = turn * 2 * Math.PI + gap / 2;
      turn += p.share;
      const to = Math.max(from + 0.01, turn * 2 * Math.PI - gap / 2);
      const half = (from + to) / 2; // due archi: uno solo non può chiudere il cerchio
      const big = half - from > Math.PI ? 1 : 0;
      const show = e => tip(e.clientX, e.clientY, p.title, p.sub);
      return s('path', { d: `M${at(from)}A${r} ${r} 0 ${big} 1 ${at(half)}A${r} ${r} 0 ${big} 1 ${at(to)}`, fill: 'none', stroke: p.color, 'stroke-width': 26,
        role: 'img', 'aria-label': `${p.sub}: ${p.title}`, onpointermove: show, onpointerleave: hideTip });
    }));
}
