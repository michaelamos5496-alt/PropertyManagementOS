/**
 * Team members (mini accounts): add, edit, suspend and reactivate, with a
 * role and property clearance each. Only members whose role can manage the
 * team (owners and portfolio managers) may change anything here.
 *
 * Nothing is deleted: a member who leaves is suspended, so their name stays
 * on the activity and payment records they created.
 *
 * Demonstration only: "accounts" are records in this browser. With Supabase
 * a new member gets an email invitation from Supabase Auth, and the role and
 * clearance are enforced by Row Level Security.
 */

import { db, byId, latency, clone, newId, commit, saveQuietly } from './demoDatabase.js';
import { ValidationError } from './errors.js';
import { ROLES, MODULES, LEVELS, LEVEL_LABELS, TEAM_GROUPS, AUTHORITIES, authorityOf, grantable, roleAccess, roleCustomised } from '../data/team.js';
import { actor, actorName, accessOf, assertCan, can } from './access.js';
import { isCloud } from './environment.js';
import { STAFF_ID, cleanStaffId, newStaffId } from '../utils/staffId.js';

const fail = (message, field) => { throw new ValidationError(message, field); };
const text = (v, max = 120) => (v == null ? '' : String(v).trim()).slice(0, max);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^(\+233|0)\d{9}$|^\+\d{7,15}$/;

const teamOf = (orgId) => (db.team || []).filter((m) => m.organisationId === orgId);
const managesTeam = (m) => m.status === 'active' && accessOf(m).team === 'manage';

function describeMember(m) {
  const role = ROLES[m.role] || { label: m.role, access: {} };
  const properties = m.scope === 'assigned'
    ? m.propertyIds.map((id) => byId(db.properties, id)).filter(Boolean).map((p) => ({ id: p.id, name: p.name, area: p.area, archived: Boolean(p.archivedAt) }))
    : [];
  const authority = authorityOf(m);
  return {
    ...m,
    authority,
    authorityLabel: AUTHORITIES[authority].label,
    authorityBlurb: AUTHORITIES[authority].blurb,
    signIn: m.signIn || 'email',
    roleLabel: role.label,
    roleBlurb: role.blurb,
    groupLabel: TEAM_GROUPS[m.group] || TEAM_GROUPS.other,
    access: accessOf(m),
    roleAccess: roleAccess(m.role),
    customAccess: Boolean(m.role !== 'owner' && m.accessOverride && Object.keys(m.accessOverride).length),
    properties,
    clearanceLabel: m.scope === 'assigned'
      ? (properties.length ? `${properties.length} ${properties.length === 1 ? 'property' : 'properties'}` : 'No properties yet')
      : 'All properties',
    isYou: m.id === actor()?.id,
    history: m.history || [],
  };
}

/** Roles with their access per module, for the form and the access matrix. */
export async function listRoles() {
  await latency(10);
  return clone({
    modules: MODULES,
    levels: LEVEL_LABELS,
    roles: Object.entries(ROLES).map(([id, r]) => ({ id, ...r, defaultAccess: r.access, access: roleAccess(id), customised: roleCustomised(id) })),
    authorities: Object.entries(AUTHORITIES).map(([id, a]) => ({ id, ...a })),
    groups: TEAM_GROUPS,
  });
}

/** What the signed-in person may give `member` (or a new person): { authorities, roles }. */
export async function grantableFor(memberId = null) {
  await latency(5);
  const me = actor();
  if (!me) return { authorities: Object.keys(AUTHORITIES), roles: Object.keys(ROLES) };
  return clone(grantable(me, memberId ? byId(db.team || [], memberId) : null));
}

