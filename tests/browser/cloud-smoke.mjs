/**
 * Cloud-mode UI smoke test, no real Supabase needed.
 *
 *   node tests/browser/cloud-smoke.mjs
 *
 * Serves FIE in cloud mode (port 4320) pointed at a fake project, and answers
 * the browser's Supabase requests from a small in-memory mock (Chrome DevTools
 * request interception). It exercises the real app code end to end: the
 * sign-in choice, an approved CEO's first open (setup_workspace), saving by
 * section, reload persistence, feedback, Settings, the conflict banner, the
 * demo company, pilot admin with registration requests, sign-out, password
 * recovery, a registration request from a signed-in person, and the team
 * company → name → PIN sign-in, on desktop and phone widths.
 *
 * The mock is NOT a security test: database isolation is tested against a
 * real project by tests/cloud/isolation.mjs.
 */
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

/** Decode the QR codes in a screenshot with macOS's own reader (Core Image). */
function readQr(png) {
  const script = `${tmpdir()}/fie-read-qr.swift`;
  writeFileSync(script, `import Foundation\nimport CoreImage\nlet img = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))!\nlet d = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!\nfor f in d.features(in: img) { if let q = f as? CIQRCodeFeature, let s = q.messageString { print(s) } }\n`);
  try { return execFileSync('swift', [script, png], { encoding: 'utf8' }).trim().split('\n').filter(Boolean); } catch { return []; }
}

const PORT = 4320;
const CDP = 9341;
const SUPA = 'https://mockfie.supabase.co';
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || `${tmpdir()}/fie-cloud-shots`;
mkdirSync(SHOTS, { recursive: true });
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/* ------------------------------------------------------------------ mock */
// Ama is the CEO of an approved company (Kwahu Lettings) whose workspace has
// not been opened yet; Yaw is a team member there who signs in with a PIN.
const AMA = '00000000-0000-4000-8000-000000000001';
const YAW = '00000000-0000-4000-8000-000000000003';
const KOJO = '00000000-0000-4000-8000-000000000004';
const DEV = '00000000-0000-4000-8000-000000000009';
const KWAHU = '10000000-0000-4000-8000-000000000001';
const SECTIONS = ['settings', 'structure', 'tenancy', 'finance', 'maintenance', 'team', 'activity'];
const SECTION_KEYS = {
  structure: ['properties', 'buildings', 'floors', 'variants', 'units'],
  tenancy: ['tenants', 'leases'],
  finance: ['charges', 'adjustments', 'payments', 'allocations', 'deposits', 'depositTransactions', 'expenses', 'followUps', 'finance'],
  maintenance: ['maintenance'], team: ['team'],
  activity: ['auditLog', 'activities', 'notifications', 'documents', 'sequences', 'feedback'],
};
const sectionOf = (key) => Object.entries(SECTION_KEYS).find(([, keys]) => keys.includes(key))?.[0] || 'settings';
const emptySections = () => Object.fromEntries(SECTIONS.map((s) => [s, { data: {}, version: 0 }]));
const newWorkspace = () => ({ sections: emptySections(), version: 0, updatedAt: new Date().toISOString() });
const state = {
  users: [
    { id: AMA, email: 'ama@example.com', password: 'Correct-horse-1' },
    { id: YAW, email: 'pin.0a1b2c3d4e5f60718293a4b5@members.fie.invalid', password: null },
    { id: KOJO, email: 'kojo@example.com', password: 'Kojo-password-1' },
  ],
  access: new Set(),
  admins: new Set(),
  audit: [],
  companies: [{ id: KWAHU, name: 'Kwahu Lettings', city: 'Accra', currency: 'GHS', is_demo: false, status: 'active', created_by: AMA }],
  members: [
    { company_id: KWAHU, user_id: AMA, email: 'ama@example.com', display_name: 'Ama Mensah', role: 'owner', authority: 'ceo', sign_in: 'email', status: 'active' },
    { company_id: KWAHU, user_id: KOJO, email: 'kojo@example.com', display_name: 'Kojo Asante', role: 'manager', authority: 'administrator', sign_in: 'email', status: 'active' },
    { company_id: KWAHU, user_id: YAW, email: null, display_name: 'Yaw Boateng', role: 'facility_officer', authority: 'member', sign_in: 'pin', pin_set: false, member_ref: '20000000-0000-4000-8000-000000000003', status: 'active' },
  ],
  codes: { [YAW]: 'ABCD-EFGH' }, // one-time setup codes, per person
  workspaces: { [KWAHU]: newWorkspace() },
  requests: [{ id: '30000000-0000-4000-8000-000000000001', company_name: 'Adenta Rentals', city: 'Accra', ceo_name: 'Esi Owusu', email: 'esi@example.com', phone: '', estimate: '6–20', message: '', status: 'pending', created_at: new Date().toISOString() }],
  feedback: [], events: [], saves: 0, setups: 0,
};
const uuid = () => crypto.randomUUID();
const userOf = (auth) => state.users.find((u) => auth === `Bearer tok-${u.id}`);
const memberOf = (user, companyId) => {
  const c = state.companies.find((x) => x.id === companyId);
  const m = state.members.find((x) => x.company_id === companyId && x.user_id === user?.id);
  return c?.status === 'active' && m?.status === 'active' ? m : null;
};
// Platform owner: on the admin list AND in no real company (migration 0011).
const isAdmin = (user) => Boolean(user) && state.admins.has(user.id) && !state.members.some((m) => m.user_id === user.id && !state.companies.find((c) => c.id === m.company_id)?.is_demo);
const roleIn = (user, companyId) => memberOf(user, companyId)?.role || null;
/** The whole workspace as one document (what a CEO sees). */
const docOf = (companyId) => Object.assign({}, ...SECTIONS.map((s) => state.workspaces[companyId].sections[s].data));
const readableFor = (role) => SECTIONS.filter((s) => s !== 'finance' || !['facilities_lead', 'facility_officer', 'maintenance_officer'].includes(role));
const fail = (status, message) => ({ status, body: { message, code: 'P0001' } });
const session = (user) => ({ access_token: `tok-${user.id}`, refresh_token: `ref-${user.id}`, expires_in: 3600, user: { id: user.id, email: '' } });
function writeDoc(companyId, data) {
  const w = state.workspaces[companyId];
  const split = Object.fromEntries(SECTIONS.map((s) => [s, {}]));
  for (const [k, v] of Object.entries(data)) if (k !== 'pendingInvites') split[sectionOf(k)][k] = v;
  for (const s of SECTIONS) { w.sections[s].data = split[s]; w.sections[s].version += 1; }
  w.version += 1; w.updatedAt = new Date().toISOString();
}
const versionsOf = (companyId) => Object.fromEntries(SECTIONS.map((s) => [s, state.workspaces[companyId].sections[s].version]));

