/**
 * Modal dialog with scrim, focus trap, Escape-to-close and focus return.
 *
 * const dialog = openModal({ title, subtitle, body, footer, size, className, onOpen })
 * dialog.close()   dialog.element   dialog.body
 */

import { html, focusable, afterAnimation } from '../utils/dom.js';
import { icon } from './icons.js';

const stack = [];

export function openModal({ title, subtitle = '', body = '', footer = '', size = '', className = '', onOpen, onClose, label } = {}) {
  const previouslyFocused = document.activeElement;

  const scrim = document.createElement('div');
  scrim.className = 'scrim';

  const layer = document.createElement('div');
  layer.className = 'modal-layer';

  const titleId = `modal-title-${Date.now()}`;
  layer.innerHTML = String(html`
    <div class="modal ${size === 'wide' ? 'modal--wide' : ''} ${className}" role="dialog" aria-modal="true" ${title ? html`aria-labelledby="${titleId}"` : html`aria-label="${label || 'Dialog'}"`}>
      ${title ? html`
        <div class="modal__head">
          <div>
            <h2 class="modal__title" id="${titleId}">${title}</h2>
            ${subtitle ? html`<p class="modal__subtitle">${subtitle}</p>` : ''}
          </div>
          <button class="icon-btn icon-btn--bare" type="button" data-modal-close aria-label="Close dialog">${icon('close', 18)}</button>
        </div>` : ''}
      <div class="modal__body">${body}</div>
      ${footer ? html`<div class="modal__foot">${footer}</div>` : ''}
    </div>
  `);

  document.body.append(scrim, layer);
  document.body.style.overflow = 'hidden';

  const element = layer.querySelector('.modal');
  let closed = false;

  const onKey = (event) => {
    if (stack[stack.length - 1] !== api) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      api.close();
    } else if (event.key === 'Tab') {
      const items = focusable(element);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const api = {
    element,
    body: element.querySelector('.modal__body'),
    async close(result) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      stack.splice(stack.indexOf(api), 1);
      element.classList.add('is-closing');
      scrim.classList.add('is-closing');
      await afterAnimation(element, 220);
      layer.remove();
      scrim.remove();
      if (!stack.length) document.body.style.overflow = '';
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus({ preventScroll: true });
      onClose?.(result);
    },
  };

  stack.push(api);
  document.addEventListener('keydown', onKey, true);

  layer.addEventListener('mousedown', (event) => {
    if (event.target === layer) api.close();
  });
  layer.addEventListener('click', (event) => {
    if (event.target.closest('[data-modal-close]')) api.close();
  });

  onOpen?.(api);

  requestAnimationFrame(() => {
    const autofocus = element.querySelector('[autofocus]') || focusable(element.querySelector('.modal__body'))[0] || element.querySelector('[data-modal-close]');
    autofocus?.focus({ preventScroll: true });
  });

  return api;
}

/** Simple confirmation dialog; resolves true/false. */
export function confirmDialog({ title, text, confirmLabel = 'Confirm', tone = 'primary' }) {
  return new Promise((resolve) => {
    let answered = false;
    const dialog = openModal({
      title,
      body: html`<p class="muted">${text}</p>`,
      footer: html`
        <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
        <button class="btn btn--${tone === 'danger' ? 'danger' : 'primary'}" type="button" data-confirm>${confirmLabel}</button>`,
      onClose: () => { if (!answered) resolve(false); },
    });
    dialog.element.querySelector('[data-confirm]').addEventListener('click', () => {
      answered = true;
      resolve(true);
      dialog.close();
    });
  });
}
