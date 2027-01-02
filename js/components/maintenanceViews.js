/**
 * Maintenance issue views shared by the maintenance list, the unit page and
 * the property's Maintenance tab.
 *
 *  - issueHref(m): where a request opens (its room, or the property's
 *    Maintenance tab for common areas), with ?issue=<id> to show it in full;
 *  - issueCard(m): the full problem, its status and the unit's readiness,
 *    with controls to change the status and whether it takes the unit out
 *    of service;
 *  - bindIssueCard(root, cleanup): wires those controls.
 */

import { html, delegate } from '../utils/dom.js';
import { money, date, timeAgo } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from './icons.js';
import { statusBadge, priorityTag, MAINTENANCE_STATUS, UNIT_STATUS } from './ui.js';
import { toast } from './toast.js';
import { mountPhotos } from './tenantPhotos.js';
import { unitName } from '../utils/unitName.js';
import { VISIT_TIMES, REPORT_TEXT, openReports, visitWhen, replyState } from '../utils/visit.js';

export const issueHref = (m) => (m.unitId
  ? `#/properties/${m.propertyId}/units/${m.unitId}?issue=${m.id}`
  : `#/properties/${m.propertyId}?tab=maintenance&issue=${m.id}`);

function readinessText(m) {
  if (!m.unitId) return 'Common area: no room’s availability is affected.';
  const unit = `${unitName(m.unitLabel)}`;
  if (m.unitStatus === 'occupied') {
    return m.blocksOccupancy
      ? `${unit} is let${m.tenantName ? ` to ${m.tenantName}` : ''}. If the tenancy ends before this is resolved, the unit goes off the market until it is.`
      : `${unit} is let${m.tenantName ? ` to ${m.tenantName}` : ''}; its availability doesn’t change.`;
  }
  if (m.blocksOccupancy && m.status !== 'resolved') return `${unit} is off the market (under maintenance) until this is resolved.`;
  if (m.blocksOccupancy) return `Resolved: ${unit} is available to let again.`;
  return `${unit} stays available to let while this is worked on.`;
}

/** What the tenant said about the planned visit, in a few words; '' if nothing (or about an earlier plan). */
export function visitAnswer(m) {
  const state = m.status === 'resolved' ? null : replyState(m);
  if (!state) return '';
  if (state === 'agreed') return 'The visit is on the day the tenant asked for';
  return { home: 'The tenant accepted the date and will be home', enter: `The tenant accepted the date. They won’t be home, but ${m.visitReply.who ? `${m.visitReply.who} can` : 'you can'} go in`, change: `The tenant asks for another day: ${visitWhen(m.visitReply.day, m.visitReply.time)}` }[m.visitReply.answer] || '';
}
function visitNotice(m, editable) {
  const text = visitAnswer(m);
  if (!text) return '';
  const asks = replyState(m) === 'current' && m.visitReply.answer === 'change';
  return html`<div class="notice ${asks ? 'notice--warning' : ''}" style="margin-top:16px" data-visit-answer>${icon(asks ? 'calendar' : 'checkCircle', 16)}<span><strong>${text}</strong>${m.visitReply.note ? html`<br>“${m.visitReply.note}”` : ''}<br><span class="subtle">Answered in the tenant portal ${timeAgo(m.visitReply.at)}</span>
    ${asks && editable ? html`<br><button class="btn btn--primary btn--sm" type="button" style="margin-top:10px" data-issue-accept="${m.id}" data-day="${m.visitReply.day}" data-time="${m.visitReply.time || ''}">Move the visit to this day</button>` : ''}</span></div>`;
}

/** What went wrong with a visit, as the tenant reported it, until someone here has dealt with it. */
function reportNotice(m, editable) {
  const list = m.status === 'resolved' ? [] : openReports(m);
  if (!list.length) return '';
  return html`<div class="notice notice--warning" role="status" style="margin-top:16px" data-visit-reports>${icon('alert', 16)}<span>
    ${list.map((r) => html`<span style="display:block;margin-bottom:8px"><strong>${REPORT_TEXT[r.kind]}</strong> · visit on ${visitWhen(r.forDay, r.forTime)}${r.who ? html`<br>They were told to expect ${r.who}${r.staffId ? ` (${r.staffId})` : ''}.` : ''}${r.note ? html`<br>“${r.note}”` : ''}<br><span class="subtle">Reported in the tenant portal ${timeAgo(r.at)}</span></span>`)}
    ${list.some((r) => r.kind === 'mismatch') ? html`<span style="display:block;margin-bottom:8px">Call the tenant now, and check who went. Permission to go in has been withdrawn.</span>` : ''}
    ${editable ? html`<button class="btn btn--primary btn--sm" type="button" data-issue-handled="${m.id}">I’ve dealt with this</button>` : ''}</span></div>`;
}

