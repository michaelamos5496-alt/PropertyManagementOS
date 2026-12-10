/**
 * Cloud-mode UI smoke test, no real Supabase needed.
 *
 *   node tests/browser/cloud-smoke.mjs
 *
 * Serves FIE in cloud mode (port 4320) pointed at a fake project, and answers
 * the browser's Supabase requests from a small in-memory mock (Chrome DevTools
 * request interception). It exercises the real app code end to end: sign-in,
 * onboarding, empty workspace, saving, reload persistence, feedback, Settings,
 * the conflict banner, the demo company, pilot admin and sign-out, on desktop
 * and phone widths.
 *
 * The mock is NOT a security test: database isolation is tested against a
 * real project by tests/cloud/isolation.mjs.
 */
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';

const PORT = 4320;
const CDP = 9341;
const SUPA = 'https://mockfie.supabase.co';
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || `${tmpdir()}/fie-cloud-shots`;
mkdirSync(SHOTS, { recursive: true });
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/* ------------------------------------------------------------------ mock */
const state = {
  users: [{ id: '00000000-0000-4000-8000-000000000001', email: 'ama@example.com', password: 'Correct-horse-1' }],
  access: new Set(['ama@example.com']),
  admins: new Set(),
  companies: [], members: [], workspaces: {}, feedback: [], events: [], saves: 0,
};
const uuid = () => crypto.randomUUID();
const userOf = (auth) => state.users.find((u) => auth === `Bearer tok-${u.id}`);
const roleIn = (user, companyId) => {
  const c = state.companies.find((x) => x.id === companyId);
  const m = state.members.find((x) => x.company_id === companyId && x.user_id === user?.id);
  return c?.status === 'active' && m?.status === 'active' ? m.role : null;
};
const fail = (status, message) => ({ status, body: { message, code: 'P0001' } });
function mock(method, url, headers, raw) {
  const u = new URL(url);
  const body = raw ? JSON.parse(raw) : {};
  const me = userOf(headers.Authorization || headers.authorization);
  const path = u.pathname;
  if (path === '/auth/v1/token') {
    const grant = u.searchParams.get('grant_type');
    const user = grant === 'password'
      ? state.users.find((x) => x.email === String(body.email).toLowerCase() && x.password === body.password)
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
  if (path === '/auth/v1/recover') return { status: 200, body: {} };
  if (!me) return { status: 401, body: { message: 'JWT expired' } };

  if (path.startsWith('/rest/v1/rpc/')) {
    const fn = path.slice('/rest/v1/rpc/'.length);
    if (fn === 'my_context') {
      return { status: 200, body: {
        userId: me.id, email: me.email, isAdmin: state.admins.has(me.id), canCreateCompany: state.access.has(me.email) || state.admins.has(me.id),
        companies: state.members.filter((m) => m.user_id === me.id).map((m) => { const c = state.companies.find((x) => x.id === m.company_id); return { id: c.id, name: c.name, city: c.city, currency: c.currency, isDemo: c.is_demo, status: c.status, role: m.role, memberStatus: m.status }; }),
      } };
    }
    if (fn === 'create_company') {
      if (!state.access.has(me.email)) return fail(400, 'not_on_pilot');
      const id = uuid();
      state.companies.push({ id, name: body.p_name, city: body.p_city, currency: body.p_currency, is_demo: body.p_is_demo, status: 'active', created_by: me.id });
      state.members.push({ company_id: id, user_id: me.id, email: me.email, display_name: body.p_display_name, role: 'owner', status: 'active' });
      state.workspaces[id] = { data: {}, version: 0, updatedAt: new Date().toISOString() };
      return { status: 200, body: { id, version: 0 } };
    }
    if (fn === 'load_workspace') {
      const role = roleIn(me, body.p_company);
      if (!role) return fail(400, 'no_access');
      const c = state.companies.find((x) => x.id === body.p_company); const w = state.workspaces[c.id];
      return { status: 200, body: { company: { id: c.id, name: c.name, city: c.city, currency: c.currency, isDemo: c.is_demo }, role, version: w.version, updatedAt: w.updatedAt, data: w.data,
        members: state.members.filter((m) => m.company_id === c.id).map((m) => ({ userId: m.user_id, email: m.email, name: m.display_name, role: m.role, status: m.status })), invites: [] } };
    }
    if (fn === 'save_workspace' || fn === 'reset_demo_workspace') {
      if (!roleIn(me, body.p_company)) return fail(400, 'no_access');
      if (body.p_data?.organisations?.[0]?.id !== body.p_company) return fail(400, 'invalid_workspace');
      const w = state.workspaces[body.p_company];
      if (fn === 'save_workspace' && w.version !== body.p_expected_version) return fail(400, 'workspace_conflict');
      if (fn === 'reset_demo_workspace' && !state.companies.find((x) => x.id === body.p_company).is_demo) return fail(400, 'not_a_demo_company');
      w.data = body.p_data; w.version += 1; w.updatedAt = new Date().toISOString(); state.saves += 1;
      return { status: 200, body: w.version };
    }
    if (fn.startsWith('admin_')) {
      if (!state.admins.has(me.id)) return fail(400, 'no_access');
      if (fn === 'admin_overview') return { status: 200, body: {
        companies: state.companies.map((c) => { const d = state.workspaces[c.id].data; const n = (k) => (d[k] || []).length;
          return { id: c.id, name: c.name, city: c.city, isDemo: c.is_demo, status: c.status, createdAt: new Date().toISOString(), members: state.members.filter((m) => m.company_id === c.id).map((m) => ({ userId: m.user_id, email: m.email, role: m.role, status: m.status })), invites: 0,
            counts: { properties: n('properties'), units: n('units'), tenants: n('tenants'), leases: n('leases'), payments: n('payments'), expenses: n('expenses') }, version: state.workspaces[c.id].version, updatedAt: state.workspaces[c.id].updatedAt, sizeKb: 1, lastSignIn: null, signIns7d: 1, errors7d: 0, feedback: state.feedback.filter((f) => f.company_id === c.id).length, backups: 0 }; }),
        access: [...state.access].map((email) => ({ email, note: '', status: 'active', added_at: new Date().toISOString() })),
      } };
      if (fn === 'admin_list_backups') return { status: 200, body: [] };
      return { status: 200, body: null };
    }
    return fail(400, `unknown_function_${fn}`);
  }
  if (path === '/rest/v1/workspaces' && method === 'GET') { // RLS: active members only
    const id = (u.searchParams.get('company_id') || '').replace(/^eq\./, '');
    return { status: 200, body: Object.entries(state.workspaces).filter(([cid]) => (!id || cid === id) && roleIn(me, cid)).map(([cid, w]) => ({ company_id: cid, version: w.version })) };
  }
  if (path === '/rest/v1/feedback' && method === 'POST') {
    if (!roleIn(me, body.company_id)) return { status: 403, body: { message: 'new row violates row-level security policy' } };
    state.feedback.push({ ...body, id: uuid(), user_id: me.id, status: 'new', created_at: new Date().toISOString() });
    return { status: 201, body: null };
  }
  if (path === '/rest/v1/feedback' && method === 'GET') {
    return { status: 200, body: state.feedback.filter((f) => state.admins.has(me.id) || f.user_id === me.id).map((f) => ({ ...f, companies: { name: state.companies.find((c) => c.id === f.company_id)?.name } })) };
  }
  if (path === '/rest/v1/app_events' && method === 'POST') { state.events.push({ ...body, at: new Date().toISOString() }); return { status: 201, body: null }; }
  if (path === '/rest/v1/app_events' && method === 'GET') return { status: 200, body: state.admins.has(me.id) ? state.events : [] };
  return { status: 404, body: { message: `mock: no route ${method} ${path}` } };
}

/* ------------------------------------------------------------------ harness */
const server = spawn(process.execPath, ['scripts/serve.mjs'], {
  env: { ...process.env, PORT: String(PORT), FIE_DATA_SOURCE: 'cloud', FIE_ENVIRONMENT: 'pilot', SUPABASE_URL: SUPA, SUPABASE_ANON_KEY: 'sb_publishable_mocktestkey' },
  stdio: 'ignore',
});
const browser = spawn(chrome, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${tmpdir()}/fie-test-cloud-${Date.now()}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1800));
const targets = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json();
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
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`); };
const step = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, e.message); } };

/* ------------------------------------------------------------------ scenario */
await viewport(1440, 960);
await send('Page.navigate', { url: BASE });

await step('sign-in screen', async () => {
  await until(`document.querySelector('.signin form [name=password]')`, 'sign-in form');
  check('signed out: the sign-in screen is shown, not the app', await ev(`!document.querySelector('#view h1')`));
  await shot('01-signin-desktop');
  await type('[name=email]', 'ama@example.com'); await type('[name=password]', 'wrong-password');
  await click('.signin__submit');
  await until(`!document.querySelector('.signin__error').hidden`, 'sign-in error');
  check('a wrong password shows a clear error', /don’t match|incorrect|invalid/i.test(await text('.signin__error')), await text('.signin__error'));
});

await step('onboarding', async () => {
  await type('[name=password]', 'Correct-horse-1');
  await click('.signin__submit');
  await until(`document.querySelector('.signin [name=displayName]')`, 'onboarding form');
  check('first sign-in: onboarding welcome with steps', /welcome|set up/i.test(await text('.signin')) && (await ev(`document.querySelectorAll('.onboard-steps li').length`)) >= 3);
  await shot('02-onboarding-desktop');
  await click('.signin__submit');
  await until(`!document.querySelector('.signin__error').hidden`, 'onboarding validation');
  check('onboarding validates the company name', /company/i.test(await text('.signin__error')));
  await type('[name=name]', 'Kwahu Lettings'); await type('[name=displayName]', 'Ama Mensah'); await type('[name=city]', 'Accra');
  await click('.signin__submit');
  await until(`document.querySelector('#view h1')`, 'app shell after onboarding', 15000);
  check('a company is created and the empty workspace opens', state.companies.length === 1 && state.saves >= 1, `companies ${state.companies.length}, saves ${state.saves}`);
  const org = await ev(`(async()=>{const m=await import('/js/services/demoDatabase.js'); return {id:m.db.organisations[0]?.id, props:m.db.properties.length, tenants:m.db.tenants.length, team:m.db.team.length}})()`);
  check('the workspace is this company’s and starts empty', org.id === state.companies[0].id && org.props === 0 && org.tenants === 0 && org.team === 1, JSON.stringify(org));
  await sleep(1500);
  await shot('03-overview-empty');
  check('a new company sees a Get started checklist with its first step', /Get started/.test(await text('#view')) && await ev(`!!document.querySelector('.get-started__step.is-next [data-action=add-property]')`));
  check('the overview has no sample figures in an empty company', !/Cantonments|Sankofa|G29/i.test(await text('#view')));
});

await step('saving and persistence', async () => {
  const before = state.saves;
  const created = await ev(`(async()=>{const r=await import('/js/services/repository.js'); const org=(await import('/js/services/demoDatabase.js')).db.organisations[0].id;
    const p = await r.createProperty(org, { name:'Osu Court', type:'apartments', address:'12 Oxford Street', area:'Osu', city:'Accra', region:'Greater Accra', owner:'Kwahu Lettings', manager:'Ama Mensah', ownershipType:'company' }).catch(e=>({error:e.message}));
    return p?.error ? p.error : p?.id || 'no id'})()`);
  await sleep(1600);
  check('a new property is saved to the server', state.saves > before && JSON.stringify(state.workspaces[state.companies[0].id].data).includes('Osu Court'), `result ${created}, saves ${state.saves}`);
  await reloadApp();
  const afterReload = await ev(`(async()=>{const d=(await import('/js/services/demoDatabase.js')).db; return {names:d.properties.map(p=>p.name), org:d.organisations[0]?.id, h1:document.querySelector('#view h1')?.innerText, hash:location.hash}})()`);
  check('after a refresh the session and the property are still there', afterReload?.names?.includes('Osu Court'), JSON.stringify(afterReload));
  check('nothing about the company is kept in this browser’s storage', await ev(`!Object.keys(localStorage).some(k=>/demo-db|estateos\\.db/.test(k)) && !JSON.stringify(localStorage).includes('Osu Court')`));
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
  check('Settings explains where cloud data is kept and shows the pilot environment', /secure database/i.test(t) && /Pilot/.test(t) && !/local storage/i.test(t), t.slice(0, 200));
  check('no demo reset offered for a real company', !(await ev(`!!document.querySelector('[data-action=reset-data]')`)));
});

await step('changes by a colleague appear without reloading', async () => {
  // A colleague (another device) saves: the server copy moves ahead.
  const w = state.workspaces[state.companies[0].id];
  w.data = JSON.parse(JSON.stringify(w.data).replace('Osu Court', 'Osu Court Annex'));
  w.version += 1;
  await send('Page.navigate', { url: `${BASE}#/properties` });
  await sleep(800);
  await ev(`window.dispatchEvent(new Event('focus')); 1`); // as when the person comes back to the tab
  await until(`/Osu Court Annex/.test(document.querySelector('#view')?.innerText || '')`, 'colleague’s change on screen', 8000);
  check('a colleague’s saved change shows on an open page without reloading', true);
  const saves = state.saves;
  await ev(`(async()=>{const r=await import('/js/services/repository.js'); const org=(await import('/js/services/demoDatabase.js')).db.organisations[0].id; await r.createProperty(org,{ name:'Dzorwulu House', type:'house', address:'4 Dzorwulu Road', area:'Dzorwulu', city:'Accra', region:'Greater Accra', owner:'Kwahu Lettings', manager:'Ama Mensah', ownershipType:'company' }); return 1})()`);
  await sleep(1600);
  const saved = JSON.stringify(state.workspaces[state.companies[0].id].data);
  check('the next save builds on the colleague’s version (no conflict, nothing lost)', state.saves > saves && saved.includes('Osu Court Annex') && saved.includes('Dzorwulu House'));
});

