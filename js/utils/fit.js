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
// Small print under a figure ("US$406,000 a month"): shrinks a little, never wraps differently.
const NOTES = '.stat-tile__note, .stat-tile__label, .briefing-kpi__note, .kpi-tile .stat-tile__note';
const NOTE_MIN_SCALE = 0.8;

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

// Cards change width after they are drawn (phone swipe rows, sidebars
// opening, rotation), so every card holding a figure is watched and re-fitted
// when its size changes.
let boxWatcher = null;
const watched = new WeakSet();
function watchBox(box) {
  if (!boxWatcher || watched.has(box)) return;
  watched.add(box);
  boxWatcher.observe(box);
}

export function fitFigures(root = document) {
  // Measure everything first, then write only what actually changes, so this
  // never disturbs layout (or a swipe in progress) when nothing needs fitting.
  const plan = [];
  for (const el of root.querySelectorAll(FIGURES)) {
    if (el.dataset.counting) continue; // counting up (countUp.js): fitted at its final value already
    if (!el.getClientRects().length) continue;
    const box = el.parentElement?.closest(BOXES);
    if (!box) continue;
    watchBox(box);
    const text = textExtent(el);
    if (!text) continue;
    const current = parseFloat(getComputedStyle(el).fontSize);
    // The designed size: remembered the first time we shrink an element.
    const base = parseFloat(el.dataset.fitBase) || current;
    const wrapped = el.style.whiteSpace === 'normal';
    const edges = contentEdges(box);
    const avail = edges.right - Math.max(text.left, edges.left);
    if (avail <= 0) continue;
    // Width the text would need at the designed size, on one line.
    const needAtBase = wrapped ? Infinity : (text.right - text.left) * (base / current);
    let size = base;
    let wrap = false;
    if (needAtBase > avail + 0.5) {
      const scale = (avail / needAtBase) * 0.97;
      if (wrapped || (scale < 0.72 && /\s/.test(el.textContent.trim()))) { size = Math.round(base * 0.78); wrap = true; }
      else size = Math.max(base * MIN_SCALE, Math.floor(base * scale * 10) / 10);
    }
    if (Math.abs(size - current) > 0.4 || wrap !== wrapped) plan.push([el, base, size, wrap]);
  }
  for (const el of root.querySelectorAll(NOTES)) {
    if (!el.getClientRects().length) continue;
    const box = el.parentElement?.closest(BOXES);
    if (box) watchBox(box);
    const text = box && textExtent(el);
    if (!text) continue;
    const current = parseFloat(getComputedStyle(el).fontSize);
    const base = parseFloat(el.dataset.fitBase) || current;
    const edges = contentEdges(box);
    const avail = edges.right - Math.max(text.left, edges.left);
    const needAtBase = (text.right - text.left) * (base / current);
    const size = needAtBase > avail + 0.5 && avail > 0 ? Math.max(base * NOTE_MIN_SCALE, Math.floor(base * (avail / needAtBase) * 0.97 * 10) / 10) : base;
    if (Math.abs(size - current) > 0.4) plan.push([el, base, size, false]);
  }
  for (const [el, base, size, wrap] of plan) {
    if (size === base && !wrap) {
      el.style.fontSize = '';
      el.style.whiteSpace = '';
      delete el.dataset.fitBase;
    } else {
      el.dataset.fitBase = String(base);
      el.style.fontSize = `${size}px`;
      el.style.whiteSpace = wrap ? 'normal' : '';
    }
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
  if (typeof ResizeObserver !== 'undefined') boxWatcher = new ResizeObserver(schedule);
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
