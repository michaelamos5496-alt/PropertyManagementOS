/**
 * Reports — #/reports?kind=…&p=…&from&to&property&tenant
 *
 * Financial reports (Phase 4), each with a date range, property filter,
 * on-screen table, CSV export and an A4 print layout: collection, outstanding
 * rent, property income, expenses, net operating, tenant statement and
 * security deposits. Cash received is always kept apart from rent charged.
 * Below them, the operational CSV exports from Phases 2–3.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { isoDate, currency, money } from '../utils/format.js';
import { downloadCSV } from '../utils/csv.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { badge } from '../components/ui.js';
import { toast } from '../components/toast.js';
import {
  periodPicker, bindPeriodPicker, periodFromQuery, queryNav, selectFilter, bindFilters, reportTable, letterhead, csvValue,
} from '../components/financeViews.js';
import { periodText } from '../utils/periods.js';
import { reportPdf } from '../utils/reportPdf.js';
import { openWhatsApp, canShareFiles, sharePdf, greetingName } from '../utils/whatsapp.js';

const FIN_REPORTS = [
  { id: 'collection', label: 'Collection', text: 'Rent due against cash received, period by period.' },
  { id: 'outstanding', label: 'Outstanding', text: 'Every unpaid balance due by the end of the period.' },
  { id: 'property_income', label: 'Property income', text: 'Rent charged and cash received per property.' },
  { id: 'expenses', label: 'Expenses', text: 'Expenses in the period by property and category.' },
  { id: 'net_operating', label: 'Net operating', text: 'Cash received less expenses, per property.' },
  { id: 'tenant_statement', label: 'Tenant statement', text: 'Charges, adjustments and payments with a running balance.' },
  { id: 'deposits', label: 'Deposits', text: 'Deposits expected, received, deducted, refunded and held.' },
];

const fixed = (n) => (Number(n) || 0).toFixed(2);

const AVAILABLE = [
  {
    id: 'rent-roll',
    title: 'Rent roll',
    text: 'Every unit with its status, tenant, lease dates and monthly rent.',
    icon: 'receipt',
    async run(orgId) {
      const [units, tenants, leases] = await Promise.all([repo.listUnits(orgId), repo.listTenants(orgId), repo.listLeases(orgId)]);
      const tenantById = new Map(tenants.map((t) => [t.id, t]));
      const leaseById = new Map(leases.map((l) => [l.id, l]));
      return {
        rows: units,
        columns: [
          { label: 'Property', value: (u) => u.propertyName },
          { label: 'Building', value: (u) => u.buildingName },
          { label: 'Floor', value: (u) => u.floorName },
          { label: 'Unit', value: (u) => u.label },
          { label: 'Type', value: (u) => u.typeLabel },
          { label: 'Variant', value: (u) => u.variantName || '' },
          { label: 'Status', value: (u) => u.status },
          { label: 'Tenant', value: (u) => tenantById.get(u.tenantId)?.name || '' },
          { label: 'Lease start', value: (u) => (leaseById.get(u.leaseId) ? isoDate(leaseById.get(u.leaseId).startDate) : '') },
          { label: 'Lease end', value: (u) => (leaseById.get(u.leaseId) ? isoDate(leaseById.get(u.leaseId).endDate) : '') },
          { label: `Monthly rent (${currency().code})`, value: (u) => fixed(u.rent) },
        ],
      };
    },
  },
  {
    id: 'arrears',
    title: 'Arrears report',
    text: 'Issued charges with a balance, days overdue and the last payment date.',
    icon: 'alert',
    async run(orgId) {
      const { rows } = await repo.getArrears(orgId);
      return {
        rows,
        columns: [
          { label: 'Tenant', value: (c) => c.tenantName },
          { label: 'Phone', value: (c) => c.tenantPhone },
          { label: 'Property', value: (c) => c.propertyName },
          { label: 'Unit', value: (c) => c.unitLabel },
          { label: 'Lease reference', value: (c) => c.leaseReference || '' },
          { label: 'Charge reference', value: (c) => c.reference },
          { label: 'Charge', value: (c) => c.description },
          { label: 'Due date', value: (c) => isoDate(c.dueDate) },
          { label: 'Days overdue', value: (c) => c.daysOverdue },
          { label: `Amount (${currency().code})`, value: (c) => fixed(c.amountDue) },
          { label: `Paid (${currency().code})`, value: (c) => fixed(c.amountPaid) },
          { label: `Outstanding (${currency().code})`, value: (c) => fixed(c.balance) },
          { label: 'Last payment', value: (c) => c.lastPaymentOn || '' },
          { label: 'Status', value: (c) => c.status },
        ],
      };
    },
  },
  {
    id: 'occupancy',
    title: 'Occupancy by property',
    text: 'Units, occupancy rate, rent roll and outstanding rent per property.',
    icon: 'chart',
    async run(orgId) {
      const properties = await repo.listProperties(orgId);
      return {
        rows: properties,
        columns: [
          { label: 'Property', value: (p) => p.name },
          { label: 'Type', value: (p) => p.typeLabel },
          { label: 'Location', value: (p) => p.location },
          { label: 'Buildings', value: (p) => p.stats.buildings },
          { label: 'Units', value: (p) => p.stats.units },
          { label: 'Occupied', value: (p) => p.stats.occupied },
          { label: 'Vacant', value: (p) => p.stats.vacant },
          { label: 'Under maintenance', value: (p) => p.stats.maintenance },
          { label: 'Occupancy %', value: (p) => (p.stats.occupancyRate * 100).toFixed(1) },
          { label: `Rent roll (${currency().code} / month)`, value: (p) => fixed(p.stats.rentRoll) },
          { label: `Outstanding (${currency().code})`, value: (p) => fixed(p.stats.outstanding) },
        ],
      };
    },
  },
  {
    id: 'payments',
    title: 'Payments received',
    text: 'Every payment with receipt, method, reference and how much was applied.',
    icon: 'wallet',
    async run(orgId) {
      const payments = await repo.listPayments(orgId, { sort: 'date_asc' });
      return {
        rows: payments,
        columns: [
          { label: 'Date', value: (p) => isoDate(p.paidOn) },
          { label: 'Payment', value: (p) => p.reference },
          { label: 'Receipt', value: (p) => p.receiptNumber },
          { label: 'Tenant', value: (p) => p.tenantName },
          { label: 'Property', value: (p) => p.propertyName },
          { label: 'Unit', value: (p) => p.unitLabel },
          { label: 'Lease reference', value: (p) => p.leaseReference || '' },
          { label: 'Method', value: (p) => p.method },
          { label: 'Transaction reference', value: (p) => p.transactionRef || '' },
          { label: `Amount (${currency().code})`, value: (p) => fixed(p.amount) },
          { label: `Applied (${currency().code})`, value: (p) => fixed(p.allocated) },
          { label: `Credit (${currency().code})`, value: (p) => fixed(p.unapplied) },
          { label: 'Status', value: (p) => p.status },
        ],
      };
    },
  },
];

const PLANNED = [
  { title: 'Landlord statements', text: 'Monthly owner statements for managed properties.', icon: 'file' },
  { title: 'Maintenance spend', text: 'Cost by category, vendor and property over time.', icon: 'wrench' },
];

export default async function reportsPage(ctx) {
  const { orgId, session, query } = ctx;
  const org = session.organisations.find((o) => o.id === orgId);
  const nav = queryNav(ctx);
  const kind = FIN_REPORTS.some((r) => r.id === query.kind) ? query.kind : 'collection';
  const period = periodFromQuery(query, kind === 'tenant_statement' ? 'year' : 'month');
  const filters = await repo.listFinanceFilters(orgId);
  const tenantId = kind === 'tenant_statement' ? (query.tenant || '') : '';
  const propertyId = kind === 'tenant_statement' ? '' : (query.property || '');
  let report = null;
  let reportError = '';
  if (kind !== 'tenant_statement' || tenantId) {
    try {
      report = await repo.getFinancialReport(orgId, kind, { from: period.from, to: period.to, propertyId, tenantId });
    } catch (error) { reportError = error.message; }
  }
  const def = FIN_REPORTS.find((r) => r.id === kind);
  const propName = filters.properties.find((p) => p.id === propertyId)?.name;
  const meta = `${periodText(period)}${propName ? `\n${propName}` : ''}${report?.tenant ? `\n${report.tenant.name}${report.tenant.phone ? ` · ${report.tenant.phone}` : ''}` : ''}`;

  const finSection = html`
    <section class="card" style="margin-bottom:var(--space-6)">
      <div class="report-picker">
        <div class="segmented segmented--sm" role="group" aria-label="Report">
          ${FIN_REPORTS.map((r) => html`<button class="segmented__option" type="button" data-kind="${r.id}" aria-pressed="${r.id === kind}">${r.label}</button>`)}
        </div>
      </div>
      <div class="fin-filters">
        ${periodPicker(period)}
        <span class="fin-filters__spacer"></span>
        ${kind === 'tenant_statement'
          ? selectFilter('tenant', 'Tenant', [['', 'Choose a tenant…'], ...filters.tenants.map((t) => [t.id, t.name])], tenantId)
          : selectFilter('property', 'Property', [['', 'All properties'], ...filters.properties.map((p) => [p.id, p.name])], propertyId)}
        <button class="btn btn--secondary btn--sm" type="button" data-fin-csv ${report ? '' : 'disabled'}>${icon('download', 15)} CSV</button>
        <button class="btn btn--secondary btn--sm" type="button" data-fin-pdf ${report ? '' : 'disabled'}>${icon('download', 15)} PDF</button>
        ${kind === 'tenant_statement' && report ? html`
          <button class="btn btn--secondary btn--sm" type="button" data-fin-whatsapp>${icon('message', 15)} WhatsApp</button>
          ${canShareFiles() ? html`<button class="btn btn--secondary btn--sm" type="button" data-fin-share>${icon('upload', 15)} Share PDF</button>` : ''}` : ''}
        <button class="btn btn--primary btn--sm" type="button" data-fin-print ${report ? '' : 'disabled'}>${icon('print', 15)} Print</button>
      </div>
      <p class="meta">${def.text}</p>
    </section>
    ${reportError ? html`<div class="notice notice--danger">${icon('alert', 16)}<span>${reportError}</span></div>` : ''}
    ${report ? html`
      <div class="doc-stage print-root">
        <article class="doc doc--auto" style="width:100%;max-width:1100px">
          ${letterhead(org, report.title.split(' · ')[0], meta)}
          ${reportTable(report)}
          ${report.breakdown?.length ? html`<dl class="report-breakdown">${report.breakdown.map((b) => html`<div><dt>${b.label}</dt><dd class="num">${money(b.amount)}</dd></div>`)}</dl>` : ''}
          ${report.notes ? html`<p class="report-notes">${report.notes}</p>` : ''}
          <footer class="doc-foot"><span>${org?.name} · ${currency().code}</span><span>Generated ${new Date().toLocaleString('en-GB')} · FIE</span></footer>
        </article>
      </div>` : kind === 'tenant_statement' && !reportError ? html`<div class="card"><p class="meta">Choose a tenant to see their statement.</p></div>` : ''}`;

  const slugOf = (s) => String(s || 'fie').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const pdfName = () => `${slugOf(org?.shortName)}-${report.tenant ? `statement-${slugOf(report.tenant.name)}` : kind}-${period.from}-to-${period.to}.pdf`;
  const makePdf = () => reportPdf({ org, title: report.title.split(' · ')[0], meta: meta.split('\n'), report, footer: currency().code });
  const downloadPdf = async () => {
    const blob = await makePdf();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = pdfName();
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };
  /** The statement's message for WhatsApp: who it is from, the period and the balance. */
  const statementText = () => {
    const balance = Number(report.totals?.balance) || 0;
    const owed = balance > 0 ? `Balance due: ${money(balance)}.` : balance < 0 ? `You have ${money(-balance)} in credit.` : 'Your account is fully paid. Thank you.';
    return `Hello ${greetingName(report.tenant.name)}, this is ${org?.name}. Here is your rent statement for ${periodText(period)}. ${owed}`;
  };
  const failed = (e) => toast({ tone: 'danger', title: 'PDF could not be created', text: e.message });

  const exportFin = () => {
    const slug = (org?.shortName || 'fie').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadCSV(`${slug}-${kind}-${period.from}-to-${period.to}.csv`,
      report.columns.map((c) => ({ label: ['money'].includes(c.type) ? `${c.label} (${currency().code})` : c.type === 'percent' ? `${c.label} (%)` : c.label, value: (r) => csvValue(c, r[c.key]) })),
      report.totals ? [...report.rows, Object.fromEntries(report.columns.map((c, i) => [c.key, i === 0 ? (report.totals[c.key] || 'Total') : report.totals[c.key] ?? '']))] : report.rows);
  };

  return {
    title: 'Reports',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Reports' }],
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">${org?.name} · Exports are generated in your browser</p>
          <h1 class="display page-head__title">Reports</h1>
          <p class="page-head__lede">Financial reports to view, print or export, and operational exports as CSV files for Excel, Numbers or Google Sheets.</p>
        </div>
      </section>

      <h2 class="section__title" style="margin:var(--space-5) 0 var(--space-3)">Financial reports</h2>
      ${finSection}

      <h2 class="section__title" style="margin:var(--space-6) 0 var(--space-3)">Operational exports</h2>

      <div class="grid grid--2">
        ${AVAILABLE.map((r) => html`
          <article class="card report-card">
            <div class="row gap-3">
              <span class="report-card__icon">${icon(r.icon, 20)}</span>
              <div class="grow">
                <h2 class="h3">${r.title}</h2>
                <p class="report-card__text">${r.text}</p>
              </div>
            </div>
            <div class="card__foot">
              ${badge('CSV · available now', 'success')}
              <button class="btn btn--secondary btn--sm" type="button" data-report="${r.id}">${icon('download', 15)} Download</button>
            </div>
          </article>`)}
      </div>

      <section class="section">
        <div class="section__head"><div><h2 class="section__title">Planned reports</h2><p class="section__sub">These depend on modules arriving in later phases.</p></div></div>
        <div class="grid grid--3">
          ${PLANNED.map((r) => html`
            <article class="card report-card" style="opacity:.8">
              <span class="report-card__icon">${icon(r.icon, 20)}</span>
              <h3 class="h3">${r.title}</h3>
              <p class="report-card__text">${r.text}</p>
              <div class="card__foot">${badge('Planned', '')}</div>
            </article>`)}
        </div>
      </section>`,
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(bindPeriodPicker(root, (patch) => nav.go({ ...patch, p: patch.p === null ? 'month' : patch.p })));
      cleanup.add(bindFilters(root, nav.go));
      cleanup.add(delegate(root, 'click', '[data-kind]', (_e, el) => nav.go({ kind: el.dataset.kind === 'collection' ? null : el.dataset.kind })));
      cleanup.add(delegate(root, 'click', '[data-fin-csv]', () => { if (report) { exportFin(); toast({ title: `${report.title} exported`, text: `${report.rows.length} rows`, tone: 'success' }); } }));
      cleanup.add(delegate(root, 'click', '[data-fin-print]', () => window.print()));
      cleanup.add(delegate(root, 'click', '[data-fin-pdf]', () => { if (report) downloadPdf().catch(failed); }));
      cleanup.add(delegate(root, 'click', '[data-fin-whatsapp]', () => { if (report?.tenant) openWhatsApp(report.tenant.phone, statementText()); }));
      cleanup.add(delegate(root, 'click', '[data-fin-share]', () => { if (report?.tenant) makePdf().then((blob) => sharePdf(blob, pdfName(), statementText())).catch(failed); }));
      cleanup.add(delegate(root, 'click', '[data-report]', async (_e, el) => {
        const report = AVAILABLE.find((r) => r.id === el.dataset.report);
        el.disabled = true;
        try {
          const { columns, rows } = await report.run(orgId);
          const slug = (org?.shortName || 'fie').toLowerCase().replace(/[^a-z0-9]+/g, '-');
          downloadCSV(`${slug}-${report.id}-${isoDate()}.csv`, columns, rows);
          toast({ title: `${report.title} downloaded`, text: `${rows.length} rows${repo.isCloud ? '' : ' · demonstration data'}`, tone: 'success' });
        } catch (error) {
          toast({ title: 'Export failed', text: error.message, tone: 'warning' });
        } finally {
          el.disabled = false;
        }
      }));
      return cleanup.run;
    },
  };
}
