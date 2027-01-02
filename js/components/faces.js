/**
 * Tenants' own photos in place of their initials, wherever avatar(name, {
 * tenant }) is drawn (migration 0026; before that, initials). Only the photos
 * on screen are fetched, and they are kept in memory, never on the device.
 */
import { cloudFunction } from '../services/cloudWorkspace.js';
import { photosAvailable } from '../services/paymentNotices.js';

const BATCH = 12;
let index = null; // tenant id -> photo id
const photos = new Map(); // photo id -> data URL, or null while it is on its way
const original = new WeakMap(); // element -> its initials or icon

function paint(el) {
  const id = index?.get(el.dataset.face) || '';
  const src = photos.get(id);
  if (id && !src) return id;
  if ((el.dataset.faceShown || '') === id) return '';
  if (!original.has(el)) original.set(el, el.innerHTML);
  if (src) {
    const img = new Image();
    img.className = 'avatar__photo';
    img.alt = '';
    img.src = src;
    el.replaceChildren(img);
  } else el.innerHTML = original.get(el);
  el.classList.toggle('avatar--photo', Boolean(src));
  el.dataset.faceShown = id;
  return '';
}

async function scan() {
  if (!index) return;
  const wanted = new Map();
  for (const el of document.querySelectorAll('[data-face]')) {
    const id = paint(el);
    if (id && !photos.has(id)) wanted.set(el.dataset.face, id);
  }
  const list = [...wanted];
  for (const [, id] of list) photos.set(id, null);
  for (let i = 0; i < list.length; i += BATCH) {
    const part = list.slice(i, i + BATCH);
    try {
      for (const f of await cloudFunction('tenant_faces', { p_ids: part.map(([t]) => t) })) { photos.set(f.id, `data:image/jpeg;base64,${f.data}`); index.set(f.tenant, f.id); }
    } catch { /* initials stay; asked again below */ }
    for (const [, id] of part) if (!photos.get(id)) photos.delete(id);
    document.querySelectorAll('[data-face]').forEach(paint);
  }
}

/** Ask which tenants have a photo now: at the start, each minute, and after one changes. */
export async function refreshFaces() {
  if (!photosAvailable()) return;
  try { index = new Map((await cloudFunction('tenant_faces')).map((f) => [f.tenant, f.id])); } catch { return; }
  await scan();
}

let started = false;
export function startFaces() {
  if (started || !photosAvailable()) return;
  started = true;
  // Runs before the browser paints, so photos already in memory don't flash as initials.
  new MutationObserver((changes) => { if (index?.size && changes.some((c) => c.addedNodes.length)) scan(); }).observe(document.body, { childList: true, subtree: true });
  refreshFaces();
  setInterval(() => { if (document.visibilityState === 'visible') refreshFaces(); }, 60_000);
}
