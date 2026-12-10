#!/usr/bin/env node
/**
 * Set a FIE account's password directly (operator tool, for when password
 * reset emails aren't available, e.g. before SMTP is connected).
 *
 *   node scripts/set-password.mjs someone@example.com
 *
 * Asks for the new password twice, without showing it. Uses SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY from .env.local. The password is sent only to
 * Supabase; it is not printed, logged or stored anywhere else.
 */
import { createInterface } from 'node:readline';
import { loadLocalEnv } from './build.mjs';

const env = { ...(await loadLocalEnv()), ...process.env };
const URL_ = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const email = String(process.argv[2] || '').trim().toLowerCase();
if (!URL_ || !KEY) { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.'); process.exit(2); }
if (!email.includes('@')) { console.error('Usage: node scripts/set-password.mjs you@example.com'); process.exit(2); }

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); else if (!/\r|\n/.test(s)) process.stdout.write('*'); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const users = (await (await fetch(`${URL_}/auth/v1/admin/users?per_page=1000`, { headers })).json()).users || [];
const user = users.find((u) => String(u.email).toLowerCase() === email);
if (!user) { console.error(`No account for ${email} in ${URL_}.`); process.exit(1); }

const pw = await askHidden('New password: ');
const again = await askHidden('Repeat it:    ');
if (pw !== again) { console.error('The two passwords don’t match. Nothing changed.'); process.exit(1); }
if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) { console.error('Use at least 10 characters, with letters and at least one number. Nothing changed.'); process.exit(1); }

const res = await fetch(`${URL_}/auth/v1/admin/users/${user.id}`, { method: 'PUT', headers, body: JSON.stringify({ password: pw, email_confirm: true }) });
if (!res.ok) { console.error(`Supabase refused: ${res.status} ${(await res.text()).slice(0, 200)}`); process.exit(1); }

// Prove it works with the same sign-in FIE uses.
const check = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw }) });
console.log(check.ok ? `Password set. ${email} can sign in now.` : `Password saved, but a test sign-in failed (${check.status}).`);
