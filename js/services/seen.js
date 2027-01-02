/**
 * Which notifications the signed-in person has already seen. Kept with their
 * account (migration 0031), so they stay seen after signing in again, on any
 * device. This browser keeps a copy per person and company, for the demo, and
 * for when the server can't be reached or the migration hasn't been run.
 */
import { cloudFunction, currentCompany } from './cloudWorkspace.js';
import { isCloud } from './environment.js';
import { store } from '../utils/store.js';

export const SEEN_CHANGED = 'fie:seen';
const LIMIT = 1000;
const real = () => isCloud && Boolean(currentCompany()) && !currentCompany().isDemo;

let key = 'fie.seen.demo';
let seen = null;

function load() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch { /* start again */ }
  if (Array.isArray(saved)) { seen = new Set(saved); return; }
  // First time: what this browser remembered before it was kept per person.
  const before = store.get().readNotificationIds || [];
  seen = new Set(before);
  if (before.length) { keep(); store.set({ readNotificationIds: [] }); }
}
function keep() {
  try { localStorage.setItem(key, JSON.stringify([...seen].slice(-LIMIT))); } catch { /* private browsing */ }
}
async function sync(add) {
  if (!real()) return;
  const mine = key;
  let all;
  try { all = await cloudFunction('seen_updates_mine', { p_add: add }); } catch { return; /* sent again next time FIE opens */ }
  if (key !== mine || !Array.isArray(all)) return;
  const size = seen.size;
  all.forEach((id) => seen.add(id));
  if (seen.size === size) return;
  keep();
  window.dispatchEvent(new CustomEvent(SEEN_CHANGED));
}

/** Someone signed in, or opened another company. */
export function loadSeen(userId) {
  key = `fie.seen.${userId}.${currentCompany()?.id || ''}`;
  load();
  return sync([...seen].slice(-LIMIT));
}
export function isSeen(id) { if (!seen) load(); return seen.has(id); }
export function markSeen(ids) {
  const add = ids.filter((id) => !isSeen(id));
  if (!add.length) return;
  add.forEach((id) => seen.add(id));
  keep();
  sync(add);
}
