/**
 * Operation catalogue — the only doorway a future assistant (FIE
 * Intelligence) would use to read or change FIE data.
 *
 * This is preparation, not AI. Nothing here calls a model, and no screen
 * uses it yet. It exists so that when an assistant is added, it can do no
 * more than a signed-in person could do through the app, and every change it
 * makes is checked, confirmed by a person and audited.
 *
 * Three kinds of operation:
 *
 *   read     look things up. Same permission and property-clearance rules
 *            as the pages. Returns only the fields listed for that
 *            operation (never identity-document numbers).
 *   prepare  build a draft and check it against the real business rules
 *            (the same checks the create functions make), without saving.
 *            Returns the draft and the write operation that would save it.
 *   write    save a change. Refused unless `confirmed: true` is passed —
 *            meaning a person reviewed the prepared draft and approved it.
 *            Runs with channel 'assistant', so the audit trail shows the
 *            change came through FIE Intelligence on that person's behalf.
 *
 * Operations not offered at all (HUMAN_ONLY) — recording or reversing
 * payments, adjusting charges, deposit refunds and deductions, ending or
 * renewing leases, archiving and deleting, team access — stay in the app,
 * done by a person.
 *
 * Rules every operation follows:
 *   - The organisation is always the signed-in person's own. It is never
 *     taken from the input, so one company can't reach another's data.
 *   - Input is checked against the operation's schema before anything runs.
 *   - Results are { ok: true, data } or { ok: false, error: { code, message, field? } }.
 *     Error codes: unknown_operation, human_only, forbidden, invalid_input,
 *     not_found, confirmation_required, failed.
 *
 * In this demo the catalogue runs in the browser against local data. With
 * Supabase it moves to a server function (see docs/FIE-INTELLIGENCE-READINESS.md),
 * where the same rules are also enforced by Row Level Security.
 */

import * as repo from './repository.js';
import { actor, can, assertCan, withChannel, PermissionError } from './access.js';
import { ValidationError } from './errors.js';
import { redact } from './audit.js';
import { unitName } from '../utils/unitName.js';

/* ---------------------------------------------------------------------- */
/* Input schemas                                                           */
/* ---------------------------------------------------------------------- */

// field: { type: 'string' | 'id' | 'date' | 'number' | 'boolean' | 'enum', required?, max?, values? }
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function checkInput(schema, input) {
  if (input == null) input = {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new ValidationError('Input must be an object.');
  const out = {};
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(schema, key)) throw new ValidationError(`Unknown field “${key}”.`, key);
  }
  for (const [key, rule] of Object.entries(schema)) {
    let v = input[key];
    if (v == null || v === '') {
      if (rule.required) throw new ValidationError(`${key} is required.`, key);
      continue;
    }
    switch (rule.type) {
      case 'string': case 'id':
        if (typeof v !== 'string') throw new ValidationError(`${key} must be text.`, key);
        v = v.trim();
        if (v.length > (rule.max || (rule.type === 'id' ? 80 : 500))) throw new ValidationError(`${key} is too long.`, key);
        break;
      case 'date':
        if (typeof v !== 'string' || !DAY.test(v)) throw new ValidationError(`${key} must be a date (YYYY-MM-DD).`, key);
        break;
      case 'number':
        v = typeof v === 'string' ? Number(v) : v;
        if (typeof v !== 'number' || !Number.isFinite(v)) throw new ValidationError(`${key} must be a number.`, key);
        if (rule.min != null && v < rule.min) throw new ValidationError(`${key} must be at least ${rule.min}.`, key);
        if (rule.max != null && v > rule.max) throw new ValidationError(`${key} must be at most ${rule.max}.`, key);
        break;
      case 'boolean':
        if (typeof v !== 'boolean') throw new ValidationError(`${key} must be true or false.`, key);
        break;
      case 'enum':
        if (!rule.values.includes(v)) throw new ValidationError(`${key} must be one of: ${rule.values.join(', ')}.`, key);
        break;
      default:
        throw new ValidationError(`Unsupported field type for ${key}.`, key);
    }
    out[key] = v;
  }
  return out;
}

/* ---------------------------------------------------------------------- */
/* Output shaping: listed fields only                                      */
/* ---------------------------------------------------------------------- */

