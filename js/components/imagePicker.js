/**
 * Image picker: choose from the photo library or add a photo from the
 * device (resized in the browser; see js/utils/images.js).
 *
 *   const picker = mountImagePicker(container, { library, value, multiple, max, label })
 *   picker.getValue() → string (single) | string[] (multiple)
 */

import { html, mount, delegate, createCleanup } from '../utils/dom.js';
import { icon } from './icons.js';
import { imageFileToDataUrl } from '../utils/images.js';
import { toast } from './toast.js';
import { isCloud } from '../services/environment.js';

export function mountImagePicker(container, { library, value, multiple = false, max = 6, label = 'Photo', resize } = {}) {
  let selected = (Array.isArray(value) ? value : value ? [value] : []).filter(Boolean);
  const uploads = selected.filter((src) => !library.some((p) => p.src === src));
  let busy = false;
  const cleanup = createCleanup();
  const inputId = `img-${Math.random().toString(36).slice(2, 8)}`;

  const tile = (src, caption, { uploaded = false } = {}) => {
    const index = selected.indexOf(src);
    const on = index >= 0;
    return html`
      <button class="image-option ${on ? 'is-selected' : ''}" type="button" data-src="${src}" aria-pressed="${on}" aria-label="${caption}${on && multiple ? `, selected ${index + 1}${index === 0 ? ' (cover)' : ''}` : on ? ', selected' : ''}">
        <img src="${src}" alt="" loading="lazy" decoding="async">
        ${on ? html`<span class="image-option__check">${multiple ? index + 1 : icon('check', 14)}</span>` : ''}
        ${uploaded ? html`<span class="image-option__tag">Your photo</span>` : ''}
      </button>`;
  };

  const render = () => {
    mount(container, html`
      <div class="image-picker">
        ${multiple ? html`
          <div class="image-picker__strip" aria-live="polite">
            ${selected.length ? selected.map((src, i) => html`
              <figure class="image-picker__chosen">
                <img src="${src}" alt="Selected photo ${i + 1}">
                ${i === 0 ? html`<figcaption>Cover</figcaption>` : ''}
                <button class="icon-btn icon-btn--sm image-picker__remove" type="button" data-remove="${i}" aria-label="Remove photo ${i + 1}">${icon('close', 14)}</button>
              </figure>`) : html`<p class="meta">No photos yet. Choose from the library or add your own (up to ${max}).</p>`}
          </div>` : ''}
        <div class="image-picker__grid" role="group" aria-label="${label} library">
          ${uploads.map((src) => tile(src, 'Your photo', { uploaded: true }))}
          ${library.map((p) => tile(p.src, p.label))}
          <label class="image-option image-option--upload ${busy ? 'is-busy' : ''}" for="${inputId}">
            ${icon(busy ? 'clock' : 'upload', 18)}
            <span>${busy ? 'Preparing…' : 'From device'}</span>
            <input class="sr-only" id="${inputId}" type="file" accept="image/jpeg,image/png,image/webp" ${busy ? 'disabled' : ''}>
          </label>
        </div>
        <p class="field__hint">Library photos from Pexels. ${isCloud ? 'Photos from your device are resized and saved with this company’s records (up to six per unit).' : 'Photos from your device are resized and kept in this browser only; nothing is uploaded.'}</p>
      </div>`);
  };

  cleanup.add(delegate(container, 'click', '[data-src]', (_e, el) => {
    const { src } = el.dataset;
    if (!multiple) selected = [src];
    else if (selected.includes(src)) selected = selected.filter((s) => s !== src);
    else if (selected.length >= max) {
      toast({ title: `Up to ${max} photos`, text: 'Remove one before adding another.', tone: 'info' });
      return;
    } else selected = [...selected, src];
    render();
    container.querySelector(`[data-src="${CSS.escape(src)}"]`)?.focus();
  }));

  cleanup.add(delegate(container, 'click', '[data-remove]', (_e, el) => {
    selected.splice(Number(el.dataset.remove), 1);
    render();
  }));

  cleanup.add(delegate(container, 'change', 'input[type="file"]', async (_e, input) => {
    const file = input.files?.[0];
    if (!file) return;
    if (multiple && selected.length >= max) {
      toast({ title: `Up to ${max} photos`, text: 'Remove one before adding another.', tone: 'info' });
      return;
    }
    busy = true;
    render();
    try {
      const dataUrl = await imageFileToDataUrl(file, resize);
      uploads.unshift(dataUrl);
      selected = multiple ? [...selected, dataUrl] : [dataUrl];
    } catch (error) {
      toast({ title: 'Photo not added', text: error.message, tone: 'warning' });
    } finally {
      busy = false;
      render();
    }
  }));

  render();

  return {
    getValue: () => (multiple ? [...selected] : selected[0] || ''),
    isBusy: () => busy,
    destroy: cleanup.run,
  };
}
