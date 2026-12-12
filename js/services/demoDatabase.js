/**
 * Demo database: the in-browser stand-in for Supabase.
 *
 * The demonstration dataset is kept in this browser's localStorage so
 * changes (new properties, buildings, floors, rooms, payments…) survive a
 * page refresh. This is LOCAL persistence only: nothing leaves the browser,
 * there is no server, and nothing here is secure storage. Clearing site data
 * or "Reset demonstration data" in Settings starts over.
 *
 * Only js/services/*.js may import this module. Pages and components talk
 * to js/services/repository.js.
 */

import { generateDemoDatabase } from '../data/generate.js';
import { seedTeam } from '../data/team.js';
import { normaliseWorkspace, demoWorkspace } from '../data/workspace.js';
import { ymd } from '../utils/dates.js';
import { isCloud, isPublicDemo, DEMO_DB_KEY } from './environment.js';

// 'estateos.demo-db' (kept through the rename to FIE so saved demo data is
// not orphaned), or the visitor demo's own key.
const STORAGE_KEY = DEMO_DB_KEY;

/** The visitor demo's company and owner: made up, never a real client. */
const VISITOR_COMPANY = { id: 'org-sankofa', name: 'Sankofa Homes (Demo)', currency: 'GHS', city: 'Accra' };
const VISITOR_OWNER = { userId: 'u-kofi', email: 'kofi.mensah@example.com', name: 'Kofi Mensah' };
export const VISITOR_EMAIL = VISITOR_OWNER.email;
/** Bump when the shape of generated data changes, to discard old snapshots. */
const SCHEMA_VERSION = 11; // 11: unedited demo data is rebuilt each day so every device shows the same figures; 10: G29 only (sample organisations removed); 4: unit variants, G29 client portfolio; 5: G29 website listings; 6: tenant profiles, lease lifecycle, real dates; 7–8: financial ledger (minor units, allocations, deposits, expenses, audit); 8 drops snapshots saved by in-progress Phase 4 builds; 9 rent periods follow the lease start date

function readSnapshot() {
  // Supabase mode never reads or writes company data in browser storage
  // (testers may use shared computers); it lives in the company workspace.
  if (isCloud || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw);
    if (snap?.version !== SCHEMA_VERSION || !snap.db?.properties) return null;
    // A snapshot missing the ledger collections is unusable: start afresh.
    const d = snap.db;
    const ledgerOk = ['charges', 'payments', 'allocations', 'deposits', 'expenses', 'auditLog'].every((k) => Array.isArray(d[k]))
      && d.finance?.ledgerOpenedOn && (d.charges.length === 0 || typeof d.charges[0].amountMinor === 'number');
    if (!ledgerOk) return null;
    // Same data on every device: the demo dataset is generated from today's
    // date and contains no randomness, so two browsers that build it on the
    // same day get identical figures. A browser whose data nobody has changed
    // is rebuilt each new day, so it keeps matching the others. Once someone
    // records a payment, edits a property etc., that browser keeps its own
    // copy (changes stay in this browser until Supabase is connected); dates
    // are then kept as recorded and rent falls due as real time passes.
    if (!snap.edited && snap.seededOn !== ymd(new Date())) return null;
    return { db: snap.db, edited: Boolean(snap.edited), seededOn: snap.seededOn };
  } catch (error) {
    console.warn('[EstateOS] Saved demo data could not be read and was ignored.', error);
    return null;
  }
}

const restored = readSnapshot();
/** Whether anyone has changed this browser's demo data, and the day it was generated. */
let edited = restored?.edited || false;
const seededOn = restored?.seededOn || ymd(new Date());

/** The live dataset. Mutated only by the service modules. */
// Generated from a fixed time of day (06:00), so a phone and a laptop that
// build the data on the same day get identical records, timestamps included.
const generationTime = () => { const d = new Date(); d.setHours(6, 0, 0, 0); return d; };
// In Supabase mode the dataset starts empty and is replaced by the signed-in
// person's company workspace (replaceData) before any page is shown.
export const db = restored?.db || (isCloud ? normaliseWorkspace({ organisations: [], user: { name: '', memberships: [] } })
  : isPublicDemo ? demoWorkspace(VISITOR_COMPANY, VISITOR_OWNER, generationTime())
    : generateDemoDatabase(generationTime()));
db.variants ||= [];
for (const key of ['charges', 'adjustments', 'payments', 'allocations', 'deposits', 'depositTransactions', 'expenses', 'followUps', 'auditLog']) db[key] ||= [];
db.sequences ||= {};
// Team members (mini accounts). Added to saved data too, so nothing is reset.
const addedTeam = !isCloud && !Array.isArray(db.team);
if (addedTeam) db.team = seedTeam(db.organisations[0]?.id || 'org-g29');
db.team ||= [];

/* Who is acting, for activity entries. Set by access.js (the signed-in member). */
let actorNameOf = () => db.user.name;
export const setActorResolver = (fn) => { actorNameOf = fn; };

/* ---- Revision: bumped by every write, so derived figures can be cached ---- */
let rev = 0;
/** Current data revision. js/services/ledger.js caches its index per revision. */
export const revision = () => rev;
/** Mark data as changed before commit(), when a write reads derived figures again. */
export const touch = () => { rev += 1; };

