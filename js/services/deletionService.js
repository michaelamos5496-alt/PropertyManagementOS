/**
 * Permanent deletion: anything that can be added can be removed.
 *
 * Archive (portfolioService / tenancyService) hides a record and keeps its
 * history; delete removes it for good, together with everything that only
 * exists because of it, so no record is left pointing at something gone:
 *
 *   property  → its buildings, floors, units, variants, documents,
 *               maintenance requests, and the leases on its units
 *   building  → its floors and units (and their leases)
 *   floor     → its units (and their leases)
 *   unit      → its leases and maintenance requests
 *   room      → all of its beds (each a unit, as above)
 *   lease     → its rent charges (and adjustments), the payments on the
 *               lease with their allocations, its security deposit and
 *               the deposit's transactions, and arrears notes on them
 *   tenant    → their leases (and all of the above for each)
 *   variant   → only itself; units made from it keep their details
 *   maintenance request → only itself
 *
 * Expenses: deleting a property deletes the expenses recorded against it;
 * deleting a building or unit keeps its expenses on the property.
 *
 * Confirmed payments are never deleted on their own: a payment recorded in
 * error is reversed (financeService.reversePayment), which keeps it on
 * record. A cascade that removes payments is never silent: the dialog lists
 * them and asks for the name to be typed, and an audit entry records what
 * was removed, with totals.
 *
 * Tenants are people, not part of a property, so deleting a property or unit
 * leaves its tenants in the tenant list (with that tenancy removed).
 *
 * deletionImpact() reports what a delete would take with it, so the UI can
 * say so before anything is removed. With Supabase this becomes foreign keys
 * with ON DELETE CASCADE plus the same pre-flight count query.
 */

import { db, byId, latency, commit, logActivity } from './demoDatabase.js';
import { ValidationError } from './errors.js';
import { isCurrentLease, leaseStatus } from './metrics.js';
import { syncTenancies } from './tenancyService.js';
import { audit } from './financeService.js';
import { depositState } from './ledger.js';
import { fromMinor, sumMinor } from '../utils/money.js';
import { unitName } from '../utils/unitName.js';

const fail = (message) => { throw new ValidationError(message); };

/** Remove every item matching `test` from a db collection, in place. */
function purge(collection, test) {
  const list = db[collection];
  if (!Array.isArray(list)) return 0;
  let kept = 0;
  let removed = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (test(list[i])) removed += 1;
    else list[kept++] = list[i];
  }
  list.length = kept;
  return removed;
}

/* ---------------------------------------------------------------------- */
/* Working out what a delete takes with it                                 */
/* ---------------------------------------------------------------------- */

const LOCATORS = {
  property: (id) => byId(db.properties, id),
  building: (id) => byId(db.buildings, id),
  floor: (id) => byId(db.floors, id),
  unit: (id) => byId(db.units, id),
  room: (id) => (byId(db.units, id)?.room ? byId(db.units, id) : null),
  variant: (id) => byId(db.variants, id),
  tenant: (id) => byId(db.tenants, id),
  lease: (id) => byId(db.leases, id),
  maintenance: (id) => byId(db.maintenance, id),
};

const NOUNS = {
  property: 'Property', building: 'Building', floor: 'Floor', unit: 'Unit', room: 'Room', variant: 'Variant',
  tenant: 'Tenant', lease: 'Lease', maintenance: 'Maintenance request',
};