/** /api/access, as api/access.js answers it. */
function accessApi(body, me) {
  const pinMember = (companyId, ref) => state.members.find((m) => m.company_id === companyId && m.member_ref === ref && m.sign_in === 'pin' && m.status === 'active');
  if (body.action === 'register') {
    state.requests.push({ id: uuid(), company_name: body.companyName, city: body.city || '', ceo_name: body.ceoName, email: body.email, phone: body.phone || '', status: 'pending', created_at: new Date().toISOString() });
    return { status: 200, body: { ok: true } };
  }
  if (body.action === 'lookup') {
    const key = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const c = state.companies.find((x) => !x.is_demo && x.status === 'active' && key(x.name) === key(body.company));
    if (!c) return { status: 404, body: { error: 'company_not_found' } };
    const members = state.members.filter((m) => m.company_id === c.id && m.sign_in === 'pin' && m.status === 'active')
      .map((m) => { const [first, last = ''] = m.display_name.split(' '); return { ref: m.member_ref, label: `${first}${last ? ` ${last[0]}.` : ''}`, needsSetup: !m.pin_set }; });
    return { status: 200, body: { companyId: c.id, name: c.name, members } };
  }
  if (body.action === 'setup') {
    const m = pinMember(body.companyId, body.ref);
    if (!m || !state.codes[m.user_id] || String(body.code).toUpperCase() !== state.codes[m.user_id]) return { status: 401, body: { error: 'invalid_code', field: 'code' } };
    if (body.pin === '123456') return { status: 400, body: { error: 'weak_pin', message: 'That PIN is too easy to guess. Choose six digits without an obvious pattern.', field: 'pin' } };
    const user = state.users.find((u) => u.id === m.user_id);
    user.password = body.pin; m.pin_set = true; delete state.codes[m.user_id];
    return { status: 200, body: { session: session(user), name: m.display_name } };
  }
  if (body.action === 'join-info') {
    const m = pinMember(body.companyId, body.ref);
    const c = m && state.companies.find((x) => x.id === m.company_id);
    if (!m || !c) return { status: 404, body: { error: 'link_not_found' } };
    const [first, last = ''] = m.display_name.split(' ');
    return { status: 200, body: { companyId: c.id, ref: m.member_ref, name: c.name, label: `${first}${last ? ` ${last[0]}.` : ''}`, needsSetup: !m.pin_set } };
  }
  if (body.action === 'signin') {
    const m = pinMember(body.companyId, body.ref);
    const user = m && state.users.find((u) => u.id === m.user_id);
    if (!user || user.password !== body.pin) return { status: 401, body: { error: 'signin_failed', attemptsLeft: 4 } };
    return { status: 200, body: { session: session(user), name: m.display_name } };
  }
  if (!me) return { status: 401, body: { error: 'not_signed_in' } };
  const rank = { ceo: 4, administrator: 3, assistant: 2, member: 1 };
  const newCode = () => Array.from({ length: 8 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('').replace(/^(.{4})/, '$1-');
  if (body.action === 'add-member') {
    const mine = memberOf(me, body.companyId);
    if (!mine || rank[mine.authority] < 2) return { status: 403, body: { error: 'no_access' } };
    const id = uuid(); const ref = uuid(); const code = newCode();
    state.users.push({ id, email: `pin.${id.slice(0, 8)}@members.fie.invalid`, password: null });
    state.members.push({ company_id: body.companyId, user_id: id, email: null, display_name: body.name, role: body.role, authority: body.authority, sign_in: 'pin', pin_set: false, member_ref: ref, status: 'active' });
    state.codes[id] = code;
    return { status: 200, body: { code, expiresAt: new Date(Date.now() + 72 * 3600e3).toISOString(), memberRef: ref, userId: id } };
  }
  if (body.action === 'new-code') {
    const target = state.members.find((m) => m.company_id === body.companyId && m.user_id === body.userId && m.sign_in === 'pin');
    if (!target) return { status: 404, body: { error: 'not_found' } };
    const code = newCode();
    state.codes[target.user_id] = code; target.pin_set = false;
    state.users.find((u) => u.id === target.user_id).password = null; // old PIN stops working
    state.signedOut = [...(state.signedOut || []), target.user_id];
    return { status: 200, body: { code, expiresAt: new Date(Date.now() + 72 * 3600e3).toISOString(), memberRef: target.member_ref } };
  }
  if (body.action === 'remove-member') {
    const mine = memberOf(me, body.companyId);
    const i = state.members.findIndex((m) => m.company_id === body.companyId && m.user_id === body.userId);
    if (i < 0) return { status: 404, body: { error: 'not_found' } };
    if (!mine || rank[mine.authority] < 3 || (mine.authority !== 'ceo' && rank[state.members[i].authority] >= rank[mine.authority])) return { status: 403, body: { error: 'authority_too_high' } };
    const [gone] = state.members.splice(i, 1);
    state.removed = [...(state.removed || []), gone.user_id];
    return { status: 200, body: { removed: true, name: gone.display_name } };
  }
  if (body.action === 'reset-link') {
    const mine = memberOf(me, body.companyId);
    const target = state.members.find((m) => m.company_id === body.companyId && m.user_id === body.userId);
    if (!target) return { status: 404, body: { error: 'not_found' } };
    if (target.sign_in !== 'email') return { status: 400, body: { error: 'not_an_email_member' } };
    if (!isAdmin(me) && (!mine || (mine.authority !== 'ceo' && rank[target.authority] >= rank[mine.authority]))) return { status: 403, body: { error: 'authority_too_high' } };
    const link = `${SUPA}/auth/v1/verify?token=one-time-${uuid()}&type=recovery`;
    state.resetLinks = [...(state.resetLinks || []), { by: me.id, for: target.user_id }];
    return { status: 200, body: { link, email: target.email } };
  }
  if (body.action === 'add-developer') {
    if (!isAdmin(me)) return { status: 403, body: { error: 'no_access' } };
    const email = String(body.email || '').trim().toLowerCase();
    let user = state.users.find((x) => x.email === email);
    if (user && state.members.some((m) => m.user_id === user.id && !state.companies.find((c) => c.id === m.company_id)?.is_demo)) return { status: 409, body: { error: 'in_a_company' } };
    const existingAccount = Boolean(user);
    if (!user) { user = { id: uuid(), email, password: null }; state.users.push(user); }
    state.admins.add(user.id);
    state.audit.push({ at: new Date().toISOString(), action: 'developer.added', target: email, companyId: null, actor: me.id });
    return { status: 200, body: { email, existingAccount, link: existingAccount ? null : `${SUPA}/auth/v1/verify?token=invite-${uuid()}&type=invite` } };
  }
  return { status: 400, body: { error: 'invalid_request' } };
}

function mock(method, url, headers, raw) {
  const u = new URL(url);
  const body = raw ? JSON.parse(raw) : {};
  const me = userOf(headers.Authorization || headers.authorization);
  const path = u.pathname;
  if (path === '/api/access') return accessApi(body, me);
  if (path === '/api/portal') {
    if (state.portal === undefined) return { status: 502, body: { error: 'server_error' } }; // migration 0018 not run yet
    if (body.action === 'invite') { state.portal = 'invited'; state.portalFor = body.tenantId; state.portalInvites = (state.portalInvites || 0) + 1; return { status: 200, body: { ref: '50000000-0000-4000-8000-000000000001', code: 'WXYZ-2345', expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString() } }; }
    if (body.action === 'off') { state.portal = 'off'; return { status: 200, body: { ok: true } }; }
    return { status: 200, body: { state: state.portal, lastSeen: null } };
  }
  if (path === '/auth/v1/token') {
    const grant = u.searchParams.get('grant_type');
    const user = grant === 'password'
      ? state.users.find((x) => x.email === String(body.email).toLowerCase() && x.password && x.password === body.password)
      : state.users.find((x) => body.refresh_token === `ref-${x.id}`);
    if (!user) return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid login credentials' } };
    return { status: 200, body: { access_token: `tok-${user.id}`, refresh_token: `ref-${user.id}`, expires_in: 3600, user: { id: user.id, email: user.email } } };
  }
  if (path === '/auth/v1/user' && method === 'PUT') {
    if (!me) return { status: 401, body: { msg: 'invalid JWT' } };
    me.password = body.password; state.passwordChanges = (state.passwordChanges || 0) + 1;
    return { status: 200, body: { id: me.id, email: me.email } };
  }
  if (path === '/auth/v1/recover') { state.recoverRequests = [...(state.recoverRequests || []), body.email]; return { status: 200, body: {} }; }
  if (path === '/auth/v1/user') return me ? { status: 200, body: { id: me.id, email: me.email } } : { status: 401, body: { msg: 'invalid JWT' } };
  if (path === '/auth/v1/logout') return { status: 204, body: null };
  if (!me) return { status: 401, body: { message: 'JWT expired' } };

  if (path.startsWith('/rest/v1/rpc/')) {
    const fn = path.slice('/rest/v1/rpc/'.length);
    const isCeo = state.members.some((m) => m.user_id === me.id && m.authority === 'ceo' && m.status === 'active');
    if (fn === 'my_context') {
      return { status: 200, body: {
        userId: me.id, email: me.email, isAdmin: isAdmin(me),
        canCreateCompany: state.access.has(me.email) || isAdmin(me) || isCeo,
        canCreateOwnCompany: isAdmin(me),
        companies: state.members.filter((m) => m.user_id === me.id).map((m) => { const c = state.companies.find((x) => x.id === m.company_id); return { id: c.id, name: c.name, city: c.city, currency: c.currency, isDemo: c.is_demo, status: c.status, role: m.role, authority: m.authority, memberStatus: m.status }; }),
      } };
    }
    if (fn === 'create_company') {
      if (!body.p_is_demo && !isAdmin(me)) return fail(400, 'registration_required');
      if (body.p_is_demo && !isAdmin(me) && state.members.some((m) => m.user_id === me.id && !state.companies.find((c) => c.id === m.company_id)?.is_demo)) return fail(400, 'demo_closed');
      if (!(state.access.has(me.email) || isAdmin(me) || isCeo)) return fail(400, 'not_on_pilot');
      const id = uuid();
      state.companies.push({ id, name: body.p_name, city: body.p_city, currency: body.p_currency, is_demo: body.p_is_demo, status: 'active', created_by: me.id });
      state.members.push({ company_id: id, user_id: me.id, email: me.email, display_name: body.p_display_name, role: 'owner', authority: 'ceo', sign_in: 'email', status: 'active' });
      state.workspaces[id] = newWorkspace();
      return { status: 200, body: { id, version: 0 } };
    }
    if (fn === 'load_workspace') {
      const m = memberOf(me, body.p_company);
      if (!m) return fail(400, 'no_access');
      const c = state.companies.find((x) => x.id === body.p_company); const w = state.workspaces[c.id];
      const readable = readableFor(m.role);
      return { status: 200, body: { company: { id: c.id, name: c.name, city: c.city, currency: c.currency, isDemo: c.is_demo }, role: m.role, authority: m.authority,
        version: w.version, updatedAt: w.updatedAt, readable, view: `view-${m.role}`, sections: versionsOf(c.id),
        data: Object.assign({}, ...readable.map((s) => w.sections[s].data)),
        members: state.members.filter((x) => x.company_id === c.id).map((x) => ({ userId: x.user_id, email: x.email, name: x.display_name, role: x.role, authority: x.authority, signIn: x.sign_in, status: x.status })), invites: [] } };
    }
    if (fn === 'setup_workspace') {
      const m = memberOf(me, body.p_company);
      if (!m) return fail(400, 'no_access');
      if (m.authority !== 'ceo') return fail(400, 'setup_by_ceo');
      if (state.workspaces[body.p_company].version > 0) return fail(400, 'workspace_conflict');
      if (body.p_data?.organisations?.[0]?.id !== body.p_company) return fail(400, 'invalid_workspace');
      writeDoc(body.p_company, body.p_data); state.setups += 1;
      return { status: 200, body: { version: state.workspaces[body.p_company].version, sections: versionsOf(body.p_company) } };
    }
    if (fn === 'save_sections') {
      const m = memberOf(me, body.p_company);
      if (!m) return fail(400, 'no_access');
      const w = state.workspaces[body.p_company];
      // Migration 0019: every save says what the person could see when they loaded.
      if (body.p_versions?._view !== `view-${m.role}`) return fail(400, 'app_updated');
      for (const [s, data] of Object.entries(body.p_sections || {})) {
        if (!SECTIONS.includes(s)) return fail(400, 'invalid_section');
        if (Object.keys(data).some((k) => sectionOf(k) !== s)) return fail(400, 'invalid_workspace');
        if (s === 'finance' && !readableFor(m.role).includes('finance')) return fail(400, 'section_not_allowed');
        if (s === 'settings' && data.organisations?.[0]?.id !== body.p_company) return fail(400, 'invalid_workspace');
        if (w.sections[s].version !== body.p_versions?.[s]) return { status: 400, body: { message: 'workspace_conflict', code: 'P0001', hint: s } };
      }
      const out = {};
      for (const [s, data] of Object.entries(body.p_sections)) { w.sections[s].data = data; w.sections[s].version += 1; out[s] = w.sections[s].version; }
      w.version += 1; w.updatedAt = new Date().toISOString(); state.saves += 1;
      return { status: 200, body: { version: w.version, sections: out } };
    }
    // Tenant messages (0022): off until a test sets state.messages.
    if (state.messages && ['message_threads', 'message_thread', 'send_message', 'send_notice'].includes(fn)) {
      const M = state.messages; const mine = (t, k) => M.list.filter((m) => m.tenantId === t && m.topic === k);
      if (fn === 'send_message') { M.list.push({ id: M.list.length + 1, tenantId: body.p_tenant, topic: body.p_topic, fromTenant: false, author: 'Me', text: body.p_body, at: new Date().toISOString() }); return { status: 200, body: { id: M.list.length } }; }
      if (fn === 'send_notice') { M.notice = body; return { status: 200, body: { sent: 2, without: 1 } }; }
      if (fn === 'message_thread') { mine(body.p_tenant, body.p_topic).forEach((m) => { m.read = true; }); return { status: 200, body: { tenantId: body.p_tenant, tenantName: M.name, topic: body.p_topic, portal: true, canReply: true, seenByTenant: 0, messages: mine(body.p_tenant, body.p_topic) } }; }
      return { status: 200, body: { topics: { rent: 2, repair: 2, lease: 2, general: 2 }, tenants: [{ id: M.id, name: M.name, properties: [] }], threads: ['rent', 'repair', 'lease', 'general'].flatMap((k) => { const l = mine(M.id, k); const z = l.at(-1); return z ? [{ tenantId: M.id, tenantName: M.name, topic: k, lastId: z.id, at: z.at, text: z.text, fromTenant: z.fromTenant, author: z.author, unread: l.filter((m) => m.fromTenant && !m.read).length }] : []; }) } };
    }
    // The app icon (0025): off until a test sets state.icon.
    if (state.icon && fn === 'company_icon_version') return { status: 200, body: JSON.stringify(state.icon.version) };
    if (state.icon && fn === 'set_company_icon') { state.icon = { version: body.p_version, icon: body.p_icon, mask: body.p_mask, sets: (state.icon.sets || 0) + 1, logo: docOf(body.p_company).organisations[0].logo }; return { status: 200, body: { ok: true } }; }
    // Payment notices and photos (0023): off until a test sets state.notices.
    if (state.notices && fn === 'payment_notices_list') return { status: 200, body: { level: 2, notices: state.notices } };
    if (state.notices && fn === 'review_payment_notice') {
      const n = state.notices.find((x) => x.id === body.p_id); n.calls = [...(n.calls || []), body.p_action];
      if (body.p_action === 'claim') { Object.assign(n, body.p, { status: 'confirming', missing: [] }); }
      if (body.p_action === 'release') n.status = 'waiting';
      if (body.p_action === 'ask') Object.assign(n, { status: 'asked', officeNote: body.p.text });
      if (body.p_action === 'received') {
        const paid = (docOf(body.p_company).payments || []).find((x) => x.id === body.p.paymentId);
        if (!paid) return fail(400, 'payment_not_saved');
        Object.assign(n, { status: 'received', paymentId: paid.id, receiptNumber: paid.receiptNumber });
      }
      n.updatedAt = new Date().toISOString();
      return { status: 200, body: { ok: true } };
    }
    if (fn === 'seen_updates_mine') {
      if (!roleIn(me, body.p_company)) return fail(400, 'no_access');
      const mine = `${me.id}.${body.p_company}`;
      state.seen ??= {};
      state.seen[mine] = [...new Set([...(state.seen[mine] || []), ...body.p_add])];
      return { status: 200, body: state.seen[mine] };
    }
    if (state.notices && fn === 'tenant_faces') { if (body.p_ids) state.faceCalls = (state.faceCalls || 0) + 1; return { status: 200, body: state.photos.filter((f) => f.kind === 'profile' && (!body.p_ids || body.p_ids.includes(f.entity))).map((f) => ({ tenant: f.entity, id: f.id, ...(body.p_ids ? { data: f.data } : {}) })) }; }
    if (state.notices && fn === 'tenant_photo_list') return { status: 200, body: state.photos.filter((f) => f.kind === body.p_kind && (f.entity === body.p_entity)) };
    if (state.notices && fn === 'set_tenant_photo') {
      state.photos = state.photos.filter((f) => f.kind !== 'profile');
      if (body.p_data) state.photos.push({ id: uuid(), kind: 'profile', entity: body.p_tenant, at: new Date().toISOString(), data: body.p_data });
      return { status: 200, body: { ok: true } };
    }
    if (fn === 'save_workspace') return fail(400, 'app_updated');
    if (fn === 'reset_demo_workspace') {
      if (!roleIn(me, body.p_company)) return fail(400, 'no_access');
      if (!state.companies.find((x) => x.id === body.p_company).is_demo) return fail(400, 'not_a_demo_company');
      writeDoc(body.p_company, body.p_data);
      return { status: 200, body: { version: state.workspaces[body.p_company].version, sections: versionsOf(body.p_company) } };
    }
    if (fn.startsWith('admin_')) {
      if (!isAdmin(me)) return fail(400, 'no_access');
      if (fn === 'admin_overview') return { status: 200, body: {
        pendingRequests: state.requests.filter((r) => r.status === 'pending').length,
        companies: state.companies.map((c) => { const d = docOf(c.id); const n = (k) => (d[k] || []).length;
          return { id: c.id, name: c.name, city: c.city, isDemo: c.is_demo, status: c.status, createdAt: new Date().toISOString(), members: state.members.filter((m) => m.company_id === c.id).map((m) => ({ userId: m.user_id, email: m.email, name: m.display_name, role: m.role, authority: m.authority, signIn: m.sign_in || 'email', status: m.status })), invites: 0,
            counts: { properties: n('properties'), units: n('units'), tenants: n('tenants'), leases: n('leases'), payments: n('payments'), expenses: n('expenses') }, version: state.workspaces[c.id].version, updatedAt: state.workspaces[c.id].updatedAt, sizeKb: 1, lastSignIn: null, signIns7d: 1, errors7d: 0, feedback: state.feedback.filter((f) => f.company_id === c.id).length, backups: 0 }; }),
        access: [...state.access].map((email) => ({ email, note: '', status: 'active', added_at: new Date().toISOString() })),
      } };
      if (fn === 'admin_list_requests') return { status: 200, body: state.requests.map((r) => ({ id: r.id, companyName: r.company_name, company_name: r.company_name, city: r.city, ceoName: r.ceo_name, ceo_name: r.ceo_name, email: r.email, phone: r.phone, estimate: r.estimate, message: r.message, status: r.status, createdAt: r.created_at, created_at: r.created_at })) };
      if (fn === 'admin_list_backups') return { status: 200, body: [] };
      if (fn === 'admin_make_ceo') {
        if (String(body.p_reason || '').trim().length < 10) return fail(400, 'reason_required');
        const m = memberOf({ id: body.p_user }, body.p_company);
        if (!m) return fail(400, 'not_found');
        if (m.authority === 'ceo') return fail(400, 'already_ceo');
        Object.assign(m, { authority: 'ceo', role: 'owner' });
        state.audit.push({ at: new Date().toISOString(), action: 'member.made_ceo_by_support', target: m.display_name, detail: { reason: body.p_reason }, companyId: body.p_company, actor: me.id });
        state.madeCeo = { user: body.p_user, reason: body.p_reason };
        return { status: 200, body: null };
      }
      const audit = (companyId, action, target, detail = {}) => state.audit.push({ at: new Date().toISOString(), action, target, detail, companyId, actor: me.id });
      const companyName = (id) => state.companies.find((c) => c.id === id)?.name || null;
      if (fn === 'admin_activity') return { status: 200, body: state.audit.filter((a) => (!body.p_company || a.companyId === body.p_company) && (!body.p_action || a.action.startsWith(body.p_action)))
        .slice().reverse().map((a, i) => ({ id: i + 1, ...a, companyName: companyName(a.companyId), actor: state.admins.has(a.actor) ? 'FIE developer' : 'Someone', actorEmail: state.users.find((x) => x.id === a.actor)?.email })) };
      if (fn === 'admin_people') return { status: 200, body: state.members.map((m) => { const c = state.companies.find((x) => x.id === m.company_id);
        return { userId: m.user_id, companyId: c.id, companyName: c.name, companyStatus: c.status, isDemo: c.is_demo, name: m.display_name, email: m.email, role: m.role, authority: m.authority, signIn: m.sign_in || 'email', status: m.status, joinedAt: null, locked: false, lastSignIn: null }; }) };
      if (fn === 'admin_company_detail') return { status: 200, body: { invites: [] } };
      if (fn === 'admin_rename_company') {
        const name = String(body.p_name || '').trim();
        if (name.length < 2 || name.length > 120) return fail(400, 'invalid_name');
        const c = state.companies.find((x) => x.id === body.p_company);
        if (!c) return fail(400, 'not_found');
        const key = (v) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (state.companies.some((x) => x.id !== c.id && !x.is_demo && key(x.name) === key(name))) return fail(400, 'company_name_taken');
        audit(c.id, 'company.renamed', name, { from: c.name, to: name });
        c.name = name;
        return { status: 200, body: null };
      }
      if (fn === 'admin_export_company') {
        if (String(body.p_reason || '').trim().length < 10) return fail(400, 'reason_required');
        const c = state.companies.find((x) => x.id === body.p_company);
        audit(c.id, 'company.exported_by_support', c.name, { reason: body.p_reason });
        state.exported = { company: c.id, reason: body.p_reason };
        return { status: 200, body: { format: 'fie-company-export', formatVersion: 1, exportedAt: new Date().toISOString(), company: { id: c.id, name: c.name }, version: state.workspaces[c.id].version, data: docOf(c.id) } };
      }
      if (fn === 'admin_developers') return { status: 200, body: [...state.admins].map((id) => ({ userId: id, email: state.users.find((x) => x.id === id)?.email, addedAt: new Date().toISOString(), lastSignInAt: null, isMe: id === me.id, active: isAdmin(state.users.find((x) => x.id === id)) })) };
      if (fn === 'admin_remove_developer') {
        if (body.p_user === me.id) return fail(400, 'cannot_remove_self');
        if (!state.admins.has(body.p_user)) return fail(400, 'not_found');
        state.admins.delete(body.p_user);
        audit(null, 'developer.removed', state.users.find((x) => x.id === body.p_user)?.email);
        return { status: 200, body: null };
      }
      return { status: 200, body: null };
    }
    return fail(400, `unknown_function_${fn}`);
  }
  if (path === '/rest/v1/workspaces' && method === 'GET') { // RLS: active members only; version column only
    const id = (u.searchParams.get('company_id') || '').replace(/^eq\./, '');
    return { status: 200, body: Object.entries(state.workspaces).filter(([cid]) => (!id || cid === id) && roleIn(me, cid)).map(([cid, w]) => ({ company_id: cid, version: w.version })) };
  }
  if (path === '/rest/v1/feedback' && method === 'POST') {
    if (!roleIn(me, body.company_id)) return { status: 403, body: { message: 'new row violates row-level security policy' } };
    state.feedback.push({ ...body, id: uuid(), user_id: me.id, status: 'new', created_at: new Date().toISOString() });
    return { status: 201, body: null };
  }
  if (path === '/rest/v1/feedback' && method === 'GET') {
    return { status: 200, body: state.feedback.filter((f) => isAdmin(me) || f.user_id === me.id).map((f) => ({ ...f, companies: { name: state.companies.find((c) => c.id === f.company_id)?.name } })) };
  }
  if (path === '/rest/v1/app_events' && method === 'POST') { state.events.push({ ...body, at: new Date().toISOString() }); return { status: 201, body: null }; }
  if (path === '/rest/v1/app_events' && method === 'GET') return { status: 200, body: isAdmin(me) ? state.events : [] };
  return { status: 404, body: { message: `mock: no route ${method} ${path}` } };
}

/* ------------------------------------------------------------------ harness */
const server = spawn(process.execPath, ['scripts/serve.mjs'], {
  env: { ...process.env, PORT: String(PORT), FIE_DATA_SOURCE: 'cloud', FIE_ENVIRONMENT: 'pilot', SUPABASE_URL: SUPA, SUPABASE_ANON_KEY: 'sb_publishable_mocktestkey', SUPABASE_SERVICE_ROLE_KEY: '' },
  stdio: 'ignore',
});
const browser = spawn(chrome, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${tmpdir()}/fie-test-cloud-${Date.now()}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1800));
let targets = null;
for (let i = 0; i < 60 && !targets?.length; i += 1) { // Chrome can start slowly on a busy computer
  targets = await fetch(`http://127.0.0.1:${CDP}/json`).then((r) => r.json()).catch(() => null);
  if (!targets?.length) await new Promise((r) => { setTimeout(r, 250); });
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
let nextId = 0; const pending = new Map(); let errors = [];
const send = (method, params = {}) => new Promise((res) => { const i = ++nextId; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const CORS = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: '*' }, { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PATCH,PUT,DELETE,OPTIONS' }];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result || d.error); pending.delete(d.id); }
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
  if (d.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 300));
  if (d.method === 'Fetch.requestPaused') {
    const { requestId, request } = d.params;
    if (request.method === 'OPTIONS') { send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: CORS }); return; }
    let out;
    if (request.url.startsWith(`${BASE}api/invite`)) out = { status: 200, body: { status: 'invited', emailed: true } };
    else out = mock(request.method, request.url, request.headers, request.postData);
    send('Fetch.fulfillRequest', { requestId, responseCode: out.status, responseHeaders: [...CORS, { name: 'Content-Type', value: 'application/json' }], body: b64(out.body == null ? '' : JSON.stringify(out.body)) });
  }
};
await new Promise((r) => { ws.onopen = r; });
await send('Runtime.enable'); await send('Page.enable');
await send('Fetch.enable', { patterns: [{ urlPattern: `${SUPA}/*` }, { urlPattern: `${BASE}api/*` }] });
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (expr, label, timeout = 12000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await ev(`!!(${expr})`)) return true; await sleep(150); }
  throw new Error(`timed out waiting for: ${label}`);
};
const viewport = (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(r.data, 'base64')); };
const overflow = () => ev(`document.documentElement.scrollWidth > innerWidth + 1`);
const type = (sel, value) => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event('input',{bubbles:true})); return true})()`);
const click = (sel) => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.click(); return true})()`);
const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.innerText || ''`);

const menuItem = async (action) => {
  for (let i = 0; i < 6; i++) {
    if (await ev(`!!document.querySelector('[data-profile-action=${action}]')`)) return click(`[data-profile-action=${action}]`);
    if (!(await ev(`!!document.querySelector('.popover')`))) await click('[data-action=profile]');
    await sleep(500);
  }
  throw new Error(`menu item ${action} not found; menu: ${await ev(`document.querySelector('.popover')?.innerText?.slice(0,200) || 'closed'`)}`);
};
const reloadApp = async (url) => {
  await ev(`window.__stale = true`);
  await send(url ? 'Page.navigate' : 'Page.reload', url ? { url } : {});
  await until(`!window.__stale && window.__fieBooted && document.querySelector('#view h1')`, 'app booted after reload', 20000);
  await sleep(400);
};
// A new visitor (nobody has signed in on this device) first sees the home page.
const throughHome = async () => {
  await until(`!window.__stale && (document.querySelector('.home:not(.is-leaving) .home-nav [data-choose=signin]') || document.querySelector('.signin form'))`, 'website or sign-in', 15000);
  await click('.home:not(.is-leaving) .home-nav [data-choose=signin]');
};
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`); };
const step = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, e.message); await shot(`fail-${results.length}`).catch(() => {}); console.log('   on screen:', (await ev(`document.body.innerText.slice(0, 300)`).catch(() => ''))?.replace(/\n+/g, ' | ')); } };