const pick = (obj, keys) => {
  if (!obj) return null;
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
};
const seesMoney = () => can('finance', 'view');
const limitOf = (n, fallback = 25) => Math.min(Math.max(1, n || fallback), 100);

const PROPERTY_FIELDS = ['id', 'code', 'name', 'typeLabel', 'category', 'address', 'area', 'city', 'region', 'archived'];
const UNIT_FIELDS = ['id', 'label', 'placement', 'typeLabel', 'bedrooms', 'status', 'tenantName', 'leaseId', 'openIssue'];
const TENANT_FIELDS = ['id', 'name', 'type', 'typeLabel', 'contactName', 'phone', 'email', 'status', 'propertyName', 'unitLabel', 'leaseId', 'leaseStatus', 'leaseStart', 'leaseEnd'];
const LEASE_FIELDS = ['id', 'reference', 'status', 'tenantId', 'tenantName', 'propertyId', 'propertyName', 'unitId', 'unitLabel', 'placement', 'startDate', 'endDate', 'lastDay', 'termMonths', 'daysLeft', 'paymentDay', 'frequencyLabel', 'renewalId'];
const LEASE_MONEY = ['rent', 'rentPer', 'monthlyRent', 'deposit'];
const ARREARS_FIELDS = ['id', 'reference', 'tenantId', 'tenantName', 'propertyName', 'unitLabel', 'leaseReference', 'description', 'period', 'dueDate', 'currency', 'amountDue', 'amountPaid', 'balance', 'outstandingMinor', 'daysOverdue', 'bucket', 'status'];
const PAYMENT_FIELDS = ['id', 'reference', 'receiptNumber', 'paidOn', 'currency', 'amount', 'amountMinor', 'methodLabel', 'status', 'verification', 'tenantName', 'propertyName', 'unitLabel', 'leaseReference', 'reversed'];
const MAINTENANCE_FIELDS = ['id', 'title', 'category', 'priority', 'status', 'propertyId', 'propertyName', 'unitId', 'unitLabel', 'reportedAt', 'scheduledFor', 'resolvedAt', 'blocksOccupancy'];

const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 8) + '01';

/* ---------------------------------------------------------------------- */
/* The catalogue                                                           */
/* ---------------------------------------------------------------------- */

