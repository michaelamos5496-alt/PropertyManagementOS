// node shot.mjs <email> <hash> <png> [width] [js-to-run-after]
import { spawn } from 'node:child_process';
const [email, hash, png, w = '1440', after = ''] = process.argv.slice(2);
const width = Number(w); const mobile = width < 700;
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9342;
const p = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${(await import('node:os')).tmpdir()}/fie-test-chr-shot`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 3000));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') console.log('EXC', d.params.exceptionDetails.exception?.description?.slice(0,300)); };
await new Promise(r => ws.onopen = r);
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width, height: mobile ? 844 : 1000, deviceScaleFactor: mobile ? 2 : 1, mobile });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.value;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await send('Page.navigate', { url: 'http://localhost:4310/#/' }); await wait(2000);
if (email === 'signedout') await ev(`localStorage.removeItem('fie.demo-auth'); sessionStorage.removeItem('fie.demo-auth'); 1`);
else await ev(`localStorage.setItem('fie.demo-auth', JSON.stringify({email:${JSON.stringify(email)}})); 1`);
await send('Page.navigate', { url: 'http://localhost:4310/#' + hash }); await send('Page.reload'); await wait(3800);
if (after) { console.log('after:', await ev(after)); await wait(1200); }
const shot = await send('Page.captureScreenshot', { format: 'png' });
(await import('node:fs')).writeFileSync(png, Buffer.from(shot.data, 'base64'));
console.log('saved', png);
ws.close(); p.kill();