/** Who is coming: someone from the team (the tenant sees their name and staff ID) or a named contractor. */
function assignControls(m) {
  const people = repo.repairPeople(m);
  const now = m.assigneeId || (m.vendor ? 'typed' : '');
  const gone = now && !['typed', 'contractor'].includes(now) && !people.some((p) => p.id === now);
  return html`
    <label class="row gap-2" style="align-items:center">
      <span class="meta">Assigned to</span>
      <select class="input input--sm" data-issue-assignee="${m.id}" aria-label="Who is doing the work on ${m.title}" style="width:min(260px,100%)">
        <option value="" ${now ? '' : 'selected'}>Not assigned</option>
        ${now === 'typed' || gone ? html`<option value="${now}" selected disabled>${m.vendor}${gone ? ' (can’t be sent)' : ''}</option>` : ''}
        <optgroup label="Your team">${people.map((p) => html`<option value="${p.id}" ${p.id === now ? 'selected' : ''}>${[p.name, p.staffId].filter(Boolean).join(' · ')}</option>`)}</optgroup>
        <option value="contractor" ${now === 'contractor' ? 'selected' : ''}>Outside contractor…</option>
      </select>
    </label>
    <label class="row gap-2" style="align-items:center" data-contractor ${now === 'contractor' ? '' : 'hidden'}>
      <span class="meta">Contractor’s name</span>
      <input class="input input--sm" data-issue-vendor="${m.id}" value="${now === 'contractor' ? m.vendor || '' : ''}" maxlength="100" placeholder="Kofi Mensah, Volta Electricals" style="width:min(240px,100%)">
    </label>`;
}
/** What the tenant can check at the door, for a repair they reported. */
function whoNote(m) {
  if (!m.reportedByTenant || m.status === 'resolved') return '';
  const person = m.assigneeId && repo.repairPeople(m).find((p) => p.id === m.assigneeId);
  return html`<p class="meta" style="margin-top:12px" data-who-note>${person ? `The tenant sees ${person.name}${person.staffId ? ` and staff ID ${person.staffId}` : ''} in their portal, to check at the door.`
    : m.assigneeId === 'contractor' ? `The tenant sees “${m.vendor}” in their portal, as an outside contractor.`
      : 'Choose who is going from the list, so the tenant can check their name and staff ID. Until then they can’t allow anyone in while they are out.'}</p>`;
}

export function issueCard(m, { editable = true } = {}) {
  const open = m.status !== 'resolved';
  return html`
    <article class="card issue-card" id="issue-${m.id}" data-issue="${m.id}" tabindex="-1" style="grid-column:1 / -1;border:1px solid var(--color-accent, #6f8f80);margin-bottom:var(--space-5);scroll-margin-top:110px">
      <div class="card__head">
        <div>
          <p class="eyebrow">Maintenance issue · ${m.id.toUpperCase()}</p>
          <h3 class="card__title" style="font-size:var(--text-lg)">${m.title}</h3>
        </div>
        <div class="card__tools row gap-2">${priorityTag(m.priority)} ${statusBadge(MAINTENANCE_STATUS, m.status)}</div>
      </div>
      ${m.description ? html`<p style="max-width:80ch;margin-bottom:16px">${m.description}</p>` : html`<p class="subtle" style="margin-bottom:16px">No details were recorded.</p>`}
      ${m.reportedByTenant ? html`<div data-issue-photos="${m.id}" data-title="${m.title}"></div>` : ''}
      <dl class="kv">
        <dt>Where</dt><dd><a href="#/properties/${m.propertyId}">${m.propertyName}</a> · ${m.unitId ? html`<a href="#/properties/${m.propertyId}/units/${m.unitId}">${unitName(m.unitLabel)}</a>` : 'Common area'}</dd>
        ${m.tenantName && m.unitId ? html`<dt>Tenant</dt><dd>${repo.can('tenants') ? html`<a href="#/tenants/${m.tenantId}">${m.tenantName}</a>` : m.tenantName}${m.tenantPhone ? html` · <a href="tel:${m.tenantPhone.replace(/\s/g, '')}">${m.tenantPhone}</a>` : ''}</dd>` : ''}
        <dt>Category</dt><dd>${m.category}</dd>
        <dt>Reported</dt><dd>${date(m.reportedAt.slice(0, 10))} (${timeAgo(m.reportedAt)})${m.reportedByTenant ? ' by the tenant, in the tenant portal' : ''}</dd>
        <dt>Assigned to</dt><dd>${m.vendor || html`<span class="text-warning">Not assigned</span>`}</dd>
        ${m.scheduledFor ? html`<dt>Scheduled</dt><dd>${visitWhen(m.scheduledFor, m.visitTime)}</dd>` : ''}
        ${m.costEstimate || m.actualCost ? html`<dt>${m.actualCost ? 'Actual cost' : 'Estimate'}</dt><dd class="num">${money(m.actualCost ?? m.costEstimate)}</dd>` : ''}
        ${m.resolvedAt ? html`<dt>Resolved</dt><dd>${date(m.resolvedAt.slice(0, 10))}</dd>` : ''}
        ${m.unitId ? html`<dt>Unit now</dt><dd>${statusBadge(UNIT_STATUS, m.unitStatus)}</dd>` : ''}
      </dl>
      ${reportNotice(m, editable)}
      ${visitNotice(m, editable)}
      <div class="notice" style="margin-top:16px">${icon(m.blocksOccupancy && open && m.unitStatus !== 'occupied' ? 'alert' : 'info', 16)}<span data-readiness>${readinessText(m)}</span></div>
      ${editable ? html`
        <div class="row gap-4" style="flex-wrap:wrap;align-items:center;margin-top:16px">
          <label class="row gap-2" style="align-items:center">
            <span class="meta">Status</span>
            <select class="input input--sm" data-issue-status="${m.id}" aria-label="Status of ${m.title}">
              ${Object.entries(MAINTENANCE_STATUS).map(([id, s]) => html`<option value="${id}" ${id === m.status ? 'selected' : ''}>${s.label}</option>`)}
            </select>
          </label>
          ${assignControls(m)}
          <label class="row gap-2" style="align-items:center">
            <span class="meta">Visit</span>
            <input class="input input--sm" type="date" data-issue-visit="${m.id}" value="${m.scheduledFor || ''}" aria-label="Scheduled visit for ${m.title}">
            <select class="input input--sm" data-issue-time="${m.id}" aria-label="Time of the visit for ${m.title}" ${m.scheduledFor ? '' : 'disabled'}>${Object.entries(VISIT_TIMES).map(([id, label]) => html`<option value="${id}" ${id === (m.visitTime || '') ? 'selected' : ''}>${label}</option>`)}</select>
          </label>
          ${m.unitId ? html`
            <label class="row gap-2" style="align-items:center;cursor:pointer">
              <input type="checkbox" data-issue-blocks="${m.id}" ${m.blocksOccupancy ? 'checked' : ''}>
              <span>${unitName(m.unitLabel)} can’t be let until this is resolved</span>
            </label>` : ''}
        </div>
        ${whoNote(m)}` : ''}
    </article>`;
}

