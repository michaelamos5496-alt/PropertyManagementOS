/**
 * "Set up your company" (cloud mode): create the person's own company
 * workspace from inside FIE, e.g. after exploring the demo company first.
 * Same questions as the welcome screen. create(input) → new company id.
 */

import { html, $ } from '../utils/dom.js';
import { openModal } from './modal.js';
import { field, setBusy, applyServerError, formErrorBanner } from './formKit.js';

export function openCompanyForm({ displayName = '', create, onCreated }) {
  const dialog = openModal({
    title: 'Set up your company',
    subtitle: 'Your own workspace for real records. It starts empty and only people you add can see it. The demo company stays separate.',
    body: html`
      <form class="form" id="company-form" novalidate>
        ${formErrorBanner()}
        ${field({ name: 'name', label: 'Company name', control: html`<input class="input" name="name" autocomplete="organization" maxlength="120" placeholder="e.g. Kwahu Lettings Ltd" required>` })}
        ${field({ name: 'displayName', label: 'Your name', hint: 'As your team will see it.', control: html`<input class="input" name="displayName" autocomplete="name" maxlength="120" value="${displayName}" required>` })}
        ${field({ name: 'city', label: 'City or town', optional: true, control: html`<input class="input" name="city" maxlength="80" placeholder="e.g. Accra">` })}
        ${field({ name: 'currency', label: 'Currency for rent and payments', control: html`<select class="input" name="currency"><option value="GHS" selected>Ghana cedi (GHS)</option><option value="USD">US dollar (USD)</option></select>` })}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="company-form" data-submit>Create my company</button>`,
  });
  const form = $('#company-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  requestAnimationFrame(() => form.elements.name.focus());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = form.elements.name.value.trim();
    const person = form.elements.displayName.value.trim();
    if (name.length < 2) return applyServerError(form, Object.assign(new Error('Enter your company’s name.'), { field: 'name' }));
    if (person.length < 2) return applyServerError(form, Object.assign(new Error('Enter your name, as your team should see it.'), { field: 'displayName' }));
    setBusy(submit, true, 'Create my company');
    try {
      const id = await create({ name, displayName: person, city: form.elements.city.value.trim(), currency: form.elements.currency.value, demo: false });
      dialog.close();
      await onCreated?.(id);
    } catch (error) {
      setBusy(submit, false, 'Create my company');
      applyServerError(form, error);
    }
  });
}
