/**
 * Property card — portfolio grid item. The property name is a link
 * stretched over the whole card; an optional "…" menu sits above it (a
 * button can't live inside a link).
 */

import { html } from '../utils/dom.js';
import { number, percent, money } from '../utils/format.js';
import { icon } from './icons.js';
import { meter } from './ui.js';

export function propertyCard(p, { menu = false } = {}) {
  const s = p.stats;
  return html`
    <article class="property-card ${p.archived ? 'is-archived' : ''}">
      <div class="property-card__media">
        <img src="${p.image}" alt="" loading="lazy" decoding="async" width="640" height="400">
        <div class="property-card__overlay">
          <span class="glass-tag">${p.typeLabel}</span>
          ${p.archived ? html`<span class="glass-tag">Archived</span>`
            : !s.units ? html`<span class="glass-tag">No units yet</span>`
            : html`<span class="glass-tag num">${percent(s.occupancyRate, 0)} let</span>`}
        </div>
      </div>
      <div class="property-card__body">
        <div>
          <h3 class="property-card__name"><a class="property-card__link" href="#/properties/${p.id}">${p.name}</a></h3>
          <p class="property-card__loc">${icon('pin', 13)} ${p.location}</p>
          ${s.priceRange ? html`<p class="property-card__price num">${money(s.priceRange.min, { whole: true })}${s.priceRange.max > s.priceRange.min ? ` – ${money(s.priceRange.max, { whole: true })}` : ''}<span> / ${s.priceRange.per}</span></p>`
            : p.listing?.priceLabel ? html`<p class="property-card__price num">${p.listing.priceLabel}<span> · ${p.listing.status || 'Listed'}</span></p>` : ''}
        </div>
        <div class="property-card__stats">
          <div>
            <div class="property-card__stat-label">${s.units === 1 ? 'Unit' : 'Units'}</div>
            <div class="property-card__stat-value">${number(s.units)}</div>
          </div>
          <div>
            <div class="property-card__stat-label">Occupied</div>
            <div class="property-card__stat-value">${number(s.occupied)}</div>
          </div>
          <div>
            <div class="property-card__stat-label">Vacant</div>
            <div class="property-card__stat-value ${s.vacant ? 'text-danger' : ''}">${number(s.vacant)}</div>
          </div>
        </div>
        <div class="property-card__occ">
          <div class="property-card__occ-row">
            <span>Occupancy</span>
            <span class="num">${percent(s.occupancyRate)}${s.maintenance ? html` · ${s.maintenance} in maintenance` : ''}</span>
          </div>
          ${meter(s.occupancyRate, { label: `${p.name} occupancy` })}
        </div>
      </div>
      ${menu ? html`<button class="icon-btn icon-btn--sm property-card__menu" type="button" data-property-menu="${p.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Actions for ${p.name}">${icon('more', 18)}</button>` : ''}
    </article>`;
}

export function addPropertyCard() {
  return html`
    <button class="property-card property-card--add" type="button" data-action="add-property">
      <span class="empty__icon">${icon('plus', 22)}</span>
      <span class="h3">Add a property</span>
      <span class="meta">Create buildings, floors and units</span>
    </button>`;
}