/** Ids of every record a delete of (kind, id) removes. */
function collect(kind, id) {
  const record = LOCATORS[kind]?.(id);
  if (!record) fail(`${NOUNS[kind] || 'Record'} not found. It may already have been deleted.`);

  const set = {
    properties: new Set(), buildings: new Set(), floors: new Set(), units: new Set(), variants: new Set(),
    tenants: new Set(), leases: new Set(), charges: new Set(), payments: new Set(), maintenance: new Set(), documents: new Set(),
    adjustments: new Set(), allocations: new Set(), deposits: new Set(), depositTransactions: new Set(), followUps: new Set(), expenses: new Set(),
  };

  // Structure first, from the top down.
  if (kind === 'property') {
    set.properties.add(id);
    db.buildings.filter((b) => b.propertyId === id).forEach((b) => set.buildings.add(b.id));
    db.floors.filter((f) => f.propertyId === id).forEach((f) => set.floors.add(f.id));
    db.units.filter((u) => u.propertyId === id).forEach((u) => set.units.add(u.id));
    db.variants.filter((v) => v.propertyId === id).forEach((v) => set.variants.add(v.id));
    db.documents.filter((d) => d.propertyId === id).forEach((d) => set.documents.add(d.id));
    db.maintenance.filter((m) => m.propertyId === id).forEach((m) => set.maintenance.add(m.id));
    db.leases.filter((l) => l.propertyId === id).forEach((l) => set.leases.add(l.id));
    db.expenses.filter((e) => e.propertyId === id).forEach((e) => set.expenses.add(e.id));
  }
  if (kind === 'building') {
    set.buildings.add(id);
    db.floors.filter((f) => f.buildingId === id).forEach((f) => set.floors.add(f.id));
    db.units.filter((u) => u.buildingId === id).forEach((u) => set.units.add(u.id));
  }
  if (kind === 'floor') {
    set.floors.add(id);
    db.units.filter((u) => u.floorId === id).forEach((u) => set.units.add(u.id));
  }
  if (kind === 'unit') set.units.add(id);
  // A room let by the bed: id is any of its beds; every bed goes.
  if (kind === 'room') db.units.filter((u) => u.propertyId === record.propertyId && u.room === record.room).forEach((u) => set.units.add(u.id));
  if (kind === 'variant') set.variants.add(id);
  if (kind === 'maintenance') set.maintenance.add(id);
  if (kind === 'lease') set.leases.add(id);
  if (kind === 'tenant') {
    set.tenants.add(id);
    db.leases.filter((l) => l.tenantId === id).forEach((l) => set.leases.add(l.id));
  }

  // Everything that hangs off the units being removed.
  if (set.units.size) {
    db.leases.filter((l) => set.units.has(l.unitId)).forEach((l) => set.leases.add(l.id));
    db.maintenance.filter((m) => set.units.has(m.unitId)).forEach((m) => set.maintenance.add(m.id));
  }
  // Everything that hangs off the leases being removed.
  if (set.leases.size) {
    db.charges.filter((c) => set.leases.has(c.leaseId)).forEach((c) => set.charges.add(c.id));
    db.payments.filter((p) => set.leases.has(p.leaseId)).forEach((p) => set.payments.add(p.id));
    db.deposits.filter((d) => set.leases.has(d.leaseId) || set.tenants.has(d.tenantId)).forEach((d) => set.deposits.add(d.id));
  }
  db.adjustments.filter((a) => set.charges.has(a.chargeId)).forEach((a) => set.adjustments.add(a.id));
  db.allocations.filter((a) => set.payments.has(a.paymentId) || set.charges.has(a.chargeId)).forEach((a) => set.allocations.add(a.id));
  db.depositTransactions.filter((t) => set.deposits.has(t.depositId)).forEach((t) => set.depositTransactions.add(t.id));
  db.followUps.filter((f) => set.tenants.has(f.tenantId) || set.charges.has(f.chargeId)).forEach((f) => set.followUps.add(f.id));
  return { record, set };
}

/**
 * What deleting (kind, id) would remove. Counts exclude the record itself.
 * `serious` is true when live tenancies or money records are involved, so
 * the UI can ask for a typed confirmation.
 */
export async function deletionImpact(kind, id) {
  await latency(20);
  const { record, set } = collect(kind, id);
  const now = new Date();
  const leases = [...set.leases].map((l) => byId(db.leases, l));
  const currentLeases = leases.filter((l) => isCurrentLease(l, now) || leaseStatus(l, now) === 'upcoming').length;
  const confirmed = [...set.payments].map((p) => byId(db.payments, p)).filter((p) => p && p.status === 'confirmed');
  const cur = record.currency || byId(db.organisations, record.organisationId)?.currency || 'GHS';
  const paid = fromMinor(sumMinor(confirmed, (p) => p.amountMinor), cur);
  const held = fromMinor(sumMinor([...set.deposits].map((d) => byId(db.deposits, d)).filter(Boolean), (d) => depositState(d).heldMinor), cur);
  const own = (key, k) => set[key].size - (kind === k ? 1 : 0);
  const impact = {
    buildings: own('buildings', 'building'),
    floors: own('floors', 'floor'),
    units: own('units', 'unit'),
    variants: own('variants', 'variant'),
    leases: own('leases', 'lease'),
    currentLeases: kind === 'lease' ? Math.max(0, currentLeases - 1) : currentLeases,
    charges: set.charges.size,
    payments: confirmed.length,
    paidAmount: paid,
    deposits: set.deposits.size,
    depositHeld: held,
    expenses: set.expenses.size,
    maintenance: own('maintenance', 'maintenance'),
    documents: set.documents.size,
  };
  if (kind === 'lease') {
    const lease = byId(db.leases, id);
    impact.leaseIsCurrent = isCurrentLease(lease, now) || leaseStatus(lease, now) === 'upcoming';
  }
  impact.serious = kind === 'property' || impact.currentLeases > 0 || impact.payments > 0 || impact.depositHeld > 0 || Boolean(impact.leaseIsCurrent);
  return impact;
}

/* ---------------------------------------------------------------------- */
/* Deleting                                                                */
/* ---------------------------------------------------------------------- */

