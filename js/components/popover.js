/**
 * Anchored popover (dropdown). Opens from its trigger, closes on outside
 * click, Escape, route change or when another popover opens.
 *
 * const pop = openPopover(trigger, { content, align: 'end', width, onOpen })
 */

import { focusable, afterAnimation } from '../utils/dom.js';

let active = null;

export function closeActivePopover() {
  active?.close();
}

export function openPopover(trigger, { content, align = 'end', width, className = '', onOpen, label = 'Menu' }) {
  if (active?.trigger === trigger) {
    active.close();
    return null;
  }
  active?.close({ restoreFocus: false });

  const el = document.createElement('div');
  el.className = `popover ${className}`;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', label);
  if (width) el.style.width = `${width}px`;
  el.innerHTML = String(content);
  document.body.append(el);

  const position = () => {
    const r = trigger.getBoundingClientRect();
    const w = el.offsetWidth;
    const margin = 12;
    let left = align === 'end' ? r.right - w : r.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - w - margin));
    const top = r.bottom + 10;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.maxHeight = `${window.innerHeight - top - margin}px`;
    el.style.overflowY = 'auto';
    // Grow from the trigger (spatial consistency).
    el.style.setProperty('--origin', `${r.left + r.width / 2 - left}px top`);
  };
  position();

  trigger.setAttribute('aria-expanded', 'true');

  const onDocPointer = (event) => {
    if (!el.contains(event.target) && !trigger.contains(event.target)) api.close({ restoreFocus: false });
  };
  const onKey = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      api.close();
    }
  };
  const onResize = () => api.close({ restoreFocus: false });

  const api = {
    el,
    trigger,
    async close({ restoreFocus = true } = {}) {
      if (active !== api) return;
      active = null;
      trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onDocPointer, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      el.classList.add('is-closing');
      await afterAnimation(el, 180);
      el.remove();
      if (restoreFocus) trigger.focus({ preventScroll: true });
    },
    reposition: position,
  };

  active = api;
  document.addEventListener('pointerdown', onDocPointer, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);

  onOpen?.(api);
  requestAnimationFrame(() => focusable(el)[0]?.focus({ preventScroll: true }));
  return api;
}
