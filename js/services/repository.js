/**
 * Repository — the ONLY module the UI uses to read or change business data.
 *
 * Every function is async and returns plain objects, so the demo adapter
 * can be replaced by a Supabase implementation (same function names, same
 * return shapes) without touching pages or components.
 *
 * Data is the demonstration dataset, kept in this browser's localStorage by
 * js/services/demoDatabase.js so changes survive a refresh. Nothing is sent
 * to a server. Property, building, floor and unit operations live in
 * js/services/portfolioService.js; tenants and leases in
 * js/services/tenancyService.js; charges, payments, deposits, expenses and
 * financial reports in js/services/financeService.js; permanent deletion in
 * js/services/deletionService.js. All are re-exported below.
 */

import { VISIT_TIMES, REPORT_TEXT, openReports, visitWhen, replyState } from '../utils/visit.js';
import { config } from '../config.js';
import * as catalogData from '../data/catalog.js';
import {
  db, byId, latency, clone, commit, logActivity, persistence, clearSavedData, savedSize,
} from './demoDatabase.js';
import { enrich, activePropertiesOf, liveUnitsOfOrg, ofOrg, unitContext } from './relations.js';
import {
  occupancyOf, daysUntil, startOfToday, isCurrentLease, monthlyLeaseRent, leaseLastDay,
} from './metrics.js';
import { chargeState, balancesOf } from './ledger.js';
import { fromMinor, sumMinor, toMinor, minorToFixed } from '../utils/money.js';
import { ymd } from '../utils/dates.js';
import { syncTenancies, describeTenant } from './tenancyService.js';
import { toDay } from '../utils/dates.js';

export * from './portfolioService.js';
export * from './tenancyService.js';
export * from './financeService.js';
export * from './deletionService.js';
export * from './teamService.js';
export * from './briefingService.js';
export { onDataChange } from './demoDatabase.js';
export {
  can, canSeeRecord, canSeeProperty, moduleOfPath, memberForEmail, PermissionError, withChannel, currentChannel,
  canSeeTenantId,
} from './access.js';
export { ValidationError } from './errors.js';
export { suggestAllocation } from './ledger.js';
export { isCloud } from './environment.js';
import { setActorByEmail, setActorByUserId, actor, actorName, accessOf, assertCan, can, moduleOfPath, canSeeRecord, canSeeTenantId, PermissionError, withChannel } from './access.js';
import { audit } from './audit.js';
import { saveQuietly } from './demoDatabase.js';
import { isCloud } from './environment.js';
import * as cloud from './cloudWorkspace.js';
import { ValidationError } from './errors.js';
import * as team from './teamService.js';
import { ROLES, AUTHORITIES, authorityOf, roleAccess, levelChoices, EDITABLE_MODULES, LEVELS } from '../data/team.js';
import { noteSignIn } from './teamService.js';
import * as portfolio from './portfolioService.js';
import * as tenancy from './tenancyService.js';
import * as finance from './financeService.js';
import * as deletion from './deletionService.js';
import { unitName } from '../utils/unitName.js';

/* ---------------------------------------------------------------------- */
/* Permission checks on every write                                        */
/* ---------------------------------------------------------------------- */
// These names shadow the `export *` re-exports above, so the UI always gets
// the checked version: the member's role must allow changing the module,
// and the record must be at one of their properties. (Demo only: Supabase
// enforces the same rules with Row Level Security.)

const guard = (module, fn) => async (...args) => { assertCan(module, args); return fn(...args); };

/*
 * Audit trail for changes whose service doesn't write one itself (finance,
 * lease signing/renewal/extension/rescheduling/reinstatement and deletions
 * already do, in their services). After the change succeeds, one entry is
 * added naming the record, the person, their role and the channel. Only the
 * names of edited fields are kept, never their values.
 */
const COLLECTION_OF = {
  property: 'properties', building: 'buildings', floor: 'floors', unit: 'units', variant: 'variants',
  document: 'documents', tenant: 'tenants', lease: 'leases', maintenance: 'maintenance', member: 'team',
};
const ENTITY_LABEL = { property: 'Property', building: 'Building', floor: 'Floor', unit: 'Unit', variant: 'Unit type', document: 'Document', tenant: 'Tenant', lease: 'Lease', maintenance: 'Maintenance request', member: 'Team member', role: 'Job role', organisation: 'Company details' };
const VERB = { created: 'created', updated: 'edited', archived: 'archived', restored: 'restored', added: 'added', removed: 'removed', terminated: 'ended', suspended: 'suspended', status_changed: 'status changed', access_changed: 'properties changed', reset: 'reset to FIE’s defaults', permissions_changed: 'access changed', permissions_reset: 'access set back to their job role', houses_added: 'houses added', moved: 'moved into an estate' };

function recordAudit(action, args, result) {
  const [entity, verb] = action.split('.');
  const idArg = typeof args[0] === 'string' && byId(db[COLLECTION_OF[entity]] || [], args[0]) ? args[0] : null;
  const entityId = idArg || result?.id || (Array.isArray(result) ? null : null);
  const record = entityId ? byId(db[COLLECTION_OF[entity]] || [], entityId) : null;
  const organisationId = record?.organisationId || (typeof args[0] === 'string' && byId(db.organisations, args[0]) ? args[0] : null) || actor()?.organisationId || null;
  const label = record?.name || record?.title || record?.label || record?.reference || (Array.isArray(result) ? '' : result?.name) || entityId || '';
  const input = args.find((a, i) => i > 0 && a && typeof a === 'object' && !Array.isArray(a));
  const fields = input ? Object.keys(input).filter((k) => k !== 'reason') : [];
  audit({
    organisationId,
    action,
    entity,
    entityId,
    reference: record?.reference || record?.code || '',
    summary: `${ENTITY_LABEL[entity] || entity} ${VERB[verb] || verb}${label ? `: ${label}` : ''}${Array.isArray(result) ? ` (${result.length})` : ''}`,
    reason: typeof input?.reason === 'string' ? input.reason : '',
    changes: verb === 'updated' && fields.length ? { fields } : null,
  });
  saveQuietly();
}

/** A checked write (module permission + property clearance) that is also audited. */
const audited = (module, action, fn) => async (...args) => {
  if (module) assertCan(module, args);
  const result = await fn(...args);
  recordAudit(action, args, result);
  return result;
};

/*
 * Reads of a single record check the same rules as lists: the member's role
 * must allow viewing the module, and the record must be at one of their
 * properties. The pages already avoid these calls for people without
 * access; this makes the service itself refuse, so any other caller (such
 * as a future FIE Intelligence operation) gets the same answer.
 */
const readGuard = (module, kind, fn) => async (id, ...rest) => {
  if (!can(module, 'view')) throw new PermissionError('Your role can’t view this information.');
  if (kind && id && !canSeeRecord(kind, id)) throw new PermissionError('That record is at a property outside your clearance.');
  return fn(id, ...rest);
};

export const getProperty = readGuard('properties', 'property', portfolio.getProperty);
export const getUnit = readGuard('properties', 'unit', portfolio.getUnit);
export const getTenant = readGuard('tenants', 'tenant', tenancy.getTenant);
export const getLease = readGuard('leases', 'lease', tenancy.getLease);
export const getCharge = readGuard('finance', 'charge', finance.getCharge);
export const getPayment = readGuard('finance', 'payment', finance.getPayment);
export const getReceipt = readGuard('finance', 'payment', finance.getReceipt);
export const getDeposit = readGuard('finance', 'deposit', finance.getDeposit);
export const getExpense = readGuard('finance', 'expense', finance.getExpense);
export const getTenantFinance = readGuard('finance', 'tenant', finance.getTenantFinance);
export const getLeaseFinance = readGuard('finance', 'lease', finance.getLeaseFinance);
export const getArrears = readGuard('finance', null, finance.getArrears);
export const getFinanceOverview = readGuard('finance', null, finance.getFinanceOverview);
export const listCharges = readGuard('finance', null, finance.listCharges);
export const listPayments = readGuard('finance', null, finance.listPayments);
export const listDeposits = readGuard('finance', null, finance.listDeposits);
export const listExpenses = readGuard('finance', null, finance.listExpenses);