export function bindIssueCard(root, cleanup) {
  for (const box of root.querySelectorAll('[data-issue-photos]')) mountPhotos(box, 'repair', box.dataset.issuePhotos, box.dataset.title);
  const save = async (el, patch) => {
    el.disabled = true;
    try {
      const m = await repo.updateMaintenance(el.dataset.issueStatus || el.dataset.issueBlocks || el.dataset.issueVendor || el.dataset.issueVisit || el.dataset.issueTime || el.dataset.issueAccept || el.dataset.issueAssignee || el.dataset.issueHandled, patch);
      const unit = m.unitId ? ` · ${unitName(m.unitLabel)}` : '';
      const text = 'blocksOccupancy' in patch ? (patch.blocksOccupancy ? `Off the market until resolved${unit}` : `No longer affects availability${unit}`)
        : patch.reportsHandled ? 'Marked as dealt with. The tenant can see that.'
        : 'vendor' in patch || 'assigneeId' in patch ? (m.vendor ? `Assigned to ${m.vendor}` : 'No longer assigned')
        : 'scheduledFor' in patch || 'visitTime' in patch ? (m.scheduledFor ? `Visit on ${visitWhen(m.scheduledFor, m.visitTime)}` : 'Visit date cleared')
        : 'Status updated';
      toast({ title: `${MAINTENANCE_STATUS[m.status].label}: ${m.title}`, text, tone: 'success' });
      el.disabled = false;
    } catch (error) {
      el.disabled = false;
      toast({ title: 'Not updated', text: error.message, tone: 'warning' });
    }
  };
  cleanup.add(delegate(root, 'change', '[data-issue-status]', (_e, el) => save(el, { status: el.value })));
  cleanup.add(delegate(root, 'change', '[data-issue-blocks]', (_e, el) => save(el, { blocksOccupancy: el.checked })));
  cleanup.add(delegate(root, 'change', '[data-issue-vendor]', (_e, el) => save(el, { assigneeId: 'contractor', vendor: el.value })));
  cleanup.add(delegate(root, 'change', '[data-issue-assignee]', (_e, el) => {
    const box = el.closest('[data-issue]').querySelector('[data-contractor]');
    box.hidden = el.value !== 'contractor';
    // A contractor is saved once they have a name.
    if (el.value === 'contractor') box.querySelector('input').focus(); else save(el, { assigneeId: el.value || null });
  }));
  cleanup.add(delegate(root, 'click', '[data-issue-handled]', (_e, el) => save(el, { reportsHandled: true })));
  cleanup.add(delegate(root, 'change', '[data-issue-visit]', (_e, el) => save(el, { scheduledFor: el.value || null })));
  cleanup.add(delegate(root, 'change', '[data-issue-time]', (_e, el) => save(el, { visitTime: el.value })));
  cleanup.add(delegate(root, 'click', '[data-issue-accept]', (_e, el) => save(el, { scheduledFor: el.dataset.day, visitTime: el.dataset.time })));
  // Bring the issue into view when the page opened for it.
  const card = root.querySelector('[data-issue]');
  if (card) requestAnimationFrame(() => { card.scrollIntoView({ block: 'start', behavior: 'smooth' }); card.focus({ preventScroll: true }); });
}
