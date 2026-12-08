/**
 * Overflow ("…") menu built on the popover. Disabled items stay visible and
 * explain why, so no action silently does nothing.
 *
 * openActionMenu(trigger, [{ id, label, icon, danger, disabled, hint }], (id) => …)
 */

import { html } from '../utils/dom.js';
import { icon } from './icons.js';
import { openPopover, closeActivePopover } from './popover.js';

export function openActionMenu(trigger, items, onSelect, { label = 'Actions', width = 260 } = {}) {
  const pop = openPopover(trigger, {
    label,
    width,
    className: 'action-menu',
    content: html`
      <div class="popover__section" role="menu" aria-label="${label}">
        ${items.map((item) => (item === 'divider'
          ? html`<div class="menu-divider" role="separator"></div>`
          : html`
            <button class="menu-item ${item.danger ? 'menu-item--danger' : ''}" type="button" role="menuitem" data-menu-item="${item.id}" ${item.disabled ? 'aria-disabled="true"' : ''}>
              ${item.icon ? icon(item.icon, 16) : ''}
              <span class="menu-item__text">
                <span>${item.label}</span>
                ${item.hint ? html`<span class="menu-item__hint">${item.hint}</span>` : ''}
              </span>
            </button>`))}
      </div>`,
  });
  if (!pop) return;

  pop.el.addEventListener('click', (event) => {
    const button = event.target.closest('[data-menu-item]');
    if (!button || button.getAttribute('aria-disabled') === 'true') return;
    closeActivePopover();
    onSelect(button.dataset.menuItem);
  });

  // Arrow keys move between items (menu pattern).
  pop.el.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...pop.el.querySelectorAll('[data-menu-item]')];
    const i = buttons.indexOf(document.activeElement);
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: buttons.length - 1 }[event.key];
    buttons[(next + buttons.length) % buttons.length]?.focus();
  });
}