export const createProperty = audited('properties', 'property.created', portfolio.createProperty);
export const updateProperty = audited('properties', 'property.updated', portfolio.updateProperty);
export const archiveProperty = audited('properties', 'property.archived', portfolio.archiveProperty);
export const restoreProperty = audited('properties', 'property.restored', portfolio.restoreProperty);
export const createBuilding = audited('properties', 'building.created', portfolio.createBuilding);
export const updateBuilding = audited('properties', 'building.updated', portfolio.updateBuilding);
export const archiveBuilding = audited('properties', 'building.archived', portfolio.archiveBuilding);
export const restoreBuilding = audited('properties', 'building.restored', portfolio.restoreBuilding);
export const createFloor = audited('properties', 'floor.created', portfolio.createFloor);
export const copyFloor = audited('properties', 'floor.copied', portfolio.copyFloor);
export const updateFloor = audited('properties', 'floor.updated', portfolio.updateFloor);
export const archiveFloor = audited('properties', 'floor.archived', portfolio.archiveFloor);
export const restoreFloor = audited('properties', 'floor.restored', portfolio.restoreFloor);
export const createUnit = audited('properties', 'unit.created', portfolio.createUnit);
export const updateUnit = audited('properties', 'unit.updated', portfolio.updateUnit);
export const addHouses = audited('properties', 'property.houses_added', portfolio.addHouses);
/** Its lease, rent and repairs move too, so all of those must be theirs to change. */
export const canMoveHouse = () => ['properties', 'tenants', 'leases', 'finance', 'maintenance'].every((m) => can(m, 'manage'));
const moveHouse = audited('properties', 'property.moved', portfolio.moveIntoEstate);
export const moveIntoEstate = async (propertyId, input) => {
  for (const m of ['tenants', 'leases', 'finance', 'maintenance']) assertCan(m, [propertyId]);
  assertCan('properties', [input?.estateId]);
  return moveHouse(propertyId, input);
};
export const splitIntoBeds = audited('properties', 'unit.split', portfolio.splitIntoBeds);
export const combineIntoRoom = audited('properties', 'unit.combine', portfolio.combineIntoRoom);
export const roomCandidates = readGuard('properties', 'unit', portfolio.roomCandidates);
export const updateRoom = audited('properties', 'unit.updated', portfolio.updateRoom);
export const setRoomGender = audited('gender', 'unit.gender_changed', portfolio.setRoomGender);
export const setHostelGender = audited('gender', 'property.gender_changed', portfolio.setHostelGender);
export const archiveUnit = audited('properties', 'unit.archived', portfolio.archiveUnit);
export const restoreUnit = audited('properties', 'unit.restored', portfolio.restoreUnit);
export const createVariant = audited('properties', 'variant.created', portfolio.createVariant);
export const updateVariant = audited('properties', 'variant.updated', portfolio.updateVariant);
export const createUnitsFromVariant = audited('properties', 'unit.created', portfolio.createUnitsFromVariant);
export const archiveVariant = audited('properties', 'variant.archived', portfolio.archiveVariant);
export const restoreVariant = audited('properties', 'variant.restored', portfolio.restoreVariant);
export const addDocumentRecord = audited('properties', 'document.added', portfolio.addDocumentRecord);
export const removeDocumentRecord = audited('properties', 'document.removed', portfolio.removeDocumentRecord);

export const createTenant = audited('tenants', 'tenant.created', tenancy.createTenant);
export const updateTenant = audited('tenants', 'tenant.updated', tenancy.updateTenant);
export const archiveTenant = audited('tenants', 'tenant.archived', tenancy.archiveTenant);
export const restoreTenant = audited('tenants', 'tenant.restored', tenancy.restoreTenant);
export const createLease = guard('leases', tenancy.createLease);
export const renewLease = guard('leases', tenancy.renewLease);
export const terminateLease = audited('leases', 'lease.terminated', tenancy.terminateLease);
export const reinstateLease = guard('leases', tenancy.reinstateLease);
export const extendLease = guard('leases', tenancy.extendLease);
export const rescheduleLease = guard('leases', tenancy.rescheduleLease);
export const updateLease = audited('leases', 'lease.updated', tenancy.updateLease);

export const generateChargesForPeriod = guard('finance', finance.generateChargesForPeriod);
export const createCharge = guard('finance', finance.createCharge);
export const updateCharge = guard('finance', finance.updateCharge);
export const adjustCharge = guard('finance', finance.adjustCharge);
export const cancelCharge = guard('finance', finance.cancelCharge);
export const recordPayment = guard('finance', finance.recordPayment);
/**
 * Rent a tenant paid before their lease was imported (the import's “Rent paid
 * up to” / “Amount paid”): one payment, applied to the lease's charges oldest
 * first, so they show as Paid (the last one Part paid). Anything left over is
 * kept as credit. input: { amount, paidOn }.
 */
export const recordImportedPayment = guard('finance', async (orgId, leaseId, { amount, paidOn }) => {
  const lease = byId(db.leases, leaseId);
  if (!lease) throw new ValidationError('Lease not found.');
  const cur = byId(db.organisations, orgId)?.currency || 'GHS';
  let left = toMinor(amount, cur);
  const now = new Date();
  const allocations = [];
  const open = db.charges.filter((c) => c.leaseId === leaseId && !c.cancelledAt)
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '') || (a.periodStart || '').localeCompare(b.periodStart || ''));
  for (const c of open) {
    if (left <= 0) break;
    const take = Math.min(left, chargeState(c, now).outstandingMinor);
    if (take <= 0) continue;
    allocations.push({ chargeId: c.id, amount: minorToFixed(take, cur) });
    left -= take;
  }
  return finance.recordPayment(orgId, {
    tenantId: lease.tenantId, leaseId, amount: minorToFixed(toMinor(amount, cur), cur), paidOn, method: 'other',
    notes: 'Rent paid before the lease was imported into FIE.', allocations, acceptCredit: true,
  });
});
export const reversePayment = guard('finance', finance.reversePayment);
export const applyCredit = guard('finance', finance.applyCredit);
export const settleDepositOnExit = guard('finance', finance.settleDepositOnExit);
export const recordDepositTransaction = guard('finance', finance.recordDepositTransaction);
export const reverseDepositTransaction = guard('finance', finance.reverseDepositTransaction);
export const createExpense = guard('finance', finance.createExpense);
export const updateExpense = guard('finance', finance.updateExpense);
export const voidExpense = guard('finance', finance.voidExpense);
export const addFollowUp = guard('finance', finance.addFollowUp);

/*
 * Team access. In the demo, the team list is the access list. With real
 * accounts (Supabase), who may open the company is decided on the server
 * (company_members), so each change here is mirrored there: adding someone
 * invites their email, a role change or suspension changes their real
 * access. The local change runs first (same checks as always); if the server
 * refuses, it is undone, so the two never disagree.
 */
async function withServer(localChange, serverChange) {
  const before = structuredClone(db.team);
  const result = await localChange();
  if (!isCloud) return result;
  try {
    await serverChange(result);
  } catch (e) {
    db.team.length = 0;
    db.team.push(...before);
    commit({ type: 'team:reverted' });
    throw new ValidationError(e.message, e.field || null);
  }
  return result;
}
const memberOf = (id) => byId(db.team, id);

const cloudCreateMember = async (orgId, input = {}) => {
  if (isCloud && (input.role === 'owner' || input.authority === 'ceo')) {
    throw new ValidationError('Add them as an Administrator first. Once they have joined, a CEO can make them a CEO too.', 'authority');
  }
  lastInvite = null;
  lastSetup = null;
  return withServer(() => team.createMember(orgId, input), async (m) => {
    const rec = memberOf(m.id);
    if (m.signIn === 'pin') {
      // The server creates their account and a one-time setup code.
      const r = await cloud.addPinMember({ name: m.name, role: m.role, authority: m.authority, department: m.jobTitle, phone: m.phone });
      lastSetup = { name: m.name, code: r.code, expiresAt: r.expiresAt, link: cloud.joinLink(r.memberRef, r.code) };
      if (rec) Object.assign(rec, { userId: r.userId, pinSet: false });
    } else {
      lastInvite = await cloud.inviteMember(m.email, m.role, m.authority);
      if (rec) rec.invited = true;
    }
    if (rec) commit({ type: 'team:invited', id: m.id });
  });
};
/**
 * The tenant portal (real companies only): whether a tenant can open it, a
 * new one-time link, or turning it off. The server checks the role again.
 */
