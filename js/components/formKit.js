/**
 * Form building blocks shared by every workflow dialog: labelled fields,
 * inline validation, server-side error mapping and busy states.
 */

import { html, $ } from '../utils/dom.js';
import { icon } from './icons.js';
import { isCloud } from '../services/environment.js';

/** Honest note shown on every form that writes data. */
// With real accounts the notice is not needed: changes are saved to the company's workspace.
export const demoNotice = () => (isCloud ? '' : html`
  <div class="notice">${icon('database', 16)}<span>Demonstration mode: changes are saved in this browser only (local storage) and are not sent to a server. Shared, secure storage arrives with Supabase in a later phase.</span></div>`);

export function field({ name, label, control, hint = '', full = false, optional = false }) {
  return html`
    <label class="field ${full ? 'field--full' : ''}" data-field="${name}">
      <span class="field__label">${label}${optional ? html` <span class="field__optional">Optional</span>` : ''}</span>
      ${control}
      ${hint ? html`<span class="field__hint">${hint}</span>` : ''}
      <span class="field__error" role="alert"></span>
    </label>`;
}

/** A non-label wrapper for grouped controls (checkbox groups, pickers). */
export function group({ name, label, body, hint = '', full = true, optional = false }) {
  return html`
    <div class="field ${full ? 'field--full' : ''}" data-field="${name}" role="group" aria-labelledby="grp-${name}">
      <span class="field__label" id="grp-${name}">${label}${optional ? html` <span class="field__optional">Optional</span>` : ''}</span>
      ${body}
      ${hint ? html`<span class="field__hint">${hint}</span>` : ''}
      <span class="field__error" role="alert"></span>
    </div>`;
}

export function section(title, body, { lede = '', id = '' } = {}) {
  return html`
    <fieldset class="form-section" ${id ? html`id="${id}"` : ''}>
      <legend class="form-section__title">${title}</legend>
      ${lede ? html`<p class="form-section__lede">${lede}</p>` : ''}
      ${body}
    </fieldset>`;
}

export const options = (entries, selected) => entries.map(([value, label]) => html`<option value="${value}" ${String(value) === String(selected ?? '') ? 'selected' : ''}>${label}</option>`);

export function checkboxGroup(name, values, selected = []) {
  const on = new Set(selected);
  return html`
    <div class="check-grid">
      ${values.map((v) => html`
        <label class="check-chip">
          <input type="checkbox" name="${name}" value="${v}" ${on.has(v) ? 'checked' : ''}>
          <span>${v}</span>
        </label>`)}
    </div>`;
}

/** FormData → object; repeated names (checkbox groups) become arrays. */
export function readForm(form, arrays = []) {
  const data = {};
  for (const [key, value] of new FormData(form)) {
    if (value instanceof File) continue;
    if (arrays.includes(key)) (data[key] ||= []).push(value);
    else data[key] = value;
  }
  arrays.forEach((key) => { data[key] ||= []; });
  return data;
}

export function showError(form, name, message) {
  const wrap = form.querySelector(`[data-field="${name}"]`);
  if (!wrap) return false;
  wrap.classList.toggle('has-error', Boolean(message));
  $('.field__error', wrap).textContent = message || '';
  const control = form.elements[name];
  if (control && 'setAttribute' in control) control.setAttribute('aria-invalid', String(Boolean(message)));
  return true;
}

/**
 * Validate with rules: { name: (value, form) => errorMessage | '' }.
 * Checks on blur, re-checks while typing once in error, and on submit.
 * Returns validate() → boolean (focuses the first invalid control).
 */
