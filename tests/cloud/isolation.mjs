#!/usr/bin/env node
/**
 * Live cross-company isolation test against a real Supabase project.
 *
 *   npm run test:cloud -- --dev
 *
 * Reads SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY from
 * .env.local (or the environment). The service key is used HERE ONLY, to
 * create and delete throwaway test users (…@example.com); every check below
 * is made with an ordinary user's sign-in, exactly as the browser would.
 *
 * Run it against the DEVELOPMENT project only. It refuses without --dev, and
 * refuses if SUPABASE_URL equals PILOT_SUPABASE_URL or PRODUCTION_SUPABASE_URL.
 *
 * Every check is reported. Exit code 1 if any fails.
 */

import { loadLocalEnv } from '../../scripts/build.mjs';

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

async function http(path, { method = 'GET', token, key = ANON, body, headers = {} } = {}) {
  const res = await fetch(URL_ + path, {
    method,
    headers: { apikey: key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data, code: data?.message || data?.code || data?.error || '' };
}
const admin = (path, opts = {}) => http(path, { ...opts, key: SERVICE, token: SERVICE });
const rpc = (token, name, args = {}) => http(`/rest/v1/rpc/${name}`, { method: 'POST', token, body: args });
const select = (token, table, query = 'select=*') => http(`/rest/v1/${table}?${query}`, { token });
const insert = (token, table, row) => http(`/rest/v1/${table}`, { method: 'POST', token, body: row, headers: { Prefer: 'return=minimal' } });
const patch = (token, table, filter, row) => http(`/rest/v1/${table}?${filter}`, { method: 'PATCH', token, body: row, headers: { Prefer: 'return=representation' } });

const tag = Math.random().toString(36).slice(2, 8);
const PASSWORD = `Iso-${tag}-Test-2026`;
const people = {};
const createdCompanies = [];

async function makeUser(name) {
  const email = `fie-iso-${name}-${tag}@example.com`;
  const r = await admin('/auth/v1/admin/users', { method: 'POST', body: { email, password: PASSWORD, email_confirm: true } });
  if (!r.ok) throw new Error(`could not create test user ${email}: ${r.status} ${JSON.stringify(r.data)}`);
  const s = await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password: PASSWORD } });
  if (!s.ok) throw new Error(`could not sign in ${email}: ${s.status}`);
  people[name] = { id: r.data.id, email, token: s.data.access_token };
  return people[name];
}
const workspaceFor = (companyId, extra = {}) => ({ organisations: [{ id: companyId, name: 'Test' }], properties: [], units: [], tenants: [], leases: [], payments: [], expenses: [], team: [], ...extra });