export const portalAvailable = () => isCloud && !cloud.currentCompany()?.isDemo && (can('tenants', 'manage') || can('leases', 'manage'));
/** Does this company have a tenant portal at all? (The demo has none.) */
export const hasPortal = () => isCloud && !cloud.currentCompany()?.isDemo;
export const tenantPortal = (action, tenantId) => cloud.tenantPortal(action, tenantId);
/** After a bill is written: has it reached this tenant's portal? 'none' (no portal here) | 'unsaved' | 'unknown' | 'off' | 'invited' | 'expired' | 'locked' | 'active'. */
export async function billDelivery(tenantId) {
  if (!isCloud || cloud.currentCompany()?.isDemo) return 'none';
  try {
    await cloud.flush();
    if (cloud.syncStatus().status !== 'saved') return 'unsaved';
  } catch { return 'unsaved'; }
  try { return (await cloud.tenantPortal('status', tenantId)).state; } catch { return 'unknown'; }
}

let lastInvite = null;
let lastSetup = null;
/** What happened to the last invitation: { status: 'added'|'invited', emailed, reason }. */
export const lastInviteOutcome = () => lastInvite;
/** The setup code and link made for the last PIN member added: { name, code, expiresAt, link } (shown once). */
export const lastSetupCode = () => lastSetup;

/**
 * A new one-time setup code and link for someone who signs in with a PIN: a
 * forgotten PIN, or the first link was used by someone else. Their old PIN
 * stops working and every device signed in as them is signed out.
 */
export async function newSetupCode(memberId) {
  assertCan('team');
  const m = memberOf(memberId);
  if (!m?.userId) throw new ValidationError('This person hasn’t got an account yet.');
  if (m.signIn !== 'pin') throw new ValidationError('This person signs in with email. They can reset their password from the sign-in page.');
  const r = await cloud.newSetupCode(m.userId);
  Object.assign(m, { pinSet: false, locked: false });
  commit({ type: 'team:setup-code', id: memberId });
  return { name: m.name, code: r.code, expiresAt: r.expiresAt, link: r.memberRef ? cloud.joinLink(r.memberRef, r.code) : null };
}

/** May the signed-in person remove this team member? CEOs: anyone but themselves; Administrators: Assistants and Team members. */
export function canRemoveMember(memberId) {
  const me = actor();
  const m = memberOf(memberId);
  if (!me || !m || m.id === me.id) return false;
  const mine = authorityOf(me);
  if (AUTHORITIES[mine].rank < 3) return false;
  return mine === 'ceo' || AUTHORITIES[authorityOf(m)].rank < AUTHORITIES[mine].rank;
}

/**
 * Remove someone from the company for good (e.g. they left, or someone else
 * used their setup link). Their sign-in stops working at once; what they
 * recorded keeps their name. Suspending is the reversible alternative.
 */
async function removeMemberNow(memberId) {
  assertCan('team');
  const m = memberOf(memberId);
  if (!m) throw new ValidationError('This team member was not found.');
  if (!canRemoveMember(memberId)) throw new PermissionError('Only a CEO, or an Administrator for people below them, can remove someone.');
  if (isCloud) {
    if (m.userId) await cloud.removeMember(m.userId).catch((e) => { throw new ValidationError(e.message); });
    else if (m.email) await cloud.cancelInvite(m.email).catch(() => {});
  }
  const i = db.team.findIndex((x) => x.id === memberId);
  if (i >= 0) db.team.splice(i, 1);
  commit({ type: 'team:removed', id: memberId });
  return { id: memberId, name: m.name };
}
export const removeMember = audited(null, 'member.removed', removeMemberNow);

/* ---------------------------------------------------------------------- */
/* What each job role can do (per company)                                  */
/* ---------------------------------------------------------------------- */

/**
 * May the signed-in person change this job role's access? CEOs: any role but
 * Owner. Leadership: any but Owner and their own. Mirrors
 * role_permissions_problem() on the server, which has the final say.
 */
export function canEditRole(roleId) {
  const me = actor();
  if (!me || !ROLES[roleId] || roleId === 'owner') return false;
  const mine = authorityOf(me);
  if (mine === 'ceo') return true;
  return mine === 'leadership' && roleId !== me.role;
}
/** Can the signed-in person change any job role's access? */
export const canEditRoles = () => Object.keys(ROLES).some(canEditRole);

/** The levels the signed-in person may choose for this role and area. */
export function roleLevelChoices(roleId, module) {
  const choices = levelChoices(module);
  const me = actor();
  if (!me || authorityOf(me) === 'ceo') return choices;
  // Leadership: up to their own role's level, or what the role has now.
  const cap = Math.max(LEVELS[roleAccess(me.role)[module]] ?? 0, LEVELS[roleAccess(roleId)[module]] ?? 0);
  return choices.filter((l) => LEVELS[l] <= cap);
}

async function setRoleAccessNow(roleId, access, { reset = false } = {}) {
  if (!canEditRole(roleId)) throw new PermissionError('Only a CEO, or Leadership for roles other than their own, can change what a job role can do.');
  const next = {};
  if (!reset) {
    for (const m of EDITABLE_MODULES) {
      // An area left out (e.g. by an older screen) keeps the level it has now.
      const level = access?.[m.id] ?? roleAccess(roleId)[m.id] ?? 'none';
      if (!roleLevelChoices(roleId, m.id).includes(level)) throw new ValidationError(`Choose a level for ${m.label}.`);
      next[m.id] = level;
    }
  }
  const before = db.rolePermissions ? structuredClone(db.rolePermissions) : null;
  const all = { ...(db.rolePermissions || {}) };
  if (reset) delete all[roleId]; else all[roleId] = next;
  db.rolePermissions = Object.keys(all).length ? all : undefined;
  if (!db.rolePermissions) delete db.rolePermissions;
  commit({ type: 'roles:updated', id: roleId });
  await saveNowOrUndo(() => {
    if (before) db.rolePermissions = before; else delete db.rolePermissions;
    commit({ type: 'roles:reverted', id: roleId });
  });
  return { id: roleId, name: ROLES[roleId].label };
}

/** Cloud: save at once and report a refusal here (undoing the change), instead of in the sync banner. */
async function saveNowOrUndo(undo) {
  if (!isCloud) return;
  saveQuietly();
  await cloud.flush();
  const status = cloud.syncStatus();
  if (status.status === 'error' || status.status === 'conflict') {
    undo();
    throw new ValidationError(status.error || 'The change wasn’t saved.');
  }
}

/**
 * May the signed-in person change what this team member can do (on top of
 * their job role)? CEOs: anyone but themselves and Owners. Leadership: people
 * below Leadership. Mirrors member_access_problem() on the server.
 */
export function canEditMemberAccess(memberId) {
  const me = actor();
  const m = memberOf(memberId);
  if (!me || !m || m.id === me.id || m.role === 'owner') return false;
  if (isCloud && !m.userId) return false; // not joined yet
  const mine = authorityOf(me);
  if (mine === 'ceo') return true;
  return mine === 'leadership' && AUTHORITIES[authorityOf(m)].rank < AUTHORITIES.leadership.rank;
}

/** The levels the signed-in person may give this member in an area. */
export function memberLevelChoices(memberId, module) {
  const choices = levelChoices(module);
  const me = actor();
  if (!me || authorityOf(me) === 'ceo') return choices;
  const cap = Math.max(LEVELS[accessOf(me)[module]] ?? 0, LEVELS[accessOf(memberOf(memberId))[module]] ?? 0);
  return choices.filter((l) => LEVELS[l] <= cap);
}

