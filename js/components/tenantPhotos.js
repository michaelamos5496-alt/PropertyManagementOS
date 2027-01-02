/**
 * Photos from the tenant portal: a gallery on a repair or payment notice, and
 * the tenant's own photo on their profile. Loaded when shown, never with the
 * company's records.
 */
import { html, mount, delegate } from '../utils/dom.js';
import { date } from '../utils/format.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { photosAvailable, tenantPhotos, setTenantPhoto } from '../services/paymentNotices.js';
import { imageFileToDataUrl } from '../utils/images.js';

const openPhoto = (photo, title) => openModal({
  title, subtitle: `Added ${date(photo.at.slice(0, 10))}`, size: 'wide',
  body: html`<img class="tenant-photo-full" src="${photo.src}" alt="${title}">`,
  footer: html`<a class="btn btn--secondary" href="${photo.src}" download="photo.jpg">${icon('download', 14)} Save</a><button class="btn btn--primary" type="button" data-modal-close>Close</button>`,
});

/** Fills [box] with the photos; leaves it empty if there are none. */
export async function mountPhotos(box, kind, entity, title) {
  if (!box || !photosAvailable()) return;
  let photos = [];
  try { photos = await tenantPhotos(kind, entity); } catch (e) {
    if (e.code === 'network') mount(box, html`<p class="meta">Photos couldn’t be loaded. Check your connection and refresh.</p>`);
    return;
  }
  if (!photos.length || !box.isConnected) return;
  mount(box, html`<p class="eyebrow">${photos.length === 1 ? 'Photo' : `${photos.length} photos`} from the tenant</p>
    <div class="tenant-photos">${photos.map((p, i) => html`<button type="button" data-photo="${i}" aria-label="Open photo ${i + 1} of ${photos.length}"><img src="${p.src}" alt=""></button>`)}</div>`);
  delegate(box, 'click', '[data-photo]', (_e, el) => openPhoto(photos[Number(el.dataset.photo)], title));
}

/** The tenant's own photo, in place of their initials at the top of the profile. */
export async function mountProfilePhoto(box, { tenantId, name, editable }) {
  if (!box || !photosAvailable()) return;
  const initials = box.innerHTML;
  let photo = null;
  const draw = () => {
    box.innerHTML = initials;
    if (photo) mount(box, html`<img class="tenant-portrait" src="${photo.src}" alt="Photo of ${name}">`);
    if (editable) {
      box.insertAdjacentHTML('beforeend', String(html`<span class="tenant-portrait__tools">
        <label class="btn btn--glass btn--xs">${photo ? 'Change photo' : 'Add photo'}<input class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" data-portrait></label>
        ${photo ? html`<button class="btn btn--glass btn--xs" type="button" data-portrait-remove aria-label="Remove the photo of ${name}">Remove</button>` : ''}</span>`));
    }
  };
  const load = async () => { photo = (await tenantPhotos('profile', tenantId))[0] || null; if (box.isConnected) draw(); };
  try { await load(); } catch { return; } // not set up on the server yet, or not allowed
  box.addEventListener('change', async (event) => {
    const file = event.target.matches('[data-portrait]') && event.target.files?.[0];
    if (!file) return;
    try {
      await setTenantPhoto(tenantId, await imageFileToDataUrl(file, { maxWidth: 480, maxHeight: 480, quality: 0.8 }));
      await load();
      toast({ tone: 'success', title: 'Photo saved', text: name });
    } catch (e) { toast({ tone: 'warning', title: 'Photo not saved', text: e.message }); }
  });
  delegate(box, 'click', '[data-portrait-remove]', async () => {
    if (!(await confirmDialog({ title: `Remove the photo of ${name}?`, text: 'Their initials are shown instead.', confirmLabel: 'Remove', tone: 'danger' }))) return;
    try { await setTenantPhoto(tenantId, null); photo = null; draw(); } catch (e) { toast({ tone: 'warning', title: 'Not removed', text: e.message }); }
  });
}