export const persistence = {
  /** 'demo' (this browser) or 'cloud' (Supabase company workspace). */
  mode: isCloud ? 'cloud' : 'demo',
  /** demo: 'restored' | 'fresh' | 'saved' | 'unavailable' | 'error'; cloud: 'loaded' | 'saving' | 'saved' | 'error' | 'conflict' */
  status: isCloud ? 'empty' : restored ? 'restored' : 'fresh',
  /** True when this visit generated the data from scratch (first visit, reset or new schema). */
  generated: !restored,
  savedAt: null,
  lastError: null,
  /** True once anyone changed this browser's copy (it then stops matching other devices). */
  get edited() { return edited; },
  /** The day the demo data was generated (YYYY-MM-DD). */
  seededOn,
};

/* Supabase mode: saving is handed to the workspace sync (cloudWorkspace.js). */
let remoteSaver = null;
/** Called by the workspace sync: `fn()` schedules a save of the whole workspace. */
export function setRemoteSaver(fn) { remoteSaver = fn; }

/**
 * Replace the whole dataset with a company workspace (Supabase mode), in
 * place, so every module holding `db` sees the new data.
 */
export function replaceData(next) {
  for (const key of Object.keys(db)) delete db[key];
  Object.assign(db, normaliseWorkspace(next));
  rev += 1;
}

function save() {
  if (isCloud) {
    if (!remoteSaver) return true; // nothing loaded yet
    remoteSaver();
    return true;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: SCHEMA_VERSION, anchor: new Date().toISOString(), seededOn, edited, db }));
    persistence.status = 'saved';
    persistence.savedAt = new Date().toISOString();
    persistence.lastError = null;
    return true;
  } catch (error) {
    persistence.status = error?.name === 'QuotaExceededError' ? 'error' : 'unavailable';
    persistence.lastError = error?.name === 'QuotaExceededError'
      ? 'Browser storage is full. Your latest change works for now but will be lost on refresh. Try smaller photos, or reset the demonstration data.'
      : 'This browser does not allow local storage, so changes last for this session only.';
    return false;
  }
}

/** Save without notifying listeners (bookkeeping such as a sign-in time). */
export const saveQuietly = () => save();

/** Forget the saved snapshot. The caller reloads the page afterwards. */
export function clearSavedData() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** Approximate bytes used by the saved snapshot (for Settings). */
export function savedSize() {
  try {
    return (localStorage.getItem(STORAGE_KEY) || '').length;
  } catch {
    return 0;
  }
}

/* ---------------------------------------------------------------------- */
/* Change notifications                                                    */
/* ---------------------------------------------------------------------- */

const listeners = new Set();

export function onDataChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Someone else changed the data (another tab in demo mode, another person in
 * Supabase mode) and it has already been loaded into `db`. Tell the pages to
 * redraw; nothing is saved, the change is already stored.
 */
export function notifyExternalChange(source) {
  rev += 1;
  listeners.forEach((fn) => fn({ type: 'external', source, external: true, saved: true, persistenceError: null }));
}

// Demo mode: another tab of this browser saved (e.g. an administrator
// resolved a request while a facility officer's tab was open). Load its copy
// in place, so this tab never shows, or saves back, out-of-date records.
if (!isCloud && typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    if (!event.newValue) { window.location.reload(); return; } // reset in another tab
    try {
      const snap = JSON.parse(event.newValue);
      if (snap?.version !== SCHEMA_VERSION || !snap.db?.properties) return;
      for (const key of Object.keys(db)) delete db[key];
      Object.assign(db, snap.db);
      edited = Boolean(snap.edited);
      notifyExternalChange('tab');
    } catch (error) {
      console.warn('[FIE] Changes from another tab could not be read.', error);
    }
  });
}

/**
 * Persist and notify. Every write in the service layer ends with commit().
 * The event carries `saved: false` when the browser refused to store it.
 */
export function commit(event) {
  rev += 1;
  // Automatic upkeep (event.system) is not someone changing the data.
  if (!event?.system) edited = true;
  const saved = save();
  listeners.forEach((fn) => fn({ ...event, saved, persistenceError: saved ? null : persistence.lastError }));
}

/* ---------------------------------------------------------------------- */
/* Shared helpers for the service modules                                  */
/* ---------------------------------------------------------------------- */

/**
 * Services stay asynchronous (their callers await them, as they will a real
 * API), but the data is already in memory, so they only yield a turn: no
 * simulated network delay. The ms argument is kept for the call sites and ignored.
 */
export const latency = () => new Promise((resolve) => setTimeout(resolve, 0));
export const clone = (value) => structuredClone(value);
export const byId = (list, id) => list.find((item) => item.id === id) || null;
export const isLive = (record) => record && !record.archivedAt;

/** Identifiers shaped like the UUIDs Supabase will issue, with a readable prefix. */
export function newId(prefix) {
  const uuid = globalThis.crypto?.randomUUID?.()
    || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  return `${prefix}-${uuid}`;
}

/** Append to the activity log (newest first). */
export function logActivity({ organisationId, propertyId, type, title, detail = '', amount, unitId, tenantId, leaseId }) {
  db.activities.unshift({
    id: newId('act'),
    type,
    organisationId,
    propertyId,
    unitId: unitId || null,
    ...(tenantId ? { tenantId } : {}),
    ...(leaseId ? { leaseId } : {}),
    at: new Date().toISOString(),
    title,
    detail,
    actor: actorNameOf(),
    ...(amount ? { amount } : {}),
  });
}

// Save the first time, so a refresh shows the same generated portfolio.
if (!isCloud && (!restored || addedTeam)) save();
