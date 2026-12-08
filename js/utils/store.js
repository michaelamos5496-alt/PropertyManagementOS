/**
 * Minimal reactive UI state (not business data — that lives behind
 * js/services/repository.js). Selected keys persist to localStorage.
 */

const STORAGE_KEY = 'estateos.ui.v1';
const PERSISTED = ['sidebarCollapsed', 'organisationId', 'readNotificationIds', 'preferences'];

const defaults = {
  sidebarCollapsed: false,
  navOpen: false,
  organisationId: null,
  readNotificationIds: [],
  preferences: {
    compactNumbers: false,
    showDemoBanner: true,
  },
};

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      ...defaults,
      ...saved,
      preferences: { ...defaults.preferences, ...(saved.preferences || {}) },
    };
  } catch {
    return { ...defaults };
  }
}

let state = load();
const listeners = new Set();

function persist() {
  try {
    const subset = Object.fromEntries(PERSISTED.map((key) => [key, state[key]]));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(subset));
  } catch {
    /* storage may be unavailable (private mode) — UI state simply won't persist */
  }
}

export const store = {
  get: () => state,

  set(patch) {
    const prev = state;
    state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
    persist();
    listeners.forEach((fn) => fn(state, prev));
  },

  /** Subscribe to changes; returns unsubscribe. */
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
