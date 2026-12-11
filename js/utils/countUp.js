/**
 * Count figures up from zero when a page is arrived at: every number inside
 * `.figure` (and hero KPI values) runs from 0 to its value, keeping its
 * formatting (currency, thousands separators, decimals, %). The final text is
 * always exactly what the page rendered. Skipped for reduced motion, and held
 * until the splash screen has gone.
 */

import { fitFigures } from './fit.js';

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const SELECTOR = '.figure, .kpi__value';
const DURATION = 1100;

const ease = (t) => 1 - Math.pow(1 - t, 4);

function format(value, token) {
  const decimals = (token.split('.')[1] || '').length;
  const grouped = token.includes(',');
  const fixed = value.toFixed(decimals);
  if (!grouped) return fixed;
  const [int, dec] = fixed.split('.');
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec ? `.${dec}` : '');
}

function afterSplash() {
  const splash = document.getElementById('splash');
  if (!splash) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { observer.disconnect(); resolve(); };
    const observer = new MutationObserver(() => { if (!document.getElementById('splash') || splash.classList.contains('is-leaving')) done(); });
    observer.observe(document.body, { childList: true, subtree: false });
    observer.observe(splash, { attributes: true, attributeFilter: ['class'] });
  });
}

/** Animate the figures inside root. Returns a function that stops (and finishes) them. */
export function countUp(root) {
  if (!root || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return () => {};
  fitFigures(root); // size each figure for its final value first
  const items = [];
  root.querySelectorAll(SELECTOR).forEach((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\d/.test(n.nodeValue)) nodes.push(n);
    if (!nodes.length) return;
    const width = el.getBoundingClientRect().width;
    items.push({ el, width, nodes: nodes.map((node) => ({ node, text: node.nodeValue, tokens: node.nodeValue.match(NUMBER) || [] })) });
  });
  if (!items.length) return () => {};

  let frame = 0;
  let stopped = false;
  const paint = (t) => {
    for (const item of items) {
      for (const n of item.nodes) {
        let i = 0;
        n.node.nodeValue = n.text.replace(NUMBER, (token) => {
          const target = Number(n.tokens[i++].replace(/,/g, ''));
          return format(target * t, token);
        });
      }
    }
  };
  const finish = () => {
    cancelAnimationFrame(frame);
    for (const item of items) {
      item.nodes.forEach((n) => { n.node.nodeValue = n.text; });
      item.el.style.minWidth = '';
      item.el.style.display = '';
      delete item.el.dataset.counting;
    }
  };

  // Hold the final width so the layout doesn't jump while digits grow.
  for (const item of items) {
    if (getComputedStyle(item.el).display === 'inline') item.el.style.display = 'inline-block';
    item.el.style.minWidth = `${Math.ceil(item.width)}px`;
    item.el.dataset.counting = '1';
  }
  paint(0);

  afterSplash().then(() => {
    if (stopped) return;
    const start = performance.now() + 120;
    const tick = (now) => {
      if (stopped) return;
      const t = Math.min(1, Math.max(0, (now - start) / DURATION));
      paint(ease(t));
      if (t < 1) frame = requestAnimationFrame(tick);
      else finish();
    };
    frame = requestAnimationFrame(tick);
  });

  return () => { stopped = true; finish(); };
}
