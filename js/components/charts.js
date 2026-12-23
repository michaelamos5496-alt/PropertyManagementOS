/**
 * Lightweight HTML charts in the Option D style:
 *   tickChart  — thin-bar series with hover tooltips (single series, no legend)
 *   dotMatrix  — composition: one dot per unit, filled = occupied
 *   ruler      — vertical gauge with a single marker
 *   ring       — a share of a whole (0–1) as a circular gauge
 *   stackBar   — parts of a whole side by side in one bar, with a legend
 *   trend      — a line with a soft area under it (activity over days)
 *   barList    — labelled horizontal bars, largest first
 *
 * Charts are plain HTML/CSS (no canvas, no dependencies). Each chart also
 * renders an accessible text alternative.
 */

import { html, delegate } from '../utils/dom.js';

/* ---------------------------------------------------------------------- */
/* Tick chart                                                              */
/* ---------------------------------------------------------------------- */

/**
 * points: [{ label, value, tooltip }]
 * options: { height, highlight: 'max' | 'last' | index, flagFormat, axis: [first, last] }
 */
export function tickChart(points, { height = 120, highlight = 'max', flagFormat = (v) => v, axisLabels, ariaLabel = 'Chart', dense } = {}) {
  const max = Math.max(...points.map((p) => p.value), 1);
  let hi = -1;
  if (highlight === 'max') hi = points.reduce((best, p, i) => (p.value > points[best].value ? i : best), 0);
  else if (highlight === 'last') hi = points.length - 1;
  else if (Number.isInteger(highlight)) hi = highlight;

  const gap = dense ? 4 : points.length > 20 ? 5 : points.length > 10 ? 10 : 18;
  const width = points.length > 10 ? 2 : 4;
  const axis = axisLabels || [points[0]?.label, points[points.length - 1]?.label];

  return html`
    <figure class="tick-chart" data-tick-chart style="--plot-h:${height}px;--tick-gap:${gap}px;--tick-w:${width}px">
      <div class="tick-chart__plot" role="list" aria-label="${ariaLabel}">
        ${points.map((p, i) => {
          const h = p.value > 0 ? Math.max(3, (p.value / max) * 100) : 0;
          const cls = i === hi ? 'tick-chart__col--strong' : p.value === 0 ? 'tick-chart__col--muted' : '';
          return html`
            <div class="tick-chart__col ${cls}" role="listitem" tabindex="0" style="--h:${h.toFixed(1)}%;--i:${i}" data-tip="${p.tooltip || `${p.label}: ${p.value}`}" aria-label="${p.tooltip || `${p.label}: ${p.value}`}">
              <span class="tick-chart__mark"></span>
              ${i === hi && p.value > 0 ? html`<span class="tick-chart__flag">${flagFormat(p.value)}</span>` : ''}
            </div>`;
        })}
      </div>
      <div class="tick-chart__baseline"></div>
      <figcaption class="tick-chart__axis"><span>${axis[0]}</span><span>${axis[1]}</span></figcaption>
    </figure>`;
}

/** Shared floating tooltip for any element with [data-tip] inside root. */
export function bindTooltips(root) {
  let tip = document.querySelector('.tooltip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'tooltip';
    tip.setAttribute('role', 'tooltip');
    document.body.append(tip);
  }

  const show = (target) => {
    tip.innerHTML = '';
    const lines = target.dataset.tip.split('\n');
    lines.forEach((line, i) => {
      const div = document.createElement('div');
      if (i === 0) {
        const strong = document.createElement('strong');
        strong.textContent = line;
        div.append(strong);
      } else {
        div.className = 'tooltip__muted';
        div.textContent = line;
      }
      tip.append(div);
    });
    const r = target.getBoundingClientRect();
    tip.style.left = `${r.left + r.width / 2}px`;
    tip.style.top = `${r.top + Math.min(r.height * 0.2, 24)}px`;
    tip.classList.add('is-visible');
  };
  const hide = () => tip.classList.remove('is-visible');

  const offs = [
    delegate(root, 'pointerover', '[data-tip]', (_e, t) => show(t)),
    delegate(root, 'pointerout', '[data-tip]', hide),
    delegate(root, 'focusin', '[data-tip]', (_e, t) => show(t)),
    delegate(root, 'focusout', '[data-tip]', hide),
  ];
  window.addEventListener('scroll', hide, { passive: true, capture: true });
  return () => {
    offs.forEach((off) => off());
    window.removeEventListener('scroll', hide, { capture: true });
    hide();
  };
}