export function bindValidation(form, rules) {
  const check = (name) => {
    const control = form.elements[name];
    const value = control && 'value' in control ? String(control.value).trim() : '';
    const message = rules[name](value, form) || '';
    showError(form, name, message);
    return !message;
  };
  Object.keys(rules).forEach((name) => {
    const control = form.elements[name];
    if (!control?.addEventListener) return;
    control.addEventListener('blur', () => check(name));
    control.addEventListener('input', () => {
      if (form.querySelector(`[data-field="${name}"]`)?.classList.contains('has-error')) check(name);
    });
  });
  return () => {
    const results = Object.keys(rules).map(check);
    focusFirstError(form);
    return results.every(Boolean);
  };
}

function focusFirstError(form) {
  const wrap = form.querySelector('.has-error');
  if (!wrap) return;
  const control = wrap.querySelector('input, select, textarea, button');
  wrap.scrollIntoView({ block: 'center', behavior: 'smooth' });
  control?.focus({ preventScroll: true });
}

/**
 * Show an error from the service layer. ValidationErrors that name a field
 * appear inline; anything else appears in the form's alert banner.
 */
export function applyServerError(form, error) {
  const banner = form.querySelector('[data-form-error]');
  if (error?.field && showError(form, error.field, error.message)) {
    if (banner) banner.hidden = true;
    focusFirstError(form);
    return;
  }
  if (banner) {
    banner.hidden = false;
    $('[data-form-error-text]', banner).textContent = error?.message || 'Something went wrong. Please try again.';
    banner.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

export const formErrorBanner = () => html`
  <div class="notice notice--danger" data-form-error role="alert" hidden>${icon('alert', 16)}<span data-form-error-text></span></div>`;

export function setBusy(button, busy, label) {
  button.disabled = busy;
  button.setAttribute('aria-busy', String(busy));
  button.textContent = busy ? 'Saving…' : label;
}

/** Common rules. */
export const rules = {
  required: (label) => (v) => (v ? '' : `${label} is required.`),
  minLength: (n, message) => (v) => (v.length >= n ? '' : message),
  number: (label, { min = 0, max = Infinity, integer = false, optional = true } = {}) => (v) => {
    if (v === '') return optional ? '' : `${label} is required.`;
    const n = Number(v);
    if (!Number.isFinite(n) || (integer && !Number.isInteger(n))) return `${label} must be ${integer ? 'a whole number' : 'a number'}.`;
    if (n < min || n > max) return Number.isFinite(max) ? `${label} must be from ${min} to ${max}.` : `${label} must be ${min} or more.`;
    return '';
  },
  digitalAddress: (v) => (!v || /^[A-Z]{2}-\d{3,4}-\d{4}$/i.test(v) ? '' : 'Use the GhanaPostGPS format, e.g. GA-183-8164.'),
  phone: (v) => (!v || /^(\+233|0)\d{9}$/.test(v.replace(/[\s-]/g, '')) ? '' : 'Enter a Ghana number, e.g. 024 412 3456.'),
  email: (v) => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? '' : 'Enter a valid email address.'),
};

/*
 * Prices are set by the CEO only (see pricesLocked() in
 * services/portfolioService.js; the server checks too). For anyone else the
 * price boxes in property, variant and room forms are shown but locked.
 */
const PRICE_FIELDS = 'input[name="rent"], input[name="rentMax"], input[name$=".rent"], input[name$=".rentMax"], select[name="rentFrequency"]';
export function lockPriceFields(root, locked) {
  if (!locked || !root) return;
  const boxes = [...root.querySelectorAll(PRICE_FIELDS)];
  if (!boxes.length) return;
  for (const el of boxes) {
    el.disabled = true;
    el.title = 'Prices are set by the CEO';
  }
  if (!root.querySelector('[data-price-note]')) {
    const note = document.createElement('p');
    note.className = 'notice';
    note.dataset.priceNote = '';
    note.innerHTML = `${icon('lock', 15)}<span>Prices are set by the CEO. New rooms take their variant’s price; anything else stays as it is.</span>`;
    const body = root.querySelector('.modal__body form') || root.querySelector('.modal__body') || root;
    body.prepend(note);
  }
}
