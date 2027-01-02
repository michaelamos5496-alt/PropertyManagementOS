#!/usr/bin/env node
/**
 * Live access and isolation test against a real Supabase project
 * (migrations 0001–0004).
 *
 *   npm run test:cloud -- --dev
 *
 * Reads SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY from
 * .env.local (or the environment). The service key is used HERE to create and
 * delete throwaway test users (…@example.com) and by api/access.js exactly as
 * on the server; every check is made with an ordinary user's sign-in (or
 * signed out), as a browser would.
 *
 * Covers: registration → approval; company isolation; authority levels
 * (CEO / Administrator / Assistant / Team member); server-enforced module
 * permissions per section and property clearance; the company → name → PIN
 * sign-in with setup codes and lockout; internal functions not callable from
 * a browser; backups and restore.
 *
 * Run it against the DEVELOPMENT project only. It refuses without --dev, and
 * refuses if SUPABASE_URL equals PILOT_SUPABASE_URL or PRODUCTION_SUPABASE_URL.
 * Exit code 1 if any check fails.
 */

import { loadLocalEnv } from '../../scripts/build.mjs';
import { createAccess } from '../../api/access.js';

const env = { ...(await loadLocalEnv()), ...process.env };
const URL_ = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
const ANON = env.SUPABASE_ANON_KEY;
const SERVICE = env.SUPABASE_SERVICE_ROLE_KEY;

