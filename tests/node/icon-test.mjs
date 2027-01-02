// api/icon.js with a fake Supabase (no network).
import { readFile } from 'node:fs/promises';
const P = process.argv[2];
const { createIcon, MANIFESTS, FIE_ICONS } = await import(P + '/api/icon.js');
const t = (name, cond, extra = '') => console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : extra);
const CO = '11111111-1111-4111-8111-111111111111';
const env = { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc-secret' };
let answer = null; let calls = [];
const get = (q, e = env, method = 'GET') => createIcon(e, async (url, init) => { calls.push(JSON.parse(init.body)); if (answer === 'down') throw new Error('x'); return { ok: answer !== 'missing', text: async () => JSON.stringify(answer) }; })({ method, query: new URLSearchParams(q) });
for (const [app, file] of [['app', 'fie'], ['portal', 'portal']]) {
  const m = JSON.parse(await readFile(`${P}/assets/icons/${file}.webmanifest`, 'utf8'));
  t(`${app}: same manifest as the file used before a company is known`, JSON.stringify({ ...MANIFESTS[app], icons: FIE_ICONS }) === JSON.stringify(m));
}
t('only GET, and only a company id', (await get(`c=${CO}`, env, 'POST')).status === 405 && (await get('c=1')).status === 400 && (await get('')).status === 400 && !calls.length);
for (const a of [null, 'missing', 'down']) {
  answer = a;
  const m = await get(`c=${CO}&app=app`); const i = await get(`c=${CO}&kind=icon&v=zz`);
  t(`FIE's icon when the company has none (${a})`, JSON.parse(m.body).icons[0].src === '/assets/icons/fie-192.png' && i.status === 302 && i.headers.Location === '/assets/icons/fie-512.png');
}
answer = { version: 'abc', data: Buffer.from('png').toString('base64') };
const m = JSON.parse((await get(`c=${CO}&app=portal`)).body);
t('the company’s icon, for round and square icons', m.id === '/portal' && m.icons.length === 2 && m.icons.every((i) => i.src.includes(`c=${CO}`) && i.src.endsWith('v=abc')));
const T1 = '22222222-2222-4222-8222-222222222222';
const own = JSON.parse((await get(`c=${CO}&app=portal&t=${T1}`)).body);
t('a tenant’s icon opens their own portal', own.start_url === `/portal?t=${T1}` && own.id === own.start_url && own.scope === '/portal');
t('anything else in t is ignored', JSON.parse((await get({ c: CO, app: 'portal', t: '//evil.example' })).body).start_url === '/portal' && JSON.parse((await get(`c=${CO}&app=app&t=${T1}`)).body).start_url === '/#/');
const now = await get(`c=${CO}&kind=icon&v=abc`); const old = await get(`c=${CO}&kind=icon&v=old`);
t('the picture is kept by browsers only under its own version', now.body.toString() === 'png' && /immutable/.test(now.headers['Cache-Control']) && old.headers['Cache-Control'] === 'no-store');
t('no server key: FIE’s icon', JSON.parse((await get(`c=${CO}`, {})).body).icons.length === 3);