async function main() {
  const migrated = await admin('/rest/v1/fie_migrations?select=name');
  if (!migrated.ok || !migrated.data.some((m) => m.name === '0001_pilot_workspaces')) throw new Error('migration 0001_pilot_workspaces has not been run on this project.');

  const A = await makeUser('a'); const B = await makeUser('b'); const C = await makeUser('c'); const D = await makeUser('admin');
  await admin('/rest/v1/pilot_access', { method: 'POST', body: [{ email: A.email }, { email: B.email }], headers: { Prefer: 'return=minimal' } });
  await admin('/rest/v1/pilot_admins', { method: 'POST', body: { user_id: D.id }, headers: { Prefer: 'return=minimal' } });

  // --- Companies ---------------------------------------------------------------
  const ca = await rpc(A.token, 'create_company', { p_name: `Iso A ${tag}`, p_city: 'Accra', p_currency: 'GHS', p_is_demo: false, p_display_name: 'Tester A' });
  const cb = await rpc(B.token, 'create_company', { p_name: `Iso B ${tag}`, p_city: 'Kumasi', p_currency: 'GHS', p_is_demo: false, p_display_name: 'Tester B' });
  check('participant A can create a company', ca.ok, ca.code);
  check('participant B can create a company', cb.ok, cb.code);
  const coA = ca.data?.id; const coB = cb.data?.id;
  createdCompanies.push(coA, coB);
  const cc = await rpc(C.token, 'create_company', { p_name: 'Not allowed', p_is_demo: false });
  check('someone not on the pilot cannot create a company', !cc.ok && cc.code === 'not_on_pilot', cc.code);
  if (cc.ok) createdCompanies.push(cc.data.id);

  // Seed both workspaces with a recognisable record.
  const sa = await rpc(A.token, 'save_workspace', { p_company: coA, p_data: workspaceFor(coA, { tenants: [{ id: 't-a', name: 'SECRET-A' }] }), p_expected_version: 0 });
  const sb = await rpc(B.token, 'save_workspace', { p_company: coB, p_data: workspaceFor(coB, { tenants: [{ id: 't-b', name: 'SECRET-B' }] }), p_expected_version: 0 });
  check('A can save its own workspace', sa.ok && sa.data === 1, sa.code);
  check('B can save its own workspace', sb.ok && sb.data === 1, sb.code);

  // --- A against B: every route refused -----------------------------------------
  const lw = await rpc(A.token, 'load_workspace', { p_company: coB });
  check('A cannot load B’s workspace (RPC)', !lw.ok && lw.code === 'no_access', lw.code);
  const sw = await rpc(A.token, 'save_workspace', { p_company: coB, p_data: workspaceFor(coB), p_expected_version: 1 });
  check('A cannot overwrite B’s workspace (RPC)', !sw.ok && sw.code === 'no_access', sw.code);
  const hijack = await rpc(A.token, 'save_workspace', { p_company: coA, p_data: workspaceFor(coB), p_expected_version: 1 });
  check('A cannot save a document labelled as B into its own company', !hijack.ok && hijack.code === 'invalid_workspace', hijack.code);
  const ws = await select(A.token, 'workspaces', 'select=company_id,data');
  check('A reads only its own workspace rows (RLS)', ws.ok && ws.data.length === 1 && ws.data[0].company_id === coA, JSON.stringify(ws.data?.map((w) => w.company_id)));
  check('no B record appears in anything A can read', !JSON.stringify(ws.data).includes('SECRET-B'));
  const comp = await select(A.token, 'companies', 'select=id');
  check('A sees only its own company (RLS)', comp.ok && comp.data.length === 1 && comp.data[0].id === coA);
  const mem = await select(A.token, 'company_members', `select=*&company_id=eq.${coB}`);
  check('A cannot list B’s members (RLS)', mem.ok && mem.data.length === 0);
  const directWrite = await patch(A.token, 'workspaces', `company_id=eq.${coB}`, { data: workspaceFor(coB) });
  check('A cannot write B’s workspace table directly', !directWrite.ok || (Array.isArray(directWrite.data) && directWrite.data.length === 0), `${directWrite.status}`);
  const ownDirect = await patch(A.token, 'workspaces', `company_id=eq.${coA}`, { version: 99 });
  check('A cannot bypass save_workspace even for its own row', !ownDirect.ok || (Array.isArray(ownDirect.data) && ownDirect.data.length === 0), `${ownDirect.status}`);
  const inv = await rpc(A.token, 'invite_member', { p_company: coB, p_email: 'intruder@example.com', p_role: 'manager' });
  check('A cannot invite people into B', !inv.ok && inv.code === 'no_access', inv.code);
  const selfInvite = await rpc(A.token, 'invite_member', { p_company: coB, p_email: A.email, p_role: 'manager' });
  check('A cannot add itself to B (NULL-role regression)', !selfInvite.ok && selfInvite.code === 'no_access', selfInvite.code);
  const aInB = await rpc(A.token, 'load_workspace', { p_company: coB });
  check('…and still cannot open B afterwards', !aInB.ok && aInB.code === 'no_access', aInB.code);
  const setB = await rpc(A.token, 'set_member', { p_company: coB, p_user: B.id, p_role: 'facility_officer', p_status: null });
  check('A cannot change roles in B', !setB.ok && setB.code === 'no_access', setB.code);
  const suspB = await rpc(A.token, 'set_member', { p_company: coB, p_user: B.id, p_role: null, p_status: 'suspended' });
  check('A cannot suspend people in B', !suspB.ok && suspB.code === 'no_access', suspB.code);
  const cancelB = await rpc(A.token, 'cancel_invite', { p_company: coB, p_email: 'anyone@example.com' });
  check('A cannot cancel B’s invitations', !cancelB.ok && cancelB.code === 'no_access', cancelB.code);
  const resetB = await rpc(A.token, 'reset_demo_workspace', { p_company: coB, p_data: workspaceFor(coB) });
  check('A cannot reset B', !resetB.ok && resetB.code === 'no_access', resetB.code);
  const nullVersion = await rpc(A.token, 'save_workspace', { p_company: coA, p_data: workspaceFor(coA), p_expected_version: null });
  check('a save without a version is refused (no blind overwrite)', !nullVersion.ok && nullVersion.code === 'workspace_conflict', nullVersion.code);
  const reset = await rpc(A.token, 'reset_demo_workspace', { p_company: coA, p_data: workspaceFor(coA) });
  check('a real company cannot be reset as a demo', !reset.ok && reset.code === 'not_a_demo_company', reset.code);

  // --- Optimistic save ---------------------------------------------------------
  const stale = await rpc(A.token, 'save_workspace', { p_company: coA, p_data: workspaceFor(coA), p_expected_version: 0 });
  check('a stale save is refused as a conflict', !stale.ok && stale.code === 'workspace_conflict', stale.code);

  // --- Feedback ----------------------------------------------------------------
  const fb = await insert(B.token, 'feedback', { company_id: coB, user_id: B.id, category: 'bug', module: 'payments', description: 'FEEDBACK-B private text' });
  check('B can send feedback for its company', fb.ok, fb.code);
  const fbA = await select(A.token, 'feedback', 'select=id,description');
  check('A cannot read B’s feedback', fbA.ok && !JSON.stringify(fbA.data).includes('FEEDBACK-B'));
  const fbForge = await insert(A.token, 'feedback', { company_id: coB, user_id: A.id, category: 'bug', description: 'forged into B' });
  check('A cannot file feedback into B', !fbForge.ok, `${fbForge.status}`);
  const fbStatus = await patch(B.token, 'feedback', `company_id=eq.${coB}`, { status: 'closed' });
  check('participants cannot change feedback status', !fbStatus.ok || (Array.isArray(fbStatus.data) && fbStatus.data.length === 0), `${fbStatus.status}`);

  // --- Monitoring events ------------------------------------------------------
  const evForge = await insert(A.token, 'app_events', { company_id: coB, user_id: A.id, kind: 'client_error', detail: 'x' });
  check('A cannot log events against B', !evForge.ok, `${evForge.status}`);
  const evRead = await select(A.token, 'app_events', 'select=id');
  check('participants cannot read monitoring events', evRead.ok && evRead.data.length === 0);

  // --- Admin functions -----------------------------------------------------
  const ov = await rpc(A.token, 'admin_overview');
  check('a participant cannot open pilot administration', !ov.ok && ov.code === 'no_access', ov.code);
  const pa = await insert(A.token, 'pilot_access', { email: 'friend@example.com' });
  check('a participant cannot add people to the pilot', !pa.ok, `${pa.status}`);
  const bk = await select(A.token, 'workspace_backups', 'select=id');
  check('a participant cannot read backups', bk.ok && bk.data.length === 0);

  // --- Anonymous (signed out) ------------------------------------------------------
  const anonCtx = await rpc(null, 'my_context');
  check('signed-out requests cannot call FIE functions', !anonCtx.ok);
  const anonWs = await select(null, 'workspaces', 'select=company_id');
  check('signed-out requests cannot read workspaces', !anonWs.ok || anonWs.data.length === 0, `${anonWs.status}`);
  const anonFb = await select(null, 'feedback', 'select=id');
  check('signed-out requests cannot read feedback', !anonFb.ok || anonFb.data.length === 0, `${anonFb.status}`);

  // --- Membership changes ------------------------------------------------------
  const add = await rpc(A.token, 'invite_member', { p_company: coA, p_email: B.email, p_role: 'accounts' });
  check('A (owner) can add B to company A', add.ok && add.data?.status === 'added', add.code);
  const bLoads = await rpc(B.token, 'load_workspace', { p_company: coA });
  check('B can then open company A', bLoads.ok && JSON.stringify(bLoads.data).includes('SECRET-A'), bLoads.code);
  const bAdmin = await rpc(B.token, 'invite_member', { p_company: coA, p_email: 'x@example.com', p_role: 'manager' });
  check('B (accounts role) cannot invite in company A', !bAdmin.ok && bAdmin.code === 'no_access', bAdmin.code);
  const susp = await rpc(A.token, 'set_member', { p_company: coA, p_user: B.id, p_role: null, p_status: 'suspended' });
  check('A can suspend B in company A', susp.ok, susp.code);
  const bAfter = await rpc(B.token, 'load_workspace', { p_company: coA });
  check('suspended B can no longer open company A', !bAfter.ok && bAfter.code === 'no_access', bAfter.code);
  const bWsAfter = await select(B.token, 'workspaces', 'select=company_id');
  check('suspended B no longer reads company A’s rows', bWsAfter.ok && !bWsAfter.data.some((w) => w.company_id === coA));
  const bOwn = await rpc(B.token, 'load_workspace', { p_company: coB });
  check('B still opens its own company', bOwn.ok, bOwn.code);
  const lastOwner = await rpc(A.token, 'set_member', { p_company: coA, p_user: A.id, p_role: 'manager', p_status: null });
  check('the last owner cannot demote themselves', !lastOwner.ok && lastOwner.code === 'last_owner', lastOwner.code);

  // --- Pilot admin: counts, not records; backups and restore ---------------------
  const dov = await rpc(D.token, 'admin_overview');
  const rowA = dov.data?.companies?.find((c) => c.id === coA);
  check('the pilot admin sees company counts', dov.ok && rowA?.counts?.tenants === 1, dov.code);
  check('the overview contains no company records', dov.ok && !JSON.stringify(dov.data).includes('SECRET-A'));
  const dws = await select(D.token, 'workspaces', 'select=company_id');
  check('the pilot admin cannot read company records directly', dws.ok && dws.data.length === 0);
  const bn = await rpc(D.token, 'admin_backup_now', { p_company: coA });
  check('the pilot admin can take a backup', bn.ok, bn.code);
  const s2 = await rpc(A.token, 'save_workspace', { p_company: coA, p_data: workspaceFor(coA, { tenants: [] }), p_expected_version: 1 });
  check('A changes its data after the backup', s2.ok, s2.code);
  const list = await rpc(D.token, 'admin_list_backups', { p_company: coA });
  const manual = list.data?.find((b) => b.reason === 'manual');
  check('the backup is listed', list.ok && Boolean(manual), list.code);
  const rs = await rpc(D.token, 'admin_restore_backup', { p_backup: manual?.id });
  check('the pilot admin can restore it', rs.ok, rs.code);
  const after = await rpc(A.token, 'load_workspace', { p_company: coA });
  check('restored data is back', after.ok && JSON.stringify(after.data.data).includes('SECRET-A'), after.code);
  const list2 = await rpc(D.token, 'admin_list_backups', { p_company: coA });
  check('the pre-restore state was kept as a backup', list2.ok && list2.data.some((b) => b.reason === 'before restore'));
  const staleAfterRestore = await rpc(A.token, 'save_workspace', { p_company: coA, p_data: workspaceFor(coA), p_expected_version: 2 });
  check('an open copy older than the restore must reload (conflict)', !staleAfterRestore.ok && staleAfterRestore.code === 'workspace_conflict', staleAfterRestore.code);

  // Off-site recovery: what scripts/backup.mjs import does (service key adds a
  // restore point), then the admin restores it through the same function.
  const exported = (await admin(`/rest/v1/workspaces?select=version,data&company_id=eq.${coA}`)).data?.[0];
  await rpc(A.token, 'save_workspace', { p_company: coA, p_data: workspaceFor(coA, { tenants: [{ id: 't-x', name: 'CHANGED-AFTER-EXPORT' }] }), p_expected_version: exported.version });
  const imp = await admin('/rest/v1/workspace_backups', { method: 'POST', body: { company_id: coA, version: exported.version, data: exported.data, reason: 'imported' }, headers: { Prefer: 'return=representation' } });
  const impId = imp.data?.[0]?.id;
  const rs2 = await rpc(D.token, 'admin_restore_backup', { p_backup: impId });
  const back = await rpc(A.token, 'load_workspace', { p_company: coA });
  check('an off-site export can be imported and restored', imp.ok && rs2.ok && JSON.stringify(back.data?.data).includes('SECRET-A') && !JSON.stringify(back.data?.data).includes('CHANGED-AFTER-EXPORT'), `${imp.status} ${rs2.code}`);

  const wrong = await admin('/rest/v1/workspace_backups', { method: 'POST', body: { company_id: coA, version: 1, data: workspaceFor(coB), reason: 'imported' }, headers: { Prefer: 'return=representation' } });
  const rsWrong = await rpc(D.token, 'admin_restore_backup', { p_backup: wrong.data?.[0]?.id });
  check('a restore point holding another company’s data is refused', !rsWrong.ok && rsWrong.code === 'invalid_workspace', rsWrong.code);

  // --- Disabling a company -------------------------------------------------------
  const dis = await rpc(D.token, 'admin_set_company_status', { p_company: coB, p_status: 'disabled' });
  check('the pilot admin can disable a company', dis.ok, dis.code);
  const bDisabled = await rpc(B.token, 'load_workspace', { p_company: coB });
  check('nobody can open a disabled company', !bDisabled.ok && bDisabled.code === 'no_access', bDisabled.code);
  const dis2 = await rpc(D.token, 'admin_set_company_status', { p_company: coB, p_status: 'active' });
  const bBack = await rpc(B.token, 'load_workspace', { p_company: coB });
  check('re-enabling restores access, nothing lost', dis2.ok && bBack.ok && JSON.stringify(bBack.data.data).includes('SECRET-B'), bBack.code);
}

async function cleanup() {
  for (const id of createdCompanies.filter(Boolean)) await admin(`/rest/v1/companies?id=eq.${id}`, { method: 'DELETE' });
  await admin(`/rest/v1/pilot_access?email=like.fie-iso-*-${tag}@example.com`, { method: 'DELETE' });
  for (const p of Object.values(people)) {
    await admin(`/rest/v1/app_events?user_id=eq.${p.id}`, { method: 'DELETE' });
    await admin(`/rest/v1/pilot_admins?user_id=eq.${p.id}`, { method: 'DELETE' });
    await admin(`/auth/v1/admin/users/${p.id}`, { method: 'DELETE' });
  }
}

try {
  await main();
} catch (e) {
  check('test run completed', false, e.message);
} finally {
  await cleanup().catch((e) => console.error('cleanup:', e.message));
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} isolation checks passed`);
process.exit(failed ? 1 : 0);
