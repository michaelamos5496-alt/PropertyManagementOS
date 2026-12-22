#!/usr/bin/env node
/**
 * Off-site backups for a FIE Supabase project (run on an operator's computer,
 * never in the browser or on Vercel).
 *
 *   node scripts/backup.mjs export
 *       Saves every company, member, workspace (by section, since migration
 *       0003), registration request, administrative audit entry, feedback item
 *       and the pilot access list to backups/fie-<project>-<date>.json
 *       (git-ignored).
 *
 *   node scripts/backup.mjs import <file> <companyId>
 *       <file> is an export from this script, or a company's file from the
 *       FIE Console (Backups → Download a copy, or Export data).
 *       Puts that company's data from an export back INTO THE DATABASE AS A
 *       RESTORE POINT (reason "imported"). Nothing is overwritten: the pilot
 *       admin then restores it from the FIE Console (/admin) → Backups, which
 *       first keeps the current data as a "before restore" backup.
 *
 * Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local or the
 * environment. Use the key of the project you mean (dev or pilot).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from './build.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const env = { ...(await loadLocalEnv()), ...process.env };
const URL_ = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_ || !KEY) { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (in .env.local or the environment).'); process.exit(2); }

async function rest(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${URL_}/rest/v1/${path}`, {
    method,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const [command, file, companyId] = process.argv.slice(2);

if (command === 'export') {
  const migrations = (await rest('fie_migrations?select=name')).map((m) => m.name);
  const sectioned = migrations.includes('0003_access_and_sections');
  const tables = ['companies', 'company_members', 'company_invites', 'workspaces', 'feedback', 'pilot_access', 'fie_migrations',
    ...(sectioned ? ['workspace_sections', 'registration_requests', 'admin_audit'] : [])];
  const out = { exportedAt: new Date().toISOString(), project: URL_, tables: {} };
  // Before 0003 the records are in workspaces.data; after it, in workspace_sections.
  for (const t of tables) out.tables[t] = await rest(`${t}?select=${t === 'workspaces' && sectioned ? 'company_id,version,updated_at' : '*'}`);
  const project = new URL(URL_).hostname.split('.')[0];
  const stamp = out.exportedAt.replace(/[:.]/g, '-').slice(0, 19);
  await mkdir(join(ROOT, 'backups'), { recursive: true });
  const path = join(ROOT, 'backups', `fie-${project}-${stamp}.json`);
  await writeFile(path, JSON.stringify(out));
  // Read it back so a broken file is noticed now, not on the day it's needed.
  const check = JSON.parse(await readFile(path, 'utf8'));
  const ok = tables.every((t) => Array.isArray(check.tables[t]) && check.tables[t].length === out.tables[t].length);
  if (!ok) { console.error('The backup file did not read back correctly.'); process.exit(1); }
  console.log(`Saved ${path}`);
  for (const t of tables) console.log(`  ${t.padEnd(16)} ${out.tables[t].length}`);
  console.log('Keep this file somewhere safe and private: it contains tenants’ personal data.');
} else if (command === 'import' && file && companyId) {
  const data = JSON.parse(await readFile(resolve(file), 'utf8'));
  // Rebuild the whole workspace from its sections (exports after 0003), or
  // take it as it was saved (older exports).
  // A company file downloaded from the FIE Console holds one company's
  // whole workspace.
  const consoleFile = data.format === 'fie-company-export';
  if (consoleFile && data.company?.id !== companyId) { console.error(`That file is ${data.company?.name || 'another company'}'s (${data.company?.id}), not ${companyId}. Stopped.`); process.exit(1); }
  const sections = consoleFile ? [] : (data.tables?.workspace_sections || []).filter((r) => r.company_id === companyId);
  const row = consoleFile ? null : data.tables?.workspaces?.find((w) => w.company_id === companyId);
  const ws = consoleFile ? { version: data.version ?? 0, data: data.data }
    : sections.length
      ? { version: row?.version ?? 0, data: Object.assign({}, ...sections.map((r) => r.data)) }
      : row;
  if (!ws?.data) { console.error(`No workspace for company ${companyId} in ${file}.`); process.exit(1); }
  const exists = await rest(`companies?select=id,name&id=eq.${companyId}`);
  if (!exists.length) { console.error(`Company ${companyId} does not exist in ${URL_}. Restore points can only be added to an existing company.`); process.exit(1); }
  if (ws.data?.organisations?.[0]?.id !== companyId) { console.error('That workspace does not belong to this company. Stopped.'); process.exit(1); }
  const [point] = await rest('workspace_backups', { method: 'POST', body: { company_id: companyId, version: ws.version, data: ws.data, reason: 'imported' } });
  console.log(`Added restore point ${point.id} for ${exists[0].name} (version ${ws.version}, exported ${data.exportedAt}).`);
  console.log('Open the FIE Console (/admin) → Companies → Backups to restore it.');
} else {
  console.log('Usage:\n  node scripts/backup.mjs export\n  node scripts/backup.mjs import <file> <companyId>');
  process.exit(command ? 1 : 0);
}
