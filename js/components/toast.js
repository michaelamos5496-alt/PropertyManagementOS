/**
 * Toasts — brief, non-blocking feedback (status, completion, warning).
 * toast({ title, text, tone: 'success' | 'info' | 'warning', duration })
 */

import { html } from '../utils/dom.js';
import { icon } from './icons.js';

const ICONS = { success: 'checkCircle', info: 'info', warning: 'alert' };

export function toast({ title, text = '', tone = 'info', duration = 4200 }) {
  const region = document.getElementById('toasts');
  if (!region) return;

  const el = document.createElement('div');
  el.className = `toast toast--${tone}`;
  el.innerHTML = String(html`
    ${icon(ICONS[tone] || 'info', 18)}
    <div>
      <div>${title}</div>
      ${text ? html`<div class="toast__text">${text}</div>` : ''}
    </div>
  `);
  region.append(el);

  const dismiss = () => {
    el.classList.add('is-closing');
    setTimeout(() => el.remove(), 260);
  };
  const timer = setTimeout(dismiss, duration);
  el.addEventListener('click', () => {
    clearTimeout(timer);
    dismiss();
  });
}