async function setMemberAccessNow(memberId, access, { reset = false } = {}) {
  if (!canEditMemberAccess(memberId)) throw new PermissionError('Only a CEO, or Leadership for people below them, can change what a person can do.');
  const m = memberOf(memberId);
  const role = roleAccess(m.role);
  const override = {};
  if (!reset) {
    for (const mod of EDITABLE_MODULES) {
      const level = access?.[mod.id] ?? accessOf(m)[mod.id] ?? 'none';
      if (!memberLevelChoices(memberId, mod.id).includes(level) && level !== accessOf(m)[mod.id]) throw new ValidationError(`Choose a level for ${mod.label}.`);
      if (level !== (role[mod.id] || 'none')) override[mod.id] = level; // keep only the differences
    }
  }
  const before = m.accessOverride ? { ...m.accessOverride } : null;
  if (Object.keys(override).length) m.accessOverride = override; else delete m.accessOverride;
  commit({ type: 'team:access', id: memberId });
  await saveNowOrUndo(() => {
    if (before) m.accessOverride = before; else delete m.accessOverride;
    commit({ type: 'team:reverted', id: memberId });
  });
  return { id: memberId, name: m.name };
}
/** Change what one person can do, area by area: { area: 'none' | 'view' | 'manage' }. */
export const setMemberAccess = audited(null, 'member.permissions_changed', (memberId, access) => setMemberAccessNow(memberId, access));
/** Back to exactly what their job role gives. */
export const resetMemberAccess = audited(null, 'member.permissions_reset', (memberId) => setMemberAccessNow(memberId, null, { reset: true }));
/** Change what a job role can do in this company: { area: 'none' | 'view' | 'manage' }. */
export const setRoleAccess = audited(null, 'role.updated', (roleId, access) => setRoleAccessNow(roleId, access));
/** The company's details on its documents (Settings). Who may: team.canEditCompanyProfile, and the server's settings rule. */
export const updateCompanyProfile = audited(null, 'organisation.updated', (orgId, input) => team.updateCompanyProfile(orgId, input, {
  beforeApply: isCloud ? async (fields, org) => {
    if (fields.name === org.name) return;
    try { fields.name = await cloud.renameCompany(org.id, fields.name); } catch (e) { throw new ValidationError(e.message, 'name'); }
    renamedCompany?.(org.id, fields.name);
  } : null,
}));
/** Where tenants send their rent, shown in the tenant portal. The same people may change it. */
export const updatePayTo = audited(null, 'organisation.updated', (orgId, input) => team.updatePayTo(orgId, input));
export const canRenameCompany = team.canRenameCompany;

/* Company currency (GHS ↔ USD). Money already recorded is relabelled, not
   converted: both use 2 decimal places, so the stored figures stay as they
   are. Mirrors set_my_company_currency() (migration 0017). */
const SUPPORTED_CURRENCIES = ['GHS', 'USD'];
/** Only the CEO can change the currency (the server checks the same). */
export const canChangeCurrency = team.canRenameCompany;
/** How many of the company's records carry a currency (charges, payments, deposits, expenses…). */
export function moneyRecordCount(orgId) {
  let n = 0;
  for (const [key, list] of Object.entries(db)) {
    if (key === 'organisations' || !Array.isArray(list)) continue;
    for (const r of list) if (r && typeof r === 'object' && 'currency' in r && (!r.organisationId || r.organisationId === orgId)) n += 1;
  }
  return n;
}
const nameKey = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/**
 * Change the company's currency. `confirm` must be the company's name once it
 * has money records. Resolves to { currency, relabelled }; the page should
 * reload afterwards so every figure is shown in the new currency.
 */
export async function changeCompanyCurrency(orgId, code, confirm = '') {
  if (!canChangeCurrency()) throw new ValidationError('Only the CEO can change the company’s currency.', 'currency');
  const org = byId(db.organisations, orgId);
  if (!org) throw new ValidationError('Company not found.');
  if (!SUPPORTED_CURRENCIES.includes(code)) throw new ValidationError('Choose Ghana cedi (GHS) or US dollar (USD).', 'currency');
  if ((org.currency || 'GHS') === code) return { currency: code, relabelled: 0, from: code };
  const from = org.currency || 'GHS';
  const count = moneyRecordCount(orgId);
  if (count && nameKey(confirm) !== nameKey(org.name)) throw new ValidationError('Type the company’s name exactly as it appears to confirm.', 'confirm');
  if (isCloud) {
    try { await cloud.changeCurrency(orgId, code, confirm); } catch (e) { throw new ValidationError(e.message, e.code === 'currency_confirm_name' ? 'confirm' : 'currency'); }
  } else {
    for (const [key, list] of Object.entries(db)) {
      if (!Array.isArray(list)) continue;
      for (const r of list) if (r && typeof r === 'object' && 'currency' in r && (key === 'organisations' ? r.id === orgId : (!r.organisationId || r.organisationId === orgId))) r.currency = code;
    }
    org.currency = code;
    commit({ type: 'organisation:updated', id: orgId });
  }
  audit({
    organisationId: orgId, action: 'organisation.currency_changed', entity: 'organisation', entityId: orgId, reference: '',
    summary: `Currency changed from ${from} to ${code}${count ? ` (${count} money ${count === 1 ? 'record' : 'records'} relabelled, figures unchanged)` : ''}`,
    reason: '', changes: { fields: ['currency'] },
  });
  saveQuietly();
  // Cloud: the server moved the other sections on; only this audit entry is left to save.
  if (isCloud) { try { await cloud.flush(); } catch { /* the page reloads either way */ } }
  return { currency: code, relabelled: count, from };
}
/** Told when the company's name changes (sign-in remembers it on this device). */
let renamedCompany = null;
export const onCompanyRenamed = (fn) => { renamedCompany = fn; };
/** The company's current details on documents (to refresh a session after someone edits them). */
export function companyProfile(orgId) {
  const o = byId(db.organisations, orgId);
  return o ? { name: o.name, address: o.address || '', phone: o.phone || '', email: o.email || '', website: o.website || '', tagline: o.tagline || '', registrationNumber: o.registrationNumber || '', logo: o.logo || '', payTo: o.payTo || {} } : null;
}
/** Put a job role back to FIE's defaults. */
export const resetRoleAccess = audited(null, 'role.reset', (roleId) => setRoleAccessNow(roleId, null, { reset: true }));

/**
 * A one-time password reset link for someone who signs in with email, for when
 * the reset email can't reach them. Whoever makes it passes it on privately.
 */
export async function passwordResetLink(memberId) {
  assertCan('team');
  const m = memberOf(memberId);
  if (!m?.userId) throw new ValidationError('This person hasn’t got an account yet.');
  if (m.signIn === 'pin') throw new ValidationError('This person signs in with a PIN. Make them a new setup code instead.');
  const r = await cloud.resetLink(m.userId);
  return { name: m.name, email: r.email, link: r.link };
}

/** Unlock someone locked out after too many wrong PINs. */
export async function unlockMember(memberId) {
  assertCan('team');
  const m = memberOf(memberId);
  if (!m?.userId) throw new ValidationError('This person hasn’t got an account yet.');
  await cloud.unlockMember(m.userId);
  m.locked = false;
  commit({ type: 'team:unlocked', id: memberId });
}
const cloudUpdateMember = async (id, input = {}) => {
  const prev = memberOf(id) ? { ...memberOf(id) } : null;
  if (isCloud && prev?.userId && prev.signIn !== 'pin' && input.email && String(input.email).trim().toLowerCase() !== prev.email) {
    throw new ValidationError('This is the email they sign in with. They can change it from their own account.', 'email');
  }
  return withServer(() => team.updateMember(id, input), async (m) => {
    if (!prev) return;
    const prevAuthority = prev.authority || authorityOf(prev);
    if (prev.userId) {
      if (m.role !== prev.role || m.authority !== prevAuthority) {
        await cloud.setMemberAccess(prev.userId, { role: m.role !== prev.role ? m.role : null, authority: m.authority !== prevAuthority ? m.authority : null });
      }
    } else if (m.role !== prev.role || m.email !== prev.email || m.authority !== prevAuthority) {
      if (m.email !== prev.email) await cloud.cancelInvite(prev.email);
      await cloud.inviteMember(m.email, m.role === 'owner' ? 'manager' : m.role, m.authority === 'ceo' ? 'administrator' : m.authority);
    }
  });
};
const cloudSetMemberStatus = async (id, status, opts) => {
  const prev = memberOf(id) ? { ...memberOf(id) } : null;
  return withServer(() => team.setMemberStatus(id, status, opts), async () => {
    if (!prev || prev.status === status) return;
    if (prev.userId) await cloud.setMemberAccess(prev.userId, { status });
    else if (status === 'suspended') await cloud.cancelInvite(prev.email);
    else await cloud.inviteMember(prev.email, prev.role === 'owner' ? 'manager' : prev.role, prev.authority === 'ceo' ? 'administrator' : (prev.authority || null));
  });
};

