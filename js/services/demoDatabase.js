/**
 * Demo database: the in-browser stand-in for Supabase.
 *
 * Phase 2 keeps the demonstration dataset in this browser's localStorage so
 * changes (new properties, buildings, floors, rooms, payments…) survive a
 * page refresh. This is LOCAL persistence only: nothing leaves the browser,
 * there is no server, and nothing here is secure storage. Clearing site data
 * or "Reset demonstration data" in Settings starts over.
 *
 * Only js/services/*.js may import this module. Pages and components talk
 * to js/services/repository.js.
 */

import { generateDemoDatabase } from '../data/generate.js';

const STORAGE_KEY = 'estateos.demo-db';
/** Bump when the shape of generated data changes, to discard old snapshots. */
const SCHEMA_VERSION = 4; // 4: unit variants, G29 client portfolio
const DAY = 86400000;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** Only fields that hold dates move; names and notes are never touched. */
const DATE_KEYS = new Set(['at', 'period', 'scheduledFor', 'moveInDate', 'startDate', 'endDate', 'dueDate']);
const isDateKey = (key) => DATE_KEYS.has(key) || key.endsWith('At');

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/**
 * Move every date in the dataset forward by `days`, so a snapshot saved last
 * week still shows "this month's" rent and "upcoming" lease expiries.
 * The whole timeline moves together, so relationships stay consistent.
 */
function shiftDates(value, days) {
  if (!days) return value;
  const ms = days * DAY;
  const walk = (node) => {
    if (Array.isArray(node)) {
      node.forEach((item) => item && typeof item === 'object' && walk(item));
      return;
    }
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (typeof v === 'string' && isDateKey(key) && ISO_DATE.test(v)) node[key] = shiftOne(v);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  const shiftOne = (s) => {
    if (s.length === 10) {
      const [y, m, d] = s.split('-').map(Number);
      const t = new Date(Date.UTC(y, m - 1, d) + ms);
      return t.toISOString().slice(0, 10);
    }
    return new Date(new Date(s).getTime() + ms).toISOString();
  };
  walk(value);
  return value;
}

function readSnapshot() {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw);
    if (snap?.version !== SCHEMA_VERSION || !snap.db?.properties) return null;
    const days = Math.round((startOfDay(new Date()) - startOfDay(new Date(snap.anchor))) / DAY);
    return { db: shiftDates(snap.db, days), shifted: days };
  } catch (error) {
    console.warn('[EstateOS] Saved demo data could not be read and was ignored.', error);
    return null;
  }
}

const restored = readSnapshot();

/** The live dataset. Mutated only by the service modules. */
export const db = restored?.db || generateDemoDatabase(new Date());
db.variants ||= [];

export const persistence = {
  /** 'restored' | 'fresh' | 'unavailable' | 'error' */
  status: restored ? 'restored' : 'fresh',
  /** True when this visit generated the data from scratch (first visit, reset or new schema). */
  generated: !restored,
  savedAt: null,
  lastError: null,
};

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: SCHEMA_VERSION, anchor: new Date().toISOString(), db }));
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
 * Persist and notify. Every write in the service layer ends with commit().
 * The event carries `saved: false` when the browser refused to store it.
 */
export function commit(event) {
  const saved = save();
  listeners.forEach((fn) => fn({ ...event, saved, persistenceError: saved ? null : persistence.lastError }));
}

/* ---------------------------------------------------------------------- */
/* Shared helpers for the service modules                                  */
/* ---------------------------------------------------------------------- */

/** Simulated latency, so loading and busy states are exercised honestly. */
export const latency = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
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
export function logActivity({ organisationId, propertyId, type, title, detail = '', amount, unitId }) {
  db.activities.unshift({
    id: newId('act'),
    type,
    organisationId,
    propertyId,
    unitId: unitId || null,
    at: new Date().toISOString(),
    title,
    detail,
    actor: db.user.name,
    ...(amount ? { amount } : {}),
  });
}

// Save the first time, so a refresh shows the same generated portfolio.
if (!restored) save();