/* ------------------------------------------------------------------ scenario */
await viewport(1440, 960);
await send('Page.navigate', { url: BASE });

await step('the FIE website at the main address', async () => {
  await until(`document.querySelector('.home.is-in')`, 'website');
  check('the main address opens on the FIE website, not the splash (a plain cover underneath), sign-in or the app', await ev(`(() => { const sp = document.getElementById('splash'); return !sp || getComputedStyle(sp.querySelector('.splash__inner')).display === 'none'; })() && !document.querySelector('#view h1') && !document.querySelector('.signin')`));
  check('signed out, it offers Log in and Request a demo', /Log in/.test(await text('.home-nav')) && /Request a demo/.test(await text('.home-nav')));
  const sections = await ev(`['#home-benefits', '#home-how', '#home-setup', '#home-features', '#home-pricing', '#home-faq'].every((s) => document.querySelector(s))`);
  check('it has benefits, how it works, setup, features, pricing and FAQ sections', sections);
  check('setup offers do it yourself and guided (free) and done for you (paid)', await (async () => { const t = await text('#home-setup'); return await ev(`document.querySelectorAll('.home-setup__card').length === 3`) && /Do it yourself/.test(t) && /Guided setup/.test(t) && /Done for you/.test(t) && /Paid service/.test(t); })());
  check('how it works has four numbered steps', await ev(`document.querySelectorAll('.home-step').length === 4`));
  const imgs = await ev(`Promise.all([...document.querySelectorAll('.home img')].map((i) => fetch(i.src).then((r) => r.ok && /image/.test(r.headers.get('content-type')), () => false)))`);
  check('its pictures load (desktop, tablet, phone and the tenant portal), of the fictional demo company only', imgs.length === 9 && await ev(`document.querySelectorAll('.home-devices [data-shot]').length === 3`) && imgs.every(Boolean) && !/G29/.test(await text('.home')), JSON.stringify(imgs));
  check('the tenant portal is shown as included, with what tenants can do', await (async () => { const t = await text('#home-portal'); return /Included with FIE/.test(t) && !/Coming soon|mockup/i.test(t) && /Report a repair/.test(t) && /Message the office/.test(t); })());
  check('the plan shows the yearly and 3-year prices, and no monthly plans', await (async () => { const t = await text('#home-pricing'); return /for 1 year/.test(t) && /for 3 years/.test(t) && /Save GH₵ 3,000/.test(t) && await ev(`document.querySelectorAll('.home-plan__option').length === 2`) && !/a month/i.test(t) && await ev(`document.querySelectorAll('.home-plan').length === 1`); })());
  check('the FAQ says plainly that FIE does not collect rent online', /does not take payments/.test(await ev(`document.querySelector('#home-faq').textContent`)));
  check('the website tells about bills, every device and the logo as the app icon', await (async () => { const t = await ev(`document.querySelector('.home').textContent`); return /Bills for anything/.test(t) && /On every device/.test(t) && /An app with your logo/.test(t); })());
  for (const id of await ev(`[...document.querySelectorAll('.home-nav__links [data-scroll]')].map((b) => b.dataset.scroll)`)) check(`the menu’s “${id}” goes to its section`, await ev(`(async()=>{const h=document.querySelector('.home');h.scrollTo({top:0,behavior:'instant'});document.querySelector('.home-nav__links [data-scroll="${id}"]').click();for(let i=0;i<40;i++){await new Promise(r=>setTimeout(r,100));const s=document.querySelector('#home-${id}');if(s&&Math.abs(s.getBoundingClientRect().top)<140)return true}return false})()`));
  await click('.home-faq__item summary');
  check('FAQ answers open', await ev(`document.querySelector('.home-faq__item').open`));
  check('the website fits the screen', !(await overflow()));
  await shot('00-website-desktop');
  await click('#home-pricing [data-choose=request]');
  await until(`document.querySelector('.signin [name=companyName]')`, 'request form from the website');
  check('“Request a demo” opens the request form, worded for a demo', await ev(`!document.querySelector('.home:not(.is-leaving)')`) && /Request a demo/.test(await text('.signin__title')));
  await click('[data-back]');
  await until(`document.querySelector('.signin form [name=company]')`, 'sign-in after the request form');
  check('going back from the request form lands on sign-in', true);
});

await step('sign-in screen', async () => {
  await until(`document.querySelector('.signin form [name=company]')`, 'team sign-in form');
  check('signed out: the team sign-in (company name) is shown first, not the app', await ev(`!document.querySelector('#view h1')`) && /Company name/.test(await text('.signin')));
  await shot('01-signin-team-desktop');
  await click('[data-email]');
  await until(`document.querySelector('.signin form [name=password]')`, 'email sign-in form');
  await shot('01b-signin-email-desktop');
  await type('[name=email]', 'ama@example.com'); await type('[name=password]', 'wrong-password');
  await click('.signin__submit');
  await until(`!document.querySelector('.signin__error').hidden`, 'sign-in error');
  check('a wrong password shows a clear error', /don’t match|incorrect|invalid/i.test(await text('.signin__error')), await text('.signin__error'));
});

await step('an approved CEO opens their company for the first time', async () => {
  await type('[name=password]', 'Correct-horse-1');
  await click('.signin__submit');
  await until(`document.querySelector('#view h1')`, 'app shell after first sign-in', 15000);
  check('the approved company’s empty workspace is set up once, by its CEO', state.companies.length === 1 && state.setups === 1 && docOf(KWAHU).organisations?.[0]?.id === KWAHU, `companies ${state.companies.length}, setups ${state.setups}`);
  check('it is saved in sections on the server', state.workspaces[KWAHU].sections.structure.version === 1 && 'properties' in state.workspaces[KWAHU].sections.structure.data && !('properties' in state.workspaces[KWAHU].sections.settings.data));
  const org = await ev(`(async()=>{const m=await import('/js/services/demoDatabase.js'); return {id:m.db.organisations[0]?.id, props:m.db.properties.length, tenants:m.db.tenants.length, team:m.db.team.length}})()`);
  check('the workspace is this company’s and starts empty (its CEO, an administrator and a PIN team member listed)', org.id === state.companies[0].id && org.props === 0 && org.tenants === 0 && org.team === 3, JSON.stringify(org));
  await sleep(1500);
  await shot('03-overview-empty');
  check('a new company sees a Get started checklist with its first step', /Get started/.test(await text('#view')) && await ev(`!!document.querySelector('.get-started__step.is-next [data-action=add-property]')`));
  check('the checklist also asks how tenants pay', await ev(`!!document.querySelector('.get-started__step:not(.is-next) [data-action=pay-to]')`));
  await click('[data-action=pay-to]'); await until(`document.querySelector('#payto-form')`, 'payment details during setup');
  await ev(`(()=>{const f=document.querySelector('#payto-form').elements; f.bankName.value='GCB Bank'; f.bankAccount.value='1020304050'; f.bankHolder.value='Kwahu Lettings Ltd'; document.querySelector('.modal [data-submit]').click()})()`);
  await until(`!document.querySelector('.modal') && document.querySelector('.get-started__step.is-done') && !document.querySelector('[data-action=pay-to]')`, 'the step ticked off');
  for (let i = 0; i < 60 && !docOf(KWAHU).organisations[0].payTo; i += 1) await sleep(100);
  check('details added during setup are saved where the portal reads them', docOf(KWAHU).organisations[0].payTo?.bank?.account === '1020304050');
  check('the overview has no sample figures in an empty company', !/Cantonments|Sankofa|G29/i.test(await text('#view')));
});

await step('saving and persistence', async () => {
  const before = state.saves;
  const created = await ev(`(async()=>{const r=await import('/js/services/repository.js'); const org=(await import('/js/services/demoDatabase.js')).db.organisations[0].id;
    const p = await r.createProperty(org, { name:'Osu Court', type:'apartments', address:'12 Oxford Street', area:'Osu', city:'Accra', region:'Greater Accra', owner:'Kwahu Lettings', manager:'Ama Mensah', ownershipType:'company' }).catch(e=>({error:e.message}));
    return p?.error ? p.error : p?.id || 'no id'})()`);
  await sleep(1600);
  check('a new property is saved to the server', state.saves > before && JSON.stringify(docOf(state.companies[0].id)).includes('Osu Court'), `result ${created}, saves ${state.saves}`);
  await reloadApp();
  const afterReload = await ev(`(async()=>{const d=(await import('/js/services/demoDatabase.js')).db; return {names:d.properties.map(p=>p.name), org:d.organisations[0]?.id, h1:document.querySelector('#view h1')?.innerText, hash:location.hash}})()`);
  check('after a refresh the session and the property are still there', afterReload?.names?.includes('Osu Court'), JSON.stringify(afterReload));
  check('nothing about the company is kept in this browser’s storage', await ev(`!Object.keys(localStorage).some(k=>/demo-db|estateos\\.db/.test(k)) && !JSON.stringify(localStorage).includes('Osu Court')`));
});

