/**
 * Maintenance — requests across the portfolio, by priority. Status can be
 * advanced inline (open → in progress → resolved). Clicking a request opens
 * its room (or the property, for common areas) with the issue in full.
 */

import { html, mount, $, delegate, createCleanup } from '../utils/dom.js';
import { money, timeAgo, date, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { emptyState, statusBadge, priorityTag, MAINTENANCE_STATUS } from '../components/ui.js';
import { toast } from '../components/toast.js';
import { deleteWithConfirm } from '../components/deleteDialog.js';
import { issueHref, visitAnswer } from '../components/maintenanceViews.js';
import { replyState, openReports, REPORT_TEXT } from '../utils/visit.js';
import { unitName } from '../utils/unitName.js';

const FILTERS = [
  { id: 'active', label: 'Active' },
  { id: 'open', label: 'Open' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'all', label: 'All' },
];

const NEXT_STEP = {
  open: { status: 'in_progress', label: 'Start work' },
  scheduled: { status: 'in_progress', label: 'Start work' },
  in_progress: { status: 'resolved', label: 'Mark resolved' },
};

export default async function maintenancePage(ctx) {
  const { orgId, query, actions } = ctx;
  const all = await repo.listMaintenance(orgId);
  let filter = FILTERS.some((f) => f.id === query.status) ? query.status : 'active';

  const active = all.filter((m) => m.status !== 'resolved');
  const urgent = active.filter((m) => m.priority === 'urgent' || m.priority === 'high').length;
  const committed = active.reduce((s, m) => s + (m.costEstimate || 0), 0);
  const countFor = (id) => (id === 'all' ? all.length : id === 'active' ? active.length : all.filter((m) => m.status === id).length);

  function list() {
    const rows = all.filter((m) => (filter === 'all' ? true : filter === 'active' ? m.status !== 'resolved' : m.status === filter));
    if (!rows.length) return html`<div class="card">${emptyState({ iconName: 'checkCircle', title: 'Nothing here', text: 'No maintenance requests match this status.' })}</div>`;
    return html`
      <div class="card">
        <div class="list">
          ${rows.map((m) => {
            const next = NEXT_STEP[m.status];
            return html`
              <div class="list-row list-row--link" data-href="${issueHref(m)}" style="align-items:flex-start;padding:16px 0;cursor:pointer">
                <span class="list-row__icon list-row__icon--${m.status === 'resolved' ? 'success' : m.priority === 'urgent' || m.priority === 'high' ? 'danger' : 'warning'}">${icon(m.status === 'resolved' ? 'checkCircle' : 'wrench', 16)}</span>
                <span class="list-row__body">
                  <span class="row gap-2" style="flex-wrap:wrap">
                    <a class="h3" href="${issueHref(m)}" style="color:inherit">${m.title}</a>
                    ${statusBadge(MAINTENANCE_STATUS, m.status)}
                  </span>
                  <span class="list-row__sub" style="display:block;margin-top:2px">
                    ${m.propertyName} · ${m.unitLabel ? `${unitName(m.unitLabel)}` : 'Common area'} · ${m.category} · ${m.id.toUpperCase()}
                  </span>
                  ${m.description ? html`<span class="muted" style="display:block;margin-top:6px;font-size:var(--text-sm);max-width:80ch">${m.description}</span>` : ''}
                  <span class="row gap-4" style="margin-top:10px;flex-wrap:wrap;font-size:var(--text-xs)">
                    ${priorityTag(m.priority)}
                    <span class="subtle">Reported ${timeAgo(m.reportedAt)}${m.reportedByTenant ? ' by the tenant' : ''}</span>
                    ${m.vendor ? html`<span class="subtle">${icon('user', 13)} ${m.vendor}</span>` : html`<span class="text-warning">Not assigned</span>`}
                    ${m.scheduledFor ? html`<span class="subtle">Scheduled ${date(m.scheduledFor)}</span>` : ''}
                    ${m.status === 'resolved' ? '' : openReports(m).map((r) => html`<span class="text-danger">${icon('alert', 13)} ${REPORT_TEXT[r.kind]}</span>`)}
                    ${visitAnswer(m) ? html`<span class="${m.visitReply.answer === 'change' && replyState(m) === 'current' ? 'text-warning' : 'subtle'}">${visitAnswer(m)}</span>` : ''}
                    ${m.resolvedAt ? html`<span class="subtle">Resolved ${timeAgo(m.resolvedAt)}</span>` : ''}
                    ${m.blocksOccupancy && m.status !== 'resolved' ? html`<span class="text-warning">${icon('alert', 13)} Unit off the market</span>` : ''}
                  </span>
                </span>
                <span class="list-row__end" style="display:flex;flex-direction:column;align-items:flex-end;gap:8px">
                  ${m.costEstimate || m.actualCost ? html`<span class="num">${money(m.actualCost ?? m.costEstimate, { whole: true })}<span class="meta" style="display:block">${m.actualCost ? 'Actual cost' : 'Estimate'}</span></span>` : ''}
                  <span class="row gap-2">
                    ${next ? html`<button class="btn btn--secondary btn--sm" type="button" data-advance="${m.id}" data-next="${next.status}">${next.label}</button>` : ''}
                    <button class="icon-btn icon-btn--sm icon-btn--bare" type="button" data-delete-request="${m.id}" data-name="${m.title}" aria-label="Delete request: ${m.title}">${icon('trash', 15)}</button>
                  </span>
                </span>
              </div>`;
          })}
        </div>
      </div>`;
  }

  return {
    title: 'Maintenance',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Maintenance' }],
    actions: [{ id: 'log', label: 'Log issue', icon: 'plus', variant: 'primary' }],
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">${pluralize(active.length, 'active request')} · ${urgent} high priority or urgent</p>
          <h1 class="display page-head__title">Maintenance</h1>
          <p class="page-head__lede">Repairs, servicing and refurbishments across every property.</p>
        </div>
      </section>
      <div class="summary-row" data-swipe="tiles" data-swipe-label="Summary">
        <div class="card stat-tile"><div class="stat-tile__label">Active requests</div><div class="stat-tile__value figure num">${active.length}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Urgent or high</div><div class="stat-tile__value figure num ${urgent ? 'text-danger' : ''}">${urgent}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Units off the market</div><div class="stat-tile__value figure num">${active.filter((m) => m.blocksOccupancy).length}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Estimated cost of open work</div><div class="stat-tile__value figure num">${money(committed, { whole: true })}</div></div>
      </div>
      <div class="toolbar">
        <div class="segmented" role="group" aria-label="Filter by status" style="overflow-x:auto;max-width:100%">
          ${FILTERS.map((f) => html`<button class="segmented__option" type="button" data-filter="${f.id}" aria-pressed="${f.id === filter}">${f.label} <span class="tab__count">${countFor(f.id)}</span></button>`)}
        </div>
      </div>
      <div data-results>${list()}</div>`,
    onAction(id) {
      if (id === 'log') actions.logMaintenance();
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-filter]', (_e, el) => {
        filter = el.dataset.filter;
        root.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        ctx.setQuery({ status: filter === 'active' ? null : filter });
        mount($('[data-results]', root), list());
      }));
      cleanup.add(delegate(root, 'click', '[data-href]', (event, row) => {
        if (!event.target.closest('a, button, input, select')) ctx.navigate(row.dataset.href);
      }));
      cleanup.add(delegate(root, 'click', '[data-delete-request]', (_e, el) => deleteWithConfirm('maintenance', el.dataset.deleteRequest, el.dataset.name)));
      cleanup.add(delegate(root, 'click', '[data-advance]', async (_e, el) => {
        el.disabled = true;
        const record = await repo.updateMaintenanceStatus(el.dataset.advance, el.dataset.next);
        const readiness = record.blocksOccupancy && record.unitId ? (record.status === 'resolved' ? ` ${unitName(record.unitLabel)} is available to let again.` : ` ${unitName(record.unitLabel)} stays off the market.`) : '';
        toast({ title: `${MAINTENANCE_STATUS[record.status].label}: ${record.title}`, text: `${repo.isCloud ? 'Saved.' : 'Saved in this browser.'}${readiness}`, tone: 'success' });
      }));
      return cleanup.run;
    },
  };
}
