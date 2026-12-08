/**
 * DOM helpers and a safe HTML templating tag.
 *
 * `html` escapes every interpolated value unless it is itself the result of
 * `html` (or explicitly wrapped with `raw`). This keeps user/database content
 * from ever being injected as markup — important once Supabase data arrives.
 */

export class SafeHTML {
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };

export function escapeHTML(value) {
  return String(value).replace(/[&<>"'`]/g, (ch) => ESCAPES[ch]);
}

/** Mark a trusted string (e.g. an inline SVG icon) as safe markup. */
export const raw = (value) => new SafeHTML(String(value ?? ''));

function serialize(value) {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof SafeHTML) return value.value;
  if (Array.isArray(value)) return value.map(serialize).join('');
  return escapeHTML(value);
}

/** Tagged template: html`<p>${name}</p>` → SafeHTML */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) {
    out += serialize(values[i]) + strings[i + 1];
  }
  return new SafeHTML(out);
}

/** Replace an element's content with a template. */
export function mount(el, template) {
  el.innerHTML = String(template);
  return el;
}

/** Parse a template into a single element. */
export function toElement(template) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(template).trim();
  return tpl.content.firstElementChild;
}

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/**
 * Event delegation. Returns an unsubscribe function so pages can clean up.
 * delegate(root, 'click', '[data-action]', (event, target) => {...})
 */
export function delegate(root, type, selector, handler, options) {
  const listener = (event) => {
    const target = event.target.closest(selector);
    if (target && root.contains(target)) handler(event, target);
  };
  root.addEventListener(type, listener, options);
  return () => root.removeEventListener(type, listener, options);
}

/** Collect cleanup callbacks and run them together. */
export function createCleanup() {
  const fns = [];
  return {
    add(fn) {
      if (typeof fn === 'function') fns.push(fn);
      return fn;
    },
    run() {
      while (fns.length) {
        try {
          fns.pop()();
        } catch (error) {
          console.error('[EstateOS] cleanup failed', error);
        }
      }
    },
  };
}

/** Wait for an element's CSS animation to finish (with a safety timeout). */
export function afterAnimation(el, fallbackMs = 400) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.removeEventListener('animationend', finish);
      resolve();
    };
    el.addEventListener('animationend', finish);
    setTimeout(finish, fallbackMs);
  });
}

export const prefersReducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Focusable elements inside a container (for focus traps). */
export function focusable(root) {
  return $$(
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    root,
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
}
