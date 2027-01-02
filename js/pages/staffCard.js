/**
 * Staff ID cards: #/team/:id/card, or #/team/all/card for everyone active.
 * Front and back side by side at the size of a bank card (54 x 86 mm), three
 * people to an A4 page: cut round the pair, fold down the middle, laminate.
 * The name and staff ID are the ones a tenant sees in their portal.
 */
import { html, delegate, createCleanup } from '../utils/dom.js';
import { monthYear, pluralize, initials } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { FIE_ICON } from '../components/brand.js';
import { notFoundPage } from '../components/financeViews.js';

const PER_PAGE = 3;

const cardPair = (m, org) => html`
  <div class="id-pair" data-id-card="${m.id}">
    <section class="id-card" aria-label="Front of the card for ${m.name}">
      <header class="id-card__org"><img src="${org.logo || FIE_ICON}" alt=""><span>${org.name}</span></header>
      ${m.photo ? html`<img class="id-card__photo" src="${m.photo}" alt="Photo of ${m.name}">` : html`<span class="id-card__photo id-card__photo--none">${initials(m.name)}</span>`}
      <p class="id-card__name ${m.name.length > 24 ? 'id-card__name--long' : ''}">${m.name}</p>
      <p class="id-card__job">${m.jobTitle}</p>
      <p class="id-card__no"><span>Staff ID</span><strong class="${m.staffId?.length > 12 ? 'is-long' : ''}">${m.staffId || 'Not set'}</strong></p>
    </section>
    <section class="id-card id-card--back" aria-label="Back of the card for ${m.name}">
      <h2>Before you let anyone in</h2>
      <p>Check that the name and staff ID on this card match the visit in your tenant portal.</p>
      <p>If they don’t match, don’t let the person in. Report it in the portal${org.phone ? html` or call <strong>${org.phone}</strong>` : ' or call the office'}.</p>
      <footer>
        <p>This card belongs to ${org.name}. If you find it, please return it${org.address ? html` to ${org.address}` : ' to the office'}.</p>
        <p>Issued ${monthYear(new Date())}</p>
      </footer>
    </section>
  </div>`;

export default async function staffCardPage({ params, orgId }) {
  const all = params.id === 'all';
  const people = all ? await repo.listTeam(orgId, { status: 'active' }) : [await repo.getMember(params.id)].filter(Boolean);
  if (!people.length) return notFoundPage('Team member', '#/team', 'Team & access');
  const org = repo.companyProfile(orgId);
  const [one] = people;
  const back = all ? '#/team' : `#/team/${one.id}`;
  const breadcrumbs = [{ label: 'Team & access', href: '#/team' }, ...(all ? [] : [{ label: one.name, href: back }]), { label: all ? 'ID cards' : 'ID card' }];
  const manage = repo.can('team', 'manage');

  if (one.status !== 'active') {
    return {
      title: 'ID card',
      breadcrumbs,
      html: html`<div class="notice notice--warning" role="status">${icon('lock', 16)}<span>${one.name} is suspended, so there is no ID card to print. Ask for the old card back. <a href="${back}">Back to the profile</a></span></div>`,
    };
  }

  const noPhoto = people.filter((m) => !m.photo);
  const pages = Array.from({ length: Math.ceil(people.length / PER_PAGE) }, (_x, i) => people.slice(i * PER_PAGE, (i + 1) * PER_PAGE));
  return {
    title: all ? 'Staff ID cards' : `ID card for ${one.name}`,
    breadcrumbs,
    actions: [{ id: 'print', label: 'Print', icon: 'print', variant: 'primary' }],
    onAction(id) { if (id === 'print') window.print(); },
    html: html`
      <section class="page-head"><div>
        <p class="page-head__meta">${all ? pluralize(people.length, 'person', 'people') : one.jobTitle}</p>
        <h1 class="display page-head__title">${all ? 'Staff ID cards' : `ID card for ${one.name}`}</h1>
        <p class="page-head__lede">Print on A4 at 100% size. Cut round each pair, fold it down the middle and laminate it.</p>
      </div></section>
      <div class="doc-toolbar no-print" style="margin-top:var(--space-5)">
        <a class="btn btn--ghost btn--sm" href="${back}">${icon('chevronLeft', 15)} Back</a>
        <button class="btn btn--primary btn--sm" type="button" data-print>${icon('print', 15)} Print</button>
      </div>
      ${noPhoto.length ? html`<div class="notice notice--warning no-print" role="status" data-no-photo>${icon('image', 16)}<span>${all ? `No photo yet: ${noPhoto.map((m) => m.name).join(', ')}.` : `${one.name} has no photo yet.`} ${manage ? html`Add one on ${all ? 'each person’s' : html`<a href="${back}">their</a>`} profile so tenants can see it is the right person.` : 'Ask an owner or manager to add one.'}</span></div>` : ''}
      <div class="id-sheet print-root">${pages.map((list) => html`<div class="id-page">${list.map((m) => cardPair(m, org))}</div>`)}</div>`,
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-print]', () => window.print()));
      return cleanup.run;
    },
  };
}
