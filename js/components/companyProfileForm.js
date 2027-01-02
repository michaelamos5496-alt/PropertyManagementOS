/**
 * The company's details on its documents: logo, name (CEO only: it is how
 * staff sign in), registration number, address, phone, email, website and
 * tagline. They head every receipt, statement and report
 * (letterhead and PDFs). Opened from Settings → Organisation.
 */

import { html } from '../utils/dom.js';
import * as repo from '../services/repository.js';
import { imageFileToDataUrl } from '../utils/images.js';
import { openModal } from './modal.js';
import { icon } from './icons.js';
import { FIE_ICON } from './brand.js';
import { toast } from './toast.js';
import { field, formErrorBanner, readForm, applyServerError, setBusy } from './formKit.js';

export function openCompanyProfileForm({ org, onSaved }) {
  let logo = org.logo || '';
  const canRename = repo.canRenameCompany();
  const logoPreview = () => (logo
    ? html`<img class="profile-logo__img" src="${logo}" alt="Company logo">`
    : html`<img class="profile-logo__img" src="${FIE_ICON}" alt="FIE logo, shown until you add your own">`);

  const dialog = openModal({
    title: 'Company details',
    subtitle: 'Shown on every receipt, statement and report your team produces.',
    body: html`
      <form class="form-grid" novalidate data-profile>
        ${formErrorBanner()}
        <div class="field field--full" data-field="logo">
          <span class="field__label">Logo <span class="field__optional">Optional</span></span>
          <div class="profile-logo">
            <span class="profile-logo__frame" data-logo-preview>${logoPreview()}</span>
            <div class="profile-logo__actions">
              <label class="btn btn--secondary btn--sm profile-logo__pick">${icon('upload', 14)} Choose a picture<input type="file" accept="image/png,image/jpeg,image/webp" data-logo-file></label>
              <button class="btn btn--ghost btn--sm" type="button" data-logo-remove ${logo ? '' : 'hidden'}>Remove</button>
              <span class="field__hint">A square PNG or JPEG works best. It’s made small automatically.</span>
            </div>
          </div>
          <span class="field__error" role="alert"></span>
        </div>
        ${field({ name: 'name', label: 'Company name', full: true,
          control: html`<input class="input" name="name" maxlength="120" value="${org.name}" ${canRename ? '' : 'disabled'} data-name>`,
          hint: canRename ? 'Your team types this name to sign in. If you change it, tell them the new one.' : 'Only the CEO can change it, because your team types it to sign in.' })}
        <div class="notice notice--warning field--full" data-rename-note hidden>${icon('alert', 16)}<span>Everyone who signs in with the company name and a PIN will type the new name from now on. Let your team know before you save.</span></div>
        ${field({ name: 'registrationNumber', label: 'Registration number', control: html`<input class="input" name="registrationNumber" maxlength="40" value="${org.registrationNumber || ''}" placeholder="e.g. CS123456789">`, hint: 'From the Office of the Registrar of Companies. Shown on receipts and statements.', optional: true, full: true })}
        ${field({ name: 'address', label: 'Address', control: html`<input class="input" name="address" maxlength="160" value="${org.address || ''}" placeholder="e.g. 12 Ring Road East, Osu, Accra">`, full: true, optional: true })}
        ${field({ name: 'phone', label: 'Phone', control: html`<input class="input" name="phone" type="tel" maxlength="30" value="${org.phone || ''}" placeholder="030 222 3344">`, optional: true })}
        ${field({ name: 'email', label: 'Email', control: html`<input class="input" name="email" type="email" maxlength="120" value="${org.email || ''}" placeholder="accounts@example.com">`, optional: true })}
        ${field({ name: 'website', label: 'Website', control: html`<input class="input" name="website" maxlength="120" value="${org.website || ''}" placeholder="www.example.com">`, optional: true })}
        ${field({ name: 'tagline', label: 'Tagline', control: html`<input class="input" name="tagline" maxlength="80" value="${org.tagline || ''}" placeholder="e.g. Homes you’ll love">`, optional: true })}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="button" data-save>Save details</button>`,
  });

  const form = dialog.element.querySelector('[data-profile]');
  const preview = dialog.element.querySelector('[data-logo-preview]');
  const remove = dialog.element.querySelector('[data-logo-remove]');
  const showLogo = () => { preview.innerHTML = String(logoPreview()); remove.hidden = !logo; };
  const logoError = (text) => {
    const box = dialog.element.querySelector('[data-field="logo"]');
    box.classList.toggle('has-error', Boolean(text));
    box.querySelector('.field__error').textContent = text || '';
  };

  dialog.element.querySelector('[data-logo-file]').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      logo = await imageFileToDataUrl(file, { maxWidth: 320, maxHeight: 320, quality: 0.86 });
      logoError('');
      showLogo();
    } catch (e) { logoError(e.message); }
    event.target.value = '';
  });
  remove.addEventListener('click', () => { logo = ''; showLogo(); });
  const nameInput = dialog.element.querySelector('[data-name]');
  const renameNote = dialog.element.querySelector('[data-rename-note]');
  nameInput.addEventListener('input', () => { renameNote.hidden = nameInput.value.replace(/\s+/g, ' ').trim() === org.name; });

  const save = dialog.element.querySelector('[data-save]');
  save.addEventListener('click', async () => {
    setBusy(save, true, 'Save details');
    try {
      const input = { ...readForm(form), logo };
      if (!canRename) delete input.name;
      const saved = await repo.updateCompanyProfile(org.id, input);
      const renamed = saved.changed?.includes('name');
      toast({ title: renamed ? `Company renamed to ${saved.name}` : 'Company details saved', text: renamed ? 'Your team signs in with the new name from now on.' : saved.changed?.length ? 'Receipts and statements now use them.' : 'Nothing changed.', tone: 'success' });
      dialog.close();
      onSaved?.(saved);
    } catch (e) {
      setBusy(save, false, 'Save details');
      if (e.field === 'logo') logoError(e.message);
      else applyServerError(form, e);
    }
  });
  return dialog;
}
