/**
 * Hostel gender controls: who a hostel or room is for (girls, boys, mixed),
 * colour coded pink / blue / grey (catalog HOSTEL_GENDERS).
 *
 *   genderSwitch   segmented buttons to change it (data-set-gender="…")
 *   genderFilter   segmented filter for room lists (data-gender-filter="…")
 */

import { html } from '../utils/dom.js';
import * as repo from '../services/repository.js';

const dot = (color) => html`<span class="gender-dot" style="--g:${color}" aria-hidden="true"></span>`;

/**
 * value: the current setting ('female' | 'male' | 'mixed', or '' = as the hostel).
 * inherit: offer "As hostel" (rooms); hostelGender: the hostel's own setting, for its label.
 */
export function genderSwitch({ value = '', inherit = false, hostelGender = 'mixed', label = 'Room for', disabled = false } = {}) {
  const G = repo.catalog.HOSTEL_GENDERS;
  const choices = [
    ...Object.entries(G).map(([k, g]) => [k, g.label, g.color]),
    ...(inherit ? [['', `As hostel (${G[hostelGender]?.label || 'Mixed'})`, G[hostelGender]?.color || G.mixed.color]] : []),
  ];
  return html`
    <div class="segmented segmented--gender" role="group" aria-label="${label}">
      ${choices.map(([k, text, color]) => html`<button class="segmented__option" type="button" data-set-gender="${k}" aria-pressed="${k === value}" ${disabled ? 'disabled' : ''}>${dot(color)}${text}</button>`)}
    </div>`;
}

/** current: 'all' | 'female' | 'male' | 'mixed'; counts: { all, female, male, mixed } */
export function genderFilter(current, counts, { noun = 'rooms' } = {}) {
  const G = repo.catalog.HOSTEL_GENDERS;
  const items = [['all', 'All', null], ...Object.entries(G).map(([k, g]) => [k, g.label, g.color])];
  return html`
    <div class="segmented segmented--gender" role="group" aria-label="Show ${noun} for">
      ${items.map(([k, text, color]) => html`<button class="segmented__option" type="button" data-gender-filter="${k}" aria-pressed="${k === current}">${color ? dot(color) : ''}${text} <span class="tab__count">${counts[k] ?? 0}</span></button>`)}
    </div>`;
}

export const GENDER_FILTERS = ['all', 'female', 'male', 'mixed'];
