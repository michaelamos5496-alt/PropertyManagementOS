/**
 * Fit big figures to their box.
 *
 * Headline numbers (US$406,000, 81.6%…) never wrap, so on a narrow phone, a
 * phone with Safari's text zoom turned up, or a tile squeezed into a
 * two-column grid they could run past the edge of their card. After every
 * render, resize, rotation or font load this measures each figure's text and,
 * if it doesn't fit the content box of its card or tile, shrinks it just
 * enough (never below 55% of its designed size). Plain DOM measurement, so it
 * behaves the same in old and new browsers.
 */

const FIGURES = '.figure, .stat-tile__value, .briefing-kpi__value, .card__figure';
const BOXES = '.stat-tile, .kpi-tile, .briefing-kpi, .aging-group, .property-card, .modal, .dialog, .card, td, th';
const MIN_SCALE = 0.55;

function contentEdges(box) {
  const r = box.getBoundingClientRect();
  const s = getComputedStyle(box);
  return {
    left: r.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth),
    right: r.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth),
  };
}

function textExtent(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const rects = [...range.getClientRects()].filter((r) => r.width);
  if (!rects.length) return null;
  return { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)) };
}

export function fitFigures(root = document) {
  const els = [...root.querySelectorAll(FIGURES)];
  // Write: back to the designed size. Read: measure everything. Write: shrink.
  for (const el of els) if (el.dataset.fitted) { el.style.fontSize = ''; el.style.whiteSpace = ''; delete el.dataset.fitted; }
  const plan = [];
  for (const el of els) {
    if (!el.getClientRects().length) continue;
    const box = el.parentElement?.closest(BOXES);
    if (!box) continue;
    const text = textExtent(el);
    if (!text) continue;
    const edges = contentEdges(box);
    const avail = edges.right - Math.max(text.left, edges.left);
    const need = text.right - text.left;
    if (need > avail + 0.5 && avail > 0) {
      const size = parseFloat(getComputedStyle(el).fontSize);
      const scale = (avail / need) * 0.97;
      // Words (a property name in a figure slot) wrap rather than shrink to nothing.
      if (scale < 0.72 && /\s/.test(el.textContent.trim())) plan.push([el, Math.round(size * 0.78), true]);
      else plan.push([el, Math.max(size * MIN_SCALE, Math.floor(size * scale * 10) / 10)]);
    }
  }
  for (const [el, px, wrap] of plan) {
    el.style.fontSize = `${px}px`;
    if (wrap) el.style.whiteSpace = 'normal';
    el.dataset.fitted = '1';
  }
}

/**
 * Label table cells with their column heading so phones can show each row as
 * a stacked block ("Amount  US$4,000") instead of a wide table that scrolls
 * sideways (see .table--stack in components.css). Statements and receipts
 * (.doc) keep their table layout.
 */
export function labelTables(root = document) {
  for (const table of root.querySelectorAll('.table-wrap > table:not(.table--stack)')) {
    if (table.closest('.doc, .print-root')) continue;
    const heads = [];
    for (const th of table.querySelectorAll('thead tr:last-child th')) {
      const label = (th.getAttribute('aria-label') || th.textContent || '').trim();
      for (let i = 0; i < (th.colSpan || 1); i += 1) heads.push(label);
    }
    if (!heads.length) continue;
    table.classList.add('table--stack');
    table.parentElement.classList.add('table-wrap--stack');
  }
  for (const table of root.querySelectorAll('table.table--stack')) {
    const heads = [];
    for (const th of table.querySelectorAll('thead tr:last-child th')) {
      const label = (th.getAttribute('aria-label') || th.textContent || '').trim();
      for (let i = 0; i < (th.colSpan || 1); i += 1) heads.push(label);
    }
    for (const tr of table.querySelectorAll('tbody tr, tfoot tr')) {
      let col = 0;
      for (const td of tr.children) {
        if (!td.hasAttribute('data-label')) td.setAttribute('data-label', td.colSpan > 1 ? '' : (heads[col] || ''));
        col += td.colSpan || 1;
      }
    }
  }
}

let queued = false;
function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; labelTables(); fitFigures(); });
}

/** Keep figures fitted for the life of the app. */
export function installFigureFit() {
  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('orientationchange', schedule);
  document.fonts?.ready?.then(schedule);
  document.fonts?.addEventListener?.('loadingdone', schedule);
  new MutationObserver((records) => {
    // Our own font-size writes are attribute changes, so they don't loop.
    if (records.some((r) => r.type === 'childList' || r.type === 'characterData')) schedule();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  schedule();
}