await step('conflict banner', async () => {
  state.workspaces[state.companies[0].id].version += 5; // someone else saved
  await ev(`(async()=>{const r=await import('/js/services/repository.js'); const org=(await import('/js/services/demoDatabase.js')).db.organisations[0].id; await r.createProperty(org,{ name:'Labone Flats', type:'apartments', address:'3 Cantonments Road', area:'Labone', city:'Accra', region:'Greater Accra', owner:'Kwahu Lettings', manager:'Ama Mensah', ownershipType:'company' }); return 1})()`);
  await until(`document.querySelector('.sync-banner:not([hidden])')`, 'sync banner', 6000);
  check('a save conflict shows a reload banner instead of failing silently', /reload/i.test(await text('.sync-banner')));
  await shot('05-conflict-banner');
  await reloadApp();
});

await step('demo company', async () => {
  await menuItem('add-demo');
  await sleep(500);
  await until(`document.querySelector('#view h1') && document.documentElement.innerText.includes('Sankofa')`, 'demo company open', 20000);
  const demo = state.companies.find((c) => c.is_demo);
  const data = JSON.stringify(state.workspaces[demo?.id]?.data || {});
  check('the demo company is created separately with sample GHS data', demo && data.includes('Cantonments Court') && !data.includes('Osu Court') && !data.includes('"USD"'), `demo ${!!demo}`);
  const real = JSON.stringify(state.workspaces[state.companies[0].id].data);
  check('the real company gained no sample records', !real.includes('Cantonments Court'));
  check('the demo company is clearly labelled', /demo/i.test(await text('.sidebar')) || /demo/i.test(await text('#topbar')));
  await shot('06-demo-company');
  await send('Page.navigate', { url: `${BASE}#/settings` });
  await until(`document.querySelector('#settings-data')`, 'settings');
  check('a demo company offers a reset', await ev(`!!document.querySelector('[data-action=reset-data]')`));
});

