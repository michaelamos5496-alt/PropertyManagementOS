import { spawn } from 'node:child_process';
const email = process.argv[2];
const base = 'http://localhost:4310/';
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9341;
const p = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${(await import('node:os')).tmpdir()}/fie-test-chr-role`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 3500));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let id = 0; const pending = new Map(); let errs = [];
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
  if (d.method === 'Runtime.consoleAPICalled' && ['error','warning'].includes(d.params.type)) errs.push(d.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300));
  if (d.method === 'Runtime.exceptionThrown') errs.push('EXC ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 300));
};
await new Promise(r => ws.onopen = r);
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.value;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await send('Page.navigate', { url: base + '#/' }); await wait(2500);
if (process.argv.includes('--reset')) { await ev(`localStorage.removeItem('estateos.demo-db'); 1`); }
await ev(`localStorage.setItem('fie.demo-auth', JSON.stringify({email:${JSON.stringify(email)}})); 1`);
await send('Page.reload'); await wait(4000);
console.log('signed in as', await ev(`document.querySelector('.profile-pill__name')?.textContent + ' / ' + document.querySelector('.profile-pill__org')?.textContent`));
console.log('nav:', await ev(`[...document.querySelectorAll('#sidebar .nav-link__label')].map(e=>e.textContent).join(', ')`));
console.log('mobile tabs:', await ev(`[...document.querySelectorAll('#mobile-nav .mobile-nav__label')].map(e=>e.textContent).join(', ')`));
const extra = await ev(`(async()=>{const m=await import('/js/services/demoDatabase.js'); const d=m.db; const me=d.team.find(t=>t.email===${JSON.stringify(email)}); const mine=me.scope==='assigned'?me.propertyIds:d.properties.map(p=>p.id); const l=d.leases.find(x=>mine.includes(x.propertyId)&&!x.terminatedOn); const other=d.leases.find(x=>!mine.includes(x.propertyId)); const out=['/properties/'+l.propertyId,'/properties/'+l.propertyId+'/units/'+l.unitId,'/tenants/'+l.tenantId,'/leases/'+l.id,'/team','/team/'+me.id]; if(other) out.push('/properties/'+other.propertyId,'/tenants/'+other.tenantId); return out})()`);
const urls = ['/', '/properties', '/tenants', '/leases', '/maintenance', '/finance', '/payments', '/reports', '/settings', ...extra];
for (const u of urls) {
  errs = [];
  await send('Page.navigate', { url: base + '#' + u }); await wait(1300);
  const info = await ev(`(()=>{const h=document.querySelector('#view h1')?.textContent?.trim(); const acts=[...document.querySelectorAll('#topbar [data-page-action], #topbar .topbar__actions button')].map(b=>b.textContent.trim()).filter(Boolean); const tabs=[...document.querySelectorAll('#view [data-tab]')].map(t=>t.textContent.trim().replace(/\\s+/g,' ')); const money=/US\\$|GH₵/.test(document.querySelector('#view').innerText); return JSON.stringify({h, acts, tabs: tabs.length?tabs:undefined, money})})()`);
  console.log(u.padEnd(44), info, errs.length ? '\n   ERR ' + errs.join('\n   ERR ') : '');
}
ws.close(); p.kill();