export async function listTeam(orgId, { query = '', status = 'all' } = {}) {
  await latency(40);
  const q = text(query).toLowerCase();
  const order = Object.keys(ROLES);
  return clone(teamOf(orgId)
    .filter((m) => status === 'all' || m.status === status)
    .filter((m) => !q || `${m.name} ${m.staffId || ''} ${m.email} ${m.jobTitle} ${ROLES[m.role]?.label}`.toLowerCase().includes(q))
    .sort((a, b) => (a.status === 'suspended') - (b.status === 'suspended') || order.indexOf(a.role) - order.indexOf(b.role) || a.name.localeCompare(b.name))
    .map(describeMember));
}

export async function getMember(id) {
  await latency(30);
  const m = byId(db.team || [], id);
  if (!m) return null;
  // Members without team access may only open their own profile.
  if (!can('team') && m.id !== actor()?.id) return null;
  const activity = db.activities.filter((a) => a.actor === m.name).slice(0, 8)
    .map((a) => ({ ...a, propertyName: byId(db.properties, a.propertyId)?.name }));
  return clone({ ...describeMember(m), activity });
}

/** The signed-in member, described (role, access, properties). */
export async function getCurrentMember() {
  await latency(10);
  const m = actor();
  return m ? clone(describeMember(m)) : null;
}

/** Validate and normalise the member form. */
function memberFields(orgId, input, existing) {
  const name = text(input.name, 80);
  if (name.length < 2) fail('Enter the person’s full name.', 'name');
  const signIn = existing ? (existing.signIn || 'email') : (input.signIn === 'pin' ? 'pin' : 'email');
  const email = text(input.email ?? existing?.email, 120).toLowerCase();
  if (signIn === 'email' || email) {
    if (!EMAIL.test(email)) fail('Enter a valid email address. It is the person’s sign-in.', 'email');
    const clash = (db.team || []).find((m) => m.email && m.email.toLowerCase() === email && m.id !== existing?.id);
    if (clash) fail(`${clash.name} already signs in with this email.`, 'email');
  }
  const phone = text(input.phone, 30).replace(/[\s-]/g, '');
  if (phone && !PHONE.test(phone)) fail('Enter a valid phone number, e.g. 024 123 4567.', 'phone');
  // Authority (who they may manage) and job role (what they may use). A CEO
  // always has the Owner role, and only a CEO does.
  const authority = AUTHORITIES[input.authority] ? input.authority : authorityOf(existing || { role: input.role });
  let role = String(input.role || '');
  if (authority === 'ceo') role = 'owner';
  else if (role === 'owner') role = 'manager';
  if (!ROLES[role]) fail('Choose a job role.', 'role');
  const me = actor();
  if (me) {
    const allowed = grantable(me, existing);
    const changedAuthority = !existing || authority !== authorityOf(existing);
    const changedRole = !existing || role !== existing.role;
    if (changedAuthority && !allowed.authorities.includes(authority)) fail('You can only add or change people below your own level.', 'authority');
    if (changedRole && authority !== 'ceo' && !allowed.roles.includes(role)) fail('You can only give a job role with no more access than your own.', 'role');
  }
  const scope = input.scope === 'assigned' ? 'assigned' : 'all';
  const known = new Set(db.properties.filter((p) => p.organisationId === orgId).map((p) => p.id));
  const propertyIds = scope === 'assigned' ? [...new Set([].concat(input.propertyIds || []))].filter((id) => known.has(id)) : [];
  if (scope === 'assigned' && !propertyIds.length) fail('Choose at least one property this person is in charge of, or give them all properties.', 'propertyIds');
  if (['owner', 'manager'].includes(role) && scope === 'assigned') fail('Owners and portfolio managers always see every property.', 'scope');
  // What tenants check at the door: one per person, kept unless it is changed.
  const staffId = cleanStaffId(input.staffId) || existing?.staffId || newStaffId(db.team || []);
  if (!STAFF_ID.test(staffId)) fail('Use 2 to 20 letters and numbers, like ST-204.', 'staffId');
  const holder = (db.team || []).find((m) => m.organisationId === orgId && m.staffId === staffId && m.id !== existing?.id);
  if (holder) fail(`${holder.name} already has this staff ID.`, 'staffId');
  const group = TEAM_GROUPS[input.group] ? input.group : 'other';
  return { name, staffId, email, phone, role, authority, signIn, scope, propertyIds, group, jobTitle: text(input.jobTitle, 80) || ROLES[role].label };
}

