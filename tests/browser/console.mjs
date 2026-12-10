const url = process.argv[2] || 'http://localhost:4310/#/';
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
import { spawn } from 'node:child_process';
const port = 9333;
const p = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${(await import('node:os')).tmpdir()}/fie-test-chr`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 1500));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
  if (d.method === 'Runtime.consoleAPICalled') console.log('[console.' + d.params.type + ']', d.params.args.map(a => a.value ?? a.description).join(' '));
  if (d.method === 'Runtime.exceptionThrown') console.log('[exception]', d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  if (d.method === 'Log.entryAdded') console.log('[log]', d.params.entry.level, d.params.entry.text, d.params.entry.url || '');
};
await new Promise(r => ws.onopen = r);
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Page.navigate', { url });
await new Promise(r => setTimeout(r, 6000));
const r = await send('Runtime.evaluate', { expression: `document.querySelector('#view')?.innerText.slice(0,600)`, returnByValue: true });
console.log('VIEW:', r.result.value);
if (process.argv[3]) { const s = await send('Page.captureScreenshot'); (await import('node:fs')).writeFileSync(process.argv[3], Buffer.from(s.data, 'base64')); }
ws.close(); p.kill();