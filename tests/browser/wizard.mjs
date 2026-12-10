import { spawn } from 'node:child_process';
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9335;
const p = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${(await import('node:os')).tmpdir()}/fie-test-chr3`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 1500));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let id = 0; const pending = new Map(); const errs = [];
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') errs.push('EXC ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errs.push(d.params.args.map(a => a.value ?? a.description).join(' '));
};
await new Promise(r => ws.onopen = r);
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) return 'ERR ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const shot = async (f) => { const s = await send('Page.captureScreenshot'); (await import('node:fs')).writeFileSync(f, Buffer.from(s.data, 'base64')); };
await send('Page.navigate', { url: 'http://localhost:4310/#/arrears' });
await sleep(3500);
const step = () => ev(`[...document.querySelectorAll('.wizard__step')].findIndex(s=>s.classList.contains('is-current'))+':'+(document.querySelector('.wizard .notice--danger')?.innerText||'')+(document.querySelector('.field.has-error .field__error')?.innerText||'')`);
const next = () => ev(`document.querySelector('[data-wiz-next]').click(); 1`);
// Open from a charge row
console.log('charge row:', await ev(`(()=>{const b=document.querySelector('[data-record]'); window.__cid=b.dataset.record; b.click(); return b.dataset.record})()`));
await sleep(1200);
console.log('step', await step());
await shot('w1.png');
// partial: apply only 500 to the selected charge
console.log(await ev(`(()=>{const i=document.querySelector('[data-alloc-amount]'); i.value='500'; i.dispatchEvent(new Event('input',{bubbles:true})); return document.querySelector('[data-alloc-total]').innerText})()`));
await next(); await sleep(300);
console.log('step', await step());
// Payment info: amount 700 (200 credit), MoMo, ref
await ev(`(()=>{const f=document.querySelector('[data-pay-form]'); f.elements.amount.value='700'; f.elements.amount.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
await sleep(200);
await ev(`(()=>{const f=document.querySelector('[data-pay-form]'); f.elements.transactionRef.value='TEST-MOMO-998877'; f.elements.senderNumber.value='024 412 3456'; return 1})()`);
await next(); await sleep(300);
console.log('without credit confirm ->', await step());
await ev(`document.querySelector('[data-pay-form] input[name=acceptCredit]').click(); 1`);
await shot('w3.png');
await next(); await sleep(300);
console.log('step', await step());
await shot('w4.png');
await next(); await sleep(2500);
console.log('after record hash:', await ev('location.hash'), '| h1:', await ev(`document.querySelector('#view h1')?.innerText`));
console.log('detail:', (await ev(`document.querySelector('#view .figure-row')?.innerText`))?.replace(/\n/g,' | '));
// duplicate reference must be refused
await ev(`(async()=>{})()`);
const dup = await ev(`(async()=>{const r=await import('/js/services/repository.js'); const st=JSON.parse(localStorage.getItem('estateos.ui')||'{}'); const pay=(await r.listPayments(r.db.organisations[0].id,{query:'TEST-MOMO-998877'}))[0]; try{ await r.recordPayment(pay.organisationId,{tenantId:pay.tenantId,leaseId:pay.leaseId,amount:'10',paidOn:pay.paidOn,method:'mobile_money',transactionRef:'test-momo-998877',allocations:[],acceptCredit:true}); return 'ACCEPTED (bad)'}catch(e){return 'refused: '+e.message}})()`);
console.log('duplicate:', dup);
console.log('errors:', errs);
ws.close(); p.kill();