/* ---------------------------------------------------------------------- */
/* Dot matrix                                                              */
/* ---------------------------------------------------------------------- */

/** groups: [{ label, total, filled }] — one dot per unit (or per few units, for very large groups). */
// A group is at most MAX_COLS dots wide (145px, which fits the narrowest
// card), so a big portfolio grows taller instead of running out of its
// card. Past MAX_DOTS, one dot stands for several units.
const MAX_COLS = 15;
const MAX_DOTS = 300;

export function dotMatrix(groups) {
  return html`
    <div class="dot-matrix">
      ${groups.map((g) => {
        const pct = g.total ? Math.round((g.filled / g.total) * 100) : 0;
        const per = Math.max(1, Math.ceil(g.total / MAX_DOTS));
        const dots = Math.ceil(g.total / per);
        const filled = Math.min(dots, Math.round(g.filled / per));
        const rows = Math.max(5, Math.ceil(dots / MAX_COLS));
        return html`
          <div class="dot-matrix__group" data-tip="${g.label}\n${g.filled} of ${g.total} occupied (${pct}%)${per > 1 ? `\nEach dot is ${per} units` : ''}" tabindex="0" aria-label="${g.label}: ${g.filled} of ${g.total} occupied">
            <span class="dot-matrix__pct">${pct}%</span>
            <div class="dot-matrix__grid" aria-hidden="true" style="--rows:${rows}">
              ${Array.from({ length: dots }, (_, i) => html`<span class="dot-matrix__dot ${i < filled ? '' : 'dot-matrix__dot--empty'}" style="--i:${Math.min(i, 60)}"></span>`)}
            </div>
            <span class="dot-matrix__label">${g.label} · ${g.total}</span>
          </div>`;
      })}
    </div>`;
}

/* ---------------------------------------------------------------------- */
/* Ruler gauge                                                             */
/* ---------------------------------------------------------------------- */

export function ruler(value, max, { ticks = 24, label = '' } = {}) {
  const pos = max ? Math.min(100, (value / max) * 100) : 0;
  return html`
    <div class="ruler" role="img" aria-label="${label}">
      ${Array.from({ length: ticks + 1 }, (_, i) => html`<span class="ruler__tick ${i % 6 === 0 ? 'ruler__tick--major' : ''}"></span>`)}
      <span class="ruler__marker" style="--pos:${pos.toFixed(1)}%"></span>
    </div>`;
}

/* ---------------------------------------------------------------------- */
/* Ring gauge                                                              */
/* ---------------------------------------------------------------------- */

const pct0 = (v) => `${Math.round(v * 100)}%`;

/** A share of a whole. value 0–1 (null shows an empty ring). tone: accent | success | warning | danger | info. */
export function ring(value, { size = 56, stroke = 7, tone = 'accent', label = '', center = true } = {}) {
  const v = value == null || Number.isNaN(value) ? 0 : Math.max(0, Math.min(1, value));
  const r = (size - stroke) / 2;
  const c = size / 2;
  return html`
    <span class="ring ring--${tone}" role="img" aria-label="${label || pct0(v)}" style="--size:${size}px;--p:${v.toFixed(4)}">
      <svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
        <circle class="ring__track" cx="${c}" cy="${c}" r="${r}" stroke-width="${stroke}"/>
        <circle class="ring__value" cx="${c}" cy="${c}" r="${r}" stroke-width="${stroke}" pathLength="100" transform="rotate(-90 ${c} ${c})"/>
      </svg>
      ${center ? html`<span class="ring__label num">${value == null ? '–' : pct0(v)}</span>` : ''}
    </span>`;
}