const describeChange = (before, after) => {
  const notes = [];
  if (authorityOf(before) !== authorityOf(after)) notes.push(`level ${AUTHORITIES[authorityOf(before)].label} → ${AUTHORITIES[authorityOf(after)].label}`);
  if (before.role !== after.role) notes.push(`role ${ROLES[before.role]?.label} → ${ROLES[after.role]?.label}`);
  if (before.scope !== after.scope || before.propertyIds.join() !== after.propertyIds.join()) {
    notes.push(after.scope === 'all' ? 'clearance: all properties' : `clearance: ${after.propertyIds.length} ${after.propertyIds.length === 1 ? 'property' : 'properties'}`);
  }
  if (before.email !== after.email) notes.push('sign-in email changed');
  if ((before.staffId || '') !== after.staffId) notes.push(`staff ID ${after.staffId}`);
  if (before.name !== after.name || before.jobTitle !== after.jobTitle || before.phone !== after.phone || before.group !== after.group) notes.push('profile details');
  return notes.join(', ');
};

const note = (m, textValue) => {
  m.history = [{ at: new Date().toISOString(), by: actorName(), text: textValue }, ...(m.history || [])].slice(0, 30);
};

export async function createMember(orgId, input) {
  assertCan('team');
  await latency(120);
  const fields = memberFields(orgId, input, null);
  const member = {
    id: newId('mem'),
    organisationId: orgId,
    ...fields,
    status: 'active',
    photo: null,
    demoAccount: false,
    source: 'added',
    createdAt: new Date().toISOString(),
    createdBy: actorName(),
    lastSignInAt: null,
  };
  note(member, `Account created: ${AUTHORITIES[member.authority].label}, ${ROLES[member.role].label}${member.signIn === 'pin' ? ', signs in with a PIN' : ''}`);
  db.team.push(member);
  commit({ type: 'team:created', id: member.id });
  return clone(describeMember(member));
}

export async function updateMember(id, input) {
  assertCan('team');
  await latency(100);
  const m = byId(db.team, id);
  if (!m) fail('This team member no longer exists.');
  const fields = memberFields(m.organisationId, input, m);
  const before = { ...m, propertyIds: [...m.propertyIds] };
  const after = { ...m, ...fields };
  // Someone must always be able to manage the team.
  if (managesTeam(before) && !managesTeam(after) && !teamOf(m.organisationId).some((x) => x.id !== m.id && managesTeam(x))) {
    fail('At least one active owner or portfolio manager must remain.', 'role');
  }
  if (m.id === actor()?.id && (authorityOf(before) !== authorityOf(after) || before.role !== after.role)) {
    fail('You can’t change your own level or role. Ask a CEO.', 'authority');
  }
  if (m.id === actor()?.id && managesTeam(before) && !managesTeam(after)) {
    fail('You can’t remove your own team access. Ask another owner to change your role.', 'role');
  }
  const change = describeChange(before, after);
  Object.assign(m, fields);
  if (change) note(m, `Updated: ${change}`);
  commit({ type: 'team:updated', id });
  return clone(describeMember(m));
}

/** The photo on a member's profile and ID card: a small JPEG data URL, or null to remove it. */
export async function setMemberPhoto(id, dataUrl) {
  assertCan('team');
  await latency(60);
  const m = byId(db.team, id);
  if (!m) fail('This team member no longer exists.');
  // It is saved with the team list, which every staff browser loads: keep it small.
  if (dataUrl && !(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(dataUrl) && dataUrl.length < 90_000)) fail('That photo could not be used. Try another one.');
  m.photo = dataUrl || null;
  note(m, dataUrl ? 'Photo changed' : 'Photo removed');
  commit({ type: 'team:updated', id });
  return clone(describeMember(m));
}

