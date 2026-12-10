#!/usr/bin/env node
/**
 * Runs every Node test suite against the FIE services (demonstration data,
 * no browser, no network) and prints one line per suite.
 *
 *   npm test                  all suites
 *   node tests/run.mjs finance only suites whose name contains "finance"
 *
 * Each suite runs in its own process (fresh dataset), with a localStorage
 * stand-in (tests/node/ls-shim.mjs). A suite fails if it exits non-zero or
 * prints a line starting with FAIL.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const filter = process.argv[2] || '';
const suites = readdirSync(join(here, 'node')).filter((f) => f.endsWith('.mjs') && f !== 'ls-shim.mjs' && f.includes(filter)).sort();

let failed = 0;
for (const suite of suites) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--import', join(here, 'node', 'ls-shim.mjs'), join(here, 'node', suite), root], { encoding: 'utf8', timeout: 300000 });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  const oks = (out.match(/^ok\b/gm) || []).length;
  const fails = out.split('\n').filter((l) => /^FAIL\b/.test(l));
  const bad = r.status !== 0 || fails.length > 0;
  if (bad) failed += 1;
  const note = (out.match(/problems: \d+|identical \(ignoring timestamps\): \w+/) || [''])[0];
  console.log(`${bad ? 'FAIL' : 'pass'}  ${suite.padEnd(22)} ${String(oks).padStart(3)} checks  ${note}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (bad) {
    for (const l of fails.slice(0, 10)) console.log('      ' + l);
    if (r.status !== 0 && !fails.length) console.log('      ' + out.trim().split('\n').slice(-6).join('\n      '));
  }
}
console.log(`\n${suites.length - failed}/${suites.length} suites passed`);
process.exit(failed ? 1 : 0);
