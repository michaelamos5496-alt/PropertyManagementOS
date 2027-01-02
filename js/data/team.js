/**
 * Team members (mini accounts) and roles.
 *
 * The people are G29 Property Consults' published team (g29.vercel.app/team),
 * with the same names, job titles, groups and headshots. Their FIE roles,
 * property assignments and email addresses are DEMONSTRATION values: the
 * addresses use example.com, so nothing here is anyone's real contact detail.
 *
 * Ama Owusu is the demonstration account (Portfolio manager) that existed
 * before the team was added. She stays the default sign-in.
 *
 * Replaced by Supabase `organisation_members` (role, scope) and
 * `member_properties` (the properties a member is in charge of).
 */

/** Areas of the app a role can reach. */
export const MODULES = [
  { id: 'overview', label: 'Overview' },
  { id: 'properties', label: 'Properties, rooms & units' },
  { id: 'gender', label: 'Hostel gender (girls · boys · mixed)' },
  { id: 'tenants', label: 'Tenants' },
  { id: 'leases', label: 'Leases' },
  { id: 'maintenance', label: 'Maintenance' },
  { id: 'finance', label: 'Rent, payments & expenses' },
  { id: 'reports', label: 'Reports' },
  { id: 'team', label: 'Team & access' },
];

/** none < view < manage */
export const LEVELS = { none: 0, view: 1, manage: 2 };
export const LEVEL_LABELS = { none: 'No access', view: 'View only', manage: 'View & change' };

const FULL = { overview: 'view', properties: 'manage', gender: 'manage', tenants: 'manage', leases: 'manage', maintenance: 'manage', finance: 'manage', reports: 'view', team: 'manage' };
const FACILITIES = { overview: 'view', properties: 'view', gender: 'view', tenants: 'view', leases: 'none', maintenance: 'manage', finance: 'none', reports: 'none', team: 'none' };

/**
 * Roles, from the most to the least clearance. `scope` is the default
 * property clearance: 'all' properties, or only those 'assigned' to the member.
 */
export const ROLES = {
  owner: {
    label: 'Owner',
    blurb: 'Everything, including the team, roles and clearance.',
    scope: 'all',
    access: { ...FULL },
  },
  manager: {
    label: 'Portfolio manager',
    blurb: 'Runs properties, tenants, leases and money, and manages the team.',
    scope: 'all',
    access: { ...FULL },
  },
  accounts: {
    label: 'Accounts',
    blurb: 'Rent, payments, deposits, expenses and reports. Reads properties, tenants and leases.',
    scope: 'all',
    access: { overview: 'view', properties: 'view', gender: 'view', tenants: 'view', leases: 'view', maintenance: 'view', finance: 'manage', reports: 'view', team: 'none' },
  },
  administration: {
    label: 'Administration',
    blurb: 'Tenants, leases and maintenance requests. Reads properties, rent and payments.',
    scope: 'all',
    access: { overview: 'view', properties: 'view', gender: 'view', tenants: 'manage', leases: 'manage', maintenance: 'manage', finance: 'view', reports: 'none', team: 'none' },
  },
  facilities_lead: {
    label: 'Facilities supervisor',
    blurb: 'Maintenance across every property. Reads properties, rooms and tenants. No money or leases.',
    scope: 'all',
    access: { ...FACILITIES },
  },
  facility_officer: {
    label: 'Facility officer',
    blurb: 'Only the properties they are in charge of: those rooms, tenants and maintenance. No money or leases.',
    scope: 'assigned',
    access: { ...FACILITIES },
  },
  maintenance_officer: {
    label: 'Maintenance officer',
    blurb: 'Repairs only, at the properties they are in charge of: those rooms and their maintenance requests. No tenant profiles, money or leases.',
    scope: 'assigned',
    access: { ...FACILITIES, tenants: 'none' },
  },
};

/**
 * Authority: who may manage people, separate from the job role (which decides
 * the modules someone can use). Mirrors people_check() in
 * database/migrations/0003_access_and_sections.sql, which enforces it.
 *   CEO           everyone, including other CEOs (always has the Owner role)
 *   Leadership    Administrators, Assistants and Team members; also decides
 *                 what each job role can do (never above their own role)
 *   Administrator Assistants and Team members
 *   Assistant     Team members
 *   Team member   nobody
 * Nobody but a CEO may hand out a job role with more access than their own.
 */