/** Suspend (can no longer sign in) or reactivate a member. */
export async function setMemberStatus(id, status, { reason = '' } = {}) {
  assertCan('team');
  await latency(80);
  const m = byId(db.team, id);
  if (!m) fail('This team member no longer exists.');
  if (!['active', 'suspended'].includes(status)) fail('Unknown status.');
  if (status === m.status) return clone(describeMember(m));
  if (status === 'suspended') {
    if (m.id === actor()?.id) fail('You can’t suspend your own account.');
    if (managesTeam(m) && !teamOf(m.organisationId).some((x) => x.id !== m.id && managesTeam(x))) fail('At least one active owner or portfolio manager must remain.');
  }
  m.status = status;
  const why = text(reason, 200);
  note(m, status === 'suspended' ? `Suspended${why ? `: ${why}` : ''}` : 'Reactivated');
  commit({ type: 'team:status', id, status });
  return clone(describeMember(m));
}

/**
 * Change only the properties a member is in charge of: add some, remove
 * some, or give them every property again (scope 'all'). Owners and
 * portfolio managers always see every property.
 */
export async function assignProperties(id, { propertyIds = [], scope = 'assigned' } = {}) {
  assertCan('team');
  await latency(80);
  const m = byId(db.team || [], id);
  if (!m) fail('This team member no longer exists.');
  if (['owner', 'manager'].includes(m.role)) fail('Owners and portfolio managers always see every property.');
  const known = new Map(db.properties.filter((p) => p.organisationId === m.organisationId).map((p) => [p.id, p.name]));
  const before = m.scope === 'assigned' ? m.propertyIds : [];
  if (scope === 'all') {
    if (m.scope !== 'all') note(m, 'Clearance: all properties');
    m.scope = 'all';
    m.propertyIds = [];
  } else {
    const next = [...new Set([].concat(propertyIds))].filter((pid) => known.has(pid));
    const added = next.filter((pid) => !before.includes(pid)).map((pid) => known.get(pid));
    const removed = before.filter((pid) => !next.includes(pid)).map((pid) => known.get(pid) || 'a property');
    const parts = [added.length ? `added ${added.join(', ')}` : '', removed.length ? `removed ${removed.join(', ')}` : ''].filter(Boolean);
    if (m.scope !== 'assigned') parts.unshift('limited to chosen properties');
    m.scope = 'assigned';
    m.propertyIds = next;
    if (parts.length) note(m, `Properties: ${parts.join('; ')}`);
  }
  commit({ type: 'team:properties', id });
  return clone(describeMember(m));
}

/** Record a demo sign-in (shown on the member's profile). */
export function noteSignIn(id) {
  const m = byId(db.team || [], id);
  if (!m) return;
  m.lastSignInAt = new Date().toISOString();
  saveQuietly();
}

/* ---------------------------------------------------------------------- */
/* Company details on documents (letterhead, receipts, statements)         */
/* ---------------------------------------------------------------------- */

const LOGO_MAX_CHARS = 200_000; // about 150 KB of image
const PROFILE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Who may change the company's details: Administrators and above (the server checks the same). */
export const canEditCompanyProfile = () => !isCloud || (AUTHORITIES[authorityOf(actor())]?.rank ?? 0) >= 3;
/** Only a CEO can change the company's name: it is what everyone types to sign in. */
export const canRenameCompany = () => !isCloud || authorityOf(actor()) === 'ceo';

/**
 * The company's details on its documents: address, phone, email, website,
 * a short tagline and the logo (a small image as a data URL, '' for none).
 * The company's name stays as it was registered.
 */