if (!process.argv.includes('--dev')) { console.error('Refusing to run: pass --dev to confirm SUPABASE_URL is the DEVELOPMENT project.'); process.exit(2); }
if (!URL_ || !ANON || !SERVICE) { console.error('Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in .env.local.'); process.exit(2); }
for (const other of [env.PILOT_SUPABASE_URL, env.PRODUCTION_SUPABASE_URL]) {
  if (other && other.replace(/\/+$/, '') === URL_) { console.error('Refusing to run: SUPABASE_URL is the pilot/production project.'); process.exit(2); }
}

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${detail && !ok ? `  (${detail})` : ''}`); };
const section = (title) => console.log(`\n— ${title}`);

async function http(path, { method = 'GET', token, key = ANON, body, headers = {} } = {}) {
  const res = await fetch(URL_ + path, {
    method,
    headers: { apikey: key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data, code: data?.message || data?.code || data?.error || '', hint: data?.hint || '' };
}
const admin = (path, opts = {}) => http(path, { ...opts, key: SERVICE, token: SERVICE });
// Like the app, a save says what the person could see when they last loaded (migration 0019).
const views = new Map();
const rpc = async (token, name, args = {}) => {
  const view = views.get(`${token} ${args.p_company}`);
  const body = name === 'save_sections' && view ? { ...args, p_versions: { ...args.p_versions, _view: view } } : args;
  const r = await http(`/rest/v1/rpc/${name}`, { method: 'POST', token, body });
  if (name === 'load_workspace' && r.ok) views.set(`${token} ${args.p_company}`, r.data.view);
  return r;
};
const select = (token, table, query = 'select=*') => http(`/rest/v1/${table}?${query}`, { token });
const insert = (token, table, row) => http(`/rest/v1/${table}`, { method: 'POST', token, body: row, headers: { Prefer: 'return=minimal' } });
const patch = (token, table, filter, row) => http(`/rest/v1/${table}?${filter}`, { method: 'PATCH', token, body: row, headers: { Prefer: 'return=representation' } });

// The server endpoint, exactly as Vercel runs it, from a test network address.
const access = createAccess({ SUPABASE_URL: URL_, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, FIE_SITE_URL: '' });
const tag = Math.random().toString(36).slice(2, 8);
const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const api = (body, token = null) => access({ method: 'POST', headers: { 'x-forwarded-for': ip, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body });

const PASSWORD = `Iso-${tag}-Test-2026`;
const people = {};
const createdCompanies = [];
const createdUsers = [];
const requestEmails = [];

async function makeUser(name) {
  const email = `fie-iso-${name}-${tag}@example.com`;
  const r = await admin('/auth/v1/admin/users', { method: 'POST', body: { email, password: PASSWORD, email_confirm: true } });
  if (!r.ok) throw new Error(`could not create test user ${email}: ${r.status} ${JSON.stringify(r.data)}`);
  createdUsers.push(r.data.id);
  const s = await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password: PASSWORD } });
  if (!s.ok) throw new Error(`could not sign in ${email}: ${s.status}`);
  people[name] = { id: r.data.id, email, token: s.data.access_token };
  return people[name];
}

const doc = (companyId, extra = {}) => ({
  organisations: [{ id: companyId, name: 'Test' }],
  properties: [{ id: 'p1', name: 'One' }, { id: 'p2', name: 'Two' }],
  units: [{ id: 'u1', propertyId: 'p1', label: '1A', status: 'vacant' }, { id: 'u2', propertyId: 'p2', label: '2A', status: 'vacant' }],
  tenants: [], leases: [], charges: [], payments: [], expenses: [], maintenance: [], team: [],
  auditLog: [{ id: 'aud-1', action: 'seed', summary: 'first' }],
  ...extra,
});
const pickSection = (data, keys) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]));

async function main() {
  const migrated = await admin('/rest/v1/fie_migrations?select=name');
  for (const name of ['0003_access_and_sections', '0004_member_removal_and_session_cutoff', '0005_demo_closed_once_company_exists', '0006_demo_closed_for_everyone_with_a_company', '0007_leadership_and_role_permissions', '0008_member_access', '0009_setup_links_and_ceo_prices', '0010_platform_owner_appoints_ceo', '0011_platform_owner_separate_account', '0012_administration_console']) {
    if (!migrated.ok || !migrated.data.some((m) => m.name === name)) throw new Error(`migration ${name} has not been run on this project.`);
  }

  const A = await makeUser('ceo-a'); const B = await makeUser('ceo-b'); const C = await makeUser('outsider');
  const D = await makeUser('admin'); const M = await makeUser('manager-a'); const S = await makeUser('assistant-a');
  await admin('/rest/v1/pilot_admins', { method: 'POST', body: { user_id: D.id }, headers: { Prefer: 'return=minimal' } });

  // --------------------------------------------------------------------------
  section('Registration and approval');
  const regA = await api({ action: 'register', companyName: `Iso Lettings A ${tag}`, city: 'Accra', ceoName: 'Ama Ceo', email: A.email, phone: '0244123456', estimate: '1–5' });
  const regB = await api({ action: 'register', companyName: `Iso Homes B ${tag}`, city: 'Kumasi', ceoName: 'Kofi Ceo', email: B.email });
  requestEmails.push(A.email, B.email);
  check('a CEO can submit a registration request (signed out)', regA.status === 200 && regB.status === 200, JSON.stringify(regA.body));
  const regDup = await api({ action: 'register', companyName: 'Anything', ceoName: 'Ama Ceo', email: A.email });
  check('a repeat request gets the same answer (no probing)', regDup.status === 200 && regDup.body.ok);
  const regBot = await api({ action: 'register', companyName: 'Spam Co', ceoName: 'Bot', email: `bot-${tag}@example.com`, website: 'http://spam' });
  const botRow = await admin(`/rest/v1/registration_requests?select=id&email=eq.bot-${tag}@example.com`);
  check('the spam trap stores nothing', regBot.status === 200 && botRow.data.length === 0);
  const regBad = await api({ action: 'register', companyName: 'X', ceoName: 'Y', email: 'not-an-email' });
  check('a request with a bad email is refused', regBad.status === 400);
  const anonReq = await select(null, 'registration_requests', 'select=id');
  check('signed-out people cannot read registration requests', !anonReq.ok || anonReq.data.length === 0, `${anonReq.status}`);
  const cReq = await rpc(C.token, 'admin_list_requests');
  check('an ordinary user cannot list registration requests', !cReq.ok && cReq.code === 'no_access', cReq.code);
  const selfCo = await rpc(C.token, 'create_company', { p_name: 'Self Service Ltd', p_is_demo: false });
  check('nobody can activate a company without approval', !selfCo.ok && selfCo.code === 'registration_required', selfCo.code);

  const list = await rpc(D.token, 'admin_list_requests');
  const reqA = list.data?.find((r) => r.email === A.email);
  const reqB = list.data?.find((r) => r.email === B.email);
  check('the platform owner sees both requests', list.ok && reqA?.status === 'pending' && reqB?.status === 'pending', list.code);
  const cApprove = await api({ action: 'approve', requestId: reqA?.id }, C.token);
  check('an ordinary user cannot approve a request', cApprove.status === 403, JSON.stringify(cApprove.body));
  const anonApprove = await api({ action: 'approve', requestId: reqA?.id });
  check('approving needs a signed-in platform owner', anonApprove.status === 401);
  const apA = await api({ action: 'approve', requestId: reqA?.id }, D.token);
  const apB = await api({ action: 'approve', requestId: reqB?.id }, D.token);
  check('the platform owner approves A (existing account: no email needed)', apA.status === 200 && apA.body.existingAccount, JSON.stringify(apA.body));
  check('the platform owner approves B', apB.status === 200, JSON.stringify(apB.body));
  const coA = apA.body.companyId; const coB = apB.body.companyId;
  createdCompanies.push(coA, coB);
  const again = await api({ action: 'approve', requestId: reqA?.id }, D.token);
  check('a request cannot be approved twice', again.status === 409, JSON.stringify(again.body));
  const ctxA = await rpc(A.token, 'my_context');
  check('the approved CEO sees their company as CEO', ctxA.ok && ctxA.data.companies.some((c) => c.id === coA && c.authority === 'ceo' && c.role === 'owner'), ctxA.code);
  // No demo once someone belongs to a real company (migration 0005).
  const demoNew = await rpc(A.token, 'create_company', { p_name: 'Sankofa Homes (Demo)', p_is_demo: true });
  check('a CEO with a real company can’t open a new demo', !demoNew.ok && demoNew.code === 'demo_closed', demoNew.code);
  const oldDemo = await admin('/rest/v1/companies', { method: 'POST', body: { name: `Iso Old Demo ${tag}`, is_demo: true, created_by: A.id }, headers: { Prefer: 'return=representation' } });
  const oldDemoId = oldDemo.data?.[0]?.id;
  createdCompanies.push(oldDemoId);
  await admin('/rest/v1/company_members', { method: 'POST', body: { company_id: oldDemoId, user_id: A.id, email: A.email, role: 'owner', authority: 'ceo' }, headers: { Prefer: 'return=minimal' } });
  await admin('/rest/v1/workspace_sections', { method: 'POST', body: { company_id: oldDemoId, section: 'settings', data: { note: 'sample' }, version: 1 }, headers: { Prefer: 'return=minimal' } });
  const oldThere = await admin(`/rest/v1/workspace_sections?company_id=eq.${oldDemoId}&select=section`);
  const oldRole = await rpc(A.token, 'company_role', { p_company: oldDemoId });
  const oldRows = await select(A.token, 'workspace_sections', `company_id=eq.${oldDemoId}`);
  check('a demo they made earlier is closed to them too (nothing in it can be read)', Boolean(oldDemoId) && oldThere.data?.length === 1 && oldRole.ok && oldRole.data === null && oldRows.ok && oldRows.data.length === 0, `${oldRole.code} ${JSON.stringify(oldRows.data)?.slice(0, 80)}`);
  const ownerDemo = await rpc(D.token, 'create_company', { p_name: 'Sankofa Homes (Demo)', p_is_demo: true });
  const ownerDemoId = ownerDemo.data?.id;
  createdCompanies.push(ownerDemoId);
  const ownerRole = await rpc(D.token, 'company_role', { p_company: ownerDemoId });
  check('someone with no company yet can explore the demo', ownerDemo.ok && ownerRole.data === 'owner', `${ownerDemo.code} ${ownerRole.code}`);
  // The platform owner who also runs a company gets no demo either.
  const ownerCo = await admin('/rest/v1/companies', { method: 'POST', body: { name: `Iso Owner Co ${tag}`, is_demo: false, created_by: D.id }, headers: { Prefer: 'return=representation' } });
  const ownerCoId = ownerCo.data?.[0]?.id;
  createdCompanies.push(ownerCoId);
  await admin('/rest/v1/company_members', { method: 'POST', body: { company_id: ownerCoId, user_id: D.id, email: D.email, role: 'owner', authority: 'ceo' }, headers: { Prefer: 'return=minimal' } });
  const ownerDemoLeft = await admin(`/rest/v1/companies?id=eq.${ownerDemoId}&select=id`);
  const realLeft = await admin(`/rest/v1/companies?id=eq.${ownerCoId}&select=id`);
  const demoNote = await admin(`/rest/v1/admin_audit?company_id=eq.${ownerCoId}&action=eq.demo.removed&select=target`);
  check('once someone joins a real company, their demo is deleted (platform owner included)', Boolean(ownerCoId) && ownerDemoLeft.ok && ownerDemoLeft.data.length === 0 && realLeft.data?.length === 1, JSON.stringify(ownerDemoLeft.data));
  check('…and the removal is noted in their company’s audit log', demoNote.ok && demoNote.data.length === 1, JSON.stringify(demoNote.data));
  // The platform owner is a separate account (migration 0011): an admin-list
  // account that belongs to a real company has no admin powers at all.
  const inCoOverview = await rpc(D.token, 'admin_overview');
  const inCoCtx = await rpc(D.token, 'my_context');
  const inCoMakeCeo = await rpc(D.token, 'admin_make_ceo', { p_company: ownerCoId, p_user: D.id, p_reason: 'testing the separation rule' });
  check('someone on the admin list who belongs to a company gets no admin powers', !inCoOverview.ok && inCoOverview.code === 'no_access' && inCoCtx.ok && inCoCtx.data?.isAdmin === false && !inCoMakeCeo.ok, `${inCoOverview.code} ${inCoCtx.data?.isAdmin} ${inCoMakeCeo.code}`);
  await admin(`/rest/v1/company_members?company_id=eq.${ownerCoId}`, { method: 'DELETE' });
  const outOverview = await rpc(D.token, 'admin_overview');
  check('…and the separate developer account (in no company) has it', outOverview.ok, outOverview.code);
  const dupName = await api({ action: 'register', companyName: `iso  LETTINGS a ${tag}.`, ceoName: 'Copy Cat', email: `copy-${tag}@example.com` });
  requestEmails.push(`copy-${tag}@example.com`);
  const dupList = await rpc(D.token, 'admin_list_requests');
  const dupReq = dupList.data?.find((r) => r.email === `copy-${tag}@example.com`);
  const dupApprove = await api({ action: 'approve', requestId: dupReq?.id }, D.token);
  check('a second company with the same name (any case/punctuation) is refused', dupName.status === 200 && dupApprove.status === 409 && dupApprove.body.error === 'company_name_taken', JSON.stringify(dupApprove.body));
  const rej = await rpc(D.token, 'admin_reject_request', { p_request: dupReq?.id, p_note: 'duplicate' });
  check('the platform owner can reject a request', rej.ok, rej.code);

  // --------------------------------------------------------------------------
  section('First open and isolation between companies');
  const bSetupA = await rpc(B.token, 'setup_workspace', { p_company: coA, p_data: doc(coA) });
  check('another company’s CEO cannot set up A', !bSetupA.ok && bSetupA.code === 'no_access', bSetupA.code);
  const setA = await rpc(A.token, 'setup_workspace', { p_company: coA, p_data: doc(coA, { tenants: [{ id: 't-a', name: 'SECRET-A' }], charges: [{ id: 'c-a', amount: 100, note: 'MONEY-A' }] }) });
  const setB = await rpc(B.token, 'setup_workspace', { p_company: coB, p_data: doc(coB, { tenants: [{ id: 't-b', name: 'SECRET-B' }] }) });
  check('each CEO sets up their own workspace', setA.ok && setB.ok, `${setA.code} ${setB.code}`);
  const setAgain = await rpc(A.token, 'setup_workspace', { p_company: coA, p_data: doc(coA) });
  check('a workspace can’t be set up twice (no overwrite)', !setAgain.ok && setAgain.code === 'workspace_conflict', setAgain.code);

  const lw = await rpc(A.token, 'load_workspace', { p_company: coB });
  check('A cannot load B’s workspace', !lw.ok && lw.code === 'no_access', lw.code);
  const sw = await rpc(A.token, 'save_sections', { p_company: coB, p_sections: { tenancy: { tenants: [] } }, p_versions: { tenancy: 1 } });
  check('A cannot save into B', !sw.ok && sw.code === 'no_access', sw.code);
  const loadA = await rpc(A.token, 'load_workspace', { p_company: coA });
  const v = loadA.data?.sections || {};
  const hijack = await rpc(A.token, 'save_sections', { p_company: coA, p_sections: { settings: { organisations: [{ id: coB, name: 'B' }] } }, p_versions: { settings: v.settings } });
  check('A cannot label its workspace as B', !hijack.ok && hijack.code === 'invalid_workspace', hijack.code);
  const smuggle = await rpc(A.token, 'save_sections', { p_company: coA, p_sections: { maintenance: { charges: [] } }, p_versions: { maintenance: v.maintenance } });
  check('a section can’t carry another section’s records', !smuggle.ok && smuggle.code === 'invalid_workspace', smuggle.code);
  const secs = await select(A.token, 'workspace_sections', 'select=company_id,data');
  check('A reads only its own sections (RLS)', secs.ok && secs.data.length > 0 && secs.data.every((r) => r.company_id === coA) && !JSON.stringify(secs.data).includes('SECRET-B'));
  const oldData = await select(A.token, 'workspaces', 'select=data');
  check('the old whole-workspace column can’t be read from a browser', !oldData.ok, `${oldData.status}`);
  const version = await select(A.token, 'workspaces', 'select=company_id,version');
  check('the workspace version is still readable (for update checks)', version.ok && version.data.length === 1 && version.data[0].company_id === coA);
  const directSec = await patch(A.token, 'workspace_sections', `company_id=eq.${coB}`, { data: {} });
  check('A cannot write sections directly', !directSec.ok || (Array.isArray(directSec.data) && directSec.data.length === 0), `${directSec.status}`);
  const ownDirect = await patch(A.token, 'workspace_sections', `company_id=eq.${coA}`, { data: {} });
  check('…not even its own (only through checked functions)', !ownDirect.ok || (Array.isArray(ownDirect.data) && ownDirect.data.length === 0), `${ownDirect.status}`);
  const oldSave = await rpc(A.token, 'save_workspace', { p_company: coA, p_data: doc(coA), p_expected_version: 1 });
  check('the old save is refused with “reload” (out-of-date browsers)', !oldSave.ok && oldSave.code === 'app_updated', oldSave.code);
  const noVersion = await rpc(A.token, 'save_sections', { p_company: coA, p_sections: { tenancy: { tenants: [] } }, p_versions: {} });
  check('a save without a version is refused (no blind overwrite)', !noVersion.ok && noVersion.code === 'workspace_conflict', noVersion.code);

  section('Internal functions are not callable from a browser');
  const internal = await rpc(A.token, 'write_all_sections', { p_company: coB, p_doc: doc(coB) });
  check('write_all_sections is refused', !internal.ok && internal.status !== 200, `${internal.status} ${internal.code}`);
  const docB = await rpc(A.token, 'workspace_doc', { p_company: coB });
  check('workspace_doc is refused', !docB.ok, `${docB.status}`);
  const svcA = await rpc(A.token, 'svc_lookup_company', { p_name: `Iso Homes B ${tag}` });
  check('server-only functions are refused for signed-in users', !svcA.ok, `${svcA.status}`);
  const svcAnon = await rpc(null, 'svc_member_for_signin', { p_company: coA, p_ref: coA });
  check('server-only functions are refused when signed out', !svcAnon.ok, `${svcAnon.status}`);
  const pc = await rpc(A.token, 'people_check', { p_company: coA, p_actor: A.id, p_authority: 'member', p_role: 'accounts' });
  check('people_check is internal', !pc.ok, `${pc.status}`);
  const codes = await select(A.token, 'member_setup_codes', 'select=*');
  check('setup codes are never readable', !codes.ok || codes.data.length === 0, `${codes.status}`);
  const attempts = await select(null, 'auth_attempts', 'select=*');
  check('sign-in attempt records are never readable', !attempts.ok || attempts.data.length === 0, `${attempts.status}`);

  // --------------------------------------------------------------------------
  section('Levels: CEO, Administrator, Assistant, Team member');
  const addM = await rpc(A.token, 'invite_member', { p_company: coA, p_email: M.email, p_role: 'manager', p_authority: 'administrator' });
  check('the CEO adds an Administrator', addM.ok && addM.data?.status === 'added', addM.code);
  const addS = await rpc(M.token, 'invite_member', { p_company: coA, p_email: S.email, p_role: 'administration', p_authority: 'assistant' });
  check('the Administrator adds an Assistant', addS.ok, addS.code);
  const mAdmin = await rpc(M.token, 'invite_member', { p_company: coA, p_email: `peer-${tag}@example.com`, p_role: 'manager', p_authority: 'administrator' });
  check('an Administrator cannot add another Administrator', !mAdmin.ok && mAdmin.code === 'authority_too_high', mAdmin.code);
  const mCeo = await rpc(M.token, 'set_member', { p_company: coA, p_user: S.id, p_authority: 'ceo' });
  check('an Administrator cannot make anyone a CEO', !mCeo.ok && mCeo.code === 'authority_too_high', mCeo.code);
  const mTouchCeo = await rpc(M.token, 'set_member', { p_company: coA, p_user: A.id, p_status: 'suspended' });
  check('an Administrator cannot suspend the CEO', !mTouchCeo.ok && mTouchCeo.code === 'authority_too_high', mTouchCeo.code);
  const sAdmin = await rpc(S.token, 'invite_member', { p_company: coA, p_email: `x-${tag}@example.com`, p_role: 'administration', p_authority: 'assistant' });
  check('an Assistant cannot add another Assistant', !sAdmin.ok && sAdmin.code === 'authority_too_high', sAdmin.code);
  const sMoney = await api({ action: 'add-member', companyId: coA, name: 'Too Much', role: 'accounts', authority: 'member' }, S.token);
  check('an Assistant cannot give a job role with more access than theirs', sMoney.status === 403 && sMoney.body.error === 'role_too_high', JSON.stringify(sMoney.body));
  const selfUp = await rpc(M.token, 'set_member', { p_company: coA, p_user: M.id, p_authority: 'ceo' });
  check('nobody can raise their own level', !selfUp.ok && ['cannot_change_self', 'authority_too_high'].includes(selfUp.code), selfUp.code);

  // Team members who sign in with a PIN.
  const addO = await api({ action: 'add-member', companyId: coA, name: 'Yaw Mensah', role: 'facility_officer', authority: 'member', department: 'Facilities', phone: '0244000000' }, S.token);
  check('the Assistant adds a Team member with a PIN sign-in', addO.status === 200 && /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(addO.body.code || ''), JSON.stringify(addO.body));
  const officer = { id: addO.body.userId, ref: addO.body.memberRef, code: addO.body.code };
  if (officer.id) createdUsers.push(officer.id);
  const addO2 = await api({ action: 'add-member', companyId: coA, name: 'Efua Boateng', role: 'facility_officer', authority: 'member' }, M.token);
  check('the Administrator adds another Team member', addO2.status === 200, JSON.stringify(addO2.body));
  if (addO2.body.userId) createdUsers.push(addO2.body.userId);
  const oInvite = await api({ action: 'add-member', companyId: coA, name: 'Nope', role: 'facility_officer', authority: 'member' }, B.token);
  check('another company’s CEO cannot add people to A', oInvite.status === 403 && oInvite.body.error === 'no_access', JSON.stringify(oInvite.body));
  const codeRow = await admin(`/rest/v1/member_setup_codes?select=code_hash&user_id=eq.${officer.id}`);
  check('the setup code is stored only as a hash', codeRow.ok && codeRow.data.length === 1 && codeRow.data[0].code_hash.length === 64 && !codeRow.data[0].code_hash.includes(officer.code.replace('-', '')));
  const auditRows = await admin(`/rest/v1/admin_audit?select=action,detail,target&company_id=eq.${coA}`);
  check('administrative actions are in the server audit log', auditRows.ok && ['registration.approved', 'member.added'].every((a) => auditRows.data.some((r) => r.action === a)));
  check('the audit log holds no codes or PINs', !JSON.stringify(auditRows.data).includes(officer.code) && !JSON.stringify(auditRows.data).includes(officer.code.replace('-', '')));
  const auditForAsst = await rpc(S.token, 'company_audit', { p_company: coA });
  check('an Assistant cannot read the company audit log', !auditForAsst.ok && auditForAsst.code === 'no_access', auditForAsst.code);
  const auditForCeo = await rpc(A.token, 'company_audit', { p_company: coA });
  check('the CEO can read the company audit log', auditForCeo.ok && auditForCeo.data.length >= 2, auditForCeo.code);

  // --------------------------------------------------------------------------
  section('Company → name → PIN sign-in');
  const look = await api({ action: 'lookup', company: `iso lettings a ${tag}` });
  check('the company is found by name (any case)', look.status === 200 && look.body.companyId === coA, JSON.stringify(look.body));
  const person = look.body.members?.find((p) => p.ref === officer.ref);
  check('the team list shows first name and initial only', Boolean(person) && person.label === 'Yaw M.' && person.needsSetup === true, JSON.stringify(look.body.members));
  check('the team list shows no emails, phones or account ids', !JSON.stringify(look.body).match(/@|0244000000|members\.fie|user/i), JSON.stringify(look.body));
  check('email-only people are not listed', !look.body.members.some((p) => /ama|kofi/i.test(p.label)));
  const lookB = await api({ action: 'lookup', company: `Iso Homes B ${tag}` });
  check('another company’s list never includes A’s people', lookB.status === 200 && !lookB.body.members.some((p) => p.ref === officer.ref));
  const lookNone = await api({ action: 'lookup', company: `Nonexistent ${tag}` });
  check('an unknown company name is not found', lookNone.status === 404);
  const lookDemo = await api({ action: 'lookup', company: 'Sankofa Homes (Demo)' });
  check('demo companies can’t be found', lookDemo.status === 404);

  const early = await api({ action: 'signin', companyId: coA, ref: officer.ref, pin: '482913' });
  check('before setup, a PIN sign-in asks for the setup code', early.status === 409 && early.body.error === 'needs_setup', JSON.stringify(early.body));
  const wrongCode = await api({ action: 'setup', companyId: coA, ref: officer.ref, code: 'AAAA-BBBB', pin: '482913' });
  check('a wrong setup code is refused', wrongCode.status === 401 && wrongCode.body.error === 'invalid_code', JSON.stringify(wrongCode.body));
  const crossCode = await api({ action: 'setup', companyId: coB, ref: officer.ref, code: officer.code, pin: '482913' });
  check('the code can’t be used against another company', crossCode.status === 401, JSON.stringify(crossCode.body));
  const weak = await api({ action: 'setup', companyId: coA, ref: officer.ref, code: officer.code, pin: '123456' });
  check('an easy PIN (123456) is refused', weak.status === 400 && weak.body.error === 'weak_pin', JSON.stringify(weak.body));
  const setup = await api({ action: 'setup', companyId: coA, ref: officer.ref, code: officer.code.toLowerCase(), pin: '482913' });
  check('the right code sets the PIN and signs them in', setup.status === 200 && Boolean(setup.body.session?.access_token), JSON.stringify(setup.body).slice(0, 200));
  check('the hidden sign-in address is not in the sign-in response', !JSON.stringify(setup.body).includes('members.fie'));
  const reuse = await api({ action: 'setup', companyId: coA, ref: officer.ref, code: officer.code, pin: '583920' });
  check('a setup code works only once', reuse.status === 401, JSON.stringify(reuse.body));
  const pinOk = await api({ action: 'signin', companyId: coA, ref: officer.ref, pin: '482913' });
  check('the Team member signs in with company, name and PIN', pinOk.status === 200 && Boolean(pinOk.body.session?.access_token), JSON.stringify(pinOk.body).slice(0, 200));
  const O = { id: officer.id, token: pinOk.body.session?.access_token, refresh: pinOk.body.session?.refresh_token };
  const wrongCo = await api({ action: 'signin', companyId: coB, ref: officer.ref, pin: '482913' });
  check('the PIN does not work through another company', wrongCo.status === 401, JSON.stringify(wrongCo.body));

  // --------------------------------------------------------------------------
  section('Module permissions, enforced by the server');
  // The CEO gives the officer property p1 only (team section).
  let w = (await rpc(A.token, 'load_workspace', { p_company: coA })).data;
  const team = [{ id: 'm-o', userId: O.id, name: 'Yaw Mensah', role: 'facility_officer', scope: 'assigned', propertyIds: ['p1'] }];
  const t1 = await rpc(A.token, 'save_sections', { p_company: coA, p_sections: { team: { team } }, p_versions: { team: w.sections.team } });
  check('the CEO saves the officer’s clearance', t1.ok, t1.code);
  const ow = await rpc(O.token, 'load_workspace', { p_company: coA });
  check('the officer can open company A', ow.ok, ow.code);
  check('finance is not sent to a facility officer at all', ow.ok && !ow.data.readable.includes('finance') && !JSON.stringify(ow.data.data).includes('MONEY-A') && !('charges' in ow.data.data), JSON.stringify(ow.data?.readable));
  const finRows = await select(O.token, 'workspace_sections', `select=section&company_id=eq.${coA}&section=eq.finance`);
  check('…nor readable directly (RLS)', finRows.ok && finRows.data.length === 0);
  const sv = ow.data.sections;
  const mOk = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { maintenance: { maintenance: [{ id: 'mx1', propertyId: 'p1', title: 'Leak' }] } }, p_versions: { maintenance: sv.maintenance } });
  check('the officer logs maintenance at their property', mOk.ok, mOk.code);
  const mOut = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { maintenance: { maintenance: [{ id: 'mx1', propertyId: 'p1', title: 'Leak' }, { id: 'mx2', propertyId: 'p2', title: 'Elsewhere' }] } }, p_versions: { maintenance: mOk.data?.sections?.maintenance } });
  check('…but not at a property outside their clearance', !mOut.ok && mOut.code === 'outside_clearance', mOut.code);
  const fin = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { finance: { charges: [] } }, p_versions: { finance: 1 } });
  check('the officer cannot change finance records', !fin.ok && fin.code === 'section_not_allowed' && fin.hint === 'finance', `${fin.code} ${fin.hint}`);
  const ten = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { tenancy: { tenants: [] } }, p_versions: { tenancy: sv.tenancy } });
  check('the officer cannot change tenants or leases', !ten.ok && ten.code === 'section_not_allowed', ten.code);
  const st = ow.data.data;
  const unitsHold = st.units.map((u) => (u.id === 'u1' ? { ...u, status: 'maintenance', heldByMaintenance: true } : u));
  const hold = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { structure: { ...pickSection(st, ['properties', 'buildings', 'floors', 'variants']), units: unitsHold } }, p_versions: { structure: sv.structure } });
  check('the officer can take their unit off the market for repairs', hold.ok, hold.code);
  const rename = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { structure: { ...pickSection(st, ['properties', 'buildings', 'floors', 'variants']), units: unitsHold.map((u) => ({ ...u, label: 'Renamed' })) } }, p_versions: { structure: hold.data?.sections?.structure } });
  check('…but cannot otherwise change units', !rename.ok && rename.code === 'section_not_allowed', rename.code);
  const otherUnit = st.units.map((u) => (u.id === 'u2' ? { ...u, status: 'maintenance', heldByMaintenance: true } : u.id === 'u1' ? { ...u, status: 'maintenance', heldByMaintenance: true } : u));
  const hold2 = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { structure: { ...pickSection(st, ['properties', 'buildings', 'floors', 'variants']), units: otherUnit } }, p_versions: { structure: hold.data?.sections?.structure } });
  check('…nor units at other properties', !hold2.ok && hold2.code === 'outside_clearance', hold2.code);
  const teamEdit = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { team: { team: [{ ...team[0], scope: 'all' }] } }, p_versions: { team: t1.data?.sections?.team } });
  check('a Team member cannot change the team list (or their own clearance)', !teamEdit.ok && teamEdit.code === 'section_not_allowed', teamEdit.code);
  const act = (await rpc(O.token, 'load_workspace', { p_company: coA })).data;
  const added = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { activity: { auditLog: [{ id: 'aud-2', action: 'maintenance', summary: 'logged' }, ...act.data.auditLog] } }, p_versions: { activity: act.sections.activity } });
  check('anyone may add to the audit trail', added.ok, added.code);
  const forged = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { activity: { auditLog: [{ id: 'aud-2', action: 'maintenance', summary: 'logged' }, { id: 'aud-1', action: 'seed', summary: 'EDITED' }] } }, p_versions: { activity: added.data?.sections?.activity } });
  check('nobody can alter an existing audit entry', !forged.ok && forged.code === 'audit_locked', forged.code);
  const erased = await rpc(O.token, 'save_sections', { p_company: coA, p_sections: { activity: { auditLog: [] } }, p_versions: { activity: added.data?.sections?.activity } });
  check('nobody can erase the audit trail', !erased.ok && erased.code === 'audit_locked', erased.code);
  const sw2 = await rpc(S.token, 'load_workspace', { p_company: coA });
  check('an Assistant (Administration role) reads finance', sw2.ok && sw2.data.readable.includes('finance'));
  const sSettings = await rpc(S.token, 'save_sections', { p_company: coA, p_sections: { settings: pickSection(sw2.data.data, ['organisations', 'user']) }, p_versions: { settings: sw2.data.sections.settings } });
  check('an Assistant cannot change company settings', !sSettings.ok && sSettings.code === 'section_not_allowed', sSettings.code);
  const stale = await rpc(A.token, 'save_sections', { p_company: coA, p_sections: { maintenance: { maintenance: [] } }, p_versions: { maintenance: sv.maintenance } });
  check('a stale save is refused as a conflict', !stale.ok && stale.code === 'workspace_conflict', stale.code);

  // --------------------------------------------------------------------------
  section('Lockout, unlock and forgotten PINs');
  let last = null;
  for (let i = 0; i < 5; i += 1) last = await api({ action: 'signin', companyId: coA, ref: officer.ref, pin: '000999' });
  check('five wrong PINs lock the account', last.status === 423 && last.body.error === 'locked', JSON.stringify(last.body));
  const whileLocked = await api({ action: 'signin', companyId: coA, ref: officer.ref, pin: '482913' });
  check('the right PIN is refused while locked', whileLocked.status === 423, JSON.stringify(whileLocked.body));
  const oUnlock = await rpc(O.token, 'unlock_member', { p_company: coA, p_user: O.id });
  check('a Team member cannot unlock anyone', !oUnlock.ok && oUnlock.code === 'no_access', oUnlock.code);
  const unlock = await rpc(S.token, 'unlock_member', { p_company: coA, p_user: O.id });
  check('the Assistant unlocks them', unlock.ok, unlock.code);
  const afterUnlock = await api({ action: 'signin', companyId: coA, ref: officer.ref, pin: '482913' });
  check('…and the right PIN works again', afterUnlock.status === 200, JSON.stringify(afterUnlock.body).slice(0, 120));
  const fresh = await api({ action: 'new-code', companyId: coA, userId: O.id }, S.token);
  check('a forgotten PIN: the Assistant makes a new setup code', fresh.status === 200 && Boolean(fresh.body.code), JSON.stringify(fresh.body));
  const oldPin = await api({ action: 'signin', companyId: coA, ref: officer.ref, pin: '482913' });
  check('the old PIN stops working at once', oldPin.status !== 200, JSON.stringify(oldPin.body));
  const cutOff = await rpc(O.token, 'load_workspace', { p_company: coA });
  check('a new setup link shuts out whoever is already signed in as them, at once', !cutOff.ok && cutOff.code === 'no_access', cutOff.code);
  const refreshed = await http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: O.refresh } });
  check('…and their “stay signed in” is revoked too', !refreshed.ok, `${refreshed.status}`);
  const reset = await api({ action: 'setup', companyId: coA, ref: officer.ref, code: fresh.body.code, pin: '730415' });
  check('the new code sets a new PIN', reset.status === 200, JSON.stringify(reset.body).slice(0, 120));
  O.token = reset.body.session?.access_token;
  const back = await rpc(O.token, 'load_workspace', { p_company: coA });
  check('…and the person signs in again normally', back.ok, back.code);
  const bCode = await api({ action: 'new-code', companyId: coA, userId: O.id }, B.token);
  check('another company cannot make codes for A’s people', bCode.status === 403, JSON.stringify(bCode.body));
  const susp = await rpc(S.token, 'set_member', { p_company: coA, p_user: O.id, p_status: 'suspended' });
  const suspSignin = await api({ action: 'signin', companyId: coA, ref: officer.ref, pin: '730415' });
  const suspLook = await api({ action: 'lookup', company: `Iso Lettings A ${tag}` });
  check('a suspended Team member can’t sign in and isn’t listed', susp.ok && suspSignin.status === 401 && !suspLook.body.members.some((p) => p.ref === officer.ref), `${susp.code} ${suspSignin.status}`);
  const oAfter = await rpc(O.token, 'load_workspace', { p_company: coA });
  check('…and their open session can no longer read the company', !oAfter.ok && oAfter.code === 'no_access', oAfter.code);

  // --------------------------------------------------------------------------
  section('Setup links and removing people');
  const o2 = { id: addO2.body.userId, ref: addO2.body.memberRef };
  const info = await api({ action: 'join-info', companyId: coA, ref: o2.ref });
  check('a setup link shows the company and “Efua B.” only', info.status === 200 && info.body.name === `Iso Lettings A ${tag}` && info.body.label === 'Efua B.' && info.body.needsSetup === true, JSON.stringify(info.body));
  const infoCross = await api({ action: 'join-info', companyId: coB, ref: o2.ref });
  check('the link doesn’t work through another company', infoCross.status === 404);
  // Efua sets her PIN and sends feedback, so we can check her work survives removal.
  const o2Set = await api({ action: 'setup', companyId: coA, ref: o2.ref, code: addO2.body.code, pin: '905172' });
  const o2Feedback = await insert(o2Set.body.session?.access_token, 'feedback', { company_id: coA, category: 'suggestion', description: `Iso feedback from Efua ${tag}` });
  const sRemove = await api({ action: 'remove-member', companyId: coA, userId: o2.id }, S.token);
  check('an Assistant cannot remove anyone', sRemove.status === 403, JSON.stringify(sRemove.body));
  const mRemoveCeo = await api({ action: 'remove-member', companyId: coA, userId: A.id }, M.token);
  check('an Administrator cannot remove the CEO', mRemoveCeo.status === 403 && mRemoveCeo.body.error === 'authority_too_high', JSON.stringify(mRemoveCeo.body));
  const bRemove = await api({ action: 'remove-member', companyId: coA, userId: o2.id }, B.token);
  check('another company’s CEO cannot remove A’s people', bRemove.status === 403, JSON.stringify(bRemove.body));
  const selfRemove = await api({ action: 'remove-member', companyId: coA, userId: A.id }, A.token);
  check('nobody can remove themselves', selfRemove.status === 403 && selfRemove.body.error === 'cannot_remove_self', JSON.stringify(selfRemove.body));
  const mRemove = await api({ action: 'remove-member', companyId: coA, userId: o2.id }, M.token);
  check('the Administrator removes a Team member', mRemove.status === 200 && mRemove.body.removed, JSON.stringify(mRemove.body));
  const gone = await admin(`/auth/v1/admin/users/${o2.id}`);
  const o2Again = await api({ action: 'signin', companyId: coA, ref: o2.ref, pin: '905172' });
  check('…their sign-in is locked for good (PIN refused, account banned, not deleted)', gone.status === 200 && Boolean(gone.data?.banned_until) && o2Again.status !== 200, `${gone.status} ${gone.data?.banned_until} ${o2Again.status}`);
  const fbKept = await admin(`/rest/v1/feedback?select=id&description=eq.${encodeURIComponent(`Iso feedback from Efua ${tag}`)}`);
  check('…and what they did stays: their feedback is kept', o2Set.status === 200 && o2Feedback.ok && fbKept.ok && fbKept.data.length === 1, `${o2Set.status} ${o2Feedback.status} ${JSON.stringify(fbKept.data)}`);
  const infoGone = await api({ action: 'join-info', companyId: coA, ref: o2.ref });
  const lookGone = await api({ action: 'lookup', company: `Iso Lettings A ${tag}` });
  check('…their setup link stops working and they leave the sign-in list', infoGone.status === 404 && !lookGone.body.members.some((p) => p.ref === o2.ref));
  const removedAudit = await admin(`/rest/v1/admin_audit?select=action,target&company_id=eq.${coA}&action=eq.member.removed`);
  check('…and the removal is in the audit log', removedAudit.ok && removedAudit.data.some((a) => a.target === 'Efua Boateng'));
  const clearCut = await patch(O.token, 'company_members', `user_id=eq.${O.id}`, { sessions_after: null });
  check('nobody can lift a session cut-off from a browser (not even for themselves)', !clearCut.ok || (Array.isArray(clearCut.data) && clearCut.data.length === 0), `${clearCut.status}`);

  // --------------------------------------------------------------------------
  section('Password reset links (when the reset email can’t reach someone)');
  const sLink = await api({ action: 'reset-link', companyId: coA, userId: M.id }, S.token);
  check('an Assistant cannot make a reset link for an Administrator', sLink.status === 403, JSON.stringify(sLink.body));
  const bLink = await api({ action: 'reset-link', companyId: coA, userId: M.id }, B.token);
  check('another company’s CEO cannot make one for A’s people', bLink.status === 403, JSON.stringify(bLink.body));
  const pinLink = await api({ action: 'reset-link', companyId: coA, userId: O.id }, A.token);
  check('PIN members get setup codes, not reset links', pinLink.status === 400 && pinLink.body.error === 'not_an_email_member', JSON.stringify(pinLink.body));
  const aLink = await api({ action: 'reset-link', companyId: coA, userId: M.id }, A.token);
  check('the CEO makes a one-time reset link for their Administrator', aLink.status === 200 && /type=recovery/.test(aLink.body.link || '') && aLink.body.email === M.email, JSON.stringify(aLink.body).slice(0, 160));
  const dLink = await api({ action: 'reset-link', companyId: coA, userId: A.id }, D.token);
  check('the platform owner makes one for a CEO', dLink.status === 200 && /type=recovery/.test(dLink.body.link || ''), JSON.stringify(dLink.body).slice(0, 160));
  const linkAudit = await admin(`/rest/v1/admin_audit?select=action,detail&company_id=eq.${coA}&action=eq.member.reset_link`);
  check('reset links are audited, without the link itself', linkAudit.ok && linkAudit.data.length === 2 && !JSON.stringify(linkAudit.data).includes('token'), JSON.stringify(linkAudit.data));
  const verify = await fetch(aLink.body.link, { redirect: 'manual' });
  const to = verify.headers.get('location') || '';
  check('the link really works: Supabase answers it with a recovery sign-in', verify.status >= 300 && verify.status < 400 && /access_token=/.test(to) && /type=recovery/.test(to), `${verify.status} ${to.slice(0, 80)}`);
  const reuseLink = await fetch(aLink.body.link, { redirect: 'manual' });
  check('…and only once', !/access_token=/.test(reuseLink.headers.get('location') || ''), reuseLink.headers.get('location')?.slice(0, 80));

  // --------------------------------------------------------------------------
  section('The last CEO; signed-out access');
  const lastCeo = await rpc(A.token, 'set_member', { p_company: coA, p_user: A.id, p_status: 'suspended' });
  check('the CEO cannot suspend themselves', !lastCeo.ok && lastCeo.code === 'cannot_suspend_self', lastCeo.code);
  const anonCtx = await rpc(null, 'my_context');
  check('signed-out requests cannot call FIE functions', !anonCtx.ok);
  const anonSec = await select(null, 'workspace_sections', 'select=company_id');
  check('signed-out requests cannot read company data', !anonSec.ok || anonSec.data.length === 0, `${anonSec.status}`);

  // --------------------------------------------------------------------------
  section('Leadership; what each job role can do (per company)');
  const settingsOf = async (token) => (await select(token, 'workspace_sections', `select=data,version&company_id=eq.${coA}&section=eq.settings`)).data?.[0];
  const saveRoles = async (token, perms) => {
    const cur = await settingsOf(A.token);
    const data = { ...cur.data };
    if (perms === null) delete data.rolePermissions; else data.rolePermissions = perms;
    return rpc(token, 'save_sections', { p_company: coA, p_sections: { settings: data }, p_versions: { settings: cur.version } });
  };
  const FIN_KEYS = ['charges', 'adjustments', 'payments', 'allocations', 'deposits', 'depositTransactions', 'expenses', 'followUps', 'finance'];
  const foFinance = (level) => ({ facility_officer: { overview: 'view', properties: 'view', tenants: 'view', leases: 'none', maintenance: 'manage', finance: level, reports: 'none' } });
  // A new Facility officer, Kofi, signs in with a PIN.
  const addK = await api({ action: 'add-member', companyId: coA, name: 'Kofi Owusu', role: 'facility_officer', authority: 'member' }, A.token);
  if (addK.body.userId) createdUsers.push(addK.body.userId);
  const kSet = await api({ action: 'setup', companyId: coA, ref: addK.body.memberRef, code: addK.body.code, pin: '730415' });
  const K = { id: addK.body.userId, token: kSet.body.session?.access_token };
  const kBefore = await rpc(K.token, 'load_workspace', { p_company: coA });
  check('a Facility officer can’t see finance by default', kBefore.ok && !kBefore.data.readable.includes('finance'), kBefore.code);
  const mTry = await saveRoles(M.token, foFinance('view'));
  check('an Administrator can’t change what job roles can do', !mTry.ok && mTry.code === 'roles_not_allowed', mTry.code);
  const mPromote = await rpc(M.token, 'set_member', { p_company: coA, p_user: M.id, p_authority: 'leadership' });
  check('an Administrator can’t make themselves Leadership', !mPromote.ok, mPromote.code);
  const aPromote = await rpc(A.token, 'set_member', { p_company: coA, p_user: M.id, p_role: 'administration', p_authority: 'leadership' });
  check('the CEO makes someone Leadership', aPromote.ok, aPromote.code);
  const sPromote = await rpc(S.token, 'invite_member', { p_company: coA, p_email: `lead-${tag}@example.com`, p_role: 'facility_officer', p_authority: 'leadership' });
  check('an Assistant can’t give out Leadership', !sPromote.ok && sPromote.code === 'authority_too_high', sPromote.code);
  const mOwn = await saveRoles(M.token, { administration: { overview: 'view', properties: 'manage', tenants: 'manage', leases: 'manage', maintenance: 'manage', finance: 'manage', reports: 'view' } });
  check('Leadership can’t change their own job role', !mOwn.ok && mOwn.code === 'own_role', mOwn.code);
  const mHigh = await saveRoles(M.token, foFinance('manage'));
  check('Leadership can’t give a role more than their own role has', !mHigh.ok && mHigh.code === 'level_too_high', mHigh.code);
  const mOwner = await saveRoles(M.token, { owner: { finance: 'none' } });
  check('nobody can change the Owner role', !mOwner.ok && mOwner.code === 'invalid_permissions', mOwner.code);
  const mBad = await saveRoles(M.token, { facility_officer: { finance: 'everything' } });
  check('nonsense levels are refused', !mBad.ok && mBad.code === 'invalid_permissions', mBad.code);
  const mRolesOk = await saveRoles(M.token, foFinance('view'));
  check('Leadership lets Facility officers see finance', mRolesOk.ok, mRolesOk.code);
  const kAfter = await rpc(K.token, 'load_workspace', { p_company: coA });
  check('…and the server now sends finance to the officer', kAfter.ok && kAfter.data.readable.includes('finance'), JSON.stringify(kAfter.data?.readable));
  const kFin = await rpc(K.token, 'load_workspace', { p_company: coA });
  const kWrite = await rpc(K.token, 'save_sections', { p_company: coA, p_sections: { finance: pickSection(kFin.data?.data || {}, FIN_KEYS) }, p_versions: { finance: kFin.data?.sections?.finance } });
  check('…view only: the officer still can’t change finance', !kWrite.ok && kWrite.code === 'section_not_allowed', kWrite.code);
  const ceoFull = await saveRoles(A.token, foFinance('manage'));
  const kWrite2 = await rpc(K.token, 'save_sections', { p_company: coA, p_sections: { finance: pickSection((await rpc(K.token, 'load_workspace', { p_company: coA })).data?.data || {}, FIN_KEYS) }, p_versions: { finance: (await rpc(K.token, 'load_workspace', { p_company: coA })).data?.sections?.finance } });
  check('the CEO can give “View & change”, and the server then allows it', ceoFull.ok && kWrite2.ok, `${ceoFull.code} ${kWrite2.code}`);
  const otherCo = await rpc(B.token, 'load_workspace', { p_company: coB });
  check('another company’s roles are unaffected', otherCo.ok && !JSON.stringify(otherCo.data?.data || {}).includes('rolePermissions'));
  const rolesBack = await saveRoles(A.token, null);
  const kReset = await rpc(K.token, 'load_workspace', { p_company: coA });
  check('back to FIE’s defaults: finance is closed to the officer again', rolesBack.ok && kReset.ok && !kReset.data.readable.includes('finance'), `${rolesBack.code} ${JSON.stringify(kReset.data?.readable)}`);
  // One person's access, on top of their job role (migration 0008).
  const saveTeam = async (token, change) => {
    const cur = (await select(A.token, 'workspace_sections', `select=data,version&company_id=eq.${coA}&section=eq.team`)).data?.[0];
    const team = structuredClone(cur.data.team || []);
    change(team);
    return rpc(token, 'save_sections', { p_company: coA, p_sections: { team: { ...cur.data, team } }, p_versions: { team: cur.version } });
  };
  const kRecord = (over) => (team) => {
    const i = team.findIndex((x) => x.userId === K.id);
    const rec = { id: 'm-k', userId: K.id, name: 'Kofi Owusu', role: 'facility_officer', scope: 'all', propertyIds: [], ...(over ? { accessOverride: over } : {}) };
    if (i >= 0) { team[i] = { ...team[i], ...rec }; if (!over) delete team[i].accessOverride; } else team.push(rec);
  };
  const kPlain = await saveTeam(A.token, kRecord(null));
  const aOne = await saveTeam(A.token, kRecord({ finance: 'view' }));
  const kOne = await rpc(K.token, 'load_workspace', { p_company: coA });
  check('the CEO gives one Facility officer finance (view only)', kPlain.ok && aOne.ok && kOne.ok && kOne.data.readable.includes('finance'), `${kPlain.code} ${aOne.code} ${JSON.stringify(kOne.data?.readable)}`);
  const kOneWrite = await rpc(K.token, 'save_sections', { p_company: coA, p_sections: { finance: pickSection(kOne.data?.data || {}, FIN_KEYS) }, p_versions: { finance: kOne.data?.sections?.finance } });
  check('…view only: they still can’t change finance', !kOneWrite.ok && kOneWrite.code === 'section_not_allowed', kOneWrite.code);
  const sOne = await saveTeam(S.token, kRecord({ finance: 'manage' }));
  check('an Assistant can edit the team but not anyone’s access', !sOne.ok && sOne.code === 'access_not_allowed', sOne.code);
  const sSelf = await saveTeam(S.token, (team) => team.push({ id: 'm-sneaky', userId: S.id, name: 'Me again', role: 'administration', accessOverride: { finance: 'manage' } }));
  check('…nor slip in a second record giving themselves more', !sSelf.ok && sSelf.code === 'access_not_allowed', sSelf.code);
  const mUp = await saveTeam(M.token, kRecord({ finance: 'manage' }));
  check('Leadership can’t give a person more than they have themselves', !mUp.ok && mUp.code === 'level_too_high', mUp.code);
  const mSelf = await saveTeam(M.token, (team) => team.push({ id: 'm-self', userId: M.id, name: 'Me', role: 'administration', accessOverride: { reports: 'view' } }));
  check('Leadership can’t change their own access', !mSelf.ok && mSelf.code === 'own_access', mSelf.code);
  const mCeoAccess = await saveTeam(M.token, (team) => team.push({ id: 'm-ceo', userId: A.id, name: 'CEO', role: 'owner', accessOverride: { finance: 'none' } }));
  check('Leadership can’t change a CEO’s access', !mCeoAccess.ok, mCeoAccess.code);
  const mDown = await saveTeam(M.token, kRecord({ finance: 'none', maintenance: 'view' }));
  const kDown = await rpc(K.token, 'load_workspace', { p_company: coA });
  check('Leadership can lower a person’s access, and the server applies it', mDown.ok && kDown.ok && !kDown.data.readable.includes('finance'), `${mDown.code} ${JSON.stringify(kDown.data?.readable)}`);
  const kMaint = await rpc(K.token, 'save_sections', { p_company: coA, p_sections: { maintenance: pickSection(kDown.data?.data || {}, ['maintenance']) }, p_versions: { maintenance: kDown.data?.sections?.maintenance } });
  check('…maintenance now view only for them: their saves there are refused', !kMaint.ok && kMaint.code === 'section_not_allowed', kMaint.code);
  const aReset = await saveTeam(A.token, kRecord(null));
  const kBack = await rpc(K.token, 'load_workspace', { p_company: coA });
  const kMaintBack = await rpc(K.token, 'save_sections', { p_company: coA, p_sections: { maintenance: pickSection(kBack.data?.data || {}, ['maintenance']) }, p_versions: { maintenance: kBack.data?.sections?.maintenance } });
  check('back to their job role: maintenance works again, finance stays closed', aReset.ok && kMaintBack.ok && !kBack.data.readable.includes('finance'), `${aReset.code} ${kMaintBack.code}`);
  // The platform owner makes a new setup link for a PIN member (migration 0009).
  const cCode = await api({ action: 'new-code', companyId: coA, userId: K.id }, C.token);
  check('an outsider can’t make setup links for A’s people', cCode.status === 403, JSON.stringify(cCode.body));
  const dCode = await api({ action: 'new-code', companyId: coA, userId: K.id }, D.token);
  const kOldPin = await api({ action: 'signin', companyId: coA, ref: addK.body.memberRef, pin: '730415' });
  const kNew = await api({ action: 'setup', companyId: coA, ref: dCode.body.memberRef, code: dCode.body.code, pin: '905172' });
  check('the platform owner makes a new setup link for a PIN member; the old PIN stops and the new link works', dCode.status === 200 && kOldPin.status !== 200 && kNew.status === 200, `${dCode.status} ${kOldPin.status} ${kNew.status}`);
  const dAudit = await admin(`/rest/v1/admin_audit?select=actor&company_id=eq.${coA}&action=eq.member.setup_code&actor=eq.${D.id}`);
  check('…and it is in the company’s audit log under the platform owner', dAudit.ok && dAudit.data.length === 1);
  await rpc(A.token, 'set_member', { p_company: coA, p_user: M.id, p_role: 'manager', p_authority: 'administrator' });

  // Only the CEO sets or changes prices (migration 0009).
  const saveStructure = async (token, change) => {
    const cur = (await select(A.token, 'workspace_sections', `select=data,version&company_id=eq.${coA}&section=eq.structure`)).data?.[0];
    const data = structuredClone(cur.data);
    data.units ||= []; data.variants ||= [];
    change(data);
    return rpc(token, 'save_sections', { p_company: coA, p_sections: { structure: data }, p_versions: { structure: cur.version } });
  };
  const mPrice = await saveStructure(M.token, (d) => { d.units[0].rent = 999; });
  check('an Administrator can’t change a room’s rent', !mPrice.ok && mPrice.code === 'price_ceo_only', mPrice.code);
  const mFreq = await saveStructure(M.token, (d) => { d.units[0].rentFrequency = 'yearly'; });
  check('…nor how often it is charged', !mFreq.ok && mFreq.code === 'price_ceo_only', mFreq.code);
  const mVarPriced = await saveStructure(M.token, (d) => { d.variants.push({ id: `v-${tag}`, propertyId: 'p1', name: 'Studio', rent: 500 }); });
  check('…nor add a priced variant', !mVarPriced.ok && mVarPriced.code === 'price_ceo_only', mVarPriced.code);
  const mUnitPriced = await saveStructure(M.token, (d) => { d.units.push({ id: `u-${tag}`, propertyId: 'p1', label: '9Z', status: 'vacant', rent: 700 }); });
  check('…nor add a room with its own price', !mUnitPriced.ok && mUnitPriced.code === 'price_ceo_only', mUnitPriced.code);
  const mPlain = await saveStructure(M.token, (d) => {
    d.units[0].label = `${d.units[0].label}`; d.units[0].description = 'Freshly painted';
    d.variants.push({ id: `v-${tag}`, propertyId: 'p1', name: 'Studio', rent: null });
    d.units.push({ id: `u-${tag}`, propertyId: 'p1', label: '9Z', status: 'vacant', rent: 0, variantId: `v-${tag}` });
  });
  check('…but can still edit rooms and add unpriced variants and rooms', mPlain.ok, mPlain.code);
  const aPrice = await saveStructure(A.token, (d) => { d.variants.find((v) => v.id === `v-${tag}`).rent = 650; d.units.find((u) => u.id === `u-${tag}`).rent = 650; d.units[0].rent = 1200; });
  check('the CEO sets and changes prices', aPrice.ok, aPrice.code);
  const mFromVariant = await saveStructure(M.token, (d) => { d.units.push({ id: `u2-${tag}`, propertyId: 'p1', label: '9Y', status: 'vacant', rent: 650, variantId: `v-${tag}` }); });
  check('a new room may take its variant’s price', mFromVariant.ok, mFromVariant.code);
  // Put company A's rooms back as they were, for the checks below.
  await saveStructure(A.token, (d) => { d.units = d.units.filter((u) => !String(u.id).endsWith(tag)); d.variants = d.variants.filter((v) => v.id !== `v-${tag}`); delete d.units[0].description; d.units[0].rent = undefined; });

  section('Platform owner appoints a new CEO (e.g. after a death)');
  const why = 'CEO passed away; death certificate seen (test)';
  const cCeo = await rpc(C.token, 'admin_make_ceo', { p_company: coA, p_user: M.id, p_reason: why });
  check('nobody but the platform owner can appoint a CEO', !cCeo.ok && cCeo.code === 'no_access', cCeo.code);
  const mSelfCeo = await rpc(M.token, 'admin_make_ceo', { p_company: coA, p_user: M.id, p_reason: why });
  check('…not even an Administrator of the company, for themselves', !mSelfCeo.ok && mSelfCeo.code === 'no_access', mSelfCeo.code);
  const noWhy = await rpc(D.token, 'admin_make_ceo', { p_company: coA, p_user: M.id, p_reason: 'because' });
  check('a reason is required', !noWhy.ok && noWhy.code === 'reason_required', noWhy.code);
  const dCeo = await rpc(D.token, 'admin_make_ceo', { p_company: coA, p_user: M.id, p_reason: why });
  const mRow = await admin(`/rest/v1/company_members?select=authority,role&company_id=eq.${coA}&user_id=eq.${M.id}`);
  check('the platform owner makes an Administrator a CEO (job role Owner)', dCeo.ok && mRow.data?.[0]?.authority === 'ceo' && mRow.data?.[0]?.role === 'owner', `${dCeo.code} ${JSON.stringify(mRow.data)}`);
  const ceoAudit = await admin(`/rest/v1/admin_audit?select=actor,detail&company_id=eq.${coA}&action=eq.member.made_ceo_by_support`);
  check('…written to the audit log with the reason and who did it', ceoAudit.ok && ceoAudit.data.length === 1 && ceoAudit.data[0].actor === D.id && ceoAudit.data[0].detail?.reason === why, JSON.stringify(ceoAudit.data));
  const mNowCeo = await saveStructure(M.token, (d) => { d.units[0].rent = 1300; });
  check('…and the new CEO can do what a CEO does (set prices)', mNowCeo.ok, mNowCeo.code);
  const twice = await rpc(D.token, 'admin_make_ceo', { p_company: coA, p_user: M.id, p_reason: why });
  check('someone already a CEO is refused', !twice.ok && twice.code === 'already_ceo', twice.code);
  await saveStructure(A.token, (d) => { d.units[0].rent = undefined; });
  const backDown = await rpc(A.token, 'set_member', { p_company: coA, p_user: M.id, p_role: 'manager', p_authority: 'administrator' });
  const mSusp = await rpc(D.token, 'admin_set_member_status', { p_company: coA, p_user: M.id, p_status: 'suspended' });
  const mReact = await rpc(D.token, 'admin_set_member_status', { p_company: coA, p_user: M.id, p_status: 'active' });
  const suspAudit = await admin(`/rest/v1/admin_audit?select=action&company_id=eq.${coA}&actor=eq.${D.id}&action=like.member.*_by_support`);
  check('suspending and reactivating someone is now in the audit log', backDown.ok && mSusp.ok && mReact.ok && suspAudit.data?.length === 3, `${backDown.code} ${JSON.stringify(suspAudit.data)}`);

  section('Platform owner: counts, backups, restore');
  const dov = await rpc(D.token, 'admin_overview');
  const rowA = dov.data?.companies?.find((c) => c.id === coA);
  check('the platform owner sees company counts', dov.ok && rowA?.counts?.tenants === 1 && rowA?.counts?.units === 2, dov.code);
  check('the overview contains no company records', dov.ok && !JSON.stringify(dov.data).includes('SECRET-A'));
  const dSec = await select(D.token, 'workspace_sections', 'select=company_id');
  check('the platform owner cannot read company records directly (only their own demo)', dSec.ok && dSec.data.every((r) => r.company_id === ownerDemoId) && !dSec.data.some((r) => r.company_id === coA));
  const bn = await rpc(D.token, 'admin_backup_now', { p_company: coA });
  check('the platform owner can take a backup', bn.ok, bn.code);
  w = (await rpc(A.token, 'load_workspace', { p_company: coA })).data;
  const wipe = await rpc(A.token, 'save_sections', { p_company: coA, p_sections: { tenancy: { tenants: [], leases: [] } }, p_versions: { tenancy: w.sections.tenancy } });
  check('A changes its data after the backup', wipe.ok, wipe.code);
  const backups = await rpc(D.token, 'admin_list_backups', { p_company: coA });
  const manual = backups.data?.find((b) => b.reason === 'manual');
  const rs = await rpc(D.token, 'admin_restore_backup', { p_backup: manual?.id });
  const after = await rpc(A.token, 'load_workspace', { p_company: coA });
  check('restoring brings the data back', rs.ok && JSON.stringify(after.data?.data).includes('SECRET-A'), rs.code);
  const staleAfter = await rpc(A.token, 'save_sections', { p_company: coA, p_sections: { tenancy: { tenants: [] } }, p_versions: { tenancy: wipe.data?.sections?.tenancy } });
  check('a copy opened before the restore must reload (conflict)', !staleAfter.ok && staleAfter.code === 'workspace_conflict', staleAfter.code);
  const wrong = await admin('/rest/v1/workspace_backups', { method: 'POST', body: { company_id: coA, version: 1, data: doc(coB), reason: 'imported' }, headers: { Prefer: 'return=representation' } });
  const rsWrong = await rpc(D.token, 'admin_restore_backup', { p_backup: wrong.data?.[0]?.id });
  check('a restore point holding another company’s data is refused', !rsWrong.ok && rsWrong.code === 'invalid_workspace', rsWrong.code);
  const dis = await rpc(D.token, 'admin_set_company_status', { p_company: coB, p_status: 'disabled' });
  const bDisabled = await rpc(B.token, 'load_workspace', { p_company: coB });
  const lookDisabled = await api({ action: 'lookup', company: `Iso Homes B ${tag}` });
  check('a disabled company can’t be opened or found', dis.ok && !bDisabled.ok && lookDisabled.status === 404, `${bDisabled.code} ${lookDisabled.status}`);
  const statusAudit = await admin(`/rest/v1/admin_audit?select=action&company_id=eq.${coB}&action=eq.company.disabled`);
  const backupAudit = await admin(`/rest/v1/admin_audit?select=action&company_id=eq.${coA}&action=eq.backup.taken`);
  check('disabling a company and taking a backup are now recorded', statusAudit.data?.length === 1 && backupAudit.data?.length >= 1, `${JSON.stringify(statusAudit.data)} ${JSON.stringify(backupAudit.data)}`);
  await rpc(D.token, 'admin_set_company_status', { p_company: coB, p_status: 'active' });

  section('Administration (migration 0012)');
  for (const [fn, args] of [['admin_activity', {}], ['admin_people', {}], ['admin_company_detail', { p_company: coA }], ['admin_developers', {}],
    ['admin_rename_company', { p_company: coA, p_name: `Hijacked ${tag}` }], ['admin_export_company', { p_company: coA, p_reason: 'I would like your data please' }], ['admin_remove_developer', { p_user: D.id }]]) {
    const byCeo = await rpc(A.token, fn, args);
    check(`a company CEO can’t use ${fn}`, !byCeo.ok && byCeo.code === 'no_access', byCeo.code);
  }
  const svcDirect = await rpc(A.token, 'svc_add_developer', { p_actor: D.id, p_user: A.id });
  check('nobody can call svc_add_developer directly (server only)', !svcDirect.ok && !(await admin(`/rest/v1/pilot_admins?user_id=eq.${A.id}&select=user_id`)).data?.length, svcDirect.code);
  const ppl = await rpc(D.token, 'admin_people');
  const pplA = ppl.data?.filter((x) => x.companyId === coA) || [];
  check('People lists every company’s members, with company and level', ppl.ok && pplA.some((x) => x.userId === A.id && x.authority === 'ceo') && pplA.every((x) => x.companyName), ppl.code);
  check('…and no company records', ppl.ok && !JSON.stringify(ppl.data).includes('SECRET-A'));
  const actA = await rpc(D.token, 'admin_activity', { p_company: coA });
  check('the activity log shows a company’s sensitive actions, with who did them', actA.ok && actA.data.some((x) => x.action === 'member.made_ceo_by_support' && x.actor === 'FIE developer' && x.detail?.reason === why) && actA.data.every((x) => x.companyId === coA), actA.code);
  const actMembers = await rpc(D.token, 'admin_activity', { p_company: coA, p_action: 'member.' });
  check('…filtered by kind of action', actMembers.ok && actMembers.data.length > 0 && actMembers.data.every((x) => x.action.startsWith('member.')), actMembers.code);
  const secretKey = /"(password|pin|code|token|access_token|refresh_token|secret)"\s*:/i;
  check('…without passwords, PINs or tokens', actA.ok && !secretKey.test(JSON.stringify(actA.data)), (JSON.stringify(actA.data).match(/.{60}"(password|pin|code|token|access_token|refresh_token|secret)"\s*:.{60}/i) || [''])[0]);
  const det = await rpc(D.token, 'admin_company_detail', { p_company: coA });
  check('a company’s pending invitations can be listed', det.ok && Array.isArray(det.data?.invites), det.code);
  const badName = await rpc(D.token, 'admin_rename_company', { p_company: coA, p_name: 'x' });
  const takenName = await rpc(D.token, 'admin_rename_company', { p_company: coA, p_name: `iso homes b ${tag}` });
  check('a company can’t be renamed to nothing or to another company’s name', !badName.ok && badName.code === 'invalid_name' && !takenName.ok && takenName.code === 'company_name_taken', `${badName.code} ${takenName.code}`);
  const ren = await rpc(D.token, 'admin_rename_company', { p_company: coA, p_name: `Iso Renamed A ${tag}` });
  const renRow = await admin(`/rest/v1/companies?id=eq.${coA}&select=name`);
  const renAudit = await admin(`/rest/v1/admin_audit?select=detail&company_id=eq.${coA}&action=eq.company.renamed`);
  check('the developer renames a company (recorded with the old name)', ren.ok && renRow.data?.[0]?.name === `Iso Renamed A ${tag}` && renAudit.data?.[0]?.detail?.to === `Iso Renamed A ${tag}` && Boolean(renAudit.data?.[0]?.detail?.from), `${ren.code} ${JSON.stringify(renAudit.data)}`);
  const noReason = await rpc(D.token, 'admin_export_company', { p_company: coA, p_reason: 'why not' });
  check('exporting a company needs a reason', !noReason.ok && noReason.code === 'reason_required', noReason.code);
  const exp = await rpc(D.token, 'admin_export_company', { p_company: coA, p_reason: 'The CEO asked for a copy (test)' });
  const expAudit = await admin(`/rest/v1/admin_audit?select=actor,detail&company_id=eq.${coA}&action=eq.company.exported_by_support`);
  check('the export holds the company’s data, and is recorded with the reason', exp.ok && exp.data?.format === 'fie-company-export' && JSON.stringify(exp.data?.data).includes('SECRET-A') && expAudit.data?.length === 1 && expAudit.data[0].actor === D.id && /copy/.test(expAudit.data[0].detail?.reason), `${exp.code} ${JSON.stringify(expAudit.data)}`);
  const devs = await rpc(D.token, 'admin_developers');
  check('Developers lists who has console access, marking you', devs.ok && devs.data.some((x) => x.userId === D.id && x.isMe && x.active), devs.code);
  const self = await rpc(D.token, 'admin_remove_developer', { p_user: D.id });
  check('you can’t remove yourself as a developer', !self.ok && self.code === 'cannot_remove_self', self.code);
  const inCo = await api({ action: 'add-developer', email: A.email }, D.token);
  check('a company account can’t be made a developer', inCo.status === 409 && inCo.body?.error === 'in_a_company', JSON.stringify(inCo.body));
  const byCeoAdd = await api({ action: 'add-developer', email: `fie-iso-x-${tag}@example.com` }, A.token);
  check('a company CEO can’t add developers', byCeoAdd.status === 403, JSON.stringify(byCeoAdd.body));
  const E = await makeUser('E');
  const addE = await api({ action: 'add-developer', email: E.email }, D.token);
  const eOverview = await rpc(E.token, 'admin_overview');
  check('the developer adds another developer (an existing account: no link needed)', addE.status === 200 && addE.body?.existingAccount === true && !addE.body?.link && eOverview.ok, `${JSON.stringify(addE.body)} ${eOverview.code}`);
  const newEmail = `fie-iso-newdev-${tag}@example.com`;
  const addNew = await api({ action: 'add-developer', email: newEmail }, D.token);
  const newRow = await admin(`/auth/v1/admin/users?per_page=200`);
  const newId = newRow.data?.users?.find((u) => u.email === newEmail)?.id;
  if (newId) createdUsers.push(newId);
  check('a new developer gets a one-time link to choose a password', addNew.status === 200 && /^https?:\/\//.test(addNew.body?.link || '') && Boolean(newId), `${addNew.status} ${JSON.stringify(addNew.body)?.slice(0, 120)}`);
  const rmE = await rpc(D.token, 'admin_remove_developer', { p_user: E.id });
  const eAfter = await rpc(E.token, 'admin_overview');
  const devAudit = await admin(`/rest/v1/admin_audit?select=action&action=in.(developer.added,developer.removed)&target=like.*${tag}*`);
  check('removing a developer takes their access away; adding and removing are recorded', rmE.ok && !eAfter.ok && eAfter.code === 'no_access' && devAudit.data?.filter((x) => x.action === 'developer.added').length === 2 && devAudit.data?.some((x) => x.action === 'developer.removed'), `${rmE.code} ${eAfter.code} ${JSON.stringify(devAudit.data)}`);
}

async function cleanup() {
  for (const id of createdCompanies.filter(Boolean)) await admin(`/rest/v1/companies?id=eq.${id}`, { method: 'DELETE' });
  for (const email of requestEmails) await admin(`/rest/v1/registration_requests?email=eq.${encodeURIComponent(email)}`, { method: 'DELETE' });
  await admin(`/rest/v1/pilot_access?email=like.fie-iso-*-${tag}@example.com`, { method: 'DELETE' });
  await admin(`/rest/v1/admin_audit?target=like.*${tag}*`, { method: 'DELETE' });
  for (const id of createdUsers) {
    await admin(`/rest/v1/app_events?user_id=eq.${id}`, { method: 'DELETE' });
    await admin(`/rest/v1/pilot_admins?user_id=eq.${id}`, { method: 'DELETE' });
    await admin(`/auth/v1/admin/users/${id}`, { method: 'DELETE' });
  }
}

try {
  await main();
} catch (e) {
  check('test run completed', false, e.stack || e.message);
} finally {
  await cleanup().catch((e) => console.error('cleanup:', e.message));
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} access and isolation checks passed`);
process.exit(failed ? 1 : 0);