export const AUTHORITIES = {
  ceo: { label: 'CEO', rank: 5, blurb: 'Leads the company in FIE. Manages everyone, and decides what each job role can do.' },
  leadership: { label: 'Leadership', rank: 4, blurb: 'Manages Administrators, Assistants and Team members, and decides what each job role can do (never more than their own).' },
  administrator: { label: 'Administrator', rank: 3, blurb: 'Manages Assistants and Team members.' },
  assistant: { label: 'Assistant', rank: 2, blurb: 'Adds and manages Team members.' },
  member: { label: 'Team member', rank: 1, blurb: 'Uses the parts of FIE their job role allows. Manages nobody.' },
};

/** Authority for someone saved before authority existed (and in the demo). */
export function defaultAuthority(role) {
  return { owner: 'ceo', manager: 'administrator', administration: 'assistant' }[role] || 'member';
}
export const authorityOf = (member) => (AUTHORITIES[member?.authority] ? member.authority : defaultAuthority(member?.role));
export const authorityRank = (member) => AUTHORITIES[authorityOf(member)].rank;

/*
 * Each company may change what its job roles can do (workspace setting
 * rolePermissions = { role: { area: level } }); the Owner role always keeps
 * full access. The server applies the same (role_level_in() in
 * database/migrations/0007_leadership_and_role_permissions.sql).
 */
let roleOverrides = () => null;
/** Where the company's own role permissions come from (set by services/access.js). */
export function useRoleOverrides(source) { roleOverrides = source; }

/** Areas whose access can be changed per role (Team & access follows the level). */
export const EDITABLE_MODULES = MODULES.filter((m) => m.id !== 'team');
/** Overview and reports are read-only areas. Hostel gender is always visible with the rooms: only changing it is granted. */
export const levelChoices = (module) => (module === 'overview' || module === 'reports' ? ['none', 'view'] : module === 'gender' ? ['view', 'manage'] : ['none', 'view', 'manage']);

/** What a job role can do in this company: FIE's defaults, with the company's changes. */
export function roleAccess(role) {
  const base = { ...(ROLES[role]?.access || {}) };
  if (!ROLES[role] || role === 'owner') return base;
  const own = roleOverrides()?.[role] || {};
  for (const m of EDITABLE_MODULES) if (LEVELS[own[m.id]] !== undefined) base[m.id] = own[m.id];
  return base;
}

/** Has this company changed the role from FIE's defaults? */
export function roleCustomised(role) {
  const def = ROLES[role]?.access || {};
  const now = roleAccess(role);
  return EDITABLE_MODULES.some((m) => (def[m.id] || 'none') !== (now[m.id] || 'none'));
}

/** Does job role `a` give no more access than job role `b` anywhere? */
export function roleWithin(a, b) {
  const ra = roleAccess(a);
  const rb = roleAccess(b);
  return MODULES.filter((m) => m.id !== 'team').every((m) => (LEVELS[ra[m.id]] ?? 0) <= (LEVELS[rb[m.id]] ?? 0));
}

/** The authorities and job roles `me` may give someone (null target = a new person). */
export function grantable(me, target = null) {
  const mine = authorityOf(me);
  const rank = AUTHORITIES[mine].rank;
  if (rank < 2) return { authorities: [], roles: [] };
  if (target && mine !== 'ceo' && authorityRank(target) >= rank) return { authorities: [], roles: [] };
  const authorities = Object.entries(AUTHORITIES).filter(([id, a]) => (mine === 'ceo' ? (target ? true : id !== 'ceo') : a.rank < rank)).map(([id]) => id);
  const roles = Object.keys(ROLES).filter((r) => r !== 'owner' && (mine === 'ceo' || roleWithin(r, me.role)));
  return { authorities, roles };
}

export const TEAM_GROUPS = {
  leadership: 'Leadership',
  administration: 'Administration',
  facilities: 'Facilities',
  other: 'Other',
};

const PHOTO = 'assets/images/clients/g29/team/';
const P = (slug) => `prop-g29-${slug}`;

