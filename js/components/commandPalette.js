/**
 * Command palette (⌘K) — search properties, units and tenants, jump to
 * pages and run quick actions. Fully keyboard-driven.
 */

import { html, escapeHTML, raw } from '../utils/dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { NAV_ITEMS } from '../navigation.js';
import * as repo from '../services/repository.js';

function highlight(text, query) {
  const safe = escapeHTML(text);
  if (!query) return raw(safe);
  const q = escapeHTML(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return raw(safe.replace(new RegExp(`(${q})`, 'ig'), '<mark>$1</mark>'));
}

/**
 * openCommandPalette({ orgId, initialQuery, actions: [{ id, label, icon, run }], navigate })
 */
export function openCommandPalette({ orgId, initialQuery = '', actions = [], navigate }) {
  let items = [];
  let selected = 0;
  let requestId = 0;

  const dialog = openModal({
    label: 'Search',
    className: 'palette',
    body: html`
      <div class="palette__input-row">
        ${icon('search', 20)}
        <input class="palette__input" type="search" placeholder="Search properties, units, tenants or pages…" aria-label="Search" autocomplete="off" spellcheck="false" autofocus value="${initialQuery}" role="combobox" aria-expanded="true" aria-controls="palette-results" aria-autocomplete="list">
        <button class="icon-btn icon-btn--bare icon-btn--sm" type="button" data-modal-close aria-label="Close search">${icon('close', 16)}</button>
      </div>
      <div class="palette__results" id="palette-results" role="listbox" aria-label="Results"></div>
      <div class="palette__foot">
        <span><span class="kbd">↑</span> <span class="kbd">↓</span> to navigate</span>
        <span><span class="kbd">↵</span> to open</span>
        <span><span class="kbd">esc</span> to close</span>
      </div>`,
  });

  // The modal body has its own padding; the palette wants edge-to-edge.
  dialog.body.style.padding = '0';

  const input = dialog.element.querySelector('.palette__input');
  const results = dialog.element.querySelector('.palette__results');

  function renderResults(groups, query) {
    items = groups.flatMap((g) => g.items);
    selected = Math.min(selected, Math.max(0, items.length - 1));
    let index = -1;
    results.innerHTML = items.length
      ? String(html`${groups.filter((g) => g.items.length).map((g) => html`
          <div class="palette__group-label eyebrow">${g.label}</div>
          ${g.items.map((item) => {
            index += 1;
            return html`
              <button class="palette__item" type="button" role="option" id="palette-opt-${index}" data-index="${index}" aria-selected="${index === selected}">
                <span class="palette__item-icon">${icon(item.icon, 16)}</span>
                <span class="grow">
                  <span class="list-row__title" style="display:block">${highlight(item.title, query)}</span>
                  ${item.subtitle ? html`<span class="list-row__sub" style="display:block">${item.subtitle}</span>` : ''}
                </span>
                ${icon('arrowRight', 15)}
              </button>`;
          })}`)}`)
      : String(html`<div class="empty"><div class="empty__title">No results for “${query}”</div><p class="empty__text">Try a property name, unit number such as A-302, a tenant name or a phone number.</p></div>`);
    input.setAttribute('aria-activedescendant', items.length ? `palette-opt-${selected}` : '');
  }

  async function update() {
    const query = input.value.trim();
    const id = ++requestId;
    const q = query.toLowerCase();

    const pages = NAV_ITEMS
      .filter((n) => !q || n.label.toLowerCase().includes(q))
      .map((n) => ({ title: n.label, subtitle: 'Go to page', icon: n.icon, href: n.href }));

    const quick = actions
      .filter((a) => !q || a.label.toLowerCase().includes(q))
      .map((a) => ({ title: a.label, subtitle: 'Quick action', icon: a.icon, run: a.run }));

    if (!q) {
      renderResults([{ label: 'Quick actions', items: quick }, { label: 'Pages', items: pages }], '');
      return;
    }

    const found = await repo.search(orgId, query);
    if (id !== requestId) return; // a newer keystroke superseded this one

    renderResults([
      { label: 'Properties', items: found.properties.map((r) => ({ ...r, icon: 'building' })) },
      { label: 'Units', items: found.units.map((r) => ({ ...r, icon: 'door' })) },
      { label: 'Tenants', items: found.tenants.map((r) => ({ ...r, icon: 'user' })) },
      { label: 'Pages', items: pages },
      { label: 'Quick actions', items: quick },
    ], query);
  }

  function choose(index) {
    const item = items[index];
    if (!item) return;
    dialog.close();
    if (item.run) item.run();
    else if (item.href) navigate(item.href);
  }

  function move(delta) {
    if (!items.length) return;
    selected = (selected + delta + items.length) % items.length;
    results.querySelectorAll('.palette__item').forEach((el) => {
      const on = Number(el.dataset.index) === selected;
      el.setAttribute('aria-selected', String(on));
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
    input.setAttribute('aria-activedescendant', `palette-opt-${selected}`);
  }

  input.addEventListener('input', () => {
    selected = 0;
    update();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
    if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
    if (event.key === 'Enter') { event.preventDefault(); choose(selected); }
  });
  results.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-index]');
    if (btn) choose(Number(btn.dataset.index));
  });
  results.addEventListener('pointermove', (event) => {
    const btn = event.target.closest('[data-index]');
    if (btn && Number(btn.dataset.index) !== selected) move(Number(btn.dataset.index) - selected);
  });

  update();
  requestAnimationFrame(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  return dialog;
}
