/**
 * Reports — exports available now (generated in the browser from the
 * current data) and the reports planned for later phases.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { isoDate, monthYear, currency } from '../utils/format.js';
import { downloadCSV } from '../utils/csv.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { badge } from '../components/ui.js';
import { toast } from '../components/toast.js';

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
    text: 'Unpaid rent charges with balances and days past due.',
    icon: 'alert',
    async run(orgId) {
      const charges = (await repo.listCharges(orgId)).filter((c) => c.balance > 0);
      const today = new Date();
      return {
        rows: charges,
        columns: [
          { label: 'Tenant', value: (c) => c.tenantName },
          { label: 'Property', value: (c) => c.propertyName },
          { label: 'Unit', value: (c) => c.unitLabel },
          { label: 'Period', value: (c) => monthYear(c.dueDate) },
          { label: 'Due date', value: (c) => isoDate(c.dueDate) },
          { label: 'Days past due', value: (c) => Math.max(0, Math.floor((today - new Date(c.dueDate)) / 86400000)) },
          { label: `Rent due (${currency().code})`, value: (c) => fixed(c.amountDue) },
          { label: `Paid (${currency().code})`, value: (c) => fixed(c.amountPaid) },
          { label: `Balance (${currency().code})`, value: (c) => fixed(c.balance) },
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
    text: 'All payments in the last six months with method and reference.',
    icon: 'wallet',
    async run(orgId) {
      const payments = await repo.listPayments(orgId);
      return {
        rows: payments,
        columns: [
          { label: 'Date', value: (p) => isoDate(p.paidAt) },
          { label: 'Tenant', value: (p) => p.tenantName },
          { label: 'Property', value: (p) => p.propertyName },
          { label: 'Unit', value: (p) => p.unitLabel },
          { label: 'Method', value: (p) => p.method },
          { label: 'Reference', value: (p) => p.reference },
          { label: `Amount (${currency().code})`, value: (p) => fixed(p.amount) },
        ],
      };
    },
  },
];

const PLANNED = [
  { title: 'Income & expenses', text: 'Profit and loss per property once expenses are tracked.', icon: 'chart' },
  { title: 'Landlord statements', text: 'Monthly owner statements for managed properties.', icon: 'file' },
  { title: 'Maintenance spend', text: 'Cost by category, vendor and property over time.', icon: 'wrench' },
];

export default async function reportsPage(ctx) {
  const { orgId, session } = ctx;
  const org = session.organisations.find((o) => o.id === orgId);

  return {
    title: 'Reports',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Reports' }],
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">${org?.name} · Exports are generated in your browser</p>
          <h1 class="display page-head__title">Reports</h1>
          <p class="page-head__lede">Download operational reports as CSV files for Excel, Numbers or Google Sheets.</p>
        </div>
      </section>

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
      cleanup.add(delegate(root, 'click', '[data-report]', async (_e, el) => {
        const report = AVAILABLE.find((r) => r.id === el.dataset.report);
        el.disabled = true;
        try {
          const { columns, rows } = await report.run(orgId);
          const slug = (org?.shortName || 'estateos').toLowerCase().replace(/[^a-z0-9]+/g, '-');
          downloadCSV(`${slug}-${report.id}-${isoDate()}.csv`, columns, rows);
          toast({ title: `${report.title} downloaded`, text: `${rows.length} rows · demonstration data`, tone: 'success' });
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