/** G29's published team, plus the demonstration account. */
const MEMBERS = [
  { id: 'mem-ama-owusu', name: 'Ama Owusu', jobTitle: 'Portfolio Manager', group: 'leadership', role: 'manager', demoAccount: true, email: 'ama.owusu@example.com' },
  { id: 'mem-gynette-koranteng', name: 'Gynette Koranteng', jobTitle: 'Chief Executive Officer', group: 'leadership', role: 'owner', photo: 'gynette-koranteng-headshot.jpg' },
  { id: 'mem-samuel-koranteng', name: 'Samuel Koranteng', jobTitle: 'Director', group: 'leadership', role: 'owner' },
  { id: 'mem-michael-ofori', name: 'Michael Ofori', jobTitle: 'Accounts and Administration Officer', group: 'administration', role: 'accounts', photo: 'michael-ofori-headshot.jpg' },
  { id: 'mem-estherphine-arthur', name: 'Estherphine Arthur', jobTitle: 'Administrative Assistant', group: 'administration', role: 'administration', photo: 'estherphine-arthur-headshot.jpg' },
  { id: 'mem-owuraku-forkuo-kyei', name: 'Owuraku Achampong Forkuo-Kyei', jobTitle: 'Operations Officer', group: 'administration', role: 'administration', email: 'owuraku.forkuo-kyei@example.com' },
  { id: 'mem-gladys-dsane', name: 'Gladys Dsane', jobTitle: 'Administrator, FD Concepts', group: 'administration', role: 'administration' },
  { id: 'mem-john-forde', name: 'John Emmanuel Forde', jobTitle: 'Facilities Supervisor', group: 'facilities', role: 'facilities_lead', photo: 'john-emmanuel-forde-headshot.jpg', email: 'john.forde@example.com' },
  { id: 'mem-richmond-odoom', name: 'Richmond Odoom', jobTitle: 'Facilities Coordinator', group: 'facilities', role: 'facilities_lead', photo: 'richmond-odoom-headshot.jpg' },
  {
    id: 'mem-belinda-yiadom', name: 'Belinda Konadu Yiadom', jobTitle: 'Facility Officer', group: 'facilities', role: 'facility_officer', photo: 'belinda-yiadom-headshot.jpg', email: 'belinda.yiadom@example.com',
    propertyIds: [P('acacia-court'), P('palm-court'), P('bay-tree-gardens')],
  },
  {
    id: 'mem-emmanuel-dowuona', name: 'Emmanuel Idi Dowuona', jobTitle: 'Facility Officer', group: 'facilities', role: 'facility_officer', photo: 'emmanuel-idi-dowuona-headshot.jpg', email: 'emmanuel.dowuona@example.com',
    propertyIds: [P('ninth-avenue-square'), P('novo-osu'), P('novo-westlands')],
  },
  {
    id: 'mem-isaac-lamptey', name: 'Isaac Lamptey', jobTitle: 'Facility Officer', group: 'facilities', role: 'facility_officer', photo: 'isaac-lamptey-headshot.jpg',
    propertyIds: [P('allamanda-homes'), P('imperial-grove'), P('wentworth-place'), P('danziger')],
  },
  {
    id: 'mem-patrick-sampson', name: 'Patrick Sampson', jobTitle: 'General Services and Facility Officer', group: 'facilities', role: 'facility_officer', photo: 'patrick-sampson-headshot.jpg',
    propertyIds: [P('imperial-oak'), P('toms-place'), P('capella-place'), P('ayanda')],
  },
  {
    id: 'mem-kobena-coleman', name: 'Kobena Essandoh Coleman', jobTitle: 'Facility Assistant', group: 'facilities', role: 'facility_officer', photo: 'kobena-coleman-headshot.jpg', email: 'kobena.coleman@example.com',
    propertyIds: [P('vida-villa'), P('joels-place'), P('the-rye')],
  },
];

const emailOf = (name) => {
  const parts = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\s+/);
  return `${parts[0]}.${parts[parts.length - 1]}@example.com`;
};

/** Team records for a fresh dataset (or one saved before the team existed). */
export function seedTeam(organisationId, now = new Date()) {
  const created = new Date(now.getTime() - 30 * 86400000).toISOString();
  return MEMBERS.map((m, i) => ({
    id: m.id,
    organisationId,
    name: m.name,
    email: m.email || emailOf(m.name),
    jobTitle: m.jobTitle,
    group: m.group,
    role: m.role,
    scope: ROLES[m.role].scope,
    propertyIds: m.propertyIds ? [...m.propertyIds] : [],
    status: 'active',
    photo: m.photo ? PHOTO + m.photo : null,
    phone: '',
    demoAccount: Boolean(m.demoAccount),
    staffId: `ST-${201 + i}`,
    source: m.demoAccount ? 'demo' : 'g29-website',
    createdAt: created,
    createdBy: 'Ama Owusu',
    lastSignInAt: m.demoAccount ? now.toISOString() : null,
  }));
}