const OPS = {
  /* ---- Read ---------------------------------------------------------- */

  'portfolio.summary': {
    kind: 'read', module: 'overview', level: 'view',
    describe: 'Counts and rates across the properties this person can see: properties, units, occupancy, active leases, open maintenance; rent figures if their role sees finance.',
    input: {},
    async run(org) {
      const s = await repo.getPortfolioSummary(org);
      const base = pick(s, ['properties', 'buildings', 'units', 'occupied', 'vacant', 'maintenanceUnits', 'occupancyRate', 'activeLeases', 'openMaintenance', 'generatedAt']);
      return seesMoney() ? { ...base, ...pick(s, ['monthlyRentRoll', 'outstanding', 'overdue', 'billedThisMonth', 'collectedThisMonth']) } : base;
    },
  },

  'properties.search': {
    kind: 'read', module: 'properties', level: 'view',
    describe: 'Find properties by name, code, area or city.',
    input: { query: { type: 'string', max: 80 }, includeArchived: { type: 'boolean' }, limit: { type: 'number', min: 1, max: 100 } },
    async run(org, i) {
      const rows = await repo.listProperties(org, { query: i.query || '', status: i.includeArchived ? 'all' : 'active' });
      return { total: rows.length, properties: rows.slice(0, limitOf(i.limit)).map((p) => pick(p, PROPERTY_FIELDS)) };
    },
  },

  'property.details': {
    kind: 'read', module: 'properties', level: 'view',
    describe: 'One property: location, structure counts, occupancy and open maintenance.',
    input: { propertyId: { type: 'id', required: true } },
    async run(org, i) {
      const p = await repo.getProperty(i.propertyId);
      if (!p || p.organisationId !== org) return notFound('property');
      return {
        ...pick(p, PROPERTY_FIELDS),
        buildings: (p.buildings || []).length,
        units: (p.units || []).length,
        occupied: (p.units || []).filter((u) => u.status === 'occupied').length,
        vacant: (p.units || []).filter((u) => u.status === 'vacant').length,
        openMaintenance: (p.maintenance || []).filter((m) => m.status !== 'resolved').length,
      };
    },
  },

  'property.occupancy': {
    kind: 'read', module: 'properties', level: 'view',
    describe: 'Rooms and units at one property, each occupied, vacant or under maintenance, with the current tenant.',
    input: { propertyId: { type: 'id', required: true }, status: { type: 'enum', values: ['all', 'occupied', 'vacant', 'maintenance'] } },
    async run(org, i) {
      const p = await repo.getProperty(i.propertyId);
      if (!p || p.organisationId !== org) return notFound('property');
      const units = (await repo.listUnits(org)).filter((u) => u.propertyId === p.id && !u.archived);
      const shown = !i.status || i.status === 'all' ? units : units.filter((u) => u.status === i.status);
      const count = (s) => units.filter((u) => u.status === s).length;
      return {
        property: pick(p, ['id', 'name', 'code']),
        totals: { units: units.length, occupied: count('occupied'), vacant: count('vacant'), maintenance: count('maintenance'), occupancyRate: units.length ? count('occupied') / units.length : 0 },
        units: shown.map((u) => ({ ...pick(u, UNIT_FIELDS), ...(seesMoney() ? pick(u, ['rentPer', 'monthlyRent']) : {}) })),
      };
    },
  },

  'tenants.search': {
    kind: 'read', module: 'tenants', level: 'view',
    describe: 'Find tenants by name, phone or email, with their current unit. Identity-document numbers are never returned.',
    input: { query: { type: 'string', max: 80 }, status: { type: 'enum', values: ['all', 'current', 'upcoming', 'applicant', 'past', 'archived'] }, limit: { type: 'number', min: 1, max: 100 } },
    async run(org, i) {
      const rows = await repo.listTenants(org, { query: i.query || '', status: i.status || 'all' });
      return {
        total: rows.length,
        tenants: rows.slice(0, limitOf(i.limit)).map((t) => ({ ...pick(t, TENANT_FIELDS), ...(seesMoney() ? pick(t, ['balance', 'overdue']) : {}) })),
      };
    },
  },

  'lease.details': {
    kind: 'read', module: 'leases', level: 'view',
    describe: 'One lease by id, or the current lease of a tenant: dates, status, rent and deposit.',
    input: { leaseId: { type: 'id' }, tenantId: { type: 'id' } },
    async run(org, i) {
      let leaseId = i.leaseId;
      if (!leaseId && i.tenantId) leaseId = (await repo.getTenant(i.tenantId))?.leaseId;
      if (!leaseId) throw new ValidationError('Give a leaseId or a tenantId with a current lease.', 'leaseId');
      const l = await repo.getLease(leaseId);
      if (!l || l.organisationId !== org) return notFound('lease');
      return { ...pick(l, LEASE_FIELDS), ...pick(l, LEASE_MONEY) };
    },
  },

  'rent.outstanding': {
    kind: 'read', module: 'finance', level: 'view',
    describe: 'Rent past its due date and unpaid (arrears), by tenant and charge. Optionally only one property or tenant.',
    input: { propertyId: { type: 'id' }, tenantId: { type: 'id' }, limit: { type: 'number', min: 1, max: 100 } },
    async run(org, i) {
      const a = await repo.getArrears(org, { propertyId: i.propertyId || '', tenantId: i.tenantId || '' });
      return { total: a.total, totalMinor: a.totalMinor, tenants: a.tenants, charges: a.rows.slice(0, limitOf(i.limit, 50)).map((r) => pick(r, ARREARS_FIELDS)) };
    },
  },

  'payments.history': {
    kind: 'read', module: 'finance', level: 'view',
    describe: 'Payments received, newest first. Filter by tenant, property or date range.',
    input: { tenantId: { type: 'id' }, propertyId: { type: 'id' }, from: { type: 'date' }, to: { type: 'date' }, limit: { type: 'number', min: 1, max: 100 } },
    async run(org, i) {
      const rows = await repo.listPayments(org, { tenantId: i.tenantId || '', propertyId: i.propertyId || '', from: i.from || '', to: i.to || '' });
      return { total: rows.length, payments: rows.slice(0, limitOf(i.limit)).map((p) => pick(p, PAYMENT_FIELDS)) };
    },
  },

  'finance.summary': {
    kind: 'read', module: 'finance', level: 'view',
    describe: 'Rent due, collected, outstanding and overdue, collection rate, deposits held and expenses for a period (default: this month).',
    input: { from: { type: 'date' }, to: { type: 'date' } },
    async run(org, i) {
      const period = { from: i.from || monthStart(), to: i.to || today() };
      if (period.from > period.to) throw new ValidationError('from must be on or before to.', 'from');
      const o = await repo.getFinanceOverview(org, period);
      return { period, ...o.kpis ? { kpis: o.kpis } : pick(o, Object.keys(o).filter((k) => typeof o[k] !== 'object' || o[k] === null)) };
    },
  },

  'maintenance.list': {
    kind: 'read', module: 'maintenance', level: 'view',
    describe: 'Maintenance requests, optionally for one property or status.',
    input: { propertyId: { type: 'id' }, status: { type: 'enum', values: ['all', 'open', 'scheduled', 'in_progress', 'resolved'] }, limit: { type: 'number', min: 1, max: 100 } },
    async run(org, i) {
      let rows = await repo.listMaintenance(org, { status: i.status || 'all' });
      if (i.propertyId) rows = rows.filter((m) => m.propertyId === i.propertyId);
      return { total: rows.length, requests: rows.slice(0, limitOf(i.limit)).map((m) => pick(m, MAINTENANCE_FIELDS)) };
    },
  },

  /* ---- Prepare (checked drafts, nothing saved) ------------------------ */

  'tenant.prepare': {
    kind: 'prepare', module: 'tenants', level: 'manage', saves: 'tenant.create',
    describe: 'Check a new tenant record against FIE’s rules (phone format, duplicates, ID format) without saving.',
    input: TENANT_INPUT(),
    async run(org, i) { return { draft: repo.checkTenantInput(org, i) }; },
  },

  'lease.prepare': {
    kind: 'prepare', module: 'leases', level: 'manage', saves: 'lease.create',
    describe: 'Check a lease draft: tenant and unit, dates free of other leases, term and rent rules. Saves nothing.',
    input: LEASE_INPUT(),
    async run(org, i) { return { draft: repo.checkLeaseInput(org, i), note: 'Saving it signs the lease: its rent schedule and deposit record are created.' }; },
  },

  'expense.prepare': {
    kind: 'prepare', module: 'finance', level: 'manage', saves: 'expense.create',
    describe: 'Check an expense entry (amount, date, property/unit, method) without saving.',
    input: EXPENSE_INPUT(),
    async run(org, i) { return { draft: repo.checkExpenseInput(org, i) }; },
  },

  'maintenance.prepare': {
    kind: 'prepare', module: 'maintenance', level: 'manage', saves: 'maintenance.create',
    describe: 'Check a maintenance request (property, unit, title, category, priority) without saving.',
    input: MAINTENANCE_INPUT(),
    async run(org, i) { return { draft: repo.checkMaintenanceInput(org, i) }; },
  },

  'rentReminder.prepare': {
    kind: 'prepare', module: 'finance', level: 'view', saves: null,
    describe: 'Draft a polite rent reminder for one tenant from their overdue charges. FIE does not send it — a person copies or sends it.',
    input: { tenantId: { type: 'id', required: true } },
    async run(org, i) {
      const tenant = await repo.getTenant(i.tenantId);
      if (!tenant || tenant.organisationId !== org) return notFound('tenant');
      const a = await repo.getArrears(org, { tenantId: tenant.id });
      if (!a.rows.length) return { draft: null, note: `${tenant.name} has no overdue rent.` };
      const cur = a.rows[0].currency;
      const lines = a.rows.map((r) => `• ${r.description || r.period} — ${cur} ${r.balance} (due ${r.dueDate})`);
      const message = `Dear ${tenant.contactName || tenant.name},\n\nThis is a friendly reminder that the following rent is overdue for ${unitName(tenant.unitLabel || a.rows[0].unitLabel)}, ${tenant.propertyName || a.rows[0].propertyName}:\n\n${lines.join('\n')}\n\nTotal outstanding: ${cur} ${a.total}.\n\nIf you have already paid, please share the payment reference so we can update our records. Thank you.`;
      return { draft: { to: { name: tenant.name, phone: tenant.phone || '', email: tenant.email || '' }, message, charges: a.rows.map((r) => pick(r, ARREARS_FIELDS)) }, note: 'Not sent. FIE has no messaging connection yet.' };
    },
  },

  'report.prepare': {
    kind: 'prepare', module: 'reports', level: 'view', saves: null,
    describe: 'Assemble the figures for a report (portfolio, arrears, collections or maintenance). Returns data only; nothing is saved or sent.',
    input: { type: { type: 'enum', required: true, values: ['portfolio', 'arrears', 'collections', 'maintenance'] }, from: { type: 'date' }, to: { type: 'date' } },
    async run(org, i) {
      const sub = { portfolio: 'portfolio.summary', arrears: 'rent.outstanding', collections: 'finance.summary', maintenance: 'maintenance.list' }[i.type];
      const res = await runOperation(sub, i.type === 'collections' ? { from: i.from, to: i.to } : {});
      if (!res.ok) return res;
      return { report: i.type, generatedAt: new Date().toISOString(), data: res.data };
    },
  },

  /* ---- Write (confirmed by a person; audited as 'assistant') ---------- */

  'tenant.create': {
    kind: 'write', module: 'tenants', level: 'manage',
    describe: 'Save a new tenant record (after tenant.prepare and a person’s confirmation).',
    input: TENANT_INPUT(),
    async run(org, i) { return pick(await repo.createTenant(org, i), ['id', 'name', 'type', 'phone', 'email']); },
  },

  'lease.create': {
    kind: 'write', module: 'leases', level: 'manage', sensitive: true,
    describe: 'Sign a lease (after lease.prepare and a person’s confirmation). Creates its rent schedule and deposit record.',
    input: LEASE_INPUT(),
    async run(org, i) { return pick(await repo.createLease(org, i), LEASE_FIELDS); },
  },

  'expense.create': {
    kind: 'write', module: 'finance', level: 'manage', sensitive: true,
    describe: 'Record an expense (after expense.prepare and a person’s confirmation).',
    input: EXPENSE_INPUT(),
    async run(org, i) { return pick(await repo.createExpense(org, i), ['id', 'reference', 'title', 'category', 'amount', 'currency', 'date', 'propertyName']); },
  },

  'maintenance.create': {
    kind: 'write', module: 'maintenance', level: 'manage',
    describe: 'Log a maintenance request (after maintenance.prepare and a person’s confirmation).',
    input: MAINTENANCE_INPUT(),
    async run(org, i) { return pick(await repo.createMaintenanceRequest(org, i), MAINTENANCE_FIELDS); },
  },
};

