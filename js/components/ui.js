/**
 * Small presentational building blocks shared across pages.
 * Each returns SafeHTML from the `html` tag.
 */

import { html } from '../utils/dom.js';
import { initials, percent } from '../utils/format.js';
import { icon } from './icons.js';

/* ---- Status vocabularies (label + tone; colour is never used alone) --- */

export const UNIT_STATUS = {
  occupied: { label: 'Occupied', tone: 'success' },
  vacant: { label: 'Vacant', tone: 'danger' },
  maintenance: { label: 'Under maintenance', tone: 'warning' },
  reserved: { label: 'Reserved', tone: 'info' },
};

export const LEASE_STATUS = {
  upcoming: { label: 'Starts soon', tone: 'info' },
  active: { label: 'Active', tone: 'success' },
  expiring: { label: 'Expiring soon', tone: 'warning' },
  notice: { label: 'Ending early', tone: 'warning' },
  expired: { label: 'Expired', tone: 'danger' },
  renewed: { label: 'Renewed', tone: 'plain' },
  terminated: { label: 'Terminated', tone: 'plain' },
  cancelled: { label: 'Cancelled', tone: 'plain' },
};

export const TENANT_STATUS = {
  current: { label: 'Current tenant', tone: 'success' },
  upcoming: { label: 'Moving in', tone: 'info' },
  applicant: { label: 'Applicant', tone: 'accent' },
  past: { label: 'Former tenant', tone: 'plain' },
  archived: { label: 'Archived', tone: 'plain' },
};

/** Rent charge statuses (derived by js/services/ledger.js). */
export const CHARGE_STATUS = {
  upcoming: { label: 'Upcoming', tone: 'plain' },
  unpaid: { label: 'Unpaid', tone: 'info' },
  partial: { label: 'Partially paid', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
  overdue: { label: 'Overdue', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'plain' },
};

export const MAINTENANCE_STATUS = {
  open: { label: 'Open', tone: 'danger' },
  in_progress: { label: 'In progress', tone: 'warning' },
  scheduled: { label: 'Scheduled', tone: 'info' },
  resolved: { label: 'Resolved', tone: 'success' },
};

/** Icon and tone for each activity type (overview, property and unit timelines). */
export const ACTIVITY_ICONS = {
  payment: ['wallet', 'success'],
  lease: ['lease', 'info'],
  maintenance: ['wrench', 'warning'],
  resolved: ['checkCircle', 'success'],
  inspection: ['inspection', 'info'],
  document: ['file', 'info'],
  property: ['building', 'info'],
  structure: ['layers', 'info'],
  unit: ['door', 'info'],
  archive: ['archive', 'warning'],
  tenant: ['user', 'info'],
  restore: ['restore', 'info'],
  delete: ['trash', 'warning'],
  charge: ['receipt', 'info'],
  adjustment: ['sliders', 'warning'],
  reversal: ['reverse', 'danger'],
  deposit: ['key', 'info'],
  expense: ['coins', 'warning'],
};

export const PRIORITY = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export function badge(label, tone = '') {
  return html`<span class="badge ${tone ? `badge--${tone}` : ''}">${label}</span>`;
}

export function statusBadge(map, key) {
  const entry = map[key] || { label: key, tone: '' };
  return badge(entry.label, entry.tone);
}

export function priorityTag(priority) {
  return html`<span class="priority priority--${priority}"><span class="priority__bars" aria-hidden="true"><i></i><i></i><i></i></span>${PRIORITY[priority] || priority}</span>`;
}

const AVATAR_TONES = [
  'linear-gradient(145deg, #7E9C8A, #4F6F5D)',
  'linear-gradient(145deg, #A9B9C9, #5E7690)',
  'linear-gradient(145deg, #CDAF8E, #93704E)',
  'linear-gradient(145deg, #B7A3BE, #7A6384)',
  'linear-gradient(145deg, #9FB8B0, #4F7A70)',
  'linear-gradient(145deg, #C9A29A, #8E5F55)',
];

export function avatar(name, { size = '', square = false, photo = null, tenant = '' } = {}) {
  let h = 0;
  for (const ch of name || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const bg = AVATAR_TONES[h % AVATAR_TONES.length];
  const face = photo ? html`<img class="avatar__photo" src="${photo}" alt="" loading="lazy" decoding="async">` : initials(name);
  return html`<span class="avatar ${size ? `avatar--${size}` : ''} ${square ? 'avatar--square' : ''} ${photo ? 'avatar--photo' : ''}" style="--avatar-bg:${bg}" ${tenant ? html`data-face="${tenant}"` : ''} aria-hidden="true">${face}</span>`;
}

export function meter(rate, { label } = {}) {
  const tone = rate >= 0.85 ? 'good' : rate >= 0.65 ? 'warn' : 'low';
  return html`<div class="meter meter--${tone}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(rate * 100)}" aria-label="${label || 'Occupancy'}: ${percent(rate)}"><div class="meter__fill" style="--value:${(rate * 100).toFixed(1)}%"></div></div>`;
}

export function emptyState({ iconName = 'info', title, text = '', action = '' }) {
  return html`
    <div class="empty">
      <div class="empty__icon">${icon(iconName, 22)}</div>
      <div class="empty__title">${title}</div>
      ${text ? html`<p class="empty__text">${text}</p>` : ''}
      ${action}
    </div>`;
}

export function cardHead(title, tools = '') {
  return html`
    <div class="card__head">
      <h3 class="card__title">${title}</h3>
      ${tools ? html`<div class="card__tools">${tools}</div>` : ''}
    </div>`;
}

/** Icon button that navigates — used for "expand" affordances on cards. */
export function expandLink(href, label) {
  return html`<a class="icon-btn icon-btn--bare icon-btn--sm" href="${href}" aria-label="${label}" title="${label}">${icon('expand', 15)}</a>`;
}

export function skeletonCards(count = 4, height = 180) {
  return html`<div class="grid grid--4">${Array.from({ length: count }, () => html`<div class="skeleton" style="height:${height}px;border-radius:var(--radius-xl)"></div>`)}</div>`;
}

export function pageSkeleton() {
  return html`
    <div class="page-head"><div style="width:100%"><div class="skeleton" style="height:14px;width:160px;margin-bottom:14px;background:rgba(255,255,255,.18)"></div><div class="skeleton" style="height:52px;width:min(420px,80%);background:rgba(255,255,255,.18)"></div></div></div>
    ${skeletonCards(4, 200)}`;
}
