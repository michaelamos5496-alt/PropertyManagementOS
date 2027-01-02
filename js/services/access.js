/**
 * Access control: who is signed in, what their role lets them do, and which
 * properties they can see (their "clearance").
 *
 * Every list the service layer returns passes through visible() (see
 * relations.js ofOrg / activePropertiesOf), every write goes through
 * assertCan() (see repository.js), and the router refuses pages outside the
 * member's role or properties (app.js).
 *
 * IMPORTANT: in this demonstration build these checks run in the browser, so
 * they shape what each person sees but are NOT security: anyone with the
 * browser's developer tools can read the local data. With Supabase the same
 * rules are enforced by Row Level Security in the database (see
 * database/schema.sql: can_access_property(), member_can()).
 */

import { db, byId, setActorResolver } from './demoDatabase.js';
import { ROLES, LEVELS, MODULES, authorityRank, roleAccess, useRoleOverrides } from '../data/team.js';
import { isCloud } from './environment.js';

export class PermissionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PermissionError';
  }
}

let actorId = null;

/*
 * Channel: how the current change is being made — 'app' (a person using
 * FIE), 'system' (automatic upkeep) or, in future, 'assistant' (FIE
 * Intelligence carrying out an operation a person approved). Recorded on
 * every audit entry. Permissions are always those of the signed-in person;
 * the channel never grants anything extra.
 */
export const CHANNELS = Object.freeze(['app', 'system', 'assistant']);
let channel = 'app';
export const currentChannel = () => channel;

/** Run fn with the given channel recorded on any audit entries it writes. */
export async function withChannel(next, fn) {
  if (!CHANNELS.includes(next)) throw new Error(`Unknown channel: ${next}`);
  const previous = channel;
  channel = next;
  try {
    return await fn();
  } finally {
    channel = previous;
  }
}

/** The signed-in member, or the demonstration account before sign-in. */
export function actor() {
  const team = db.team || [];
  // With real accounts, the actor is exactly the signed-in member, never a stand-in.
  if (isCloud) return byId(team, actorId);
  return byId(team, actorId) || team.find((m) => m.demoAccount) || team[0] || null;
}

// The company's own role permissions live in the workspace settings.
useRoleOverrides(() => db.rolePermissions || null);

export const actorName = () => actor()?.name || db.user?.name || 'FIE';
setActorResolver(actorName);

/** Set the signed-in member by email. Returns the member, or null if unknown or suspended. */
export function setActorByEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  const member = (db.team || []).find((m) => m.email.toLowerCase() === e && m.status === 'active');
  actorId = member?.id || null;
  return member || null;
}

/** Set the signed-in member by their account id (real accounts, including PIN sign-in). */
export function setActorByUserId(userId) {
  const member = (db.team || []).find((m) => m.userId && m.userId === userId && m.status === 'active');
  actorId = member?.id || null;
  return member || null;
}

/** The active member with this email (sign-in check), without signing in. */
export function memberForEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  return (db.team || []).find((m) => m.email.toLowerCase() === e) || null;
}

/**
 * Effective access per module for a member: their job role in this company,
 * with any changes made for them personally (member.accessOverride). The
 * Owner role always keeps full access. The server applies the same rules
 * (member_level() in database/migrations/0008_member_access.sql).
 */
export function accessOf(member) {
  const access = roleAccess(member?.role);
  if (member && member.role !== 'owner' && member.accessOverride && typeof member.accessOverride === 'object') {
    for (const m of MODULES) if (m.id !== 'team' && LEVELS[member.accessOverride[m.id]] !== undefined) access[m.id] = member.accessOverride[m.id];
  }
  // Team & access follows authority: CEOs, Administrators and Assistants
  // manage people; Team members don't (see AUTHORITIES in data/team.js).
  if (member) access.team = authorityRank(member) >= 2 ? 'manage' : 'none';
  return access;
}

/** Does the signed-in member have at least `level` on `module`? */
export function can(module, level = 'view') {
  const member = actor();
  if (!member) return true; // no team yet (very old saved data): behave as before
  return (LEVELS[accessOf(member)[module]] ?? 0) >= LEVELS[level];
}