await step('pilot admin', async () => {
  await send('Page.navigate', { url: `${BASE}#/pilot-admin` });
  await sleep(1500);
  check('a participant cannot open pilot administration', !/Pilot administration/.test(await text('#view h1')));
  state.admins.add(state.users[0].id);
  await reloadApp();
  await send('Page.navigate', { url: `${BASE}#/pilot-admin` });
  await until(`/Pilot administration/.test(document.querySelector('#view h1')?.innerText||'')`, 'admin page');
  check('a pilot admin sees companies with counts', /Kwahu Lettings/.test(await text('#view')) && /Properties/.test(await text('#view')));
  await click('[data-tab=feedback]');
  await sleep(1500);
  if (!/deposit/.test(await text('#view'))) console.log('   debug admin feedback:', (await text('#view')).slice(0, 400).replace(/\n/g, ' | '), 'feedback rows in mock:', state.feedback.length);
  await until(`/deposit/.test(document.querySelector('#view')?.innerText||'')`, 'feedback tab');
  check('feedback is listed for the admin', true);
  await shot('07-pilot-admin');
});

await step('phone widths', async () => {
  await viewport(390, 844, true);
  for (const path of ['#/', '#/settings', '#/pilot-admin', '#/properties']) {
    await send('Page.navigate', { url: BASE + path });
    await sleep(1400);
    check(`no sideways scroll on a phone: ${path}`, !(await overflow()));
    if (path === '#/pilot-admin') await shot('08-admin-phone');
  }
  await menuItem('feedback');
  await until(`document.querySelector('#feedback-form')`, 'feedback form phone');
  check('feedback form fits a phone', !(await overflow()));
  await sleep(900);
  await shot('09-feedback-phone');
});