/** Changes FIE Intelligence must never make; a person does them in the app. */
export const HUMAN_ONLY = Object.freeze({
  'payment.record': 'Recording money received needs a person who has checked it arrived.',
  'payment.reverse': 'Reversing a payment changes receipts and balances.',
  'charge.adjust': 'Adjusting or waiving rent is a financial decision.',
  'charge.cancel': 'Cancelling a charge is a financial decision.',
  'deposit.refund': 'Refunds pay money out.',
  'deposit.deduct': 'Deductions from a deposit need a person’s judgement and evidence.',
  'lease.terminate': 'Ending a tenancy affects a person’s home or business.',
  'lease.renew': 'Renewal terms are agreed with the tenant.',
  'record.archive': 'Archiving hides records from daily work.',
  'record.delete': 'Deleting is permanent.',
  'team.access': 'Changing who can see what is an owner’s decision.',
  'data.reset': 'Resetting data discards everyone’s changes.',
});

function TENANT_INPUT() {
  return {
    type: { type: 'enum', values: ['individual', 'company'] }, name: { type: 'string', required: true, max: 120 }, contactName: { type: 'string', max: 120 },
    phone: { type: 'string', required: true, max: 30 }, altPhone: { type: 'string', max: 30 }, email: { type: 'string', max: 120 },
    idType: { type: 'string', max: 30 }, idNumber: { type: 'string', max: 40 }, occupation: { type: 'string', max: 80 }, employer: { type: 'string', max: 80 },
    nationality: { type: 'string', max: 40 }, postalAddress: { type: 'string', max: 160 }, emergencyName: { type: 'string', max: 80 },
    emergencyPhone: { type: 'string', max: 30 }, emergencyRelation: { type: 'string', max: 40 }, notes: { type: 'string', max: 1000 },
  };
}
function LEASE_INPUT() {
  return {
    tenantId: { type: 'id', required: true }, unitId: { type: 'id', required: true }, startDate: { type: 'date', required: true },
    endDate: { type: 'date' }, termMonths: { type: 'number', min: 1, max: 120 }, rent: { type: 'string', required: true, max: 20 },
    rentFrequency: { type: 'string', max: 20 }, deposit: { type: 'string', max: 20 }, paymentDay: { type: 'number', min: 1, max: 28 }, notes: { type: 'string', max: 1000 },
  };
}
function EXPENSE_INPUT() {
  return {
    title: { type: 'string', required: true, max: 120 }, description: { type: 'string', max: 600 }, category: { type: 'string', required: true, max: 40 },
    amount: { type: 'string', required: true, max: 20 }, date: { type: 'date', required: true }, propertyId: { type: 'id' }, buildingId: { type: 'id' }, unitId: { type: 'id' },
    vendor: { type: 'string', max: 100 }, method: { type: 'string', required: true, max: 30 }, transactionRef: { type: 'string', max: 60 }, notes: { type: 'string', max: 600 },
  };
}
function MAINTENANCE_INPUT() {
  return {
    propertyId: { type: 'id', required: true }, unitId: { type: 'id' }, title: { type: 'string', required: true, max: 140 },
    category: { type: 'string', max: 40 }, priority: { type: 'string', max: 20 }, description: { type: 'string', max: 2000 }, blocksOccupancy: { type: 'boolean' },
  };
}

