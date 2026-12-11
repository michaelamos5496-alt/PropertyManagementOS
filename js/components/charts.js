/**
 * Lightweight HTML charts in the Option D style:
 *   tickChart  — thin-bar series with hover tooltips (single series, no legend)
 *   dotMatrix  — composition: one dot per unit, filled = occupied
 *   ruler      — vertical gauge with a single marker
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

/** groups: [{ label, total, filled }] — one dot per unit. */
export function dotMatrix(groups) {
  return html`
    <div class="dot-matrix">
      ${groups.map((g) => {
        const pct = g.total ? Math.round((g.filled / g.total) * 100) : 0;
        return html`
          <div class="dot-matrix__group" data-tip="${g.label}\n${g.filled} of ${g.total} occupied (${pct}%)" tabindex="0" aria-label="${g.label}: ${g.filled} of ${g.total} occupied">
            <span class="dot-matrix__pct">${pct}%</span>
            <div class="dot-matrix__grid" aria-hidden="true">
              ${Array.from({ length: g.total }, (_, i) => html`<span class="dot-matrix__dot ${i < g.filled ? '' : 'dot-matrix__dot--empty'}" style="--i:${Math.min(i, 60)}"></span>`)}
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
