/**
 * Payments to confirm — #/confirm-payments
 * What tenants say they have paid, from their portal. Each one is checked
 * against the company's account and then recorded, queried or refused.
 */
import { html, mount, delegate, createCleanup } from '../utils/dom.js';
import { date, timeAgo } from '../utils/format.js';
import * as repo from '../services/repository.js';
import * as notices from '../services/paymentNotices.js';
import { emptyState, badge } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { pageHead } from '../components/financeViews.js';
import { openPaymentReview } from '../components/paymentReview.js';

const { PAYMENT_METHODS, MOMO_NETWORKS } = repo.catalog;
const STATE = { waiting: ['To check', 'warning'], confirming: ['Being recorded', 'info'], asked: ['Waiting for the tenant', 'info'], received: ['Received', 'success'], refused: ['Not received', 'danger'] };

const row = (n) => html`
  <article class="pay-notice ${notices.isOpen(n) && n.missing.length ? 'is-flagged' : ''}" id="notice-${n.id}">
    <div class="pay-notice__main">
      <p><strong class="num">${notices.noticeAmount(n)}</strong> from <a href="#/tenants/${n.tenantId}?tab=financial">${n.tenantName}</a> ${badge(...STATE[n.status])}</p>
      <p class="meta">${PAYMENT_METHODS[n.method].label}${n.momoNetwork ? ` · ${MOMO_NETWORKS[n.momoNetwork]}` : ''} · paid ${date(n.paidOn)} · sent ${timeAgo(n.at)}${n.photos ? ' · photo attached' : ''}</p>
      <p class="meta">${[n.transactionId && `Transaction ID ${n.transactionId}`, n.reference && `${n.method === 'cash' ? 'Given to' : 'Reference'} ${n.reference}`, n.senderName && `From ${n.senderName}`].filter(Boolean).join(' · ')}</p>
      ${notices.isOpen(n) && n.missing.length ? html`<p class="pay-notice__flag">${icon('alert', 14)} Missing: ${notices.missingText(n)}</p>` : ''}
      ${n.officeNote ? html`<p class="meta">${n.reviewedName || 'Office'}: “${n.officeNote}”</p>` : ''}
    </div>
    ${notices.isOpen(n) ? (repo.can('finance', 'manage') ? html`<button class="btn btn--primary btn--sm" type="button" data-review="${n.id}">Check</button>` : '')
      : n.paymentId ? html`<a class="btn btn--secondary btn--sm" href="#/payments/${n.paymentId}">${n.receiptNumber || 'Payment'}</a>` : ''}
  </article>`;

export default async function confirmPaymentsPage(ctx) {
  const { orgId, query } = ctx;
  await notices.refreshNotices();
  const body = () => {
    const all = notices.allNotices();
    const open = all.filter(notices.isOpen).sort((a, b) => (a.status === 'asked') - (b.status === 'asked') || b.missing.length - a.missing.length || a.at.localeCompare(b.at));
    const done = all.filter((n) => !notices.isOpen(n));
    return html`
      <div class="card">${open.length ? open.map(row) : emptyState({ iconName: 'checkCircle', title: 'Nothing to confirm', text: 'When a tenant says in their portal that they have paid, it shows here.' })}</div>
      ${done.length ? html`<h2 class="h3" style="margin:28px 0 12px">Dealt with</h2><div class="card">${done.map(row)}</div>` : ''}`;
  };
  return {
    title: 'Payments to confirm',
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Payments to confirm' }],
    html: html`
      ${pageHead({ meta: 'Finance', title: 'Payments to confirm', lede: 'Tenants tell you here that they have paid. Check that the money arrived, then confirm: only then is it recorded and taken off what they owe.' })}
      ${notices.noticesReady() ? html`<div data-notices>${body()}</div>` : html`<div class="card">${emptyState({ iconName: 'wallet', title: 'Not available yet', text: 'This works for real companies once FIE’s server is up to date.' })}</div>`}`,
    mount(root) {
      const cleanup = createCleanup();
      const open = (id) => { const notice = notices.findNotice(id); if (notice && notices.isOpen(notice) && repo.can('finance', 'manage')) openPaymentReview({ orgId, notice }); };
      const redraw = () => { const box = root.querySelector('[data-notices]'); if (box) mount(box, body()); };
      window.addEventListener(notices.NOTICES_CHANGED, redraw);
      cleanup.add(() => window.removeEventListener(notices.NOTICES_CHANGED, redraw));
      cleanup.add(delegate(root, 'click', '[data-review]', (_e, el) => open(el.dataset.review)));
      if (query.notice) root.querySelector(`#notice-${CSS.escape(query.notice)}`)?.scrollIntoView({ block: 'center' });
      return cleanup.run;
    },
  };
}
