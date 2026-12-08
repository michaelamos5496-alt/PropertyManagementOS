/**
 * Floating search dock shown on the Overview (Option D reference). The bar
 * opens the command palette; the chips jump straight to filtered views.
 * It is a search/shortcut surface — not an AI assistant.
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';
import { can } from '../services/repository.js';

const SHORTCUTS = [
  { label: 'Vacant units', href: '#/properties?view=vacant', module: 'properties' },
  { label: 'Overdue rent', href: '#/payments?status=overdue', module: 'finance' },
  { label: 'Leases expiring soon', href: '#/leases?filter=expiring', module: 'leases' },
  { label: 'Open maintenance', href: '#/maintenance?status=active', module: 'maintenance' },
];

export function createDock(el, { onSearch, onShortcuts }) {
  // Rendered when shown, so the chips follow the signed-in member's role.
  const render = () => mount(el, html`
    <div class="dock__chips" role="list" aria-label="Shortcuts">
      ${SHORTCUTS.filter((s) => can(s.module)).map((s) => html`<a class="chip" role="listitem" href="${s.href}">${s.label} ${icon('arrowUpRight', 13)}</a>`)}
    </div>
    <div class="dock__bar">
      <span class="icon-btn icon-btn--plain" aria-hidden="true">${icon('search', 18)}</span>
      <button class="dock__bar-label" type="button" data-action="dock-search" style="height:100%;text-align:center">Search properties, units and tenants</button>
      <button class="icon-btn icon-btn--plain" type="button" data-action="dock-help" aria-label="Keyboard shortcuts">${icon('help', 18)}</button>
    </div>
  `);
  render();

  el.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'dock-search') onSearch();
    if (action === 'dock-help') onShortcuts();
  });

  return {
    setVisible(visible) {
      if (visible) render();
      el.classList.toggle('is-hidden', !visible);
      el.inert = !visible;
    },
  };
}