await step('sign out', async () => {
  await send('Page.navigate', { url: BASE });
  await until(`document.querySelector('#view h1')`, 'app');
  await menuItem('signout');
  await until(`document.querySelector('.signin form [name=password]')`, 'sign-in after sign-out', 15000);
  check('signing out returns to the sign-in screen', true);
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

await step('demo first, then set up my own company', async () => {
  state.users.push({ id: '00000000-0000-4000-8000-000000000002', email: 'kofi@example.com', password: 'Kofi-password-1' });
  state.access.add('kofi@example.com');
  await ev(`localStorage.clear(); sessionStorage.clear(); window.__stale = true`);
  await send('Page.navigate', { url: BASE });
  await until(`!window.__stale && document.querySelector('.signin form [name=password]')`, 'sign-in for second user', 15000);
  await type('[name=email]', 'kofi@example.com'); await type('[name=password]', 'Kofi-password-1');
  await click('.signin__submit');
  await until(`document.querySelector('[data-demo]')`, 'onboarding with demo button');
  check('the welcome screen says the company can be set up later', /from the menu under your name/.test(await text('.signin')));
  await type('[name=displayName]', 'Kofi Boateng');
  await click('[data-demo]');
  await until(`window.__fieBooted && document.querySelector('#view h1') && /Sankofa/.test(document.documentElement.innerText)`, 'demo company open', 25000);
  await sleep(500);
  await menuItem('create-company');
  await until(`document.querySelector('#company-form')`, 'company form');
  await shot('11-set-up-company');
  await click('[form=company-form][type=submit]');
  await until(`document.querySelector('#company-form [aria-invalid=true]') || /company’s name/.test(document.querySelector('.modal-layer')?.innerText || '')`, 'validation');
  check('the company form explains a missing name', true);
  await type('#company-form [name=name]', 'Boateng Estates');
  await type('#company-form [name=city]', 'Kumasi');
  await ev(`window.__stale = true`);
  await click('[form=company-form][type=submit]');
  await until(`!window.__stale && window.__fieBooted && document.querySelector('#view h1')`, 'own company open', 25000);
  await sleep(800);
  const own = state.companies.find((c) => c.name === 'Boateng Estates');
  const open = await ev(`(async()=>{const d=(await import('/js/services/demoDatabase.js')).db; return {org:d.organisations[0]?.name, props:d.properties.length}})()`);
  check('my own company is created and opened, empty, separate from the demo', own && !own.is_demo && open.org === 'Boateng Estates' && open.props === 0, JSON.stringify(open));
  await menuItem('shortcuts'); // menu opens; close it again
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); 1`);
  await sleep(300);
  await click('[data-action=profile]'); await sleep(500);
  check('“Set up your company” is gone once I have one; both companies are listed', !(await ev(`!!document.querySelector('[data-profile-action=create-company]')`)) && /Boateng Estates/.test(await text('.popover')) && /Sankofa/.test(await text('.popover')));
});

const serious = errors.filter((e) => !/workspace_conflict|Failed to load resource|status of 4\d\d/.test(e));
check('no unexpected console errors', serious.length === 0, serious.slice(0, 5).join(' | '));
console.log(`\n${results.filter(Boolean).length}/${results.length} cloud UI checks passed · screenshots: ${SHOTS}`);
ws.close(); browser.kill(); server.kill();
process.exit(results.every(Boolean) ? 0 : 1);
