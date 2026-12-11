#!/usr/bin/env node
/**
 * Set up (or repair) the pilot administrator's account in one step.
 *
 *   npm run setup-admin
 *
 * Asks for an email and a password (hidden), then:
 *   1. creates the account, already confirmed, or if it exists sets its
 *      password and confirms it;
 *   2. makes it a pilot admin;
 *   3. signs in with it exactly as FIE does, to prove it works.
 *
 * Uses SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY from
 * .env.local. The password goes only to Supabase: it is never printed,
 * logged or saved.
 */
import { createInterface } from 'node:readline';
import { loadLocalEnv } from './build.mjs';

const env = { ...(await loadLocalEnv()), ...process.env };
const URL_ = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = env.SUPABASE_ANON_KEY;
if (!URL_ || !KEY || !ANON) { console.error('Fill in SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in .env.local first.'); process.exit(2); }

// One reader for every question (separate readers lose typed-ahead lines).
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
const lines = [];
const waiting = [];
rl.on('line', (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
let muted = false;
const plainWrite = rl._writeToOutput?.bind(rl);
rl._writeToOutput = (s) => { if (!muted) plainWrite ? plainWrite(s) : process.stdout.write(s); else if (!/\r|\n/.test(s)) process.stdout.write('*'); };
function ask(question, { hidden = false } = {}) {
  process.stdout.write(question);
  muted = hidden;
  return new Promise((resolve) => {
    const done = (answer) => { muted = false; if (hidden) process.stdout.write('\n'); resolve(answer); };
    if (lines.length) done(lines.shift()); else waiting.push(done);
  });
}

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const call = async (path, init = {}) => {
  const res = await fetch(URL_ + path, { ...init, headers: { ...headers, ...(init.headers || {}) } });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
};

console.log(`\nFIE administrator setup for ${URL_}\n`);
const email = (await ask('Your email: ')).trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error('That isn’t a valid email. Nothing changed.'); process.exit(1); }
const pw = await ask('Choose a password (at least 10 characters, letters and a number): ', { hidden: true });
const again = await ask('Type it again: ', { hidden: true });
rl.close();
if (pw !== again) { console.error('The two passwords don’t match. Nothing changed.'); process.exit(1); }
if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) { console.error('Use at least 10 characters, with letters and at least one number. Nothing changed.'); process.exit(1); }

const list = await call('/auth/v1/admin/users?per_page=1000');
if (!list.ok) { console.error(`Couldn’t reach Supabase Auth (${list.status}). Check the keys in .env.local.`); process.exit(1); }
let user = (list.data.users || []).find((u) => String(u.email).toLowerCase() === email);

// The developer account is kept apart from every company: an account that
// belongs to a real company can't be the platform owner (migration 0011).
if (user) {
  const inCompany = await call(`/rest/v1/company_members?select=companies(name,is_demo)&user_id=eq.${user.id}`);
  const real = (inCompany.data || []).filter((m) => m.companies && !m.companies.is_demo);
  if (real.length) {
    console.error(`This email belongs to ${real.map((m) => m.companies.name).join(', ')}. The developer account must be separate from every company.`);
    console.error('Use another email, for example yourname+fie@gmail.com (Gmail delivers it to the same inbox). Nothing changed.');
    process.exit(1);
  }
}

if (user) {
  const r = await call(`/auth/v1/admin/users/${user.id}`, { method: 'PUT', body: JSON.stringify({ password: pw, email_confirm: true, ban_duration: 'none' }) });
  if (!r.ok) { console.error(`Supabase refused the update: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); process.exit(1); }
  console.log('✓ Account found: password set and email confirmed');
} else {
  const r = await call('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password: pw, email_confirm: true }) });
  if (!r.ok) { console.error(`Supabase refused to create the account: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); process.exit(1); }
  user = r.data;
  console.log('✓ Account created and confirmed');
}

const admin = await call('/rest/v1/pilot_admins?on_conflict=user_id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ user_id: user.id }) });
if (!admin.ok) { console.error(`Couldn’t make the account a pilot admin: ${admin.status} ${JSON.stringify(admin.data).slice(0, 200)}`); process.exit(1); }
console.log('✓ Pilot administrator');

const signIn = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw }) });
if (!signIn.ok) { console.error(`✗ Test sign-in failed (${signIn.status}). Tell Claude this number.`); process.exit(1); }
const ctx = await fetch(`${URL_}/rest/v1/rpc/my_context`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${(await signIn.json()).access_token}`, 'Content-Type': 'application/json' }, body: '{}' });
const me = ctx.ok ? await ctx.json() : null;
console.log(me?.isAdmin ? '✓ Test sign-in works, and FIE sees you as pilot admin' : `✗ Signed in, but FIE didn’t confirm admin access (${ctx.status}).`);
console.log('\nSign in with this email and password (Sign in with email): FIE opens the FIE Console, your developer dashboard.\n');
