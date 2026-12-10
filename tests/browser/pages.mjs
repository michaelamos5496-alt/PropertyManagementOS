import { spawn } from 'node:child_process';
const base = process.argv[2] || 'http://localhost:4310/';
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9334;
const p = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${(await import('node:os')).tmpdir()}/fie-test-chr2`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 1500));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let id = 0; const pending = new Map(); let errs = [];
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
  if (d.method === 'Runtime.consoleAPICalled' && ['error','warning'].includes(d.params.type)) errs.push(d.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 400));
  if (d.method === 'Runtime.exceptionThrown') errs.push('EXC ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 400));
};
await new Promise(r => ws.onopen = r);
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.value;
await send('Page.navigate', { url: base + '#/' });
await new Promise(r => setTimeout(r, 3000));
// A fresh browser profile starts signed out: use the prefilled demo sign-in.
if (await ev(`!!document.querySelector('.signin__submit')`)) {
  await ev(`document.querySelector('.signin__submit').click(); 1`);
  await new Promise(r => setTimeout(r, 3000));
}
if (process.argv[3] === 'stale') {
  await ev(`localStorage.setItem('estateos.demo-db', JSON.stringify({version:7, db:{properties:[], charges:[{id:'x'}]}})); location.reload(); 1`);
  await new Promise(r => setTimeout(r, 3500));
  console.log('after stale v7:', (await ev(`document.querySelector('#view').innerText.slice(0,80)`)).replace(/\n/g,' | '));
}
const ids = await ev(`(async()=>{const r=await import('/js/services/repository.js'); const org=JSON.parse(localStorage.getItem('estateos.ui')||'{}').organisationId; const db=r.db||null; return null})()`);
const urls = process.argv.slice(4).length ? process.argv.slice(4) : ['/','/properties','/tenants','/leases','/finance','/finance?p=year','/charges','/payments','/maintenance','/reports','/settings'];
const extra = await ev(`(async()=>{const m=await import('/js/services/demoDatabase.js'); const d=m.db; const l=d.leases.find(x=>x.organisationId===d.organisations[0].id); return ['/properties/'+l.propertyId,'/properties/'+l.propertyId+'/units/'+l.unitId,'/tenants/'+l.tenantId,'/leases/'+l.id,'/charges/'+d.charges.find(c=>c.leaseId===l.id).id]})()`);
for (const u of [...urls, ...(extra||[])]) {
  errs = [];
  await send('Page.navigate', { url: base + '#' + u });
  await new Promise(r => setTimeout(r, 1800));
  const t = await ev(`(document.querySelector('#view h1')?.innerText||'(no h1)') + ' :: ' + (document.querySelector('.empty__title')?.innerText||'')`);
  console.log(u.padEnd(60), '→', t, errs.length ? '\n    ' + errs.join('\n    ') : '');
}
ws.close(); p.kill();