// Team access changes are audited too (teamService checks its own permissions).
export const createMember = audited(null, 'member.created', cloudCreateMember);
export const updateMember = audited(null, 'member.updated', cloudUpdateMember);
export const setMemberPhoto = audited(null, 'member.updated', team.setMemberPhoto);
export const setMemberStatus = audited(null, 'member.status_changed', cloudSetMemberStatus);
export const assignProperties = audited(null, 'member.access_changed', team.assignProperties);

const DELETE_MODULE = { property: 'properties', building: 'properties', floor: 'properties', unit: 'properties', room: 'properties', variant: 'properties', tenant: 'tenants', lease: 'leases', maintenance: 'maintenance' };
export const deleteRecord = async (kind, id, ...rest) => {
  assertCan(DELETE_MODULE[kind] || 'team', [id]);
  return deletion.deleteRecord(kind, id, ...rest);
};

// Bring occupancy and rent charges up to date with today's date.
await withChannel('system', async () => { if (syncTenancies()) commit({ type: 'tenancy:synced', system: true }); });


const DAY = 86400000;
const { PROPERTY_TYPES, UNIT_TYPES } = catalogData;

/* ---------------------------------------------------------------------- */
/* Session & organisations                                                 */
/* ---------------------------------------------------------------------- */

/**
 * The signed-in member and their organisations. `email` comes from the
 * demonstration sign-in (signIn.js); without it, the demonstration account.
 * user.access lists the member's level per module; user.scope is 'all' or
 * 'assigned' (only user.propertyIds).
 */
export async function getSession(email, { userId = null } = {}) {
  await latency(40);
  const member = (userId && setActorByUserId(userId)) || (!userId && email && setActorByEmail(email)) || (userId ? null : actor());
  if (member && (email || userId)) noteSignIn(member.id);
  const role = ROLES[member?.role];
  const organisations = member
    ? [{ ...byId(db.organisations, member.organisationId), role: role?.label || member.role }]
    : db.user.memberships.map((m) => ({ ...byId(db.organisations, m.organisationId), role: m.role }));
  const user = member
    ? {
      id: member.id, name: member.name, email: member.email, photo: member.photo, jobTitle: member.jobTitle,
      role: member.role, roleLabel: role?.label, scope: member.scope, propertyIds: [...member.propertyIds],
      userId: member.userId || null, authority: authorityOf(member), authorityLabel: AUTHORITIES[authorityOf(member)].label, signIn: member.signIn || 'email',
      access: accessOf(member), demoAccount: member.demoAccount,
    }
    : db.user;
  return clone({ user, organisations, dataSource: config.dataSource });
}

/* ---------------------------------------------------------------------- */
/* Portfolio                                                               */
/* ---------------------------------------------------------------------- */

export async function getPortfolioSummary(orgId) {
  await latency();
  const now = new Date();
  const properties = activePropertiesOf(orgId);
  const ids = new Set(properties.map((p) => p.id));
  const units = liveUnitsOfOrg(orgId);
  const occupancy = occupancyOf(units);
  const leases = ofOrg(db.leases, orgId).filter((l) => isCurrentLease(l, now) && ids.has(l.propertyId));
  const cur = byId(db.organisations, orgId)?.currency || 'GHS';
  const charges = ofOrg(db.charges, orgId).filter((c) => !c.cancelledAt);
  const balances = balancesOf(charges, now);
  const outstanding = fromMinor(balances.outstanding, cur);
  const overdue = fromMinor(balances.overdue, cur);

  const today = ymd(now);
  const monthStart = `${today.slice(0, 8)}01`;
  const billedThisMonth = fromMinor(sumMinor(charges.filter((c) => c.dueDate >= monthStart && c.dueDate <= today), (c) => chargeState(c, now).effectiveMinor), cur);
  const collectedThisMonth = fromMinor(sumMinor(ofOrg(db.payments, orgId).filter((p) => p.status === 'confirmed' && p.paidOn >= monthStart && p.paidOn <= today), (p) => p.amountMinor), cur);

  // Arrears ageing by days past the due date.
  const aging = { current: 0, d30: 0, d60: 0, d90: 0 };
  for (const c of charges) {
    const s = chargeState(c, now);
    if (!s.outstandingMinor || !s.isDue) continue;
    const key = s.daysOverdue <= 30 ? 'current' : s.daysOverdue <= 60 ? 'd30' : s.daysOverdue <= 90 ? 'd60' : 'd90';
    aging[key] += s.outstandingMinor;
  }
  Object.keys(aging).forEach((k) => { aging[k] = fromMinor(aging[k], cur); });

  const byType = {};
  for (const u of units) {
    byType[u.type] ||= { type: u.type, label: UNIT_TYPES[u.type]?.plural || u.type, total: 0, occupied: 0 };
    byType[u.type].total += 1;
    if (u.status === 'occupied') byType[u.type].occupied += 1;
  }

  return clone({
    properties: properties.length,
    buildings: db.buildings.filter((b) => ids.has(b.propertyId) && !b.archivedAt).length,
    units: occupancy.total,
    occupied: occupancy.occupied,
    vacant: occupancy.vacant,
    maintenanceUnits: occupancy.maintenance,
    occupancyRate: occupancy.rate,
    monthlyRentRoll: leases.reduce((s, l) => s + monthlyLeaseRent(l), 0),
    activeLeases: leases.length,
    outstanding,
    overdue,
    billedThisMonth,
    collectedThisMonth,
    aging,
    unitMix: Object.values(byType).sort((a, b) => b.total - a.total),
    openMaintenance: ofOrg(db.maintenance, orgId).filter((m) => m.status !== 'resolved').length,
    generatedAt: now.toISOString(),
  });
}

/**
 * Rent collected over time.
 * range: 'month' → daily, last 30 days · 'quarter' → weekly, 13 weeks · 'half' → monthly, 6 months
 */
export async function getCollectionSeries(orgId, range = 'month') {
  await latency(60);
  const today = startOfToday();
  const cur = byId(db.organisations, orgId)?.currency || 'GHS';
  const payments = ofOrg(db.payments, orgId).filter((p) => p.status === 'confirmed');
  const charges = ofOrg(db.charges, orgId).filter((c) => !c.cancelledAt);
  const buckets = [];

  if (range === 'half') {
    for (let m = 5; m >= 0; m -= 1) {
      const start = new Date(today.getFullYear(), today.getMonth() - m, 1);
      const end = new Date(today.getFullYear(), today.getMonth() - m + 1, 1);
      buckets.push({ start, end, label: start.toLocaleDateString('en-GB', { month: 'short' }) });
    }
  } else {
    const count = range === 'quarter' ? 13 : 30;
    const step = range === 'quarter' ? 7 : 1;
    for (let i = count - 1; i >= 0; i -= 1) {
      const start = new Date(today.getTime() - (i * step + step - 1) * DAY);
      const end = new Date(start.getTime() + step * DAY);
      buckets.push({ start, end, label: start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) });
    }
  }

  // Calendar-day bounds: [from, to) as YYYY-MM-DD.
  const series = buckets.map((b) => {
    const from = ymd(b.start);
    const to = ymd(b.end);
    const inBucket = payments.filter((p) => p.paidOn >= from && p.paidOn < to);
    return {
      label: b.label,
      start: b.start.toISOString(),
      end: b.end.toISOString(),
      collected: fromMinor(sumMinor(inBucket, (p) => p.amountMinor), cur),
      count: inBucket.length,
    };
  });

  const from = ymd(buckets[0].start);
  const todayDay = ymd(today);
  const billed = fromMinor(sumMinor(charges.filter((c) => c.dueDate >= from && c.dueDate <= todayDay), (c) => chargeState(c).effectiveMinor), cur);
  const collected = fromMinor(sumMinor(payments.filter((p) => p.paidOn >= from && p.paidOn <= todayDay), (p) => p.amountMinor), cur);

  return clone({ range, series, collected, billed, from: buckets[0].start.toISOString() });
}

