/**
 * DEMONSTRATION LEDGER (Phase 4)
 *
 * Seeds the financial records for the generated portfolio, using the same
 * rent-schedule rules as the live service (js/services/rentSchedule.js):
 *
 *   rent charges (each lease's schedule from the ledger's opening date),
 *   payments with their allocations and receipt numbers,
 *   security deposits with receipts, deductions and refunds,
 *   operating expenses, a few adjustments and arrears follow-ups.
 *
 * Opening date: the ledger starts on the 1st of the month six months ago.
 * Rent for earlier periods is treated as settled before FIE was adopted
 * (as when a company brings an existing portfolio onto a new system), so
 * it is neither charged nor shown as arrears. Every amount is an integer
 * number of minor units (pesewas / cents). Deterministic per record.
 *
 * All names, numbers and transaction IDs here are fictional.
 */

import { rentPeriods } from '../services/rentSchedule.js';
import { ymd, addDays, addMonths, daysBetweenDays } from '../utils/dates.js';
import { toMinor } from '../utils/money.js';
import { firstNames } from './people.js';

function hashString(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function seeded(key) {
  let a = hashString(key);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const intBetween = (r, min, max) => Math.floor(min + r() * (max - min + 1));
const pick = (r, list) => list[Math.floor(r() * list.length)];
const roundMinor = (minor, step) => Math.max(step, Math.round(minor / step) * step);

const MANAGER = 'Ama Owusu';
const METHOD_MIX = [
  ['mobile_money', 0.46], ['bank_transfer', 0.34], ['cash', 0.1], ['cheque', 0.07], ['card', 0.03],
];
const NETWORKS = ['mtn', 'mtn', 'mtn', 'telecel', 'airteltigo'];

function methodFor(r) {
  const x = r();
  let acc = 0;
  for (const [m, w] of METHOD_MIX) { acc += w; if (x < acc) return m; }
  return 'bank_transfer';
}

const timeOn = (day, r) => `${day}T${String(intBetween(r, 8, 18)).padStart(2, '0')}:${String(intBetween(r, 0, 59)).padStart(2, '0')}:00.000Z`;

export function buildLedger(db, now) {
  const today = ymd(now);
  const ledgerOpen = ymd(new Date(now.getFullYear(), now.getMonth() - 6, 1));
  const currencyOf = new Map(db.organisations.map((o) => [o.id, o.currency]));
  const seq = {};
  const ref = (orgId, prefix) => {
    const s = (seq[orgId] ||= {});
    s[prefix] = (s[prefix] || 0) + 1;
    return `${prefix}-${String(s[prefix]).padStart(6, '0')}`;
  };
  const usedTxn = new Set();
  const txnRef = (method, r) => {
    for (;;) {
      const v = method === 'mobile_money' ? String(intBetween(r, 4_100_000_000, 9_899_999_999))
        : method === 'bank_transfer' ? `FT${intBetween(r, 24_000_000, 26_999_999)}${pick(r, ['GH', 'AC', 'KS'])}`
          : method === 'cheque' ? String(intBetween(r, 100_000, 999_999))
            : method === 'card' ? `AUTH${intBetween(r, 100_000, 999_999)}` : '';
      if (!v || !usedTxn.has(v)) { if (v) usedTxn.add(v); return v; }
    }
  };
  const tenantById = new Map(db.tenants.map((t) => [t.id, t]));
  const leaseById = new Map(db.leases.map((l) => [l.id, l]));

  /* ---- Lease references and opening date ---- */
  [...db.leases].sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : a.id < b.id ? -1 : 1)).forEach((l) => {
    l.reference = ref(l.organisationId, 'LSE');
    l.billingFrom = l.startDate > ledgerOpen ? l.startDate : ledgerOpen;
  });

  /* ---- Charges ---- */
  const chargesByLease = new Map();
  for (const lease of db.leases) {
    const cur = currencyOf.get(lease.organisationId);
    const list = rentPeriods(lease, { currency: cur }).map((p) => ({
      id: `chg-${lease.id.slice(4)}-${p.periodStart.replace(/-/g, '')}`,
      organisationId: lease.organisationId,
      reference: null,
      kind: 'rent',
      propertyId: lease.propertyId,
      unitId: lease.unitId,
      tenantId: lease.tenantId,
      leaseId: lease.id,
      description: p.description,
      currency: cur,
      amountMinor: p.amountMinor,
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      issueDate: p.issueDate,
      dueDate: p.dueDate,
      source: 'schedule',
      cancelledAt: null,
      createdAt: `${p.issueDate < lease.billingFrom ? lease.billingFrom : p.issueDate}T06:00:00.000Z`,
      createdBy: 'System',
    }));
    chargesByLease.set(lease.id, list);
    db.charges.push(...list);
  }
  db.charges.sort((a, b) => (a.issueDate < b.issueDate ? -1 : a.issueDate > b.issueDate ? 1 : a.id < b.id ? -1 : 1));
  db.charges.forEach((c) => { c.reference = ref(c.organisationId, 'CHG'); });

  /* ---- Payments and allocations ---- */
  const payments = [];
  const addPayment = ({ lease, paidOn, amountMinor, allocations, r, notes = '' }) => {
    if (paidOn > today || amountMinor <= 0) return;
    const tenant = tenantById.get(lease.tenantId);
    const method = methodFor(r);
    const createdAt = timeOn(paidOn, r);
    const payment = {
      id: `pay-${lease.id}-${payments.length}`,
      organisationId: lease.organisationId,
      reference: null,
      receiptNumber: null,
      tenantId: lease.tenantId,
      leaseId: lease.id,
      propertyId: lease.propertyId,
      unitId: lease.unitId,
      currency: currencyOf.get(lease.organisationId),
      amountMinor,
      paidOn,
      method,
      momoNetwork: method === 'mobile_money' ? pick(r, NETWORKS) : '',
      senderNumber: method === 'mobile_money' ? (tenant?.phone || '').replace(/\s/g, '').replace(/^\+233/, '0') : '',
      transactionRef: txnRef(method, r),
      purpose: allocations.length ? 'rent' : 'advance',
      notes,
      attachment: method === 'bank_transfer' && r() < 0.3 ? { name: `bank-advice-${paidOn}.pdf`, sizeKb: intBetween(r, 60, 240), type: 'application/pdf', stored: false } : null,
      status: 'confirmed',
      verification: 'manual',
      receivedBy: MANAGER,
      createdAt,
      createdBy: MANAGER,
    };
    payments.push(payment);
    allocations.forEach(({ charge, minor }) => {
      db.allocations.push({ id: `alc-${payment.id}-${charge.id}`, organisationId: lease.organisationId, paymentId: payment.id, chargeId: charge.id, amountMinor: minor, createdAt, createdBy: MANAGER });
    });
  };

  const profiles = new Map();
  for (const lease of db.leases) {
    const charges = (chargesByLease.get(lease.id) || []).filter((c) => c.dueDate <= today);
    const upcoming = (chargesByLease.get(lease.id) || []).filter((c) => c.dueDate > today);
    if (!charges.length && !upcoming.length) continue;
    const r = seeded(`ledger:${lease.id}`);
    const roll = seeded(`profile:${lease.id}`)();
    const ended = (lease.terminatedOn || lease.endDate) < today;
    const arrearsExit = lease.terminationReason === 'Rent arrears';
    const profile = ended ? (arrearsExit ? 'chronic' : 'good') : roll < 0.04 ? 'chronic' : roll < 0.12 ? 'late' : 'good';
    profiles.set(lease.id, profile);
    const n = charges.length;
    const pairUp = lease.rentFrequency === 'monthly' && profile === 'good' && r() < 0.15;

    for (let i = 0; i < n; i += 1) {
      const c = charges[i];
      const fromEnd = n - 1 - i;
      let ratio = 1;
      let delay = r() < 0.8 ? intBetween(r, -4, 3) : intBetween(r, 4, 10);
      if (profile === 'late') { delay = intBetween(r, 3, 14); if (fromEnd === 0) ratio = 0.6; }
      if (profile === 'chronic') {
        delay = intBetween(r, 6, 20);
        if (fromEnd <= 1) ratio = 0;
        else if (fromEnd === 2) ratio = 0.4;
      }
      if (ratio === 0) continue;

      // Two months paid together on the first one's due date.
      if (pairUp && i + 1 < n && fromEnd >= 1 && i % 2 === 0) {
        const next = charges[i + 1];
        const paidOn = addDays(c.dueDate, intBetween(r, -3, 2));
        if (paidOn <= today) {
          addPayment({ lease, paidOn, amountMinor: c.amountMinor + next.amountMinor, allocations: [{ charge: c, minor: c.amountMinor }, { charge: next, minor: next.amountMinor }], r, notes: 'Two months paid together.' });
          i += 1;
          continue;
        }
      }
      const paidOn = addDays(c.dueDate, delay);
      if (paidOn > today) continue; // not paid yet
      const minor = ratio === 1 ? c.amountMinor : roundMinor(Math.round(c.amountMinor * ratio), 100);
      // Late payers clear the remainder of an older part payment later.
      addPayment({ lease, paidOn, amountMinor: minor, allocations: [{ charge: c, minor }], r });
      if (ratio < 1 && profile === 'late' && fromEnd > 0) {
        addPayment({ lease, paidOn: addDays(paidOn, 12), amountMinor: c.amountMinor - minor, allocations: [{ charge: c, minor: c.amountMinor - minor }], r });
      }
    }

    // A few good payers pay ahead: the next period in full, or a part as credit.
    if (profile === 'good' && !ended) {
      const x = r();
      const last = charges.at(-1);
      if (x < 0.05 && upcoming[0] && last) {
        addPayment({ lease, paidOn: addDays(today, -intBetween(r, 1, 8)), amountMinor: upcoming[0].amountMinor, allocations: [{ charge: upcoming[0], minor: upcoming[0].amountMinor }], r, notes: 'Paid in advance.' });
      } else if (x < 0.08 && last) {
        const extra = roundMinor(Math.round(last.amountMinor / 2), 1000);
        addPayment({ lease, paidOn: addDays(today, -intBetween(r, 2, 15)), amountMinor: extra, allocations: [], r, notes: 'Advance towards next rent — kept as credit.' });
      }
    }
  }
  payments.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  payments.forEach((p) => {
    p.reference = ref(p.organisationId, 'PAY');
    p.receiptNumber = ref(p.organisationId, 'RCT');
  });
  db.payments.push(...payments);

  /* ---- Security deposits ---- */
  const chainStart = (lease) => {
    let l = lease;
    while (l.renewedFromId && leaseById.get(l.renewedFromId)) l = leaseById.get(l.renewedFromId);
    return l;
  };
  const deposits = [];
  const depositTxns = [];
  for (const lease of db.leases) {
    if (lease.renewedToId || !lease.deposit) continue;
    const last = lease.terminatedOn || lease.endDate;
    if (last < lease.startDate) continue; // cancelled
    if (last < ledgerOpen) continue; // settled before the ledger opened
    const cur = currencyOf.get(lease.organisationId);
    const r = seeded(`deposit:${lease.id}`);
    const first = chainStart(lease);
    const deposit = {
      id: `dep-${lease.id}`, organisationId: lease.organisationId, reference: null,
      tenantId: lease.tenantId, leaseId: lease.id, propertyId: lease.propertyId, unitId: lease.unitId,
      currency: cur, expectedMinor: toMinor(lease.deposit, cur), notes: '',
      ...(first.id !== lease.id ? { leaseHistory: [first.id] } : {}),
      createdAt: `${ymd(first.createdAt)}T09:00:00.000Z`, createdBy: MANAGER,
    };
    deposits.push(deposit);
    const add = (type, amountMinor, date, extra = {}) => {
      if (amountMinor <= 0 || date > today) return;
      const method = type === 'receipt' || type === 'refund' ? methodFor(r) : '';
      depositTxns.push({
        id: `dtx-${deposit.id}-${depositTxns.length}`, organisationId: lease.organisationId, depositId: deposit.id, reference: null,
        type, amountMinor, date, method, transactionRef: method ? txnRef(method, r) : '', reason: '', notes: '', createdAt: timeOn(date, r), createdBy: MANAGER, ...extra,
      });
    };
    const upcoming = lease.startDate > today;
    if (upcoming) {
      const x = r();
      const signed = ymd(lease.createdAt);
      if (x < 0.5) add('receipt', deposit.expectedMinor, signed);
      else if (x < 0.75) add('receipt', roundMinor(Math.round(deposit.expectedMinor / 2), 100), signed);
    } else {
      add('receipt', deposit.expectedMinor, addDays(first.startDate, -intBetween(r, 2, 6)));
    }
    if (last < today) {
      // Tenancy over: settle the deposit a week or two after move-out.
      const settleOn = addDays(last, intBetween(r, 5, 14));
      if (settleOn <= today) {
        const returned = lease.depositReturned != null ? toMinor(lease.depositReturned, cur) : deposit.expectedMinor;
        const kept = deposit.expectedMinor - returned;
        if (kept > 0) add('deduction', kept, settleOn, { reason: lease.terminationReason === 'Rent arrears' ? 'Unpaid rent at move-out' : 'Damage beyond fair wear and tear', notes: 'Agreed with the tenant at the move-out inspection.' });
        add('refund', returned, settleOn, { reason: 'Deposit returned at the end of the lease' });
      }
    }
  }
  deposits.forEach((d) => { d.reference = ref(d.organisationId, 'DEP'); });
  depositTxns.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).forEach((t) => { t.reference = ref(t.organisationId, 'DTX'); });
  db.deposits.push(...deposits);
  db.depositTransactions.push(...depositTxns);

  /* ---- Expenses ---- */
  const expenses = [];
  const addExpense = (property, { title, category, amountMinor, date, vendor, method = 'bank_transfer', unitId = null, buildingId = null, description = '' }, r) => {
    if (date > today || date < ledgerOpen || amountMinor <= 0) return;
    expenses.push({
      id: `exp-${property.id}-${expenses.length}`, organisationId: property.organisationId, reference: null, title, description, category,
      amountMinor, currency: currencyOf.get(property.organisationId), date, propertyId: property.id, buildingId, unitId, vendor, method,
      transactionRef: method === 'cash' ? '' : txnRef(method, r), attachment: r() < 0.55 ? { name: `${category}-${date}.pdf`, sizeKb: intBetween(r, 40, 320), type: 'application/pdf', stored: false } : null,
      notes: '', createdAt: timeOn(date, r), createdBy: MANAGER, voidedAt: null,
    });
  };
  const SECURITY = ['Shield Guard Services', 'Fortress Security Ltd', 'Safeguard Patrols GH'];
  const CLEANERS = ['Sparkle Cleaning Co.', 'Bright Homes Cleaning', 'Neat & Tidy Services'];
  for (const property of db.properties) {
    const units = db.units.filter((u) => u.propertyId === property.id);
    if (!units.length) continue;
    const cur = currencyOf.get(property.organisationId);
    const meanRent = units.reduce((s, u) => s + (Number(u.rent) || 0), 0) / units.length;
    const scale = toMinor(meanRent, cur);
    const step = cur === 'USD' ? 500 : 1000;
    const r = seeded(`expenses:${property.id}`);
    const security = pick(r, SECURITY);
    const cleaner = pick(r, CLEANERS);
    for (let m = 0; m < 7; m += 1) {
      const month = addMonths(ledgerOpen, m);
      addExpense(property, { title: 'Electricity (ECG prepaid) — common areas', category: 'utilities', amountMinor: roundMinor(Math.round(scale * (0.04 + units.length * 0.012) * (0.85 + r() * 0.3)), step), date: addDays(month, intBetween(r, 2, 9)), vendor: 'ECG prepaid vending', method: 'mobile_money' }, r);
      if (units.length >= 4) addExpense(property, { title: 'Security guard service', category: 'security', amountMinor: roundMinor(Math.round(scale * (0.35 + units.length * 0.015)), step), date: addDays(month, intBetween(r, 24, 27)), vendor: security }, r);
      if (units.length >= 4) addExpense(property, { title: 'Common-area cleaning', category: 'cleaning', amountMinor: roundMinor(Math.round(scale * (0.12 + units.length * 0.006)), step), date: addDays(month, intBetween(r, 24, 28)), vendor: cleaner, method: pick(r, ['mobile_money', 'cash']) }, r);
      if (m % 3 === 1) addExpense(property, { title: 'Water (Ghana Water) — quarterly bill', category: 'utilities', amountMinor: roundMinor(Math.round(scale * (0.05 + units.length * 0.01)), step), date: addDays(month, intBetween(r, 10, 18)), vendor: 'Ghana Water Ltd', method: 'bank_transfer' }, r);
      if (r() < 0.25) addExpense(property, { title: pick(r, ['Bulbs, fittings and plumbing spares', 'Cleaning supplies', 'Garden and grounds supplies']), category: 'supplies', amountMinor: roundMinor(Math.round(scale * (0.02 + r() * 0.05)), step), date: addDays(month, intBetween(r, 3, 26)), vendor: pick(r, ['Kingsway Hardware', 'Melcom', 'Local supplier']), method: 'cash' }, r);
    }
    const anyMonth = addMonths(ledgerOpen, intBetween(r, 0, 5));
    addExpense(property, { title: 'Property insurance premium', category: 'insurance', amountMinor: roundMinor(Math.round(scale * (0.6 + units.length * 0.05)), step), date: addDays(anyMonth, intBetween(r, 1, 20)), vendor: pick(r, ['Star Assurance', 'Enterprise Insurance', 'SIC Insurance']) }, r);
    addExpense(property, { title: 'Property rate — Metropolitan Assembly', category: 'taxes', amountMinor: roundMinor(Math.round(scale * (0.3 + units.length * 0.02)), step), date: addDays(addMonths(ledgerOpen, intBetween(r, 0, 5)), intBetween(r, 5, 25)), vendor: 'Metropolitan Assembly' }, r);
    if (property.ownershipType && property.ownershipType !== 'company' && property.managementFeePct) {
      // Managed for an owner: the fee is earned by the manager, recorded here for completeness.
    }
  }
  for (const m of db.maintenance) {
    if (!m.actualCost || !m.resolvedAt) continue;
    const property = db.properties.find((p) => p.id === m.propertyId);
    const unit = m.unitId ? db.units.find((u) => u.id === m.unitId) : null;
    addExpense(property, { title: m.title, category: 'maintenance', amountMinor: toMinor(m.actualCost, currencyOf.get(property.organisationId)), date: ymd(m.resolvedAt), vendor: m.vendor || 'In-house team', unitId: unit?.id || null, buildingId: unit?.buildingId || null, description: m.description }, seeded(`exp:${m.id}`));
  }
  expenses.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).forEach((e) => { e.reference = ref(e.organisationId, 'EXP'); });
  db.expenses.push(...expenses);

  /* ---- Adjustments and follow-ups ---- */
  const index = ledgerBalances(db, now);
  for (const org of db.organisations) {
    const r = seeded(`adjust:${org.id}`);
    const open = db.charges.filter((c) => c.organisationId === org.id && c.dueDate <= today && c.dueDate >= addDays(today, -60) && index.outstanding(c) === c.amountMinor);
    for (let i = 0; i < 2 && open.length; i += 1) {
      const c = open.splice(Math.floor(r() * open.length), 1)[0];
      const minor = roundMinor(Math.round(c.amountMinor * 0.1), 100);
      db.adjustments.push({
        id: `adj-${c.id}`, organisationId: org.id, reference: ref(org.id, 'ADJ'), chargeId: c.id, leaseId: c.leaseId, tenantId: c.tenantId,
        propertyId: c.propertyId, unitId: c.unitId, currency: c.currency, amountMinor: -minor,
        reason: i === 0 ? 'Credit for repairs paid by the tenant' : 'Rent discount agreed with the landlord', approvedBy: MANAGER,
        notes: i === 0 ? 'Tenant replaced a faulty water heater element; receipt seen.' : '', createdAt: `${addDays(c.dueDate, 2) > today ? today : addDays(c.dueDate, 2)}T10:15:00.000Z`, createdBy: MANAGER,
      });
    }
  }
  for (const [leaseId, profile] of profiles) {
    if (profile !== 'chronic') continue;
    const lease = leaseById.get(leaseId);
    if ((lease.terminatedOn || lease.endDate) < today) continue;
    const r = seeded(`followup:${leaseId}`);
    const tenant = tenantById.get(lease.tenantId);
    const oldest = db.charges.filter((c) => c.leaseId === leaseId && c.dueDate <= today && index.outstanding(c) > 0).sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1))[0];
    db.followUps.push({ id: `fup-${leaseId}-1`, organisationId: lease.organisationId, tenantId: lease.tenantId, chargeId: oldest?.id || null, leaseId, type: 'call', text: `Called ${tenant?.contactName?.split(' ')[0] || 'the tenant'}. Says salary is delayed this month; will pay part next week.`, followUpOn: null, createdAt: `${addDays(today, -intBetween(r, 6, 12))}T11:20:00.000Z`, createdBy: MANAGER });
    db.followUps.push({ id: `fup-${leaseId}-2`, organisationId: lease.organisationId, tenantId: lease.tenantId, chargeId: oldest?.id || null, leaseId, type: 'promise', text: `Promised to clear the balance by Mobile Money. ${pick(r, firstNames)} from the office to confirm receipt.`, followUpOn: addDays(today, intBetween(r, 2, 9)), createdAt: `${addDays(today, -intBetween(r, 1, 5))}T15:05:00.000Z`, createdBy: MANAGER });
  }
  db.followUps.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  /* ---- Audit: the opening of the ledger ---- */
  for (const org of db.organisations) {
    db.auditLog.push({
      id: `aud-open-${org.id}`, organisationId: org.id, at: `${ledgerOpen}T07:00:00.000Z`, actor: 'System', action: 'ledger.opened', entity: 'organisation', entityId: org.id,
      summary: `Ledger opened on ${ledgerOpen} (demonstration data). Rent for periods before this date was settled outside FIE and is not shown as charged or owed.`,
    });
  }
  db.sequences = seq;
  db.finance = { ledgerOpenedOn: ledgerOpen };
}

/** Balances during seeding (before the service layer exists). */
export function ledgerBalances(db, now = new Date()) {
  const paid = new Map();
  for (const a of db.allocations) if (!a.releasedAt) paid.set(a.chargeId, (paid.get(a.chargeId) || 0) + a.amountMinor);
  const adj = new Map();
  for (const a of db.adjustments || []) adj.set(a.chargeId, (adj.get(a.chargeId) || 0) + a.amountMinor);
  const today = ymd(now);
  return {
    paid: (c) => paid.get(c.id) || 0,
    outstanding: (c) => (c.cancelledAt ? 0 : Math.max(0, c.amountMinor + (adj.get(c.id) || 0) - (paid.get(c.id) || 0))),
    daysOverdue: (c) => Math.max(0, daysBetweenDays(c.dueDate, today)),
  };
}