function describeForLog(kind, record) {
  switch (kind) {
    case 'property': return { title: 'Property deleted', detail: record.name, propertyId: null };
    case 'building': return { title: 'Building deleted', detail: record.name, propertyId: record.propertyId };
    case 'floor': return { title: 'Floor deleted', detail: `${byId(db.buildings, record.buildingId)?.name || 'Building'} · ${record.name}`, propertyId: record.propertyId };
    case 'unit': return { title: 'Unit deleted', detail: `${unitName(record.label)}`, propertyId: record.propertyId };
    case 'room': return { title: 'Room deleted', detail: `Room ${record.room} and its beds`, propertyId: record.propertyId };
    case 'variant': return { title: 'Variant deleted', detail: record.name, propertyId: record.propertyId };
    case 'tenant': return { title: 'Tenant deleted', detail: record.name, propertyId: null };
    case 'lease': return {
      title: 'Lease deleted',
      detail: `${byId(db.tenants, record.tenantId)?.name || 'Tenant'} · ${unitName(byId(db.units, record.unitId)?.label || '—')}`,
      propertyId: record.propertyId,
    };
    case 'maintenance': return { title: 'Maintenance request deleted', detail: record.title, propertyId: record.propertyId };
    default: return { title: 'Record deleted', detail: '', propertyId: null };
  }
}

/**
 * Permanently delete (kind, id) and everything that depends on it.
 * kind: property | building | floor | unit | variant | tenant | lease | maintenance
 */
export async function deleteRecord(kind, id) {
  await latency(220);
  const { record, set } = collect(kind, id);
  const log = describeForLog(kind, record);
  const organisationId = record.organisationId;

  // Financial records that go with it are summarised in the audit log first.
  const impact = await deletionImpact(kind, id);
  const financial = [
    set.charges.size ? `${set.charges.size} charges` : '', impact.payments ? `${impact.payments} confirmed payments (${impact.paidAmount.toFixed(2)})` : '',
    set.deposits.size ? `${set.deposits.size} deposits${impact.depositHeld ? ` (${impact.depositHeld.toFixed(2)} held)` : ''}` : '', set.expenses.size ? `${set.expenses.size} expenses` : '',
  ].filter(Boolean);

  purge('allocations', (a) => set.allocations.has(a.id));
  purge('adjustments', (a) => set.adjustments.has(a.id));
  purge('depositTransactions', (t) => set.depositTransactions.has(t.id));
  purge('deposits', (d) => set.deposits.has(d.id));
  purge('followUps', (f) => set.followUps.has(f.id));
  purge('expenses', (e) => set.expenses.has(e.id));
  purge('payments', (p) => set.payments.has(p.id));
  purge('charges', (c) => set.charges.has(c.id));
  purge('leases', (l) => set.leases.has(l.id));
  purge('maintenance', (m) => set.maintenance.has(m.id));
  purge('documents', (d) => set.documents.has(d.id));
  purge('units', (u) => set.units.has(u.id));
  purge('floors', (f) => set.floors.has(f.id));
  purge('buildings', (b) => set.buildings.has(b.id));
  purge('variants', (v) => set.variants.has(v.id));
  purge('tenants', (t) => set.tenants.has(t.id));
  purge('properties', (p) => set.properties.has(p.id));

  // Loose ends: links from surviving records to removed ones.
  for (const lease of db.leases) {
    if (set.leases.has(lease.renewedToId)) lease.renewedToId = null;
    if (set.leases.has(lease.renewedFromId)) lease.renewedFromId = null;
  }
  for (const e of db.expenses) {
    if (set.buildings.has(e.buildingId)) e.buildingId = null;
    if (set.units.has(e.unitId)) e.unitId = null;
  }
  for (const unit of db.units) {
    if (set.variants.has(unit.variantId)) unit.variantId = null;
    if (set.leases.has(unit.leaseId) || set.tenants.has(unit.tenantId)) {
      Object.assign(unit, { leaseId: null, tenantId: null, status: unit.status === 'occupied' ? 'vacant' : unit.status });
    }
  }

  // History and alerts about removed records go too.
  // Activity ids are often `act-<record id>`, alert ids `ntf-xxx-<record id>`.
  const removedIds = new Set(Object.values(set).flatMap((s) => [...s]));
  const gone = (key, value) => value && set[key].has(value);
  purge('activities', (a) => gone('properties', a.propertyId) || gone('units', a.unitId) || gone('leases', a.leaseId) || gone('tenants', a.tenantId)
    || removedIds.has(String(a.id).slice(4)));
  purge('notifications', (n) => removedIds.has(String(n.id).slice(8)));

  syncTenancies();
  logActivity({ organisationId, propertyId: log.propertyId, type: 'delete', title: log.title, detail: log.detail });
  audit({ organisationId, action: `${kind}.deleted`, entity: kind, entityId: id, reference: record.reference || '', summary: `${log.title}: ${log.detail}${financial.length ? `. Financial records removed with it: ${financial.join(', ')}` : ''}` });
  commit({ type: `${kind}:deleted`, id });
  return { id, kind };
}