/** ID numbers: people who manage tenants, or see leases or money. The server sends them to nobody else (migration 0019). */
export const canSeeTenantId = () => can('tenants', 'manage') || can('leases') || can('finance');

/** Property ids the member may see, or null for every property. */
export function scopeIds(member = actor()) {
  if (!member || member.scope !== 'assigned') return null;
  return new Set(member.propertyIds || []);
}

export function canSeeProperty(propertyId) {
  const ids = scopeIds();
  return !ids || ids.has(propertyId);
}

/** A tenant is visible when any of their leases is at a visible property. */
export function canSeeTenant(tenantId) {
  const ids = scopeIds();
  if (!ids) return true;
  return db.leases.some((l) => l.tenantId === tenantId && ids.has(l.propertyId));
}

/** Filter any collection to what the member may see. */
export function visible(list) {
  const ids = scopeIds();
  if (!ids) return list;
  if (list === db.tenants) {
    const seen = new Set(db.leases.filter((l) => ids.has(l.propertyId)).map((l) => l.tenantId));
    return list.filter((t) => seen.has(t.id));
  }
  if (list === db.properties) return list.filter((p) => ids.has(p.id));
  return list.filter((item) => {
    if (item.propertyId) return ids.has(item.propertyId);
    if (item.tenantId) return canSeeTenant(item.tenantId);
    return true;
  });
}

const COLLECTIONS = {
  property: 'properties', unit: 'units', building: 'buildings', floor: 'floors', variant: 'variants',
  tenant: 'tenants', lease: 'leases', charge: 'charges', payment: 'payments', deposit: 'deposits',
  expense: 'expenses', maintenance: 'maintenance', document: 'documents',
};

/** Can the member open this record? kind is one of COLLECTIONS' keys. */
export function canSeeRecord(kind, id) {
  if (kind === 'property') return canSeeProperty(id);
  if (kind === 'tenant') return canSeeTenant(id);
  const record = byId(db[COLLECTIONS[kind]] || [], id);
  if (!record) return true; // let the page say "not found"
  if (record.propertyId) return canSeeProperty(record.propertyId);
  if (record.tenantId) return canSeeTenant(record.tenantId);
  return true;
}

/** The property a write touches, from its first argument (an id or a payload). */
function propertyOfArg(arg) {
  if (!arg) return null;
  if (typeof arg === 'object') {
    if (arg.propertyId) return arg.propertyId;
    for (const [key, kind] of [['unitId', 'units'], ['leaseId', 'leases'], ['chargeId', 'charges']]) {
      if (arg[key]) return byId(db[kind], arg[key])?.propertyId || null;
    }
    return null;
  }
  if (typeof arg !== 'string') return null;
  if (byId(db.properties, arg)) return arg;
  for (const kind of Object.values(COLLECTIONS)) {
    const record = byId(db[kind] || [], arg);
    if (record?.propertyId) return record.propertyId;
  }
  return null;
}

const moduleLabel = (id) => MODULES.find((m) => m.id === id)?.label.toLowerCase() || id;

/** Throw PermissionError unless the member may change `module` (and the touched property). */
export function assertCan(module, args = []) {
  const member = actor();
  if (!can(module, 'manage')) {
    throw new PermissionError(`Your role (${ROLES[member?.role]?.label || 'member'}) can’t change ${moduleLabel(module)}. Ask your CEO or Leadership.`);
  }
  const ids = scopeIds(member);
  if (!ids) return;
  for (const arg of args.slice(0, 2)) {
    const pid = propertyOfArg(arg);
    if (pid && !ids.has(pid)) throw new PermissionError('That property is outside your clearance. Ask an owner or portfolio manager to assign it to you.');
  }
}

/** Route → module, for page guards and navigation. */
export function moduleOfPath(path) {
  if (path === '/') return 'overview';
  const first = path.split('/')[1];
  return {
    properties: 'properties', tenants: 'tenants', leases: 'leases', maintenance: 'maintenance',
    finance: 'finance', charges: 'finance', payments: 'finance', receipts: 'finance', arrears: 'finance', deposits: 'finance', expenses: 'finance',
    reports: 'reports', team: 'team', settings: null,
  }[first] ?? null;
}