export async function updateCompanyProfile(orgId, input = {}, { beforeApply } = {}) {
  await latency(120);
  if (!canEditCompanyProfile()) fail('Only an Administrator, Leadership or the CEO can change the company’s details.');
  const org = byId(db.organisations, orgId);
  if (!org) fail('Company not found.');
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const address = text(input.address, 160);
  const phone = text(input.phone, 30);
  if (phone && !/^[+\d][\d\s\-()]{6,29}$/.test(phone)) fail('Enter a phone number like 030 222 3344 or +233 30 222 3344.', 'phone');
  const email = text(input.email, 120).toLowerCase();
  if (email && !PROFILE_EMAIL.test(email)) fail('Enter a valid email address.', 'email');
  let website = text(input.website, 120);
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  if (website && !/^https?:\/\/[^\s/]+\.[^\s]{2,}$/i.test(website)) fail('Enter a website like www.example.com.', 'website');
  const tagline = text(input.tagline, 80);
  const registrationNumber = text(input.registrationNumber, 40).toUpperCase();
  if (registrationNumber && !/^[A-Z0-9][A-Z0-9\s\-/.]{1,39}$/.test(registrationNumber)) fail('Use letters and numbers only, like CS123456789.', 'registrationNumber');
  const name = input.name == null ? org.name : String(input.name).replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 120) fail('Use 2 to 120 characters for the company name.', 'name');
  if (name !== org.name && !canRenameCompany()) fail('Only the CEO can change the company’s name.', 'name');
  const logo = String(input.logo ?? org.logo ?? '');
  if (logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)) fail('Choose a PNG or JPEG picture for the logo.', 'logo');
  if (logo.length > LOGO_MAX_CHARS) fail('That logo is too large. Choose a smaller picture.', 'logo');
  const fields = { name, address, phone, email, website, tagline, registrationNumber, logo };
  const changed = Object.keys(fields).filter((k) => (org[k] || '') !== fields[k]);
  // The server has the last word on the name (it must be unique): ask it first.
  if (beforeApply) await beforeApply({ ...fields, changed }, clone(org));
  Object.assign(org, fields);
  if (changed.length) commit({ type: 'organisation:updated', id: orgId });
  return clone({ ...org, changed });
}

/** How tenants pay, kept with the company's details: { momo, bank, cash }. */
export async function updatePayTo(orgId, input = {}) {
  await latency(120);
  if (!canEditCompanyProfile()) fail('Only an Administrator, Leadership or the CEO can change how tenants pay.');
  const org = byId(db.organisations, orgId);
  if (!org) fail('Company not found.');
  const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const number = text(input.momoNumber, 20);
  const momoName = text(input.momoName, 80);
  if (number && !/^[+\d][\d\s-]{3,19}$/.test(number)) fail('Enter a Mobile Money number or merchant ID, digits only.', 'momoNumber');
  if (number && !momoName) fail('Enter the name on the account, so tenants can check it.', 'momoName');
  if (momoName && !number) fail('Enter the Mobile Money number.', 'momoNumber');
  const bank = { bank: text(input.bankName, 60), branch: text(input.bankBranch, 60), account: text(input.bankAccount, 34), name: text(input.bankHolder, 80) };
  const anyBank = Object.values(bank).some(Boolean);
  if (anyBank && !bank.bank) fail('Enter the bank.', 'bankName');
  if (anyBank && !/^[A-Za-z0-9][A-Za-z0-9\s-]{4,33}$/.test(bank.account)) fail('Enter the account number.', 'bankAccount');
  if (anyBank && !bank.name) fail('Enter the account name, so tenants can check it.', 'bankHolder');
  const payTo = {
    ...(number ? { momo: { network: ['mtn', 'telecel', 'airteltigo'].includes(input.momoNetwork) ? input.momoNetwork : 'mtn', number, name: momoName } } : {}),
    ...(anyBank ? { bank } : {}),
    ...(text(input.cash, 200) ? { cash: text(input.cash, 200) } : {}),
  };
  const changed = JSON.stringify(org.payTo || {}) !== JSON.stringify(payTo) ? ['payTo'] : [];
  org.payTo = payTo;
  if (changed.length) commit({ type: 'organisation:updated', id: orgId });
  return clone({ ...org, changed });
}

export { LEVELS };
