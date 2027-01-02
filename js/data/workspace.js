/**
 * Company workspaces for the pilot (Supabase mode).
 *
 * In Supabase mode each company's records live in one workspace: the same
 * shape as the demonstration dataset (organisations, properties, units,
 * tenants, leases, charges, payments…), stored in the `workspaces` table and
 * readable only by that company's members (Row Level Security, see
 * database/migrations/0001_pilot_workspaces.sql).
 *
 *   emptyWorkspace()  a new company: no records, the signed-in person as owner
 *   demoWorkspace()   the fictional GHS demo company, for exploring FIE
 */

import { newStaffId } from '../utils/staffId.js';
import { ROLES, AUTHORITIES, defaultAuthority } from './team.js';
import { generateDemoDatabase } from './generate.js';
import { demoDataset } from './demoCompany.js';
import { ymd } from '../utils/dates.js';

export const COLLECTIONS = [
  'properties', 'buildings', 'floors', 'variants', 'units', 'tenants', 'leases', 'charges', 'adjustments', 'payments',
  'allocations', 'deposits', 'depositTransactions', 'expenses', 'followUps', 'auditLog', 'maintenance', 'documents',
  'activities', 'notifications', 'team', 'feedback',
];

const AVATARS = [
  'linear-gradient(145deg, #7E9C8A, #3F5E4A)', 'linear-gradient(145deg, #C9A27A, #8C6440)',
  'linear-gradient(145deg, #8A9BB0, #4A5D73)', 'linear-gradient(145deg, #A88DA8, #6B4F6B)',
];

/** A team member record for a person who signs in with Supabase. */
export function memberRecord({ userId, email, name, role, authority, status = 'active', propertyIds = [], signIn = 'email', department = '', phone = '' }, organisationId, now = new Date()) {
  const r = ROLES[role] ? role : 'owner';
  return {
    id: `mem-${userId}`,
    userId,
    staffId: newStaffId(),
    organisationId,
    name: name || String(email || '').split('@')[0] || 'Member',
    email: String(email || '').toLowerCase(),
    authority: AUTHORITIES[authority] ? authority : defaultAuthority(r),
    signIn,
    department: department || '',
    jobTitle: department || ROLES[r].label,
    group: r === 'owner' || r === 'manager' ? 'leadership' : r.startsWith('facilit') ? 'facilities' : 'administration',
    role: r,
    scope: ROLES[r].scope,
    propertyIds: [...propertyIds],
    status,
    photo: null,
    phone: phone || '',
    demoAccount: false,
    source: 'pilot',
    createdAt: now.toISOString(),
    createdBy: name || email || '',
    lastSignInAt: null,
  };
}

function organisationRecord(company, index = 0) {
  const name = String(company.name).trim();
  return {
    id: company.id,
    name,
    shortName: name.length > 28 ? name.slice(0, 26).trim() + '…' : name,
    plan: 'Pilot',
    city: company.city || '',
    currency: company.currency || 'GHS',
    pilot: true,
    demo: Boolean(company.isDemo),
    avatarBg: AVATARS[index % AVATARS.length],
  };
}

/** Fill in any collection a saved workspace lacks (older saves, hand edits). */
export function normaliseWorkspace(data) {
  for (const key of COLLECTIONS) if (!Array.isArray(data[key])) data[key] = [];
  data.sequences ||= {};
  data.finance ||= { ledgerOpenedOn: ymd(new Date()) };
  data.finance.ledgerOpenedOn ||= ymd(new Date());
  return data;
}

/** A new company with no records. `owner` = { userId, email, name }. */
export function emptyWorkspace(company, owner, now = new Date()) {
  const organisation = organisationRecord(company);
  return normaliseWorkspace({
    organisations: [organisation],
    user: { id: owner.userId, name: owner.name || owner.email, role: 'Owner', email: owner.email, memberships: [{ organisationId: company.id, role: 'Owner' }] },
    sequences: {},
    // Rent is charged from the first day the company starts using FIE.
    finance: { ledgerOpenedOn: ymd(now) },
    team: [memberRecord({ ...owner, role: 'owner' }, company.id, now)],
  });
}

/**
 * The fictional GHS demo company, re-addressed to this company's id so it
 * behaves exactly like a real workspace (and is isolated like one).
 */
export function demoWorkspace(company, owner, now = new Date()) {
  const at = new Date(now); at.setHours(6, 0, 0, 0);
  const generated = generateDemoDatabase(at, demoDataset());
  // Ids are exact strings, so a whole-string replacement is safe.
  const data = JSON.parse(JSON.stringify(generated).split('"org-demo"').join(JSON.stringify(company.id)));
  data.organisations = [{ ...organisationRecord({ ...company, isDemo: true }, 1), name: company.name, shortName: 'Sankofa Homes (Demo)' }];
  data.user = { id: owner.userId, name: owner.name || owner.email, role: 'Owner', email: owner.email, memberships: [{ organisationId: company.id, role: 'Owner' }] };
  data.team = [memberRecord({ ...owner, role: 'owner' }, company.id, now)];
  data.demo = { generatedOn: ymd(now) };
  return normaliseWorkspace(data);
}