await step('tenant portal access', async () => {
  const id = await ev(`(async()=>{const r=await import('/js/services/repository.js'); const org=(await import('/js/services/demoDatabase.js')).db.organisations[0].id;
    const x = await r.createTenant(org, { type:'individual', name:'Efua Sarpong', phone:'0244123456', email:'efua@example.com', gender:'female', idType:'ghana_card', idNumber:'GHA-123456789-1', postalAddress:'12 Oxford Street, Osu', occupation:'Teacher', nationality:'Ghanaian', emergencyName:'Kojo Sarpong', emergencyPhone:'0244123457', emergencyRelation:'Brother' }).catch(e=>({error:e.message})); return x.error || x.id})()`);
  await ev(`location.hash = '#/tenants/${id}'; true`);
  await until(`document.querySelector('[data-portal-card]')`, 'tenant page');
  await sleep(500);
  check('without the portal on the server, the card stays hidden', await ev(`document.querySelector('[data-portal-card]').hidden`), String(id));
  state.portal = 'off';
  await ev(`location.hash = '#/tenants'; true`); await sleep(400); await ev(`location.hash = '#/tenants/${id}'; true`);
  await until(`document.querySelector('[data-portal-invite]')`, 'portal card');
  await click('[data-portal-invite]');
  await until(`document.querySelector('[data-portal-link]')`, 'portal link');
  const link = await ev(`document.querySelector('[data-portal-link]').value`);
  check('staff get a private portal link, ready for WhatsApp', /\/portal#50000000-0000-4000-8000-000000000001\.WXYZ-2345$/.test(link) && await ev(`[...document.querySelectorAll('a')].some((a) => a.href.startsWith('https://wa.me/233244123456?text=') && decodeURIComponent(a.href).includes('/portal#'))`), link);
  await shot('03b-portal-link');
  await ev(`document.querySelector('[data-modal-close], .modal__close, [aria-label="Close"]').click(); true`); await sleep(500);
  check('the card then offers a new link or turning it off', await ev(`!!document.querySelector('[data-portal-off]')`) && /haven’t chosen their PIN/.test(await text('[data-portal-card]')));
  // Adding a tenant through the form makes their link without being asked.
  await ev(`(async()=>{const f=await import('/js/components/tenancyForms.js'); const org=(await import('/js/services/demoDatabase.js')).db.organisations[0].id;
    f.openTenantForm({ orgId: org, onSaved: (t) => { location.hash = '#/tenants/' + t.id; } }); return true})()`);
  await until(`document.querySelector('#tenant-form')`, 'tenant form');
  for (const [k, v] of Object.entries({ name: 'Yaa Asante', phone: '0244999888', email: 'yaa@example.com', postalAddress: '1 Ring Road, Accra', idNumber: 'GHA-123456780-1' })) await type(`#tenant-form [name=${k}]`, v);
  await click('[form=tenant-form][type=submit]');
  await until(`document.querySelector('[data-portal-link]')`, 'link after adding a tenant');
  const sends = await ev(`({ title: document.querySelector('.modal:has([data-portal-link]) .modal__title').textContent, wa: decodeURIComponent(document.querySelector('[data-portal-wa]')?.href || ''), mail: decodeURIComponent(document.querySelector('[data-portal-email]')?.href || ''), hash: location.hash })`);
  check('adding a tenant sets up their portal and offers WhatsApp and email', /Yaa Asante’s portal is ready/.test(sends.title) && /wa\.me\/233244999888/.test(sends.wa) && /Kwahu Lettings/.test(sends.wa) && /\/portal#5/.test(sends.wa) && /^mailto:yaa@example\.com\?subject=/.test(sends.mail) && /\/portal#5/.test(sends.mail), JSON.stringify(sends));
  check('the tenant was on the server before the link was made', JSON.stringify(docOf(KWAHU)).includes('Yaa Asante') && state.portalFor && JSON.stringify(docOf(KWAHU)).includes(state.portalFor));
  await sleep(300); await shot('03c-tenant-added');
  await ev(`document.querySelector('.modal [data-modal-close]').click(); true`); await sleep(500);
  check('their profile shows the portal as set up', /haven’t chosen their PIN/.test(await text('[data-portal-card]')));
  // A real import: two new tenants from a spreadsheet, then their links.
  await ev(`(async()=>{window.__opened=[]; window.open=()=>({ location: { set href(v) { window.__opened.push(v); } }, close() {} });
    const i=await import('/js/components/importDialog.js'); const d=(await import('/js/services/demoDatabase.js')).db; const property=d.properties[0];
    i.openImportDialog({ property, orgId: d.organisations[0].id, onDone() {} });
    const head='Unit or room,Category,Rent per,Tenant name,Tenant phone,Tenant email,Tenant address,ID number,Lease start,Lease end,Lease rent';
    const csv=[head,'P-1,Apartment,Monthly,Kwesi Boadu,0244555111,kwesi@example.com,Osu,GHA-123456781-1,01/12/2026,30/11/2027,1200','P-2,Apartment,Monthly,Adwoa Nti,0244555222,adwoa@example.com,Osu,GHA-123456782-1,01/12/2026,30/11/2027,1300'].join('\\n');
    const dt=new DataTransfer(); dt.items.add(new File([csv],'units.csv',{type:'text/csv'})); const input=document.querySelector('[data-file]'); input.files=dt.files; input.dispatchEvent(new Event('change',{bubbles:true})); return true})()`);
  await until(`document.querySelector('[data-run]:not([disabled])')`, 'import preview');
  await click('[data-run]');
  await until(`document.querySelector('[data-portal-links]')`, 'import finished, with portal links offered');
  await click('[data-portal-links]');
  await until(`document.querySelectorAll('.modal [data-tenant]').length === 2`, 'the two imported tenants');
  const invitesBefore = state.portalInvites;
  await click('[data-send=wa]'); await until(`window.__opened.length === 1`, 'WhatsApp from the list');
  await click('[data-send=wa]'); await until(`window.__opened.length === 2`, 'WhatsApp again');
  check('after an import, each tenant’s link is made once and opens in WhatsApp', state.portalInvites === invitesBefore + 1 && await ev(`window.__opened.every((u) => u.startsWith('https://wa.me/233'))`) && /Opened in WhatsApp/.test(await text('.modal:has([data-send])')));
  await shot('03d-portal-list');
  await ev(`document.querySelector('.modal:has([data-send]) [data-modal-close]').click(); true`); await sleep(400);
  await ev(`document.querySelector('.modal [data-modal-close]')?.click(); true`); await sleep(400);
  state.portal = undefined;
  check('a company without its own logo shows the FIE logo', await ev(`(()=>{const i=document.querySelector('.company-mark img');return Boolean(i)&&/fie-192\\.png$/.test(i.src)&&i.complete&&i.naturalWidth===192})()`));
  check('the home-screen and desktop icon is the FIE logo', await ev(`(async()=>{const m=await(await fetch(document.querySelector('link[rel=manifest]').href)).json();const all=[...m.icons.map((i)=>i.src),document.querySelector('link[rel=apple-touch-icon]').href];return m.short_name==='FIE'&&m.start_url==='/#/'&&(await Promise.all(all.map(async(u)=>/image\\/png/.test((await fetch(u)).headers.get('content-type'))))).every(Boolean)})()`));
  // A change made a moment before pressing refresh is saved first.
  await ev(`(async()=>{const r=await import('/js/services/repository.js');const t=(await import('/js/services/demoDatabase.js')).db.tenants.find((x)=>!x.archivedAt);window.__t=t.id;await r.updateTenant(t.id,{...t,notes:'saved before refresh'});})()`);
  await ev(`window.__before = 1, location.hash = '#/tenants'`);
  await until(`/Tenants/.test(document.querySelector('.view h1, .hero-title, h1')?.textContent || '')`, 'tenants page');
  await ev(`document.querySelector('.topbar [data-action=refresh]').click()`);
  await until(`!window.__before && document.querySelector('.topbar [data-action=refresh]')`, 'page after refresh', 15000);
  check('a change made just before refreshing is saved', JSON.stringify(docOf(KWAHU).tenants).includes('saved before refresh'));
  await viewport(390, 844, true);
  await new Promise((r) => setTimeout(r, 2500));
  check('the refresh button fits on a phone', await ev(`(()=>{const b=[...document.querySelectorAll('.topbar button')].filter((x)=>x.offsetWidth).map((x)=>x.getBoundingClientRect());return b.every((r)=>r.left>=0&&r.right<=innerWidth)&&document.documentElement.scrollWidth<=innerWidth})()`));
  await shot('03f-refresh-phone');
  await viewport(1440, 960);
  check('the refresh button reloads the app on the same page, still signed in', await ev(`location.hash === '#/tenants' && !document.querySelector('.home, .signin')`));
  // Messages with tenants.
  check('Messages stays hidden until the server has it', await ev(`!document.querySelector('[data-nav="messages"]')`));
  const someone = docOf(KWAHU).tenants[0];
  state.messages = { id: someone.id, name: someone.name, list: [{ id: 1, tenantId: someone.id, topic: 'repair', fromTenant: true, text: 'The <b>gate</b> is stuck', at: new Date().toISOString() }] };
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(`document.querySelector('[data-nav="messages"] .nav-link__count')?.textContent === '1'`, 'new message counted in the menu');
  await ev(`location.hash = '#/messages'`);
  await until(`document.querySelector('.thread-row')`, 'conversation list');
  await click('.thread-row');
  await until(`document.querySelector('[data-reply]')`, 'conversation');
  check('a tenant’s message opens as plain text', /The <b>gate<\/b> is stuck/.test(await text('[data-bubbles]')));
  await ev(`(()=>{const f=document.querySelector('[data-reply]'); f.elements.body.value='Someone comes at 2pm'; f.querySelector('button').click()})()`);
  await until(`/Someone comes at 2pm/.test(document.querySelector('[data-bubbles]').textContent)`, 'the answer in the conversation');
  check('an answer is sent and shown, and nothing stays unread', state.messages.list.length === 2 && state.messages.list[1].topic === 'repair' && await ev(`!document.querySelector('[data-nav="messages"] .nav-link__count')`));
  await shot('03e-messages');
  await ev(`import('/js/pages/messages.js').then((m) => m.openNewMessage({ orgId: '${KWAHU}' }))`);
  await until(`document.querySelector('#message-form')`, 'new message form');
  await ev(`(()=>{const f=document.querySelector('#message-form'); f.elements.to.value='p:'; f.elements.topic.value='general'; f.elements.body.value='Water off on Monday'; document.querySelector('.modal [data-submit]').click()})()`);
  await until(`/Sent to 2 tenants/.test(document.body.innerText)`, 'notice sent');
  check('one message goes to everyone, and says who can’t see it yet', state.messages.notice.p_property === null && state.messages.notice.p_topic === 'general' && /1 tenant there can’t see it yet/.test(await ev('document.body.innerText')));
  state.messages = undefined;
  await ev(`location.hash = '#/'; true`); await sleep(400);
});

await step('a tenant answers a repair visit', async () => {
  const doc = docOf(KWAHU);
  const lease = doc.leases.find((l) => !l.terminatedOn && l.unitId);
  const at = new Date().toISOString();
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const visit = { id: 'mnt-visit', organisationId: lease.organisationId, propertyId: lease.propertyId, unitId: lease.unitId, title: 'Some switches don’t turn on', description: '', category: 'Electrical', priority: 'high', status: 'in_progress', vendor: null, costEstimate: null, actualCost: null, reportedAt: at, scheduledFor: day(1), resolvedAt: null, blocksOccupancy: false, reportedByTenant: lease.tenantId,
    visitReply: { answer: 'change', forDay: day(1), forTime: '', day: day(3), time: 'morning', note: 'At work, <b>sorry</b>', at } };
  writeDoc(KWAHU, { ...doc, maintenance: [...(doc.maintenance || []), visit] });
  await ev(`location.hash = '#/maintenance'`);
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(`/asks for another day/.test(document.querySelector('#view').innerText)`, 'the answer in the maintenance list');
  await ev(`location.hash = '#/properties/${lease.propertyId}/units/${lease.unitId}?issue=mnt-visit'`);
  await until(`document.querySelector('[data-issue-accept]')`, 'the answer on the request');
  const mate = docOf(KWAHU).team.find((m) => m.status === 'active');
  check('the repair can be given to someone on the team', await ev(`[...document.querySelectorAll('[data-issue-assignee] option')].some((o) => o.value === '${mate.id}')`));
  check('the office sees the day asked for and the comment', /in the morning/.test(await text('[data-visit-answer]')) && /At work, <b>sorry<\/b>/.test(await text('[data-visit-answer]')));
  await sleep(600);
  await shot('03f-repair-visit');
  await click('[data-issue-accept]');
  await until(`/on the day the tenant asked for/.test(document.querySelector('[data-visit-answer]')?.innerText || '')`, 'the visit moved');
  for (let i = 0; i < 40 && docOf(KWAHU).maintenance.find((m) => m.id === 'mnt-visit')?.visitTime !== 'morning'; i += 1) await sleep(100);
  const saved = docOf(KWAHU).maintenance.find((m) => m.id === 'mnt-visit');
  check('one press moves the visit there', saved.scheduledFor === day(3) && saved.visitTime === 'morning' && saved.visitReply.answer === 'change');
  await ev(`(()=>{const s=document.querySelector('[data-issue-assignee]'); s.value='${mate.id}'; s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await until(`/The tenant sees/.test(document.querySelector('[data-who-note]')?.innerText || '')`, 'who the tenant will see');
  for (let i = 0; i < 40 && docOf(KWAHU).maintenance.find((m) => m.id === 'mnt-visit')?.assigneeId !== mate.id; i += 1) await sleep(100);
  const now = docOf(KWAHU);
  writeDoc(KWAHU, { ...now, maintenance: now.maintenance.map((m) => (m.id === 'mnt-visit' ? { ...m, visitReports: [{ id: 'vr1', kind: 'mismatch', forDay: day(3), forTime: 'morning', who: mate.name, staffId: 'ST-204', note: 'Said <b>Kofi</b>', at, handledAt: null }] } : m)) });
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(`document.querySelector('[data-visit-reports]')`, 'the tenant’s report');
  check('the office is told the person didn’t match', /didn’t match/.test(await text('[data-visit-reports]')) && /Said <b>Kofi<\/b>/.test(await text('[data-visit-reports]')) && /ST-204/.test(await text('[data-visit-reports]')));
  await sleep(600);
  await shot('03f2-visit-report');
  await click('[data-issue-handled]');
  await until(`!document.querySelector('[data-visit-reports]')`, 'dealt with');
  for (let i = 0; i < 40 && !docOf(KWAHU).maintenance.find((m) => m.id === 'mnt-visit').visitReports[0].handledAt; i += 1) await sleep(100);
  check('…until someone deals with it', Boolean(docOf(KWAHU).maintenance.find((m) => m.id === 'mnt-visit').visitReports[0].handledAt));
});

await step('tenant payments and photos', async () => {
  check('Payments to confirm stays hidden until the server has it', await ev(`!document.querySelector('[data-nav="notices"]')`));
  const doc = docOf(KWAHU);
  const lease = doc.leases.find((l) => (doc.charges || []).some((c) => c.leaseId === l.id));
  const who = doc.tenants.find((t) => t.id === lease.tenantId);
  const at = new Date().toISOString();
  const jpeg = await ev(`(()=>{const c=document.createElement('canvas');c.width=320;c.height=240;const x=c.getContext('2d');x.fillStyle='#577A63';x.fillRect(0,0,320,240);x.fillStyle='#fff';x.fillRect(40,60,240,120);return c.toDataURL('image/jpeg',.7).split(',')[1]})()`);
  const notice = { id: uuid(), tenantId: who.id, tenantName: who.name, portal: true, leaseId: lease.id, amountMinor: 50000, currency: 'GHS', method: 'mobile_money', momoNetwork: 'telecel', paidOn: at.slice(0, 10), senderName: 'Kofi <b>Boadu</b>', senderNumber: '0244555111', transactionId: '', reference: '', note: '', status: 'waiting', officeNote: '', paymentId: null, receiptNumber: null, reviewedName: '', mine: false, at, updatedAt: at, missing: ['transaction_id', 'reference'], photos: 1 };
  state.photos = [{ id: uuid(), kind: 'payment', entity: notice.id, at, data: jpeg }];
  state.notices = [notice];
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(`document.querySelector('[data-nav="notices"] .nav-link__count')?.textContent === '1'`, 'payment to confirm counted in the menu');
  await until(`document.querySelector('[data-action="notifications"] .icon-btn__dot')`, 'the bell has something new');
  await click('[data-action="notifications"]');
  await until(`document.querySelector('[data-notification].is-unread')`, 'new notifications highlighted');
  check('opening the bell marks everything as seen', await ev(`!document.querySelector('[data-action="notifications"] .icon-btn__dot')`));
  await sleep(300);
  await ev(`(()=>{for (const k of Object.keys(localStorage)) if (k.startsWith('fie.seen.')) localStorage.removeItem(k); location.reload()})()`);
  await sleep(500);
  await until(`document.querySelector('[data-nav="notices"] .nav-link__count')?.textContent === '1'`, 'signed in again as if on another device');
  await sleep(500);
  await click('[data-action="notifications"]');
  await until(`document.querySelector('[data-notification]')`, 'the bell again');
  check('…and it stays seen on another device', await ev(`!document.querySelector('[data-notification].is-unread')`));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await ev(`location.hash = '#/confirm-payments'`);
  await until(`document.querySelector('.pay-notice.is-flagged')`, 'flagged payment');
  check('a payment without its ID and reference is flagged', /Missing: transaction ID and reference/.test(await text('.pay-notice')) && /Kofi <b>Boadu<\/b>/.test(await text('.pay-notice')));
  await shot('03g-confirm-payments');
  await click('[data-review]');
  await until(`document.querySelector('#review-form .tenant-photos img')?.naturalWidth === 320`, 'review form with the tenant’s photo');
  await shot('03h-review');
  await click('.modal [data-submit]');
  check('it can’t be confirmed while details are missing', /Enter the transaction ID/.test(await text('#review-form [data-problem]')) && !notice.calls);
  await ev(`(()=>{const f=document.querySelector('#review-form').elements; f.transactionId.value='TX-778812'; f.reference.value='P-1'; document.querySelector('.modal [data-submit]').click()})()`);
  check('…nor before someone ticks that the money arrived', /Tick the box/.test(await text('#review-form [data-problem]')) && !notice.calls);
  const owedBefore = (docOf(KWAHU).payments || []).length;
  await ev(`document.querySelector('#review-form').elements.checked.checked = true; document.querySelector('.modal [data-submit]').click()`);
  await until(`document.querySelector('[data-pay-form]')`, 'record-payment form, filled in');
  check('the payment form is filled in from what was checked', await ev(`(()=>{const f=document.querySelector('[data-pay-form]').elements;return f.amount.value==='500.00'&&f.transactionRef.value==='TX-778812'&&f.momoNetwork.value==='telecel'&&/Reference: P-1/.test(f.notes.value)})()`));
  await ev(`document.querySelector('[data-wizard]').closest('.modal').querySelector('[data-modal-close]').click()`);
  for (let i = 0; i < 30 && notice.status !== 'waiting'; i += 1) await sleep(100);
  check('closing the form without recording leaves it to check', notice.status === 'waiting' && notice.calls.join() === 'claim,release' && (docOf(KWAHU).payments || []).length === owedBefore);
  await until(`document.querySelector('[data-review]') && !document.querySelector('.modal')`, 'back on the list');
  await click('[data-review]');
  await until(`document.querySelector('#review-form')`, 'review form again');
  await ev(`document.querySelector('#review-form').elements.checked.checked = true; document.querySelector('.modal [data-submit]').click()`);
  await until(`document.querySelector('[data-pay-form]')`, 'record-payment form again');
  await ev(`(()=>{const c=document.querySelector('[data-pay-form]').elements.acceptCredit; if (c) c.click()})()`);
  await click('[data-wiz-next]'); await until(`/Record payment/.test(document.querySelector('[data-wiz-next]')?.textContent || '')`, 'review step');
  await click('[data-wiz-next]');
  for (let i = 0; i < 80 && notice.status !== 'received'; i += 1) await sleep(100);
  const saved = (docOf(KWAHU).payments || []).find((x) => x.noticeId === notice.id);
  check('recording it saves the payment first, then tells the tenant', notice.status === 'received' && saved?.amountMinor === 50000 && saved.transactionRef === 'TX-778812' && notice.paymentId === saved.id);
  await until(`/Dealt with/.test(document.body.innerText) && !document.querySelector('[data-nav="notices"] .nav-link__count')`, 'moved to Dealt with');
  check('a confirmed payment links to its receipt', (await text('.pay-notice')).includes(saved.receiptNumber));
  state.notices.push({ ...notice, id: uuid(), status: 'waiting', method: 'cash', missing: ['reference'], photos: 0, calls: undefined });
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(`document.querySelector('[data-review]')`, 'a second payment');
  await click('[data-review]'); await until(`document.querySelector('#review-form')`, 'cash review');
  await click('[data-ask]'); await until(`document.querySelector('#notice-text')`, 'question to the tenant');
  check('asking names what is missing', /who received the cash/.test(await ev(`document.querySelector('#notice-text').elements.text.value`)));
  await click('[data-submit][form=notice-text]');
  await until(`/Waiting for the tenant/.test(document.body.innerText)`, 'waiting for the tenant');
  check('the question goes to the tenant', state.notices[1].status === 'asked');
  await viewport(390, 844, true); await sleep(300);
  check('Payments to confirm fits a phone', await ev(`document.documentElement.scrollWidth <= innerWidth`));
  await shot('03i-confirm-phone');
  await viewport(1440, 960);

  // How tenants pay.
  await ev(`location.hash = '#/settings'`); await until(`document.querySelector('[data-edit-payto]')`, 'How tenants pay');
  await click('[data-edit-payto]'); await until(`document.querySelector('#payto-form')`, 'payment details form');
  await ev(`(()=>{const f=document.querySelector('#payto-form').elements; f.momoNumber.value='024 400 0000'; document.querySelector('.modal [data-submit]').click()})()`);
  await until(`/Enter the name on the account/.test(document.querySelector('.modal').textContent)`, 'a number needs a name');
  await ev(`(()=>{const f=document.querySelector('#payto-form').elements; f.momoName.value='Kwahu Ltd'; document.querySelector('.modal [data-submit]').click()})()`);
  await until(`!document.querySelector('.modal') && /024 400 0000/.test(document.querySelector('#settings-pay').textContent)`, 'payment details shown');
  for (let i = 0; i < 60 && !docOf(KWAHU).organisations[0].payTo?.momo; i += 1) await sleep(100);
  check('how tenants pay is saved with the company, and the bank added during setup is kept', docOf(KWAHU).organisations[0].payTo?.momo?.name === 'Kwahu Ltd' && docOf(KWAHU).organisations[0].payTo.bank?.account === '1020304050');
  check('Settings has no undefined text', await ev(`!/undefined|null/.test(document.querySelector('main').innerText)`));
  await shot('03j-pay-settings');

  // The tenant's own photo.
  await ev(`location.hash = '#/tenants/${who.id}'`); await until(`document.querySelector('[data-portrait]')`, 'Add photo on the profile');
  await ev(`(async()=>{const b=await(await fetch('data:image/jpeg;base64,${jpeg}')).blob();const d=new DataTransfer();d.items.add(new File([b],'me.jpg',{type:'image/jpeg'}));const i=document.querySelector('[data-portrait]');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await until(`document.querySelector('.cropper img')&&!document.querySelector('[data-crop-save]').disabled`, 'crop step');
  await sleep(300); await shot('03k-crop');
  check('nothing is saved before the photo is fitted', !state.photos.some((f) => f.kind === 'profile'));
  await ev(`(()=>{const z=document.querySelector('[data-zoom]');z.value='2';z.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-crop-save]').click();return true})()`);
  await until(`document.querySelector('.tenant-portrait')?.naturalWidth === 480 && document.querySelector('.tenant-portrait').naturalHeight === 480`, 'square photo on the profile');
  await ev(`location.hash = '#/tenants'`);
  await until(`document.querySelector('[data-face="${who.id}"] .avatar__photo')?.naturalWidth === 480`, 'photo in the tenant list');
  check('the photo replaces the initials in the tenant list, and only theirs', await ev(`document.querySelectorAll('[data-face]:not([data-face="${who.id}"]) .avatar__photo').length === 0`));
  await shot('03k-faces');
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'/',bubbles:true}))`); await until(`document.querySelector('.palette__input, [role=combobox]')`, 'search');
  await ev(`(()=>{const i=document.querySelector('.palette__input, [role=combobox]');i.value=${JSON.stringify(who.name)};i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`document.querySelector('.palette__item-icon[data-face="${who.id}"] .avatar__photo')`, 'photo in search');
  check('and in search, without fetching it again', state.faceCalls === 1, String(state.faceCalls));
  await ev(`document.querySelector('.modal-layer')&&document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(400);
  await ev(`location.hash = '#/tenants/${who.id}'`); await until(`document.querySelector('.tenant-portrait')?.naturalWidth > 0`, 'photo on the profile');
  check('staff can add a tenant’s photo', state.photos.some((f) => f.kind === 'profile' && f.entity === who.id));
  await shot('03k-tenant-photo');

  // A bill for this tenant.
  state.portal = 'active';
  await ev(`location.hash = '#/tenants/${who.id}?tab=financial'`);
  await until(`document.querySelector('[data-bill]')`, 'Write a bill');
  await click('[data-bill]'); await until(`document.querySelector('#bill-form')`, 'bill form');
  await click('[form=bill-form][type=submit]');
  check('an empty bill is refused', await ev(`/Say what the bill is for/.test(document.querySelector('#bill-form').innerText)`));
  if (await ev(`!!document.querySelector('#bill-form [name=leaseId]')`)) await ev(`(()=>{const l=document.querySelector('#bill-form [name=leaseId]');l.value=l.options[1].value;l.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  for (const [k, v] of Object.entries({ 'item-0': 'Water <b>bill</b>', 'quantity-0': '2.5', 'price-0': '40.20', billReference: 'M-77', billNote: 'Meter read on Monday' })) await type(`#bill-form [name="${k}"]`, v);
  await click('[data-line-add]');
  await click('[form=bill-form][type=submit]');
  check('an unfinished item is refused', await ev(`document.querySelector('[data-field="item-1"]').classList.contains('has-error') && document.querySelector('[data-field="price-1"]').classList.contains('has-error') && !document.querySelector('[data-field="item-0"]').classList.contains('has-error')`));
  for (const [k, v] of Object.entries({ 'item-1': 'Meter fee', 'price-1': '20' })) await type(`#bill-form [name="${k}"]`, v);
  check('the bill adds itself up', await ev(`/120\\.50/.test(document.querySelector('#bill-form [data-total]').textContent)`), await ev(`document.querySelector('#bill-form [data-total]').textContent`));
  await sleep(600); await shot('03l-bill-form');
  await viewport(390, 844, true); await sleep(400);
  check('the invoice form fits a phone', await ev(`(()=>{const b=document.querySelector('.modal--invoice .modal__body')||document.querySelector('.modal--invoice');return b.scrollWidth<=b.clientWidth+1})()`));
  await ev(`document.querySelector('.inv-line').scrollIntoView({block:'start'})`); await sleep(200); await shot('03l2-bill-form-phone');
  await viewport(1440, 960); await sleep(300);
  await click('[form=bill-form][type=submit]');
  await until(`document.querySelector('[data-bill-sent]')`, 'bill sent');
  const billed = docOf(KWAHU).charges.find((c) => c.bill);
  check('the bill is on the server when FIE says it is sent', await ev(`document.querySelector('[data-bill-sent]').dataset.billSent`) === 'active' && billed?.tenantId === who.id && billed.amountMinor === 12050 && billed.bill.reference === 'M-77' && billed.bill.note === 'Meter read on Monday' && billed.bill.lines.length === 2 && billed.bill.lines[0].amountMinor === 10050, JSON.stringify(billed));
  await sleep(300); await shot('03m-bill-sent');
  await ev(`window.__wa = ''; window.open = (u) => { window.__wa = decodeURIComponent(u); return null; }; document.querySelector('[data-bill-wa]')?.click(); true`);
  check('the bill can go on WhatsApp too', await ev(`/Water <b>bill<\\/b> and 1 more.*120\\.50.*INV-.*M-77/.test(window.__wa)`), await ev('window.__wa'));
  await ev(`document.querySelector('.modal:has([data-bill-sent]) .modal__footer [data-modal-close], .modal:has([data-bill-sent]) [data-modal-close]').click(); true`); await sleep(500);
  await ev(`location.hash = '#/charges/${billed.id}'`);
  await until(`/Bill reference/.test(document.querySelector('main').innerText)`, 'bill page');
  check('the charge shows what the tenant was sent', await ev(`/M-77/.test(document.querySelector('main').innerText) && /Meter read on Monday/.test(document.querySelector('main').innerText) && !/undefined/.test(document.querySelector('main').innerText)`));
  check('the charge leads to its invoice', await ev(`!!document.querySelector('a[href="#/invoices/${billed.id}"]')`));
  await ev(`location.hash = '#/invoices/${billed.id}'`);
  await until(`document.querySelector('.doc') && document.querySelector('[data-portal-note]')?.innerText`, 'invoice page');
  check('the invoice lists its items, total and reference', await ev(`(()=>{const t=document.querySelector('.doc').innerText;return /INV-/.test(t)&&/Water <b>bill<\\/b>/.test(t)&&/Meter fee/.test(t)&&/100\\.50/.test(t)&&/120\\.50/.test(t)&&/M-77/.test(t)&&!/undefined|NaN/.test(t)})()`), await ev(`document.querySelector('.doc').innerText`));
  check('staff are told the tenant can see it', await ev(`/can see this invoice in their portal/.test(document.querySelector('[data-portal-note]').innerText)`));
  await sleep(900); await shot('03n-invoice');
  const talk = state.messages;
  state.messages = { list: [] };
  await click('[data-portal-send]'); await until(`/Invoice sent/.test(document.querySelector('#toasts').innerText)`, 'sent in the portal');
  check('the invoice can be sent as a portal message', state.messages.list.length === 1 && /INV-.*Open Payments/.test(state.messages.list.at(-1).text) && state.messages.list.at(-1).tenantId === who.id);
  state.messages = talk;
  await ev(`window.__pdf = null; (() => { const make = URL.createObjectURL; URL.createObjectURL = (b) => { window.__pdf = b; URL.createObjectURL = make; return make.call(URL, b); }; })(); true`);
  await click('[data-pdf]'); await until('window.__pdf', 'invoice PDF');
  check('the invoice downloads as a PDF', await ev(`window.__pdf.text().then((t) => t.startsWith('%PDF') && t.includes('INVOICE') && t.includes('Meter fee'))`));
  await ev(`location.hash = '#/charges/${billed.id}'`);
  await until(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Edit') && /CHG-/.test(document.querySelector('main').innerText)`, 'edit bill');
  await ev(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Edit')?.click(); true`);
  await until(`document.querySelectorAll('#bill-form [data-line]').length === 2`, 'bill opened for editing');
  await type('#bill-form [name="price-1"]', '30'); await click('[form=bill-form][type=submit]');
  await until(`!document.querySelector('#bill-form')`, 'bill changed');
  check('a bill is corrected as an invoice', docOf(KWAHU).charges.find((c) => c.id === billed.id).amountMinor === 13050 || await sleep(2500).then(() => docOf(KWAHU).charges.find((c) => c.id === billed.id).amountMinor === 13050));
  state.portal = undefined;

  // A standalone house: no buildings, floors or unit numbers.
  await ev(`location.hash = '#/properties'`);
  await until(`document.querySelector('[data-action="add-property"]') && /Every property/.test(document.querySelector('main').innerText)`, 'properties');
  await click('[data-action="add-property"]'); await until(`document.querySelector('#property-form')`, 'property form');
  await ev(`(()=>{const e=document.querySelector('#property-form [name=type]');e.value='house';e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  for (const [k, v] of Object.entries({ name: 'Palm House', address: '4 Palm Street', area: 'Osu', city: 'Accra', owner: 'Kwahu Lettings', 'variants.0.rent': '5000' })) await type(`#property-form [name="${k}"]`, v);
  const shown = (sel) => ev(`[...document.querySelectorAll('#property-form ' + ${JSON.stringify(sel)})].some((e) => e.offsetParent)`);
  check('a house is asked only for its rooms and rent', !(await shown('.choice-cards')) && !(await shown('[name=floors]')) && !(await shown('[name="variants.0.count"]')) && await shown('[name="variants.0.bedrooms"]') && await shown('[name="variants.0.rent"]') && await shown('[name=inParts]'));
  await ev(`document.querySelector('[data-house-parts]').scrollIntoView({block:'center'})`); await sleep(500); await shot('03o-house-form');
  await click('#property-form [name=inParts]');
  check('a house let in parts can still have units', await shown('.choice-cards') && await shown('[name="variants.0.count"]'));
  await click('#property-form [name=inParts]');
  await type('#property-form [name="variants.0.rent"]', '5000');
  await click('[form=property-form][type=submit]'); await until(`!document.querySelector('#property-form')`, 'house created');
  await sleep(2500);
  const villa = docOf(KWAHU).properties.find((p) => p.name === 'Palm House');
  check('the house is its own unit', docOf(KWAHU).units.filter((u) => u.propertyId === villa?.id).map((u) => u.label).join() === 'Whole house');
  await ev(`location.hash = '#/properties/${villa.id}?tab=structure'`); await until(`document.querySelector('#whole-house')`, 'the house in Structure');
  check('Structure shows the house by name, without unit tiles', await ev(`/Palm House/.test(document.querySelector('#whole-house').innerText) && !document.querySelector('.unit-tile') && !/undefined|null|NaN/.test(document.querySelector('#whole-house').innerText)`), await ev(`document.querySelector('#whole-house').innerText`));
  await sleep(1200); await shot('03p-house-structure');
  await ev(`document.querySelector('#whole-house a.btn').click()`); await until(`document.querySelector('.unit-head h1')`, 'house page');
  check('its page is called after the house', await ev(`document.querySelector('.unit-head h1').textContent`) === 'Palm House');
  await ev(`location.hash = '#/properties'`); await sleep(500);
  await ev(`import('/js/services/repository.js').then((r) => r.deleteRecord('property', '${villa.id}')).then(() => true)`); await sleep(2500);
  check('…and nothing of it stays once deleted', !docOf(KWAHU).units.some((u) => u.propertyId === villa.id));

  // A gated estate: kinds of house, then house numbers by phase or street.
  const setType = (v) => ev(`(()=>{const e=document.querySelector('#property-form [name=type]');e.value='${v}';e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await click('[data-action="add-property"]'); await until(`document.querySelector('#property-form')`, 'estate form');
  await setType('house');
  check('the two house choices are explained', /One house, let as a home/.test(await ev(`document.querySelector('[data-field=type]').innerText`)));
  await setType('townhouses');
  check('…each in a line', /Several houses in one estate/.test(await ev(`document.querySelector('[data-field=type]').innerText`)));
  for (const [k, v] of Object.entries({ name: 'Cedar Estate', address: '1 Cedar Road', area: 'East Legon', city: 'Accra', owner: 'Kwahu Lettings', 'variants.0.rent': '9000', 'houses.0.phase': 'Phase 1', 'houses.0.numbers': '1-3, 24B' })) await type(`#property-form [name="${k}"]`, v);
  check('an estate asks for house numbers, not floors', !(await shown('.choice-cards')) && !(await shown('[name=floors]')) && !(await shown('[name="variants.0.count"]')) && await shown('[name="houses.0.numbers"]') && /Creates 4 vacant houses/.test(await ev(`document.querySelector('[data-summary]').textContent`)), await ev(`document.querySelector('[data-summary]').textContent`));
  await click('[data-house-add]'); await type('#property-form [name="houses.1.phase"]', 'Palm Street'); await type('#property-form [name="houses.1.numbers"]', '40');
  await ev(`document.querySelector('.estate-houses').scrollIntoView({block:'center'})`); await sleep(500); await shot('03q-estate-form');
  await viewport(390, 844, true); await ev(`document.querySelector('.estate-houses').scrollIntoView({block:'center'})`); await sleep(600); await shot('03w-estate-form-phone'); await viewport(1440, 960); await sleep(400);
  await click('[form=property-form][type=submit]'); await until(`!document.querySelector('#property-form')`, 'estate created');
  await sleep(2500);
  const cedar = docOf(KWAHU).properties.find((p) => p.name === 'Cedar Estate');
  check('the estate has its houses', docOf(KWAHU).units.filter((u) => u.propertyId === cedar?.id).map((u) => u.label).join() === 'House 1,House 2,House 3,House 24B,House 40');
  await ev(`location.hash = '#/properties/${cedar.id}?tab=structure'`); await until(`document.querySelectorAll('.unit-tile').length > 5`, 'estate structure');
  const panelText = await ev(`document.querySelector('#property-panel').innerText`);
  check('Structure groups houses by phase or street, without floors', /Phase 1/.test(panelText) && /Palm Street/.test(panelText) && /4 houses/.test(panelText) && !/[Ff]loor|undefined|null|NaN/.test(panelText), panelText);
  await sleep(1000); await shot('03r-estate-structure');
  await viewport(390, 844, true); await ev(`document.querySelector('.structure').scrollIntoView({block:'start'})`); await sleep(700); await shot('03v-estate-phone');
  check('an estate fits a phone', await ev(`document.documentElement.scrollWidth <= innerWidth + 1`));
  await viewport(1440, 960); await sleep(500);
  await click('#property-panel [data-action="add-houses"]'); await until(`document.querySelector('#houses-form')`, 'add houses');
  await type('#houses-form [name=numbers]', '50-51');
  await ev(`(()=>{const e=document.querySelector('#houses-form [name=houseOwner]');e.value='own';e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await type('#houses-form [name=owner]', 'Ama Mensah'); await type('#houses-form [name=managementFeePct]', '8');
  await sleep(400); await shot('03s-add-houses');
  await click('[form=houses-form][type=submit]'); await until(`!document.querySelector('#houses-form')`, 'houses added'); await sleep(2500);
  const h50 = docOf(KWAHU).units.find((u) => u.propertyId === cedar.id && u.label === 'House 50');
  check('a house keeps its own owner', h50?.owner === 'Ama Mensah' && h50.managementFeePct === 8, h50);
  await ev(`location.hash = '#/properties/${cedar.id}/units/${h50.id}'`); await until(`document.querySelector('#house-owner')`, 'house page');
  check('its page shows the number and owner', await ev(`document.querySelector('.unit-head h1').textContent`) === 'House 50' && /Ama Mensah/.test(await ev(`document.querySelector('#house-owner').innerText`)));
  await sleep(800); await shot('03t-estate-house');
  await click('[data-action="edit"]'); await until(`document.querySelector('#unit-form')`, 'edit house');
  check('editing a house speaks of houses and phases', /House number/.test(await ev(`document.querySelector('#unit-form').innerText`)) && !(await ev(`[...document.querySelectorAll('#unit-form [name=floorId]')].some((e) => e.offsetParent)`)) && await ev(`document.querySelector('#unit-form [name=owner]').value`) === 'Ama Mensah');
  await ev(`document.querySelector('#unit-form').closest('.modal').querySelector('[data-modal-close]').click()`); await sleep(600);
  // A standalone house moves in.
  const single = await ev(`import('/js/services/repository.js').then((r) => r.createProperty('${KWAHU}', { name: 'Fern House', type: 'house', address: '2 Fern Road', area: 'Osu', city: 'Accra', region: 'Greater Accra', owner: 'Kofi Asare', ownershipType: 'company', manager: 'Kwahu', setup: { layout: 'direct', whole: true }, variants: [{ name: 'Whole house', unitType: 'house', bedrooms: 3, count: '1', rentFrequency: 'monthly' }] })).then((p) => p.id)`);
  await ev(`location.hash = '#/properties/${single}?tab=structure'`); await until(`document.querySelector('[data-action="move-house"]')`, 'move button');
  await click('[data-action="move-house"]'); await until(`document.querySelector('#move-house-form')`, 'move form');
  await ev(`(()=>{const e=document.querySelector('#move-house-form [name=estateId]');e.value='${cedar.id}';e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await type('#move-house-form [name=number]', '60'); await sleep(300); await shot('03u-move-house');
  await click('[form=move-house-form][type=submit]'); await until(`document.querySelector('.unit-head h1')?.textContent === 'House 60'`, 'house moved'); await sleep(2500);
  check('a standalone house moves into the estate', docOf(KWAHU).units.some((u) => u.propertyId === cedar.id && u.label === 'House 60' && u.owner === 'Kofi Asare') && Boolean(docOf(KWAHU).properties.find((p) => p.id === single).archivedAt));
  await ev(`location.hash = '#/properties'`); await sleep(500);
  for (const id of [cedar.id, single]) await ev(`import('/js/services/repository.js').then((r) => r.deleteRecord('property', '${id}')).then(() => true)`);
  await sleep(2500);

  // The app icon follows the company's logo.
  state.icon = { version: '' };
  const setLogo = (logo) => ev(`(async()=>{const r=await import('/js/services/repository.js');const d=(await import('/js/services/demoDatabase.js')).db.organisations[0];await r.updateCompanyProfile(d.id,{...d,logo:${logo}});return true})()`);
  const green = `(()=>{const c=document.createElement('canvas');c.width=200;c.height=100;const x=c.getContext('2d');x.fillStyle='#1d5c3a';x.fillRect(0,0,200,100);x.fillStyle='#fff';x.fillRect(60,30,80,40);return c.toDataURL('image/jpeg',.9)})()`;
  await setLogo(green);
  for (let i = 0; i < 80 && !state.icon.icon; i += 1) await sleep(100);
  check('a new logo makes a new app icon, once the logo is saved', state.icon.sets === 1 && state.icon.logo?.startsWith('data:image/jpeg') && state.icon.version.length === 16);
  check('the icon is a 512 px PNG on the logo’s own colour', await ev(`(async()=>{const i=new Image();i.src='data:image/png;base64,${state.icon.icon || ''}';await i.decode();const c=document.createElement('canvas');c.width=c.height=512;const x=c.getContext('2d');x.drawImage(i,0,0);const p=[...x.getImageData(4,4,1,1).data];return i.naturalWidth===512&&p[1]>p[0]+30&&p[3]===255})()`));
  await until(`/kind=icon/.test(document.querySelector('link[rel=apple-touch-icon]').href)`, 'icon links');
  check('the page then points phones and computers at it', await ev(`document.querySelector('link[rel=apple-touch-icon]').href.endsWith('v=${state.icon.version}') && /\\/api\\/icon\\?c=.*app=app$/.test(document.querySelector('link[rel=manifest]').href)`));
  await setLogo(`''`); await until(`/apple-touch-icon\.png$/.test(document.querySelector('link[rel=apple-touch-icon]').href)`, 'FIE icon again');
  check('without a logo it is FIE’s icon again', state.icon.sets === 1);
  state.icon = undefined;
  state.notices = undefined;
  await ev(`location.hash = '#/'; true`); await sleep(400);
});

await step('feedback', async () => {
  await menuItem('feedback');
  await until(`document.querySelector('#feedback-form')`, 'feedback form');
  await shot('04-feedback-desktop');
  await ev(`document.querySelector('#feedback-form [value=confusing]').click(); true`);
  await type('#feedback-form [name=description]', 'The lease screen does not say what happens to the deposit.');
  await click('[form=feedback-form][type=submit]');
  await until(`!document.querySelector('#feedback-form')`, 'feedback sent');
  const f = state.feedback[0];
  check('feedback reaches the server with company, category, module and page', f && f.company_id === state.companies[0].id && f.category === 'confusing' && f.module && f.page !== undefined && /deposit/.test(f.description), JSON.stringify(f));
});

await step('settings', async () => {
  await send('Page.navigate', { url: `${BASE}#/settings` });
  await until(`/Data/.test(document.querySelector('#settings-data')?.innerText||'')`, 'settings data');
  const t = await text('#settings-data');
  check('Settings explains where cloud data is kept and shows FIE as live', /secure database/i.test(t) && /\bLive\b/.test(t) && !/Pilot|testing FIE/.test(t) && !/local storage/i.test(t), t.slice(0, 200));
  check('no “pilot” wording anywhere on screen', !/\bpilot\b/i.test(await ev(`document.body.innerText`)));
  check('no demo reset offered for a real company', !(await ev(`!!document.querySelector('[data-action=reset-data]')`)));
});

await step('a password reset link for someone the email can’t reach', async () => {
  const ids = await ev(`(async()=>{const d=(await import('/js/services/demoDatabase.js')).db; const f=(u)=>d.team.find(m=>m.userId===u)?.id; return {kojo:f('${KOJO}'), yaw:f('${YAW}')}})()`);
  await send('Page.navigate', { url: `${BASE}#/team/${ids.yaw}` });
  await until(`/Yaw/.test(document.querySelector('#view h1')?.innerText||'')`, 'Yaw’s profile');
  check('a PIN member offers a new setup code, not a reset link', await ev(`!!document.querySelector('[data-page-action=code]') && !document.querySelector('[data-page-action=reset]')`));
  await send('Page.navigate', { url: `${BASE}#/team/${ids.kojo}` });
  await until(`document.querySelector('[data-page-action=reset]')`, 'reset link action on Kojo’s profile');
  await click('[data-page-action=reset]');
  await until(`document.querySelector('[data-confirm]')`, 'confirm');
  await click('[data-confirm]');
  await until(`document.querySelector('[data-link]')`, 'reset link dialog');
  const shown = await text('[data-link]');
  check('the CEO gets a one-time reset link to send to the person', /type=recovery/.test(shown) && state.resetLinks?.some((l) => l.by === AMA && l.for === KOJO), shown);
  const dialogs = await ev(`[...document.querySelectorAll('.modal-layer')].map(d=>d.innerText).join(' | ')`);
  check('the dialog says how to pass it on safely', /privately/.test(dialogs) && /kojo@example\.com/.test(dialogs) && /group chat/.test(dialogs), dialogs.slice(0, 300));
  await shot('05b-reset-link');
  await click('[data-modal-close]');
});

await step('adding an employee by filling in the form', async () => {
  const open = async () => { await send('Page.navigate', { url: `${BASE}#/team` }); await until(`document.querySelector('.toolbar [data-action=add-member]')`, 'Add team member button'); await sleep(500); await click('.toolbar [data-action=add-member]'); await until(`document.querySelector('#member-form')`, 'add member form'); await sleep(300); };
  const picked = (name) => ev(`document.querySelector('#member-form input[name=${name}]:checked')?.value || ''`);
  const made = async (name) => { await until(`document.querySelector('[data-qr] svg')`, `setup link for ${name}`); await ev(`document.querySelector('[data-qr]').closest('.modal-layer').querySelector('[data-modal-close]').click()`); await until(`!document.querySelector('.modal-layer')`, 'the setup link closes'); return state.members.find((m) => m.display_name === name); };
  await open();
  check('with one property, it is ticked already', await ev(`document.querySelectorAll('#member-form [name=propertyIds]:checked').length === 1`));
  await type('#member-form [name=name]', 'Adwoa Form');
  await ev(`document.querySelector('#member-form [name=email]').value = 'not an email'`); // as a browser might autofill
  await click('#member-form [name=role][value=maintenance_officer]');
  await click('[data-submit]');
  const adwoa = await made('Adwoa Form');
  check('name, job role, Create account: the employee is added and gets a setup link', adwoa?.role === 'maintenance_officer' && adwoa.authority === 'member');
  await open();
  await type('#member-form [name=name]', 'Yaa Form');
  await click('#member-form [name=propertyIds]:checked');
  await click('[data-submit]'); await sleep(400);
  check('with no property ticked it says what to do', /Tick at least one property/.test(await text('#member-form [data-field=propertyIds]')));
  await click('#member-form [name=scope][value=all]');
  await click('[data-submit]');
  check('choosing All properties then adds them', Boolean(await made('Yaa Form')));
  // A company with no properties yet can add people too.
  await ev(`(async()=>{const f=await import('/js/components/teamForms.js'); f.openMemberForm({orgId:'no-properties-here'})})()`);
  await until(`document.querySelector('#member-form')`, 'form without properties');
  await click('#member-form [name=role][value=maintenance_officer]'); await sleep(200);
  check('with no properties yet, All properties is chosen and it says why', await picked('scope') === 'all' && /haven’t added any properties yet/.test(await text('#member-form')));
  await sleep(400);
  await shot('05b-member-no-properties');
  await ev(`document.querySelector('#member-form').closest('.modal-layer').querySelector('[data-modal-close]').click()`);
  await until(`!document.querySelector('.modal-layer')`, 'the form closes');
  // Leave the company as it was for the steps below.
  await ev(`(async()=>{const r=await import('/js/services/repository.js'); const d=(await import('/js/services/demoDatabase.js')).db; for (const m of d.team.filter((x)=>/ Form$/.test(x.name))) await r.removeMember(m.id)})()`);
  check('both test employees are removed again', !state.members.some((m) => / Form$/.test(m.display_name)));
});

let efuaLink1 = null;
let efuaLink2 = null;
await step('a new team member gets a setup link and QR code', async () => {
  const setup = await ev(`(async()=>{const r=await import('/js/services/repository.js'); const f=await import('/js/components/teamForms.js'); const org=(await import('/js/services/demoDatabase.js')).db.organisations[0].id;
    await r.createMember(org,{ name:'Efua Mensah', role:'facility_officer', authority:'member', signIn:'pin', scope:'all' }); const s=r.lastSetupCode(); f.openSetupCodeDialog(s); return s})()`);
  efuaLink1 = setup?.link;
  await until(`document.querySelector('[data-qr] svg')`, 'QR code in the setup dialog');
  check('the setup link carries the company, the person and the code', new RegExp(`#join=${KWAHU}\\.[0-9a-f-]{36}\\.${setup?.code}$`).test(efuaLink1 || ''), efuaLink1);
  await sleep(400);
  const png = `${SHOTS}/05c-setup-qr.png`;
  await shot('05c-setup-qr');
  const read = readQr(png);
  check('a real QR reader decodes the code on screen to exactly that link', read.includes(efuaLink1), JSON.stringify(read));
  const dialog = await ev(`[...document.querySelectorAll('.modal-layer')].map(d=>d.innerText).join(' | ')`);
  check('the dialog explains scanning, sending privately, and the code fallback', /camera/.test(dialog) && /direct/.test(dialog) && /group chat/.test(dialog) && /use the code instead/i.test(dialog), dialog.slice(0, 300));
  await click('.modal-layer [data-modal-close]');
  await sleep(300);
  const efua = await ev(`(async()=>(await import('/js/services/demoDatabase.js')).db.team.find(m=>m.name==='Efua Mensah')?.id)()`);
  await send('Page.navigate', { url: `${BASE}#/team/${efua}` });
  await until(`document.querySelector('[data-page-action=code]')`, 'New setup link action');
  check('the action is called “New setup link”', /New setup link/.test(await text('[data-page-action=code]')));
  await click('[data-page-action=code]');
  await until(`document.querySelector('[data-confirm]')`, 'confirm new link');
  check('it warns that anyone signed in as them is signed out', /signed out straight away/.test(await ev(`document.querySelector('.modal-layer:last-of-type')?.innerText || document.body.innerText`)));
  await click('[data-confirm]');
  await until(`document.querySelectorAll('[data-qr] svg').length`, 'new QR');
  await sleep(400);
  await shot('05d-new-setup-qr');
  efuaLink2 = readQr(`${SHOTS}/05d-new-setup-qr.png`).find((l) => l.includes('#join='));
  const efuaUser = state.members.find((m) => m.display_name === 'Efua Mensah')?.user_id;
  check('a new link replaces the old one and signs out anyone using the account', efuaLink2 && efuaLink2 !== efuaLink1 && efuaLink2.endsWith(state.codes[efuaUser]) && state.signedOut?.includes(efuaUser), efuaLink2);
  await click('.modal-layer [data-modal-close]');
});

await step('staff photos and printable ID cards', async () => {
  const efua = docOf(KWAHU).team.find((m) => m.name === 'Efua Mensah');
  await send('Page.navigate', { url: `${BASE}#/team/${efua.id}` });
  await until(`document.querySelector('[data-staff-photo]')`, 'Add photo on a staff profile');
  await ev(`(async()=>{const b=await (await fetch('/assets/images/clients/g29/team/gynette-koranteng-headshot.jpg')).blob(); const t=new DataTransfer(); t.items.add(new File([b],'me.jpg',{type:'image/jpeg'})); const i=document.querySelector('[data-staff-photo]'); i.files=t.files; i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await until(`document.querySelector('[data-crop-save]:not([disabled])')`, 'the photo in its frame');
  await click('[data-crop-save]');
  await until(`document.querySelector('.staff-portrait .avatar__photo')`, 'the photo on the profile');
  const stored = () => docOf(KWAHU).team.find((m) => m.id === efua.id);
  for (let i = 0; i < 40 && !stored().photo; i += 1) await sleep(100);
  check('a staff photo is saved with the team, small', /^data:image\/jpeg/.test(stored().photo || '') && stored().photo.length < 90000, String(stored().photo?.length));
  await sleep(500);
  await shot('05e-staff-photo');
  await click('[data-id-card-link]');
  await until(`document.querySelector('[data-id-card] .id-card__photo')`, 'the ID card');
  const card = await text('[data-id-card]');
  check('the ID card shows the company, name and staff ID', /Kwahu Lettings/.test(card) && /Efua Mensah/.test(card) && card.includes(stored().staffId), card);
  const size = await ev(`(()=>{const r=document.querySelector('.id-card').getBoundingClientRect(); return [r.width, r.height].map((x)=>Math.round(x*25.4/96))})()`);
  check('it is the size of a bank card', size.join() === '54,86', size.join());
  await sleep(500);
  await shot('05f-id-card');
  const print = async (name) => { const r = await send('Page.printToPDF', { printBackground: false, preferCSSPageSize: true }); const pdf = Buffer.from(r.data, 'base64'); writeFileSync(`${SHOTS}/${name}.pdf`, pdf); return (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length; };
  const onePage = await print('05f-id-card');
  check('one card prints on one page', onePage === 1, String(onePage));
  await send('Page.navigate', { url: `${BASE}#/team/all/card` });
  await until(`document.querySelectorAll('[data-id-card]').length > 1`, 'everyone’s cards');
  const many = await ev(`document.querySelectorAll('[data-id-card]').length`);
  const active = await ev(`(async()=>(await import('/js/services/demoDatabase.js')).db.team.filter((m)=>m.status==='active').length)()`);
  await sleep(600); // the page has finished sliding in
  const sheets = await print('05g-id-cards');
  check('everyone active gets a card, three to a page', many === active && sheets === Math.ceil(many / 3), `${many}/${active} on ${sheets}`);
  check('it says who has no photo', await ev(`!!document.querySelector('[data-no-photo]')`) && !/Efua/.test(await text('[data-no-photo]')));
});

await step('removing someone from the company', async () => {
  const kojo = await ev(`(async()=>(await import('/js/services/demoDatabase.js')).db.team.find(m=>m.userId==='${KOJO}')?.id)()`);
  await send('Page.navigate', { url: `${BASE}#/team/${kojo}` });
  await until(`/Kojo/.test(document.querySelector('#view h1')?.innerText||'') && document.querySelector('[data-page-action=remove]')`, 'Remove action for the CEO');
  await click('[data-page-action=remove]');
  await until(`document.querySelector('[data-confirm]')`, 'confirm removal');
  const warning = await ev(`[...document.querySelectorAll('.modal-layer')].map(d=>d.innerText).join(' ')`);
  check('removing explains it is immediate and records stay', /straight away/.test(warning) && /all stay/.test(warning) && /changed or deleted/.test(warning) && /Suspend instead/.test(warning), warning.slice(0, 200));
  await click('[data-confirm]');
  await until(`location.hash === '#/team' && document.querySelector('#view h1')`, 'back on the team page');
  await sleep(800);
  check('the CEO removes them: gone from the server and the team list', state.removed?.includes(KOJO) && !state.members.some((m) => m.user_id === KOJO) && !/Kojo Asante/.test(await text('#view')));
  const me = await ev(`(async()=>{const d=(await import('/js/services/demoDatabase.js')).db; const r=await import('/js/services/repository.js'); const ama=d.team.find(m=>m.userId==='${AMA}'); return r.canRemoveMember(ama.id)})()`);
  check('nobody is offered “Remove” on themselves', me === false);
});

await step('changes by a colleague appear without reloading', async () => {
  // A colleague (another device) saves: the server copy moves ahead.
  const w = state.workspaces[state.companies[0].id];
  const st = w.sections.structure;
  st.data = JSON.parse(JSON.stringify(st.data).replace('Osu Court', 'Osu Court Annex'));
  st.version += 1; w.version += 1;
  await send('Page.navigate', { url: `${BASE}#/properties` });
  await sleep(800);
  await ev(`window.dispatchEvent(new Event('focus')); 1`); // as when the person comes back to the tab
  await until(`/Osu Court Annex/.test(document.querySelector('#view')?.innerText || '')`, 'colleague’s change on screen', 8000);
  check('a colleague’s saved change shows on an open page without reloading', true);
  const saves = state.saves;
  await ev(`(async()=>{const r=await import('/js/services/repository.js'); const org=(await import('/js/services/demoDatabase.js')).db.organisations[0].id; await r.createProperty(org,{ name:'Dzorwulu House', type:'house', address:'4 Dzorwulu Road', area:'Dzorwulu', city:'Accra', region:'Greater Accra', owner:'Kwahu Lettings', manager:'Ama Mensah', ownershipType:'company' }); return 1})()`);
  await sleep(1600);
  const saved = JSON.stringify(docOf(state.companies[0].id));
  check('the next save builds on the colleague’s version (no conflict, nothing lost)', state.saves > saves && saved.includes('Osu Court Annex') && saved.includes('Dzorwulu House'));
});

await step('conflict banner', async () => {
  { const w = state.workspaces[state.companies[0].id]; w.version += 5; for (const sec of SECTIONS) w.sections[sec].version += 5; } // someone else saved
  await ev(`(async()=>{const r=await import('/js/services/repository.js'); const org=(await import('/js/services/demoDatabase.js')).db.organisations[0].id; await r.createProperty(org,{ name:'Labone Flats', type:'apartments', address:'3 Cantonments Road', area:'Labone', city:'Accra', region:'Greater Accra', owner:'Kwahu Lettings', manager:'Ama Mensah', ownershipType:'company' }); return 1})()`);
  await until(`document.querySelector('.sync-banner:not([hidden])')`, 'sync banner', 6000);
  check('a save conflict shows a reload banner instead of failing silently', /reload/i.test(await text('.sync-banner')));
  await shot('05-conflict-banner');
  await reloadApp();
});

await step('no demo once you have a company', async () => {
  // A demo Ama made before her company was approved: closed to her now.
  const oldDemo = uuid();
  state.companies.push({ id: oldDemo, name: 'Sankofa Homes (Demo)', city: 'Accra', currency: 'GHS', is_demo: true, status: 'active', created_by: state.users[0].id });
  state.members.push({ company_id: oldDemo, user_id: state.users[0].id, email: state.users[0].email, role: 'owner', authority: 'ceo', sign_in: 'email', status: 'active' });
  await reloadApp();
  await click('[data-action=profile]');
  await until(`document.querySelector('.popover')`, 'profile menu');
  const menu = await ev(`document.querySelector('.popover')?.innerText || ''`);
  check('a CEO with a company is offered no demo, and an earlier demo is not listed', !(await ev(`!!document.querySelector('[data-profile-action=add-demo]')`)) && !/Sankofa/.test(menu) && !/Sankofa/.test(await text('.sidebar')), menu.slice(0, 200));
  await click('[data-action=profile]');
  state.members = state.members.filter((m) => m.company_id !== oldDemo);
  state.companies = state.companies.filter((c) => c.id !== oldDemo);
});

await step('CEO changes what a job role can do', async () => {
  await send('Page.navigate', { url: `${BASE}#/team` });
  await until(`document.querySelector('[data-edit-role="facility_officer"]')`, 'edit role button', 15000);
  check('the CEO can edit job roles but not Owner', !(await ev(`!!document.querySelector('[data-edit-role="owner"]')`)));
  await click('[data-edit-role="facility_officer"]');
  await until(`document.querySelector('#role-form select[name=finance]')`, 'role dialog');
  await ev(`(()=>{const s=document.querySelector('#role-form select[name=finance]'); s.value='view'; s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await shot('06b-role-edit');
  await click('[form=role-form][type=submit]');
  await until(`!document.querySelector('#role-form')`, 'role saved', 10000);
  await until(`/Changed for your company/.test(document.querySelector('#view')?.innerText||'')`, 'changed badge', 10000);
  const saved = docOf(state.companies[0].id).rolePermissions;
  check('the change is saved with the company’s settings and marked “Changed for your company”', saved?.facility_officer?.finance === 'view', JSON.stringify(saved));
  await click('[data-edit-role="facility_officer"]');
  await until(`document.querySelector('[data-reset]')`, 'reset button');
  await click('[data-reset]');
  await until(`!document.querySelector('#role-form')`, 'role reset', 10000);
  await sleep(600);
  check('reset to FIE’s defaults removes the change', !docOf(state.companies[0].id).rolePermissions?.facility_officer);
  // One person's access.
  const yawId = await ev(`(async()=>(await import('/js/services/demoDatabase.js')).db.team.find(m=>m.userId==='${YAW}')?.id)()`);
  await send('Page.navigate', { url: `${BASE}#/team/${yawId}` });
  await until(`document.querySelector('[data-action="edit-access"]')`, 'edit access button', 15000);
  await click('[data-action="edit-access"]');
  await until(`document.querySelector('#member-access-form select[name=finance]')`, 'access dialog');
  await ev(`(()=>{const s=document.querySelector('#member-access-form select[name=finance]'); s.value='view';})()`);
  await click('[form=member-access-form][type=submit]');
  await until(`!document.querySelector('#member-access-form')`, 'access saved', 10000);
  await until(`/Set for this person/.test(document.querySelector('#view')?.innerText||'')`, 'person badge', 10000);
  const rec = docOf(state.companies[0].id).team.find((m) => m.userId === YAW);
  check('the CEO changes one person’s access; only the difference is saved', JSON.stringify(rec?.accessOverride) === JSON.stringify({ finance: 'view' }), JSON.stringify(rec?.accessOverride));
  await shot('06c-person-access');
  await click('[data-action="edit-access"]');
  await until(`document.querySelector('#member-access-form [data-reset], .modal-layer [data-reset]')`, 'reset button');
  await click('.modal-layer [data-reset]');
  await until(`!document.querySelector('#member-access-form')`, 'access reset', 10000);
  await sleep(600);
  check('…and “Use the job role’s access” removes it', !docOf(state.companies[0].id).team.find((m) => m.userId === YAW)?.accessOverride);
});

await step('pilot admin', async () => {
  // A company's CEO never gets the developer console, even if their account
  // were put on the admin list by mistake (migration 0011).
  state.admins.add(AMA);
  await reloadApp();
  await click('[data-action=profile]');
  await sleep(500);
  check('a CEO’s menu has no Pilot administration', !/Pilot administration|Console/.test(await ev(`document.querySelector('.popover')?.innerText || ''`)));
  await ev(`document.querySelector('.popover') && document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  check('…and a CEO on the admin list by mistake still can’t use admin functions', await ev(`(async()=>{const r=await fetch('${SUPA}/rest/v1/rpc/admin_overview',{method:'POST',headers:{apikey:'x',Authorization:'Bearer tok-${AMA}','Content-Type':'application/json'},body:'{}'}); return r.status >= 400})()`));
  state.admins.delete(AMA);
  // The developer's own account: in no company, opens the FIE Console at /admin.
  state.users.push({ id: DEV, email: 'dev@example.com', password: 'Dev-password-2026' });
  state.admins.add(DEV);
  await ev(`window.__stale = true`);
  await send('Page.navigate', { url: `${BASE}admin` });
  await until(`!window.__stale && window.__fieBooted && /can’t open the FIE Console/.test(document.querySelector('.signin')?.innerText||'')`, 'CEO refused at /admin', 20000);
  check('a CEO who opens /admin is told the console isn’t for company accounts', true);
  await ev(`window.__stale = true`);
  await click('.signin [data-signout]');
  await until(`!window.__stale && location.pathname === '/' && window.__fieBooted`, 'website after signing out at /admin', 15000);
  check('signing out at /admin goes back to the website', true);
  await ev(`window.__stale = true`);
  await send('Page.navigate', { url: `${BASE}admin` });
  await until(`!window.__stale && document.querySelector('.signin form [name=password]')`, 'console sign-in', 15000);
  check('/admin has its own developer sign-in (no company/PIN sign-in, no access requests)', /FIE Console/.test(await text('.signin')) && await ev(`!document.querySelector('.signin [data-team]') && !document.querySelector('.signin [data-register]')`) && await ev(`location.pathname === '/admin'`));
  await type('[name=email]', 'dev@example.com'); await type('[name=password]', 'Dev-password-2026');
  await click('.signin__submit');
  await until(`/Dashboard/.test(document.querySelector('.console__main h1')?.innerText||'')`, 'FIE Console', 20000);
  check('the developer account opens the FIE Console, not a company workspace', await ev(`!!document.querySelector('.console__bar') && /FIE Console/.test(document.querySelector('.console__bar').innerText) && getComputedStyle(document.querySelector('.app')).display === 'none'`));
  await sleep(700);
  check('…and the sign-in screen is gone', await ev(`!document.querySelector('.signin') || getComputedStyle(document.querySelector('.signin')).display === 'none'`));
  check('Administration opens on its Dashboard, with the waiting requests counted in the menu', /Requests\s*1/.test(await text('.admin-nav')) && /Developers/.test(await text('.admin-nav')) && /Access list/.test(await text('.admin-nav')), await text('.admin-nav'));
  await until(`/Needs your attention/.test(document.querySelector('.console__main')?.innerText||'') && /asking to join/.test(document.querySelector('.console__main')?.innerText||'')`, 'dashboard');
  check('the dashboard shows figures and what needs attention', /Companies/.test(await text('.admin-kpis')) && /Requests waiting/.test(await text('.admin-kpis')) && /Companies at a glance/.test(await text('.console__main')));
  await sleep(1600); await shot('07a-admin-dashboard');
  check('nothing says “Pilot administration” or “Pilot access” any more', !/Pilot administration|Pilot access/.test(await text('.console')));
  await click('[data-tab=companies]');
  await until(`/Kwahu Lettings/.test(document.querySelector('.console__main')?.innerText||'')`, 'companies tab');
  check('a pilot admin sees companies with counts', /Kwahu Lettings/.test(await text('.console__main')) && /Properties/.test(await text('.console__main')));
  check('PIN team members get “New setup link”, email users “Reset link”', await ev(`!!document.querySelector('[data-act="setup-link"][data-user="${YAW}"]') && !document.querySelector('[data-act="reset-link"][data-user="${YAW}"]') && !!document.querySelector('[data-act="reset-link"]')`));
  const yawBefore = { code: state.codes[YAW], pinSet: state.members.find((m) => m.user_id === YAW)?.pin_set, password: state.users.find((u) => u.id === YAW)?.password, signedOut: [...(state.signedOut || [])] };
  await click(`[data-act="setup-link"][data-user="${YAW}"]`);
  await until(`document.querySelector('.modal-layer [data-confirm], .modal-layer .btn--primary')`, 'confirm');
  await click('.modal-layer .btn--primary');
  await until(`document.querySelector('.modal-layer [data-qr]')`, 'setup link dialog', 10000);
  const adminLink = await ev(`[...document.querySelectorAll('.modal-layer')].map(l=>l.textContent).join(' | ')`);
  check('the platform owner gets a setup link with a QR code for that company', /Kwahu Lettings/.test(adminLink) && /Setup link for Yaw/.test(adminLink), adminLink.slice(-400));
  await ev(`document.querySelectorAll('.modal-layer [data-modal-close]').forEach(b=>b.click())`);
  await sleep(400);
  // Put Yaw back as he was, for the sign-in steps below.
  state.codes[YAW] = yawBefore.code; state.signedOut = yawBefore.signedOut;
  Object.assign(state.members.find((m) => m.user_id === YAW), { pin_set: yawBefore.pinSet });
  Object.assign(state.users.find((u) => u.id === YAW), { password: yawBefore.password });
  check('“Make CEO” is offered for people who aren’t CEOs, not for a CEO', await ev(`!!document.querySelector('[data-act="make-ceo"][data-user="${YAW}"]') && !document.querySelector('[data-act="make-ceo"][data-user="${AMA}"]')`));
  const yawRole = { ...state.members.find((m) => m.user_id === YAW && m.company_id === KWAHU) };
  await click(`[data-act="make-ceo"][data-user="${YAW}"]`);
  await until(`document.querySelector('#make-ceo-form')`, 'make CEO dialog');
  const ceoDialog = await ev(`document.querySelector('.modal-layer')?.textContent || ''`);
  check('the Make CEO dialog asks for proof and names the current CEO', /proof/.test(ceoDialog) && /Ama Mensah/.test(ceoDialog) && /Suspend/.test(ceoDialog), ceoDialog.slice(0, 300));
  await ev(`(()=>{const f=document.querySelector('#make-ceo-form'); f.elements.reason.value='sad'; f.requestSubmit(); return 1})()`);
  await sleep(400);
  check('…a reason is required', !state.madeCeo && /at least 10 characters/.test(await ev(`document.querySelector('#make-ceo-form')?.textContent || ''`)));
  await ev(`(()=>{const f=document.querySelector('#make-ceo-form'); f.elements.reason.value='CEO passed away; death certificate seen'; f.requestSubmit(); return 1})()`);
  await until(`!document.querySelector('#make-ceo-form')`, 'make CEO done', 8000);
  check('the platform owner appoints a new CEO, with the reason sent to the server', state.madeCeo?.user === YAW && /death certificate/.test(state.madeCeo?.reason || '') && memberOf({ id: YAW }, KWAHU)?.authority === 'ceo');
  Object.assign(state.members.find((m) => m.user_id === YAW && m.company_id === KWAHU), { authority: yawRole.authority, role: yawRole.role });
  // Company tools: search, rename, export.
  await type('[data-filter=companies]', 'kwahu');
  check('companies can be searched', await ev(`(()=>{const cards=[...document.querySelectorAll('[data-company-card]')]; const shown=cards.filter(e=>e.offsetParent!==null); return shown.length>0 && shown.every(e=>/kwahu/.test(e.dataset.search))})()`));
  await type('[data-filter=companies]', 'zzz-nothing');
  check('…and non-matching companies really disappear from the screen', await ev(`[...document.querySelectorAll('[data-company-card]')].every(e=>e.offsetParent===null)`));
  await type('[data-filter=companies]', 'zzz-nothing');
  check('…and say so when nothing matches', await ev(`!document.querySelector('[data-filter-empty=companies]').hidden`));
  await type('[data-filter=companies]', '');
  await click(`[data-act=rename][data-id="${KWAHU}"]`);
  await until(`document.querySelector('#rename-form')`, 'rename dialog');
  await ev(`(()=>{const f=document.querySelector('#rename-form'); f.elements.name.value='Kwahu Lettings & Sales'; f.requestSubmit(); return 1})()`);
  await until(`!document.querySelector('#rename-form') && /Kwahu Lettings & Sales/.test(document.querySelector('.console__main')?.innerText||'')`, 'renamed', 8000);
  check('the developer can rename a company', state.companies.find((c) => c.id === KWAHU).name === 'Kwahu Lettings & Sales');
  await click(`[data-act=export][data-id="${KWAHU}"]`);
  await until(`document.querySelector('#export-form')`, 'export dialog');
  await ev(`(()=>{window.__dl=null; const o=HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click=function(){ if(this.download){ window.__dl=this.download; return; } return o.call(this); }; const f=document.querySelector('#export-form'); f.elements.reason.value='short'; f.requestSubmit(); return 1})()`);
  await sleep(400);
  check('exporting a company’s data needs a reason', !state.exported && /at least 10 characters/.test(await ev(`document.querySelector('#export-form')?.textContent || ''`)));
  await ev(`(()=>{const f=document.querySelector('#export-form'); f.elements.reason.value='The CEO asked for a copy of their data'; f.requestSubmit(); return 1})()`);
  await until(`window.__dl`, 'export download', 8000);
  check('…then downloads a file, with the reason sent to the server', /^fie-kwahu-lettings-sales-\d{4}-\d\d-\d\d\.json$/.test(await ev(`window.__dl`)) && /copy of their data/.test(state.exported?.reason || ''), await ev(`window.__dl`));
  await click(`[data-act=history][data-id="${KWAHU}"]`);
  await until(`/Data exported by FIE/.test(document.querySelector('.modal-layer')?.innerText||'')`, 'company history', 8000);
  check('a company’s history shows the export, the rename and the new CEO, with the reason', await ev(`(()=>{const t=document.querySelector('.modal-layer').innerText; return /Company renamed/.test(t) && /Made CEO by FIE/.test(t) && /death certificate/.test(t)})()`));
  await ev(`document.querySelectorAll('.modal-layer [data-modal-close]').forEach(b=>b.click())`);
  await sleep(300);
  state.companies.find((c) => c.id === KWAHU).name = 'Kwahu Lettings'; // later steps sign in by this name
  // People: everyone in every company, searchable.
  await click('[data-tab=people]');
  await until(`document.querySelector('[data-filter=people]')`, 'people tab');
  await type('[data-filter=people]', 'yaw');
  check('People lists everyone and can be searched', await ev(`(()=>{const rows=[...document.querySelectorAll('tr[data-search]')]; const shown=rows.filter(r=>!r.hidden); return rows.length > 2 && shown.length >= 1 && shown.every(r=>/yaw/.test(r.dataset.search))})()`));
  await ev(`(()=>{const s=document.querySelector('[data-people-show]'); s.value='ceo'; s.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
  await type('[data-filter=people]', '');
  check('…and filtered to CEOs', await ev(`[...document.querySelectorAll('tr[data-search]')].filter(r=>!r.hidden).every(r=>r.dataset.tags.split(' ').includes('ceo'))`));
  // Activity log.
  await click('[data-tab=activity]');
  await until(`/Company renamed/.test(document.querySelector('.console__main')?.innerText||'')`, 'activity log');
  check('the activity log lists sensitive actions with plain names', /Data exported by FIE/.test(await text('.console__main')) && /Made CEO by FIE/.test(await text('.console__main')));
  // Developers.
  await click('[data-tab=developers]');
  await until(`document.querySelector('[data-act=add-developer]')`, 'developers tab');
  check('Developers lists who can open the console; you can’t remove yourself', /dev@example\.com/.test(await text('.console__main')) && /You/.test(await text('.console__main')) && await ev(`!document.querySelector('[data-act=remove-developer]')`));
  await click('[data-act=add-developer]');
  await until(`document.querySelector('#developer-form')`, 'add developer dialog');
  await ev(`(()=>{const f=document.querySelector('#developer-form'); f.elements.email.value='ama@example.com'; f.requestSubmit(); return 1})()`);
  await until(`/belongs to a company|in a company/i.test(document.querySelector('#developer-form')?.textContent||'')`, 'company account refused', 8000);
  check('a company account can’t be made a developer', ![...state.admins].includes(AMA));
  await ev(`(()=>{const f=document.querySelector('#developer-form'); f.elements.email.value='kofi.dev@example.com'; f.requestSubmit(); return 1})()`);
  await until(`!document.querySelector('#developer-form') && /kofi\.dev@example\.com/.test(document.querySelector('.modal-layer')?.innerText||'')`, 'developer link', 8000);
  const newDev = state.users.find((x) => x.email === 'kofi.dev@example.com');
  check('a new developer gets a one-time link to choose a password', !!newDev && state.admins.has(newDev.id) && /invite-/.test(await ev(`document.querySelector('.modal-layer')?.innerText||''`)));
  await ev(`document.querySelectorAll('.modal-layer [data-modal-close]').forEach(b=>b.click())`);
  await until(`document.querySelector('[data-act=remove-developer]')`, 'new developer listed', 8000);
  await click('[data-act=remove-developer]');
  await until(`document.querySelector('.modal-layer .btn--danger')`, 'confirm remove');
  await click('.modal-layer .btn--danger');
  await until(`!document.querySelector('[data-act=remove-developer]')`, 'developer removed', 8000);
  check('…and can be removed again (recorded)', !state.admins.has(newDev.id) && state.audit.some((a) => a.action === 'developer.removed'));
  await viewport(390, 844, true);
  await sleep(500);
  check('Administration fits a phone (menu scrolls sideways inside itself)', !(await overflow()));
  await shot('08-admin-phone');
  await viewport(1440, 960);
  await click('[data-tab=feedback]');
  await sleep(1500);
  if (!/deposit/.test(await text('.console__main'))) console.log('   debug admin feedback:', (await text('.console__main')).slice(0, 400).replace(/\n/g, ' | '), 'feedback rows in mock:', state.feedback.length);
  await until(`/deposit/.test(document.querySelector('.console__main')?.innerText||'')`, 'feedback tab');
  check('feedback is listed for the admin', true);
  await click('[data-tab=requests]');
  await until(`/Adenta Rentals/.test(document.querySelector('.console__main')?.innerText||'')`, 'requests tab');
  check('the platform owner sees waiting registration requests', /Esi Owusu/.test(await text('.console__main')) && /esi@example\.com/.test(await text('.console__main')));
  await click('[data-tab=companies]');
  await sleep(800);
  await shot('07-administration');
  // Back to the CEO for the steps below.
  await ev(`window.__stale = true`);
  await send('Page.navigate', { url: BASE + '#/' });
  await until(`!window.__stale && location.pathname === '/admin' && document.querySelector('.console__bar')`, 'developer sent to /admin', 20000);
  check('the developer account opening the main address is taken to /admin', true);
  await ev(`window.__stale = true`);
  await click('[data-console=signout]');
  await until(`!window.__stale && location.pathname === '/' && !document.querySelector('.console__bar') && (document.querySelector('.home') || document.querySelector('.signin form'))`, 'website after console sign-out', 15000);
  check('signing out of the FIE Console goes back to the website, signed out', !(await ev(`/Open FIE Console|Open dashboard/.test(document.body.innerText)`)));
  await send('Page.navigate', { url: BASE + '#/' });
  await ev(`window.__stale = true`);
  await send('Page.reload');
  await until(`!window.__stale && document.querySelector('.signin form')`, 'main sign-in', 15000);
  if (await ev(`!document.querySelector('.signin form [name=password]')`)) await click('[data-email]');
  await until(`document.querySelector('.signin form [name=password]')`, 'email form');
  await type('[name=email]', 'ama@example.com'); await type('[name=password]', 'Correct-horse-1');
  await click('.signin__submit');
  await until(`window.__fieBooted && document.querySelector('#view h1')`, 'CEO back in their company', 20000);
});

await step('phone widths', async () => {
  await viewport(390, 844, true);
  for (const path of ['#/', '#/settings', '#/properties']) {
    await send('Page.navigate', { url: BASE + path });
    await sleep(1400);
    check(`no sideways scroll on a phone: ${path}`, !(await overflow()));
  }
  await menuItem('feedback');
  await until(`document.querySelector('#feedback-form')`, 'feedback form phone');
  check('feedback form fits a phone', !(await overflow()));
  await sleep(900);
  await shot('09-feedback-phone');
});

await step('signed in, the main address still shows the website', async () => {
  await viewport(1440, 960);
  await ev(`window.__stale = true`);
  await ev(`localStorage.setItem('fie.app-icon.app', JSON.stringify({ company: '${KWAHU}', version: 'abc' }))`); // as after using a company with a logo
  await send('Page.navigate', { url: BASE });
  await until(`!window.__stale && document.querySelector('.home.is-in')`, 'website when signed in', 15000);
  check('the website keeps FIE’s own icon, even signed in to a company with a logo', await ev(`[...document.querySelectorAll('link[rel=icon], link[rel=apple-touch-icon], link[rel=manifest]')].every((l) => l.getAttribute('href').startsWith('/assets/icons/'))`));
  check('signed in, the website offers “Open dashboard” instead of Log in', /Open dashboard/.test(await text('.home-nav')) && !/Request a demo/.test(await text('.home-nav')));
  await click('.home-nav [data-choose=signin]');
  await until(`window.__fieBooted && document.querySelector('#view h1') && !document.querySelector('.home')`, 'dashboard from the website', 20000);
  check('“Open dashboard” opens the company’s dashboard', true);
  await viewport(390, 844, true);
});

await step('sign out', async () => {
  await send('Page.navigate', { url: BASE + '#/' });
  await until(`document.querySelector('#view h1')`, 'app');
  await ev(`localStorage.setItem('fie.app-icon.app', JSON.stringify({ company: '${KWAHU}', version: 'abc' }))`); // as after using a company with a logo
  await menuItem('signout');
  await until(`document.querySelector('.signin form [name=password]')`, 'sign-in after sign-out', 15000);
  check('signed out, the icon is FIE’s again and the company’s is forgotten', await ev(`[...document.querySelectorAll('link[rel=icon], link[rel=apple-touch-icon], link[rel=manifest]')].every((l) => l.getAttribute('href').startsWith('/assets/icons/'))`) && !(await ev(`localStorage.getItem('fie.app-icon.app')`)));
  check('signing out returns to the sign-in screen', true);
  check('the sign-in screen carries the company’s name this device signs in to', /Kwahu Lettings/.test(await text('.signin__company')));
  check('no session or company data is left in storage', await ev(`!localStorage.getItem('fie.auth') && !sessionStorage.getItem('fie.auth') && !JSON.stringify(localStorage).includes('Osu Court')`));
  await shot('10-signin-phone');
  check('sign-in fits a phone', !(await overflow()));
});

await step('password recovery', async () => {
  await click('[data-forgot]');
  await until(`/Reset your password/.test(document.querySelector('.signin')?.innerText||'')`, 'reset screen');
  await type('[name=email]', 'ama@example.com');
  await click('.signin__submit');
  await until(`!document.querySelector('.signin__note').hidden`, 'reset confirmation');
  check('a reset request gets a neutral confirmation (no account discovery)', /If there is an FIE account/.test(await text('.signin__note')) && state.recoverRequests?.includes('ama@example.com'));
  const id = state.users[0].id;
  await ev(`window.__stale = true`);
  await send('Page.navigate', { url: `${BASE}#access_token=tok-${id}&refresh_token=ref-${id}&expires_in=3600&token_type=bearer&type=recovery` });
  await until(`!window.__stale && document.querySelector('.signin [name=confirm]')`, 'choose password screen (link opened in the same tab)');
  check('the reset link opens “Choose a new password” and is removed from the address bar', !(await ev(`location.hash.includes('access_token')`)));
  await type('[name=password]', 'short'); await type('[name=confirm]', 'short');
  await click('.signin__submit');
  await until(`!document.querySelector('.signin__error').hidden`, 'weak password error');
  check('a weak password is refused with the rule explained', /10 characters/.test(await text('.signin__error')));
  await type('[name=password]', 'New-password-2026'); await type('[name=confirm]', 'New-password-2026');
  await click('.signin__submit');
  await until(`window.__fieBooted && document.querySelector('#view h1')`, 'app after password reset', 20000);
  check('the new password is saved and the person is signed in', state.users[0].password === 'New-password-2026');
});

await step('demo first, then request my own company', async () => {
  state.users.push({ id: '00000000-0000-4000-8000-000000000002', email: 'kofi@example.com', password: 'Kofi-password-1' });
  state.access.add('kofi@example.com');
  await ev(`localStorage.clear(); sessionStorage.clear(); window.__stale = true`);
  await send('Page.navigate', { url: BASE });
  await throughHome();
  await until(`document.querySelector('.signin form [name=company]')`, 'sign-in for second user', 15000);
  await click('[data-email]');
  await until(`document.querySelector('.signin form [name=password]')`, 'email form');
  await type('[name=email]', 'kofi@example.com'); await type('[name=password]', 'Kofi-password-1');
  await click('.signin__submit');
  await until(`document.querySelector('[data-request]')`, 'no-company screen');
  check('someone without a company is offered “Request access” (no self-made companies)', /isn’t part of a company/.test(await text('.signin')) && await ev(`!!document.querySelector('[data-demo]')`));
  await shot('11-request-or-demo');
  await click('[data-demo]');
  await until(`window.__fieBooted && document.querySelector('#view h1') && /Sankofa/.test(document.documentElement.innerText)`, 'demo company open', 25000);
  await sleep(500);
  const demo = state.companies.find((c) => c.is_demo);
  const data = demo ? JSON.stringify(docOf(demo.id)) : '{}';
  check('the demo company is created separately with sample GHS data', demo && data.includes('Cantonments Court') && !data.includes('Osu Court') && !data.includes('"USD"'), `demo ${!!demo}`);
  check('the real companies gained no sample records', !JSON.stringify(docOf(state.companies[0].id)).includes('Cantonments Court'));
  check('the demo company is clearly labelled', /demo/i.test(await text('.sidebar')) || /demo/i.test(await text('#topbar')) || /demo/i.test(await text('.demo-strip')));
  await shot('06-demo-company');
  await send('Page.navigate', { url: `${BASE}#/settings` });
  await until(`document.querySelector('#settings-data')`, 'settings');
  check('a demo company offers a reset', await ev(`!!document.querySelector('[data-action=reset-data]')`));
  await send('Page.navigate', { url: `${BASE}#/` });
  await sleep(500);
  await menuItem('create-company');
  await until(`document.querySelector('#company-form')`, 'company form');
  check('the company form asks to send a request, not to create', /Send request/.test(await text('.modal-layer')));
  await shot('12-request-company');
  await type('#company-form [name=name]', 'Boateng Estates');
  await type('#company-form [name=city]', 'Kumasi');
  await click('[form=company-form][type=submit]');
  await until(`!document.querySelector('#company-form')`, 'request sent', 10000);
  const req = state.requests.find((r) => r.company_name === 'Boateng Estates');
  check('the request reaches the FIE team with the signed-in email; no company is created', req && req.email === 'kofi@example.com' && !state.companies.some((c) => c.name === 'Boateng Estates'), JSON.stringify(req));
});

await step('team sign-in: company → name → setup code → PIN', async () => {
  await viewport(1440, 960);
  await menuItem('signout');
  await ev(`localStorage.clear(); sessionStorage.clear(); window.__stale = true`);
  await send('Page.navigate', { url: BASE });
  await throughHome();
  await until(`document.querySelector('.signin form [name=company]')`, 'team sign-in', 15000);
  await type('[name=company]', 'Nowhere Homes');
  await click('.signin__submit');
  await until(`!document.querySelector('.signin__error').hidden`, 'unknown company error');
  check('an unknown company name gets a clear message', (await text('.signin__error')).length > 5, await text('.signin__error'));
  await type('[name=company]', 'kwahu lettings');
  await click('.signin__submit');
  await until(`document.querySelector('[data-person]')`, 'team list');
  const list = await text('.signin__people');
  check('the team list shows PIN members by first name and initial only', /Yaw B\./.test(list) && !/Ama/.test(list) && !/@/.test(list), list);
  await shot('13-pick-person');
  await click('[data-person]');
  await until(`document.querySelector('.signin [name=code]')`, 'setup screen');
  await type('[name=code]', 'abcdefgh'); await type('[name=pin]', '123456'); await type('[name=confirm]', '123456');
  await click('.signin__submit');
  await until(`!document.querySelector('.signin__error').hidden`, 'weak PIN error');
  check('an easy PIN is refused', /too easy to guess/.test(await text('.signin__error')), await text('.signin__error'));
  await type('[name=pin]', '482913'); await type('[name=confirm]', '482913');
  await shot('14-set-pin');
  await click('.signin__submit');
  await until(`window.__fieBooted && document.querySelector('#view h1')`, 'app after PIN setup', 25000);
  await sleep(600);
  check('the team member is signed in to their company', state.members.find((m) => m.user_id === YAW).pin_set && /Kwahu Lettings/.test(await text('#view')) && /Yaw/.test(await text('#view')));
  check('the hidden sign-in address is never shown or stored', !/members\.fie/.test(await ev(`document.documentElement.innerText + JSON.stringify(localStorage)`)));
  const nav = await text('.sidebar');
  check('a facility officer is not shown Finance', /Maintenance/.test(nav) && !/Finance/.test(nav), nav.slice(0, 300));
  await shot('15-team-member-in');
  await menuItem('signout');
  await until(`document.querySelector('.signin [name=pin]') && !document.querySelector('.signin [name=code]')`, 'remembered PIN screen', 15000);
  check('signing out on their own device returns straight to their PIN', /Hello, Yaw/.test(await text('.signin')));
  await type('[name=pin]', '000999');
  await ev(`document.querySelector('.signin form').requestSubmit(); 1`);
  await until(`!document.querySelector('.signin__error').hidden`, 'wrong PIN error');
  check('a wrong PIN says how many tries are left', /4 tries left/.test(await text('.signin__error')), await text('.signin__error'));
  await ev(`(()=>{const p=document.querySelector('[name=pin]'); p.value='482913'; p.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
  await until(`window.__fieBooted && document.querySelector('#view h1')`, 'app after PIN sign-in', 25000);
  check('six digits sign the team member in straight away', true);
  await viewport(390, 844, true);
  await sleep(600);
  check('a team member’s app fits a phone', !(await overflow()));
});

await step('a setup link opens straight on “choose your PIN”', async () => {
  await viewport(390, 844, true);
  await menuItem('signout');
  await until(`document.querySelector('.signin [name=pin], .signin [name=company]')`, 'signed out', 15000);
  await ev(`localStorage.clear(); sessionStorage.clear(); window.__stale = true`);
  await send('Page.navigate', { url: efuaLink1 });
  await until(`!window.__stale && document.querySelector('.signin [name=pin]')`, 'join screen from the old link', 15000);
  check('the link is removed from the address bar at once', !(await ev(`location.href.includes('join=')`)));
  await type('[name=pin]', '904716'); await type('[name=confirm]', '904716');
  await click('.signin__submit');
  await until(`!document.querySelector('.signin__error').hidden`, 'old link refused');
  check('a replaced link is refused with a clear message', /already been used or has expired/.test(await text('.signin__error')), await text('.signin__error'));
  // Leave the page completely first, so the new link is a fresh start.
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(300);
  await send('Page.navigate', { url: efuaLink2 });
  await until(`!window.__stale && /Hi Efua, choose your PIN/.test(document.querySelector('.signin')?.innerText||'')`, 'join screen from the new link', 15000);
  check('the new link greets them by name: no company, list or code to type', /Hi Efua, choose your PIN/.test(await text('.signin')) && !(await ev(`!!document.querySelector('.signin [name=code], .signin [name=company]')`)));
  await shot('16-join-phone');
  check('the join screen fits a phone', !(await overflow()));
  await type('[name=pin]', '904716'); await type('[name=confirm]', '904716');
  await click('.signin__submit');
  await until(`window.__fieBooted && document.querySelector('#view h1')`, 'app after join', 25000);
  check('they are signed in to the company', /Efua/.test(await text('#view')));
});

await step('personal device: next time straight to the PIN', async () => {
  await menuItem('signout');
  await until(`document.querySelector('.signin [name=pin]')`, 'PIN screen after sign-out', 15000);
  check('the device remembers them: “Hello, Efua”, PIN only', /Hello, Efua/.test(await text('.signin')) && !(await ev(`!!document.querySelector('.signin [name=company]')`)));
  await shot('17-remembered-pin');
  await ev(`(()=>{const p=document.querySelector('[name=pin]'); p.value='904716'; p.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
  await until(`window.__fieBooted && document.querySelector('#view h1')`, 'app after PIN only', 25000);
  check('six digits and they are in', true);
  check('the session is kept (stay signed in on a personal device)', await ev(`!!localStorage.getItem('fie.auth')`));
});

await step('shared device: nobody remembered, no lasting session', async () => {
  await menuItem('signout');
  await until(`document.querySelector('.signin [name=pin]')`, 'PIN screen', 15000);
  await ev(`document.querySelector('[name=shared]').click(); 1`);
  await ev(`(()=>{const p=document.querySelector('[name=pin]'); p.value='904716'; p.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
  await until(`window.__fieBooted && document.querySelector('#view h1')`, 'app on a shared device', 25000);
  check('on a shared device the person is forgotten and the session ends with the tab', !(await ev(`localStorage.getItem('fie.team-person')`)) && !(await ev(`localStorage.getItem('fie.auth')`)) && await ev(`!!sessionStorage.getItem('fie.auth')`));
  await menuItem('signout');
  await until(`document.querySelector('.signin form [name=company]')`, 'company sign-in on a shared device', 15000);
  check('after signing out, the next person starts from the company name', !/Efua/.test(await text('.signin')));
  await shot('18-shared-device');
});

const serious = errors.filter((e) => !/workspace_conflict|Failed to load resource|status of 4\d\d/.test(e));
check('no unexpected console errors', serious.length === 0, serious.slice(0, 5).join(' | '));
console.log(`\n${results.filter(Boolean).length}/${results.length} cloud UI checks passed · screenshots: ${SHOTS}`);
ws.close(); browser.kill(); server.kill();
process.exit(results.every(Boolean) ? 0 : 1);
