/**
 * "Set up your company" (cloud mode), e.g. after exploring the demo company.
 *   - pilot admins create the company straight away: create(input) → id;
 *   - everyone else sends a registration request, approved by the FIE team:
 *     request(input) → resolves when sent.
 */

import { html, $ } from '../utils/dom.js';
import { openModal } from './modal.js';
import { field, setBusy, applyServerError, formErrorBanner } from './formKit.js';
import { toast } from './toast.js';

export function openCompanyForm({ displayName = '', create, onCreated, request = null, email = '' }) {
  const asking = Boolean(request);
  const label = asking ? 'Send request' : 'Create my company';
  const dialog = openModal({
    title: asking ? 'Request your company’s workspace' : 'Set up your company',
    subtitle: asking
      ? 'The FIE team approves every company. Once yours is approved, it appears under your name with you as its CEO. The demo company stays separate.'
      : 'Your own workspace for real records. It starts empty and only people you add can see it. The demo company stays separate.',
    body: html`
      <form class="form" id="company-form" novalidate>
        ${formErrorBanner()}
        ${field({ name: 'name', label: 'Company name', control: html`<input class="input" name="name" autocomplete="organization" maxlength="120" placeholder="e.g. Kwahu Lettings Ltd" required>` })}
        ${field({ name: 'displayName', label: 'Your name', hint: 'As your team will see it.', control: html`<input class="input" name="displayName" autocomplete="name" maxlength="120" value="${displayName}" required>` })}
        ${field({ name: 'city', label: 'City or town', optional: true, control: html`<input class="input" name="city" maxlength="80" placeholder="e.g. Accra">` })}
        ${field({ name: 'currency', label: 'Currency for rent and payments', control: html`<select class="input" name="currency"><option value="GHS" selected>Ghana cedi (GHS)</option><option value="USD">US dollar (USD)</option></select>` })}
        ${asking ? field({ name: 'phone', label: 'Phone', optional: true, control: html`<input class="input" name="phone" type="tel" maxlength="20" inputmode="tel" placeholder="024 412 3456">` }) : ''}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="company-form" data-submit>${label}</button>`,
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
    setBusy(submit, true, label);
    try {
      if (asking) {
        await request({ companyName: name, ceoName: person, city: form.elements.city.value.trim(), currency: form.elements.currency.value, email, phone: form.elements.phone.value.trim() });
        dialog.close();
        toast({ tone: 'success', title: 'Request sent', text: `The FIE team will review it. You’ll hear back at ${email}.` });
        return;
      }
      const id = await create({ name, displayName: person, city: form.elements.city.value.trim(), currency: form.elements.currency.value, demo: false });
      dialog.close();
      await onCreated?.(id);
    } catch (error) {
      setBusy(submit, false, label);
      applyServerError(form, error);
    }
  });
}
