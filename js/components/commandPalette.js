/**
 * Command palette (⌘K) — search properties, units and tenants, jump to
 * pages and run quick actions. Fully keyboard-driven.
 *
 * Tenants and units show a preview of everything about the selected result
 * (contact, tenancy, rent, balance, open issues) with direct links; choosing
 * the result opens its full page.
 */

import { html, escapeHTML, raw } from '../utils/dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { NAV_ITEMS, navFlags } from '../navigation.js';
import { can } from '../services/repository.js';
import * as repo from '../services/repository.js';
import { money, date } from '../utils/format.js';
import { unitName } from '../utils/unitName.js';

const FREQ = { daily: 'day', monthly: 'month', quarterly: 'quarter', biannual: 'half-year', annual: 'year', academic: 'academic year' };
const tel = (phone) => `tel:${phone.replace(/\s/g, '')}`;
const kv = (rows) => html`<dl class="palette__kv">${rows.filter(([, v]) => v).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;

function tenantPreview(t) {
  return html`
    <p class="eyebrow">${t.typeLabel} · ${t.statusLabel}</p>
    <h3 class="palette__preview-title">${t.name}</h3>
    ${kv([
      ['Contact', t.contactName],
      ['Phone', t.phone ? html`<a href="${tel(t.phone)}">${t.phone}</a>` : null],
      ['Other phone', t.otherPhone],
      ['Email', t.email ? html`<a href="mailto:${t.email}">${t.email}</a>` : null],
      ['ID', t.idLabel],
      ['Work', [t.occupation, t.employer].filter(Boolean).join(' · ')],
      ['Emergency', t.emergency],
    ])}
    <p class="eyebrow palette__preview-section">Tenancy</p>
    ${t.unitId ? kv([
      ['Lives in', html`<a href="#/properties/${t.propertyId}/units/${t.unitId}">${unitName(t.unitLabel)}</a> · <a href="#/properties/${t.propertyId}">${t.propertyName}</a>`],
      ['Lease', can('leases') ? html`<a href="#/leases/${t.leaseId}">${date(t.leaseStart)} – ${date(t.leaseEnd)}</a> · ${t.leaseStatus}` : `${date(t.leaseStart)} – ${date(t.leaseEnd)} · ${t.leaseStatus}`],
      ['Rent', t.rent && (can('finance') || can('leases')) ? `${money(t.rent)} a month` : null],
      ['Tenant since', t.moveInDate ? date(t.moveInDate) : null],
      ['Leases held', String(t.leaseCount)],
      ['Open issues', t.openIssues ? String(t.openIssues) : null],
    ]) : html`<p class="meta">No lease yet.</p>`}
    ${can('finance') ? html`<p class="eyebrow palette__preview-section">Account</p>
    ${kv([
      ['Balance due', html`<span class="${t.balance ? 'text-danger' : 'text-success'}">${t.balance ? money(t.balance) : 'Paid up'}</span>`],
      ['Overdue', t.overdue ? html`<span class="text-danger">${money(t.overdue)}</span>` : null],
    ])}` : ''}
    <div class="palette__preview-links">
      <a class="btn btn--primary btn--sm" href="#/tenants/${t.id}">Full profile</a>
      ${can('finance') ? html`<a class="btn btn--secondary btn--sm" href="#/tenants/${t.id}?tab=financial">Payments &amp; balance</a>` : ''}
      ${t.leaseId && can('leases') ? html`<a class="btn btn--ghost btn--sm" href="#/leases/${t.leaseId}">Lease</a>` : ''}
    </div>`;
}

function unitPreview(u) {
  return html`
    <p class="eyebrow">${u.typeLabel} · ${u.statusLabel}</p>
    <h3 class="palette__preview-title">${unitName(u.label)}</h3>
    ${kv([
      ['Property', html`<a href="#/properties/${u.propertyId}">${u.propertyName}</a>`],
      ['Placement', u.placement],
      ['Rooms', [u.bedrooms != null ? `${u.bedrooms} bed` : '', u.bathrooms != null ? `${u.bathrooms} bath` : '', u.sizeSqm ? `${u.sizeSqm} m²` : ''].filter(Boolean).join(' · ')],
      ['Rent', u.rent ? `${money(u.rent)} a ${FREQ[u.rentFrequency] || 'month'}` : null],
    ])}
    <p class="eyebrow palette__preview-section">Tenant</p>
    ${u.tenantId ? kv([
      ['Name', can('tenants') ? html`<a href="#/tenants/${u.tenantId}">${u.tenantName}</a>` : u.tenantName],
      ['Phone', u.tenantPhone ? html`<a href="${tel(u.tenantPhone)}">${u.tenantPhone}</a>` : null],
      ['Lease', u.leaseId ? (can('leases') ? html`<a href="#/leases/${u.leaseId}">${date(u.leaseStart)} – ${date(u.leaseEnd)}</a>` : `${date(u.leaseStart)} – ${date(u.leaseEnd)}`) : null],
      ['Balance due', !can('finance') ? null : html`<span class="${u.balance ? 'text-danger' : 'text-success'}">${u.balance ? money(u.balance) : 'Paid up'}</span>`],
    ]) : html`<p class="meta">${u.status === 'maintenance' ? 'Off the market for maintenance.' : 'No current tenant.'}</p>`}
    <p class="eyebrow palette__preview-section">Maintenance</p>
    ${u.issues.length ? html`<ul class="palette__issues">${u.issues.map((m) => html`<li><a href="#/properties/${u.propertyId}/units/${u.id}?issue=${m.id}">${m.title}</a> <span class="meta">${m.status.replace('_', ' ')}${m.blocks ? ' · off the market' : ''}</span></li>`)}</ul>` : html`<p class="meta">No open issues.</p>`}
    <div class="palette__preview-links">
      <a class="btn btn--primary btn--sm" href="#/properties/${u.propertyId}/units/${u.id}">Open unit</a>
      ${u.tenantId && can('tenants') ? html`<a class="btn btn--secondary btn--sm" href="#/tenants/${u.tenantId}">Tenant profile</a>` : ''}
    </div>`;
}

function highlight(text, query) {
  const safe = escapeHTML(text);
  if (!query) return raw(safe);
  const q = escapeHTML(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return raw(safe.replace(new RegExp(`(${q})`, 'ig'), '<mark>$1</mark>'));
}

/**
 * openCommandPalette({ orgId, initialQuery, actions: [{ id, label, icon, run }], navigate })
 */
export function openCommandPalette({ orgId, initialQuery = '', actions = [], navigate }) {
  let items = [];
  let selected = 0;
  let requestId = 0;

  const dialog = openModal({
    label: 'Search',
    className: 'palette',
    body: html`
      <div class="palette__input-row">
        ${icon('search', 20)}
        <input class="palette__input" type="search" placeholder="Search tenants, phone numbers, units, rooms or properties…" aria-label="Search" autocomplete="off" spellcheck="false" autofocus value="${initialQuery}" role="combobox" aria-expanded="true" aria-controls="palette-results" aria-autocomplete="list">
        <button class="icon-btn icon-btn--bare icon-btn--sm" type="button" data-modal-close aria-label="Close search">${icon('close', 16)}</button>
      </div>
      <div class="palette__body">
        <div class="palette__results" id="palette-results" role="listbox" aria-label="Results"></div>
        <aside class="palette__preview" aria-label="Preview" aria-live="polite" hidden></aside>
      </div>
      <div class="palette__foot">
        <span><span class="kbd">↑</span> <span class="kbd">↓</span> to navigate</span>
        <span><span class="kbd">↵</span> to open</span>
        <span><span class="kbd">esc</span> to close</span>
      </div>`,
  });

  // The modal body has its own padding; the palette wants edge-to-edge.
  dialog.body.style.padding = '0';

  const input = dialog.element.querySelector('.palette__input');
  const results = dialog.element.querySelector('.palette__results');
  const preview = dialog.element.querySelector('.palette__preview');
  const shell = dialog.element.classList.contains('palette') ? dialog.element : dialog.element.querySelector('.palette') || dialog.element;

  function showPreview() {
    const item = items[selected];
    const has = items.some((i) => i.preview);
    shell.classList.toggle('palette--wide', has);
    preview.hidden = !has;
    if (!has) return;
    preview.innerHTML = item?.preview
      ? String(item.preview.kind === 'tenant' ? tenantPreview(item.preview) : unitPreview(item.preview))
      : String(html`<p class="meta" style="padding:var(--space-4)">Select a tenant or unit to see everything about it here.</p>`);
  }
  // Links in the preview navigate by hash; close the palette as they do.
  preview.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#/"]');
    if (!link) return;
    event.preventDefault();
    dialog.close();
    navigate(link.getAttribute('href'));
  });

  function renderResults(groups, query) {
    items = groups.flatMap((g) => g.items);
    selected = Math.min(selected, Math.max(0, items.length - 1));
    let index = -1;
    results.innerHTML = items.length
      ? String(html`${groups.filter((g) => g.items.length).map((g) => html`
          <div class="palette__group-label eyebrow">${g.label}</div>
          ${g.items.map((item) => {
            index += 1;
            return html`
              <button class="palette__item" type="button" role="option" id="palette-opt-${index}" data-index="${index}" aria-selected="${index === selected}">
                <span class="palette__item-icon" ${item.face ? html`data-face="${decodeURIComponent(item.face)}"` : ''}>${icon(item.icon, 16)}</span>
                <span class="grow">
                  <span class="list-row__title" style="display:block">${highlight(item.title, query)}</span>
                  ${item.subtitle ? html`<span class="list-row__sub" style="display:block">${item.subtitle}</span>` : ''}
                </span>
                ${icon('arrowRight', 15)}
              </button>`;
          })}`)}`)
      : String(html`<div class="empty"><div class="empty__title">No results for “${query}”</div><p class="empty__text">Try a property name, unit number such as A-302, a tenant name or a phone number.</p></div>`);
    input.setAttribute('aria-activedescendant', items.length ? `palette-opt-${selected}` : '');
    showPreview();
  }

  async function update() {
    const query = input.value.trim();
    const id = ++requestId;
    const q = query.toLowerCase();

    const pages = NAV_ITEMS
      .filter((n) => (!n.module || can(n.module)) && (!n.flag || navFlags[n.flag]))
      .filter((n) => !q || n.label.toLowerCase().includes(q))
      .map((n) => ({ title: n.label, subtitle: 'Go to page', icon: n.icon, href: n.href }));

    const quick = actions
      .filter((a) => !q || a.label.toLowerCase().includes(q))
      .map((a) => ({ title: a.label, subtitle: 'Quick action', icon: a.icon, run: a.run }));

    if (!q) {
      renderResults([{ label: 'Quick actions', items: quick }, { label: 'Pages', items: pages }], '');
      return;
    }

    const found = await repo.search(orgId, query);
    if (id !== requestId) return; // a newer keystroke superseded this one

    renderResults([
      { label: 'Tenants', items: found.tenants.map((r) => ({ ...r, icon: 'user', face: /^#\/tenants\/([^/?]+)/.exec(r.href || '')?.[1] || '' })) },
      { label: 'Units & rooms', items: found.units.map((r) => ({ ...r, icon: 'door' })) },
      { label: 'Properties', items: found.properties.map((r) => ({ ...r, icon: 'building' })) },
      { label: 'Pages', items: pages },
      { label: 'Quick actions', items: quick },
    ], query);
  }

  function choose(index) {
    const item = items[index];
    if (!item) return;
    dialog.close();
    if (item.run) item.run();
    else if (item.href) navigate(item.href);
  }

  function move(delta) {
    if (!items.length) return;
    selected = (selected + delta + items.length) % items.length;
    results.querySelectorAll('.palette__item').forEach((el) => {
      const on = Number(el.dataset.index) === selected;
      el.setAttribute('aria-selected', String(on));
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
    input.setAttribute('aria-activedescendant', `palette-opt-${selected}`);
    showPreview();
  }

  input.addEventListener('input', () => {
    selected = 0;
    update();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
    if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
    if (event.key === 'Enter') { event.preventDefault(); choose(selected); }
  });
  results.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-index]');
    if (btn) choose(Number(btn.dataset.index));
  });
  results.addEventListener('pointermove', (event) => {
    const btn = event.target.closest('[data-index]');
    if (btn && Number(btn.dataset.index) !== selected) move(Number(btn.dataset.index) - selected);
  });

  update();
  requestAnimationFrame(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  return dialog;
}