/* ---------------------------------------------------------------------- */
/* Stacked bar                                                             */
/* ---------------------------------------------------------------------- */

/** parts: [{ label, value, color, tip }] — one bar split by share, then a legend. */
export function stackBar(parts, { label = 'Breakdown', format = (v) => v, legend = true } = {}) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  return html`
    <div class="stack-bar">
      <div class="stack-bar__track" role="img" aria-label="${label}: ${parts.map((p) => `${p.label} ${format(p.value)}`).join(', ')}">
        ${total ? parts.filter((p) => p.value > 0).map((p, i) => html`<span class="stack-bar__part" tabindex="0" style="--w:${((p.value / total) * 100).toFixed(2)}%;--c:${p.color};--i:${i}" data-tip="${p.tip || `${p.label}\n${format(p.value)} · ${pct0(p.value / total)}`}"></span>`) : ''}
      </div>
      ${legend ? html`<div class="legend stack-bar__legend">${parts.map((p) => html`<span class="legend__item"><span class="legend__swatch" style="--swatch:${p.color}"></span>${p.label} <strong class="num">${format(p.value)}</strong></span>`)}</div>` : ''}
    </div>`;
}

/* ---------------------------------------------------------------------- */
/* Trend line                                                              */
/* ---------------------------------------------------------------------- */

/** points: [{ label, value, tooltip }] in order. A line with a soft area under it. */
export function trend(points, { height = 110, ariaLabel = 'Trend', axisLabels } = {}) {
  const W = 300;
  const H = 100;
  const max = Math.max(...points.map((p) => p.value), 1);
  const step = points.length > 1 ? W / (points.length - 1) : W;
  const xy = points.map((p, i) => [i * step, H - 6 - (p.value / max) * (H - 14)]);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${line} L${W} ${H} L0 ${H} Z`;
  const axis = axisLabels || [points[0]?.label, points[points.length - 1]?.label];
  const last = xy[xy.length - 1] || [0, H];
  return html`
    <figure class="trend" style="--plot-h:${height}px">
      <div class="trend__plot">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
          <path class="trend__area" d="${area}"/>
          <path class="trend__line" d="${line}" pathLength="1" vector-effect="non-scaling-stroke"/>
        </svg>
        <span class="trend__dot" style="left:${((last[0] / W) * 100).toFixed(2)}%;top:${((last[1] / H) * 100).toFixed(2)}%"></span>
        <div class="trend__hits" role="list" aria-label="${ariaLabel}">
          ${points.map((p) => html`<span class="trend__hit" role="listitem" tabindex="0" data-tip="${p.tooltip || `${p.label}: ${p.value}`}" aria-label="${p.tooltip || `${p.label}: ${p.value}`}"></span>`)}
        </div>
      </div>
      <figcaption class="tick-chart__axis"><span>${axis[0]}</span><span>${axis[1]}</span></figcaption>
    </figure>`;
}

/* ---------------------------------------------------------------------- */
/* Bar list                                                                */
/* ---------------------------------------------------------------------- */

/** items: [{ label, value, sub, tip }] — horizontal bars against the largest. */
export function barList(items, { format = (v) => v, max: forcedMax, limit = 6, tone = 'accent' } = {}) {
  const shown = items.slice().sort((a, b) => b.value - a.value).slice(0, limit);
  const max = forcedMax || Math.max(...shown.map((i) => i.value), 1);
  return html`
    <ul class="bar-list bar-list--${tone}">
      ${shown.map((it, i) => html`
        <li class="bar-list__row" data-tip="${it.tip || `${it.label}\n${format(it.value)}`}" tabindex="0">
          <span class="bar-list__label">${it.label}${it.sub ? html`<span class="meta"> · ${it.sub}</span>` : ''}</span>
          <span class="bar-list__value num">${format(it.value)}</span>
          <span class="bar-list__track"><span class="bar-list__fill" style="--w:${((it.value / max) * 100).toFixed(1)}%;--i:${i}"></span></span>
        </li>`)}
    </ul>`;
}
