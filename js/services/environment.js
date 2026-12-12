/**
 * Which environment this copy of FIE is running in, and where its data lives.
 *
 * Set by /env.js (a classic script loaded before the app; see index.html).
 * env.js is generated at deploy time from Vercel environment variables by
 * scripts/write-env.mjs, and locally by scripts/serve.mjs from .env.local.
 * Without it, FIE runs on demonstration data in this browser.
 *
 *   dataSource   'demo'  demonstration data in this browser (no accounts)
 *                'cloud' Supabase: real accounts, company workspaces
 *   name         'local' | 'development' | 'pilot' | 'production'
 *
 * Only the PUBLIC (anon / publishable) Supabase key may appear here. A
 * secret key is refused outright, so a configuration mistake can never ship
 * a key that bypasses Row Level Security to testers' browsers.
 */

const raw = (typeof globalThis !== 'undefined' && globalThis.FIE_ENV) || {};

function keyProblem(key) {
  if (!key) return 'missing';
  if (/^sb_secret_/i.test(key)) return 'secret';
  const parts = String(key).split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (payload.role && payload.role !== 'anon') return 'secret';
    } catch { /* not a JWT: publishable key format */ }
  }
  return null;
}

const wantsCloud = raw.dataSource === 'cloud';
const problem = wantsCloud ? (!raw.supabaseUrl ? 'missing' : keyProblem(raw.supabaseAnonKey)) : null;

export const environment = Object.freeze({
  dataSource: wantsCloud ? 'cloud' : 'demo',
  name: ['local', 'development', 'pilot', 'production'].includes(raw.environment) ? raw.environment : 'local',
  supabaseUrl: String(raw.supabaseUrl || '').replace(/\/+$/, ''),
  supabaseAnonKey: problem ? '' : String(raw.supabaseAnonKey || ''),
  release: String(raw.release || ''),
  /** Why cloud mode can't start ('missing' | 'secret'), or null. */
  configProblem: problem,
  /** The visitor demo (/?demo, js/home-gate.js): a made-up company in this browser. */
  publicDemo: !wantsCloud && raw.publicDemo === true,
});

export const isCloud = environment.dataSource === 'cloud';
export const isPublicDemo = environment.publicDemo;
/** Where demo data and the demo sign-in are kept: the visitor demo has its own. */
export const DEMO_DB_KEY = isPublicDemo ? 'fie.visitor-demo.db' : 'estateos.demo-db';
export const DEMO_AUTH_KEY = isPublicDemo ? 'fie.visitor-demo.auth' : 'fie.demo-auth';