/** Lease expiries grouped by month for the next `months` months. */
export async function getExpiryCalendar(orgId, months = 6) {
  await latency(60);
  const today = startOfToday();
  // Tenancies that end (no renewal signed), including those ending early on notice.
  const leases = ofOrg(db.leases, orgId).filter((l) => isCurrentLease(l) && !l.renewedToId);
  const out = [];
  for (let m = 0; m < months; m += 1) {
    const start = new Date(today.getFullYear(), today.getMonth() + m, 1);
    const end = new Date(today.getFullYear(), today.getMonth() + m + 1, 1);
    const items = leases
      .filter((l) => {
        const d = toDay(leaseLastDay(l));
        return d >= start && d < end && d >= today;
      })
      .sort((a, b) => toDay(leaseLastDay(a)) - toDay(leaseLastDay(b)))
      .map((l) => ({ ...enrich(l), endDate: leaseLastDay(l), daysLeft: daysUntil(leaseLastDay(l)) }));
    out.push({ month: start.toISOString(), items });
  }
  return clone(out);
}

/* ---------------------------------------------------------------------- */
/* Maintenance                                                             */
/* ---------------------------------------------------------------------- */

const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 };

export async function listMaintenance(orgId, { status = 'all' } = {}) {
  await latency();
  const list = ofOrg(db.maintenance, orgId)
    .map(enrich)
    .filter((m) => (status === 'all' ? true : status === 'active' ? m.status !== 'resolved' : m.status === status))
    .sort((a, b) => (a.status === 'resolved') - (b.status === 'resolved')
      || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
      || new Date(b.reportedAt) - new Date(a.reportedAt));
  return clone(list);
}

/* ---------------------------------------------------------------------- */
/* Activity & notifications                                                */
/* ---------------------------------------------------------------------- */

export async function listActivities(orgId, { limit = 10 } = {}) {
  await latency(60);
  return clone(ofOrg(db.activities, orgId).slice(0, limit).map((a) => ({ ...a, propertyName: byId(db.properties, a.propertyId)?.name })));
}

