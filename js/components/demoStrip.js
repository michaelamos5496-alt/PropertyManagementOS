/**
 * Demo strip (cloud mode only). While someone is looking at a demo company,
 * a slim bar under the top bar says so and offers the way out: set up their
 * own company, or switch back to it if they already have one.
 */

import { icon } from './icons.js';

export function createDemoStrip(before, { company, companies, canCreate, onCreate, onSwitch }) {
  if (!company?.isDemo) return null;
  const own = companies.find((c) => !c.isDemo && c.status === 'active');
  if (!own && !canCreate) return null;

  const el = document.createElement('div');
  el.className = 'demo-strip';
  el.setAttribute('role', 'note');
  el.innerHTML = `<span class="demo-strip__icon">${icon('building', 16)}</span>
    <span class="demo-strip__text"></span>
    <button type="button" class="btn btn--primary btn--sm" data-demo-strip></button>`;
  el.querySelector('.demo-strip__text').textContent = own
    ? `You’re looking at the demo company. Your own company, ${own.name}, is one click away.`
    : 'You’re exploring a demo company with sample data. When you’re ready, set up your own company: it starts empty and only you and the people you invite can see it.';
  const button = el.querySelector('[data-demo-strip]');
  button.textContent = own ? `Open ${own.name}` : 'Set up your company';
  button.addEventListener('click', () => (own ? onSwitch(own.id) : onCreate()));
  before.parentNode.insertBefore(el, before);
  fitHeroToStrip(el);
  return el;
}

/**
 * The hero artwork grows by a demo strip's height (margin included), so page
 * headers keep their tags and buttons on the artwork instead of below it.
 */
export function fitHeroToStrip(el) {
  const app = el.closest('.app');
  if (!app) return;
  const fit = () => app.style.setProperty('--demo-strip-h', `${el.offsetHeight + (parseFloat(getComputedStyle(el).marginTop) || 0)}px`);
  if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(el);
  fit();
}
