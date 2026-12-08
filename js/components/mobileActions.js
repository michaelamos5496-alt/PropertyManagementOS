/**
 * Mobile page-actions bar.
 *
 * Below 900px the topbar has no room for a page's actions (Add property,
 * Edit, Add room / unit, More…), so they move into a glass bar at the
 * bottom of the screen, within thumb reach. It renders the same
 * page.actions the topbar uses and reports clicks the same way.
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';

const mq = window.matchMedia('(max-width: 900px)');

export function createMobileActions(el, { onAction }) {
  let actions = [];

  const sync = () => {
    const show = mq.matches && actions.length > 0;
    el.hidden = !show;
    document.documentElement.toggleAttribute('data-mobile-actions', show);
  };

  el.addEventListener('click', (event) => {
    const button = event.target.closest('[data-mobile-action]');
    if (button) onAction(button.dataset.mobileAction, button);
  });
  mq.addEventListener('change', sync);

  return {
    update(next = []) {
      actions = next;
      // Primary action last, so it sits under the right thumb.
      const ordered = [...actions].sort((a, b) => (a.variant === 'primary') - (b.variant === 'primary'));
      // With three actions, secondary ones collapse to icons (named by aria-label)
      // so the primary keeps its words.
      const compact = (a) => a.icon && a.variant !== 'primary' && (ordered.length > 2 || a.id === 'more');
      mount(el, html`${ordered.map((a) => html`
        <button class="btn ${a.variant === 'primary' ? 'btn--primary mobile-actions__btn--primary' : 'btn--secondary'} mobile-actions__btn${compact(a) ? ' mobile-actions__btn--icon' : ''}"
          type="button" data-mobile-action="${a.id}" aria-label="${a.label}"${a.id === 'more' ? ' aria-haspopup="menu"' : ''}>
          ${a.icon ? icon(a.icon, 17) : ''}<span class="mobile-actions__label">${a.label}</span>
        </button>`)}`);
      sync();
    },
  };
}