export async function listNotifications(orgId) {
  await latency(40);
  // Keep only notifications that point somewhere the member may go.
  const allowed = (href = '') => {
    const path = href.replace(/^#/, '').split('?')[0] || '/';
    const module = moduleOfPath(path);
    if (module && !can(module)) return false;
    const [, first, id] = path.split('/');
    const kind = { properties: 'property', tenants: 'tenant', leases: 'lease', charges: 'charge', payments: 'payment', receipts: 'payment', deposits: 'deposit', expenses: 'expense' }[first];
    return !kind || !id || canSeeRecord(kind, id);
  };
  // Repairs tenants reported in the portal, until they are resolved.
  const reported = can('maintenance') ? ofOrg(db.maintenance, orgId).filter((m) => m.reportedByTenant && m.status !== 'resolved').map(enrich).map((m) => ({
    id: `ntf-${m.id}`, organisationId: orgId, kind: m.priority === 'high' || m.priority === 'urgent' ? 'danger' : 'warning', icon: 'wrench', at: m.reportedAt,
    title: `Tenant reported: ${m.title}`, text: [m.propertyName, m.unitLabel && `${unitName(m.unitLabel)}`].filter(Boolean).join(' · '),
    href: m.unitId ? `#/properties/${m.propertyId}/units/${m.unitId}?issue=${m.id}` : '#/maintenance',
  })) : [];
  // Their answers to a planned visit, while they are about the day it is planned for.
  const answered = can('maintenance') ? ofOrg(db.maintenance, orgId).filter((m) => m.status !== 'resolved' && replyState(m) === 'current').map(enrich).map((m) => ({
    id: `ntf-visit-${m.id}-${m.visitReply.at}`, organisationId: orgId, kind: m.visitReply.answer === 'change' ? 'warning' : 'info', icon: 'wrench', at: m.visitReply.at,
    title: { home: 'Tenant accepted the repair date and will be home', enter: 'Tenant accepted the repair date: you can go in while they are out', change: `Tenant asks for ${visitWhen(m.visitReply.day, m.visitReply.time)}` }[m.visitReply.answer],
    text: [m.title, m.propertyName, m.unitLabel && `${unitName(m.unitLabel)}`].filter(Boolean).join(' · '),
    href: m.unitId ? `#/properties/${m.propertyId}/units/${m.unitId}?issue=${m.id}` : '#/maintenance',
  })) : [];
  // Someone who didn't match, or a visit nobody came to, until the office has dealt with it.
  const wrong = can('maintenance') ? ofOrg(db.maintenance, orgId).filter((m) => m.status !== 'resolved').map(enrich).flatMap((m) => openReports(m).map((r) => ({
    id: `ntf-visitreport-${r.id}`, organisationId: orgId, kind: 'danger', icon: 'alert', at: r.at, title: REPORT_TEXT[r.kind],
    text: [m.title, m.propertyName, m.unitLabel && `${unitName(m.unitLabel)}`].filter(Boolean).join(' · '),
    href: m.unitId ? `#/properties/${m.propertyId}/units/${m.unitId}?issue=${m.id}` : '#/maintenance',
  }))) : [];
  return clone([...wrong, ...answered, ...reported, ...ofOrg(db.notifications, orgId).filter((n) => allowed(n.href))].sort((a, b) => new Date(b.at) - new Date(a.at)));
}

/* ---------------------------------------------------------------------- */
/* Search                                                                  */
/* ---------------------------------------------------------------------- */

/**
 * Search properties, units / rooms and tenants. Tenants also match on the
 * unit and property they rent; units also match on their current tenant.
 * "unit A-101" or "room 9" works as well as "A-101". Each tenant and unit
 * result carries a `preview` with everything the palette shows about it.
 */
export async function search(orgId, query) {
  await latency(30);
  const q = query.trim().toLowerCase();
  if (!q) return { properties: [], units: [], tenants: [] };
  const bare = q.replace(/^(unit|room|apartment|apt|flat|shop|no\.?)\s+/, '');
  const digits = q.replace(/[\s-]/g, '');
  const props = activePropertiesOf(orgId);
  const match = (text) => { const t = text.toLowerCase(); return t.includes(q) || (bare !== q && t.includes(bare)); };
  const phoneMatch = (...phones) => /^\+?\d{4,}$/.test(digits) && phones.some((p) => p && p.replace(/[\s-]/g, '').includes(digits));

  const properties = props
    .filter((p) => match(`${p.name} ${p.area} ${p.city} ${p.code}`))
    .slice(0, 5)
    .map((p) => ({ id: p.id, title: p.name, subtitle: `${PROPERTY_TYPES[p.type]?.label} · ${p.area}, ${p.city}`, href: `#/properties/${p.id}` }));

  const tenants = (can('tenants') ? ofOrg(db.tenants, orgId) : [])
    .filter((t) => !t.archivedAt)
    .map((t) => ({ t, d: describeTenant(t) }))
    .filter(({ t, d }) => match(`${t.name} ${t.contactName || ''} ${t.email || ''} ${t.idNumber || ''} ${d.unitLabel ? `${d.unitLabel} ${d.propertyName}` : ''}`) || phoneMatch(t.phone, t.altPhone))
    .sort((a, b) => ({ current: 0, upcoming: 1, applicant: 2, past: 3 }[a.d.status] ?? 4) - ({ current: 0, upcoming: 1, applicant: 2, past: 3 }[b.d.status] ?? 4))
    .slice(0, 6)
    .map(({ t, d }) => {
      const where = d.unitLabel ? `${d.propertyName} · ${unitName(d.unitLabel)}` : 'No lease yet';
      const statusLabel = { current: 'Current tenant', upcoming: 'Lease starts soon', past: 'Former tenant', applicant: 'Applicant' }[d.status] || '';
      const openIssues = d.unitId && d.status === 'current' ? db.maintenance.filter((m) => m.unitId === d.unitId && m.status !== 'resolved').length : 0;
      return {
        id: t.id, title: t.name, subtitle: `${where} · ${statusLabel}`, href: `#/tenants/${t.id}`,
        preview: {
          kind: 'tenant', id: t.id, name: t.name, typeLabel: d.typeLabel, status: d.status, statusLabel,
          contactName: t.type === 'company' ? t.contactName : null, phone: t.phone, otherPhone: t.altPhone || null, email: t.email || null,
          idLabel: t.idNumber && canSeeTenantId() ? `${d.idTypeLabel || 'ID'} ${t.idNumber}` : null, occupation: t.occupation || null, employer: t.employer || null,
          emergency: t.emergencyName ? `${t.emergencyName}${t.emergencyRelation ? ` (${t.emergencyRelation})` : ""}${t.emergencyPhone ? ` · ${t.emergencyPhone}` : ''}` : null,
          propertyId: d.propertyId, propertyName: d.propertyName, unitId: d.unitId, unitLabel: d.unitLabel,
          leaseId: d.leaseId, leaseStatus: d.leaseStatus, leaseStart: d.leaseStart, leaseEnd: d.leaseEnd, leaseCount: d.leaseCount,
          rent: d.rent, balance: d.balance, overdue: d.overdue, moveInDate: d.moveInDate, openIssues,
        },
      };
    });

  const units = liveUnitsOfOrg(orgId)
    .map((u) => ({ u, p: byId(db.properties, u.propertyId), tenant: u.tenantId ? byId(db.tenants, u.tenantId) : null }))
    .filter(({ u, p, tenant }) => match(`${u.label} ${p.code}-${u.label} ${UNIT_TYPES[u.type]?.label} ${tenant?.name || ''}`) || (q.startsWith('vacant') && u.status === 'vacant'))
    .slice(0, 6)
    .map(({ u, p, tenant }) => {
      const status = { occupied: 'Occupied', vacant: 'Vacant', reserved: 'Reserved', maintenance: 'Under maintenance' }[u.status];
      const lease = u.leaseId ? byId(db.leases, u.leaseId) : null;
      const balance = tenant ? describeTenant(tenant).balance : 0;
      const issues = db.maintenance.filter((m) => m.unitId === u.id && m.status !== 'resolved')
        .map((m) => ({ id: m.id, title: m.title, status: m.status, blocks: Boolean(m.blocksOccupancy) }));
      const ctxUnit = unitContext(u.id);
      return {
        id: u.id, title: `${unitName(u.label)}`, subtitle: `${p.name} · ${UNIT_TYPES[u.type]?.label} · ${status}${tenant ? ` · ${tenant.name}` : ''}`,
        href: `#/properties/${p.id}/units/${u.id}`,
        preview: {
          kind: 'unit', id: u.id, label: u.label, propertyId: p.id, propertyName: p.name, placement: ctxUnit.placement || null,
          typeLabel: UNIT_TYPES[u.type]?.label, status: u.status, statusLabel: status,
          bedrooms: u.bedrooms, bathrooms: u.bathrooms, sizeSqm: u.sizeSqm, rent: u.rent, rentFrequency: u.rentFrequency,
          tenantId: tenant?.id || null, tenantName: tenant?.name || null, tenantPhone: (can('tenants') && tenant?.phone) || null,
          leaseId: lease?.id || null, leaseStart: lease?.startDate || null, leaseEnd: lease ? (lease.terminatedOn || lease.endDate) : null,
          balance, issues,
        },
      };
    });

  // Balances are money: only for roles that can see rent and payments.
  if (!can('finance')) [...tenants, ...units].forEach((r) => { r.preview.balance = null; r.preview.overdue = null; });
  return clone({ properties, units, tenants });
}

/* ---------------------------------------------------------------------- */
/* Writes (in-memory, session only)                                        */
/* ---------------------------------------------------------------------- */

/**
 * Check-only: the rules a new maintenance request must meet (property in
 * this organisation, unit at that property, a short title, a known
 * category and priority). Returns the cleaned input; saves nothing.
 */
export function checkMaintenanceInput(orgId, input = {}) {
  const property = byId(db.properties, input.propertyId);
  if (!property || property.organisationId !== orgId) throw new ValidationError('Choose the property.', 'propertyId');
  if (input.unitId) {
    const unit = byId(db.units, input.unitId);
    if (!unit || unit.propertyId !== property.id) throw new ValidationError('That unit is not at this property.', 'unitId');
  }
  const title = String(input.title ?? '').trim();
  if (title.length < 3) throw new ValidationError('Describe the issue in a few words.', 'title');
  if (title.length > 140) throw new ValidationError('Keep the title under 140 characters.', 'title');
  const pick = (list, value, fallback) => (value == null || value === '') ? fallback : list.find((c) => c.toLowerCase() === String(value).trim().toLowerCase());
  const category = pick(catalogData.MAINTENANCE_CATEGORIES, input.category, 'Other');
  const priority = pick(catalogData.MAINTENANCE_PRIORITIES, input.priority, 'medium');
  if (!category) throw new ValidationError('Choose a category.', 'category');
  if (!priority) throw new ValidationError('Choose a priority.', 'priority');
  return {
    propertyId: property.id, propertyName: property.name, unitId: input.unitId || null,
    title, category, priority, description: String(input.description ?? '').trim().slice(0, 2000),
    blocksOccupancy: Boolean(input.unitId) && (input.blocksOccupancy === true || input.blocksOccupancy === 'on'),
  };
}

/** input: { propertyId, unitId?, title, category, priority, description } */
export async function createMaintenanceRequest(orgId, input = {}) {
  assertCan('maintenance', [input]);
  await latency(220);
  input = { ...input, ...checkMaintenanceInput(orgId, input) };
  const id = `mnt-${Date.now().toString(36)}`;
  const record = {
    id, organisationId: orgId, propertyId: input.propertyId, unitId: input.unitId || null,
    title: input.title.trim(), description: input.description?.trim() || '', category: input.category,
    priority: input.priority, status: 'open', vendor: null, costEstimate: null, actualCost: null,
    reportedAt: new Date().toISOString(), scheduledFor: null, resolvedAt: null,
    blocksOccupancy: Boolean(input.unitId) && (input.blocksOccupancy === true || input.blocksOccupancy === 'on'),
  };
  db.maintenance.push(record);
  syncTenancies();
  db.activities.unshift({
    id: `act-${id}`, type: 'maintenance', organisationId: orgId, propertyId: input.propertyId, unitId: record.unitId, at: record.reportedAt,
    title: 'Maintenance request logged', detail: `${record.title}${record.unitId ? ` · ${unitName(byId(db.units, record.unitId)?.label)}` : ''}`, actor: actorName(),
  });
  audit({ organisationId: orgId, action: 'maintenance.created', entity: 'maintenance', entityId: id, summary: `Maintenance request created: ${record.title} (${record.priority})` });
  commit({ type: 'maintenance:created', id });
  return clone(enrich(record));
}

/** Who a repair can be given to: active staff who may see its property. { id, name, staffId, jobTitle } */
export const repairPeople = (m) => clone((db.team || [])
  .filter((p) => p.organisationId === m.organisationId && p.status === 'active' && (p.scope !== 'assigned' || p.propertyIds.includes(m.propertyId)))
  .map(({ id, name, staffId = '', jobTitle = '' }) => ({ id, name, staffId, jobTitle }))
  .sort((a, b) => a.name.localeCompare(b.name)));

const MAINTENANCE_STATUSES = ['open', 'scheduled', 'in_progress', 'resolved'];

export async function getMaintenance(id) {
  if (!can('maintenance', 'view')) throw new PermissionError('Your role can’t view maintenance.');
  if (id && !canSeeRecord('maintenance', id)) throw new PermissionError('That request is at a property outside your clearance.');
  await latency(40);
  const record = byId(db.maintenance, id);
  if (!record) return null;
  const unit = record.unitId ? byId(db.units, record.unitId) : null;
  const tenant = unit?.tenantId ? byId(db.tenants, unit.tenantId) : null;
  return clone({
    ...enrich(record),
    unitStatus: unit?.status || null,
    tenantId: tenant?.id || null, tenantName: tenant?.name || null, tenantPhone: (can('tenants') && tenant?.phone) || null,
  });
}

export async function updateMaintenanceStatus(id, status) {
  return updateMaintenance(id, { status });
}

/**
 * Change a request's status and/or whether it takes its unit out of service.
 * patch: { status?, blocksOccupancy?, assigneeId? (a team member's id, 'contractor' with vendor, or null), vendor?, reportsHandled?, scheduledFor?, visitTime? }. The unit's availability follows
 * (syncTenancies): out of service while open, available again once resolved.
 */
export async function updateMaintenance(id, patch) {
  assertCan('maintenance', [id]);
  await latency(160);
  const record = byId(db.maintenance, id);
  if (!record) throw new Error('Request not found.');
  if ('blocksOccupancy' in patch) {
    if (patch.blocksOccupancy && !record.unitId) throw new Error('Only a request for a specific unit can take it out of service.');
    record.blocksOccupancy = Boolean(patch.blocksOccupancy);
  }
  // Assignment: who is doing the work (a team member or an outside contractor) and when.
  const wasGiven = `${record.assigneeId || ''}|${record.vendor || ''}`;
  if ('assigneeId' in patch && patch.assigneeId && patch.assigneeId !== 'contractor') {
    const person = repairPeople(record).find((p) => p.id === patch.assigneeId);
    if (!person) throw new ValidationError('Choose someone from your team who looks after this property.', 'assigneeId');
    record.assigneeId = person.id;
    record.vendor = person.name;
  } else if ('vendor' in patch || 'assigneeId' in patch) {
    const who = String(patch.vendor ?? '').trim().replace(/\s+/g, ' ');
    if (who.length > 100) throw new ValidationError('Keep the name under 100 characters.', 'vendor');
    if (patch.assigneeId === 'contractor' && !who) throw new ValidationError('Enter the contractor’s name, so the tenant knows who to expect.', 'vendor');
    record.vendor = who || null;
    record.assigneeId = patch.assigneeId || null;
  }
  // The tenant let a particular person in while they are out, nobody else.
  if (wasGiven !== `${record.assigneeId || ''}|${record.vendor || ''}` && record.visitReply?.answer === 'enter') record.visitReply = null;
  if (patch.reportsHandled) {
    const at = new Date().toISOString();
    record.visitReports = (record.visitReports || []).map((r) => (r.handledAt ? r : { ...r, handledAt: at }));
  }
  if ('scheduledFor' in patch) {
    const day = patch.scheduledFor ? String(patch.scheduledFor) : null;
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ValidationError('Choose a valid date.', 'scheduledFor');
    record.scheduledFor = day;
    if (!day) record.visitTime = '';
  }
  if ('visitTime' in patch) {
    if (!Object.hasOwn(VISIT_TIMES, patch.visitTime)) throw new ValidationError('Choose a time of day.', 'visitTime');
    record.visitTime = record.scheduledFor ? patch.visitTime : '';
  }
  const status = patch.status ?? record.status;
  if (!MAINTENANCE_STATUSES.includes(status)) throw new Error('Unknown status.');
  const wasResolved = record.status === 'resolved';
  record.status = status;
  record.resolvedAt = status === 'resolved' ? (wasResolved ? record.resolvedAt : new Date().toISOString()) : null;
  syncTenancies();
  if (status === 'resolved' && !wasResolved) {
    db.activities.unshift({
      id: `act-${id}-done-${Date.now()}`, type: 'resolved', organisationId: record.organisationId, propertyId: record.propertyId,
      at: record.resolvedAt, title: 'Maintenance completed', detail: record.title, actor: actorName(),
    });
  }
  audit({ organisationId: record.organisationId, action: 'maintenance.updated', entity: 'maintenance', entityId: id, summary: `Maintenance request updated: ${record.title} · ${record.status.replace('_', ' ')}`, changes: { fields: Object.keys(patch) } });
  commit({ type: 'maintenance:updated', id });
  return clone(enrich(record));
}

/* ---------------------------------------------------------------------- */
/* Pilot feedback                                                          */
/* ---------------------------------------------------------------------- */

export const FEEDBACK_CATEGORIES = cloud.FEEDBACK_CATEGORIES;

/** How far a new company has got with setting up (drives the overview's "Get started" card). */
export async function getSetupProgress(orgId) {
  await latency(10);
  const count = (list) => ofOrg(list || [], orgId).length;
  const properties = ofOrg(db.properties, orgId);
  return {
    properties: properties.length,
    firstPropertyId: properties[0]?.id || null,
    units: liveUnitsOfOrg(orgId).length,
    tenants: count(db.tenants),
    leases: count(db.leases),
    payments: count(db.payments),
  };
}

/** Administration — the FIE Console (cloud only). Every call is checked by the database. */
/** The open company's name (for instructions such as the setup code). */
export const currentCompanyName = () => (isCloud ? cloud.currentCompany()?.name : db.organisations?.[0]?.name) || '';
/** Administrative actions in the open company (CEOs and Administrators; cloud only). */
export const companyAudit = () => (isCloud ? cloud.companyAudit() : Promise.resolve([]));
export const pilotAdmin = cloud.admin;
export const FEEDBACK_MODULES = {
  overview: 'Overview', properties: 'Properties & rooms', tenants: 'Tenants', leases: 'Leases', finance: 'Rent & payments',
  maintenance: 'Maintenance', reports: 'Reports', team: 'Team & access', settings: 'Settings', signin: 'Sign-in & account', other: 'Something else',
};

/**
 * Send feedback to the FIE pilot team. With real accounts it is stored on
 * the server for this company (only its owner/managers and the pilot team
 * can read it); in the demo it is kept in this browser.
 */
export async function submitFeedback({ category, module, description, path = '' }) {
  if (isCloud) return cloud.submitFeedback({ category, module, description, page: path });
  await latency(150);
  const text = String(description || '').trim();
  if (!FEEDBACK_CATEGORIES[category]) throw new ValidationError('Choose what kind of feedback this is.', 'category');
  if (text.length < 5) throw new ValidationError('Tell us a little more (at least a few words).', 'description');
  db.feedback ||= [];
  db.feedback.unshift({ id: `fb-${Date.now().toString(36)}`, category, module, description: text.slice(0, 4000), page: path, at: new Date().toISOString(), by: actorName() });
  commit({ type: 'feedback:created' });
}

/** The module a page belongs to, for pre-filling feedback. */
export const feedbackModuleOf = (path) => {
  const m = moduleOfPath(path);
  return FEEDBACK_MODULES[m] ? m : path.startsWith('/settings') ? 'settings' : 'other';
};

/* ---------------------------------------------------------------------- */
/* Demo data management                                                    */
/* ---------------------------------------------------------------------- */

/** Where the demonstration data lives and whether the last save worked. */
export async function getDataStatus() {
  await latency(20);
  if (isCloud) {
    const company = cloud.currentCompany();
    return { ...persistence, ...cloud.syncStatus(), cloud: true, company, canReset: Boolean(company?.isDemo) && can('team', 'manage') };
  }
  return { ...persistence, bytes: savedSize(), cloud: false, canReset: can('team', 'manage') };
}

/**
 * Demo mode: discard this browser's changes (the page reloads to regenerate).
 * Cloud mode: regenerate the open company's sample data on the server. Only
 * ever allowed for a company created as a demo; the server refuses others.
 */
export async function resetDemoData() {
  assertCan('team');
  if (isCloud) {
    const me = actor();
    await cloud.resetDemoCompany({ userId: me?.userId, email: me?.email, name: me?.name });
    return;
  }
  clearSavedData();
}

export const catalog = Object.freeze({ ...catalogData });