function notFound(what) {
  return { ok: false, error: { code: 'not_found', message: `No ${what} with that id.` } };
}

/* ---------------------------------------------------------------------- */
/* Running an operation                                                    */
/* ---------------------------------------------------------------------- */

/** What the catalogue offers, for documentation or a future tool list. Never includes HUMAN_ONLY. */
export function listOperations() {
  return Object.entries(OPS).map(([name, op]) => ({
    name, kind: op.kind, module: op.module, level: op.level, describe: op.describe,
    input: op.input, saves: op.saves ?? null, sensitive: Boolean(op.sensitive),
    allowed: can(op.module, op.level),
  }));
}

/**
 * Run one operation as the signed-in person.
 *   name      e.g. 'tenants.search'
 *   input     plain object, checked against the operation's schema
 *   options   { confirmed: true } required for writes
 */
export async function runOperation(name, input = {}, { confirmed = false } = {}) {
  if (Object.hasOwn(HUMAN_ONLY, name)) return fail('human_only', HUMAN_ONLY[name]);
  const op = Object.hasOwn(OPS, name) ? OPS[name] : null;
  if (!op) return fail('unknown_operation', `There is no operation called “${name}”.`);

  const member = actor();
  if (!member || member.status !== 'active') return fail('forbidden', 'Sign in first.');
  if (!can(op.module, op.level)) return fail('forbidden', `Your role can’t ${op.level === 'manage' ? 'change' : 'view'} this.`);
  const org = member.organisationId; // never from the input

  let clean;
  try { clean = checkInput(op.input, input); } catch (e) { return fail('invalid_input', e.message, e.field); }

  if (op.kind === 'write' && confirmed !== true) {
    return fail('confirmation_required', 'A person must review and confirm this change before it is saved.');
  }

  try {
    // Drafts and writes also check property clearance on the ids given
    // (property, unit or lease), exactly as the app's own changes do.
    if (op.level === 'manage') assertCan(op.module, [clean]);
    const run = () => op.run(org, clean);
    const data = op.kind === 'write' ? await withChannel('assistant', run) : await run();
    if (data && data.ok === false && data.error) return data; // not_found etc.
    return { ok: true, data: redact(data) };
  } catch (e) {
    if (e instanceof PermissionError || e?.name === 'PermissionError') return fail('forbidden', e.message);
    if (e instanceof ValidationError || e?.name === 'ValidationError') return fail('invalid_input', e.message, e.field);
    return fail('failed', e?.message || 'Something went wrong.');
  }
}

function fail(code, message, field) {
  return { ok: false, error: { code, message, ...(field ? { field } : {}) } };
}
