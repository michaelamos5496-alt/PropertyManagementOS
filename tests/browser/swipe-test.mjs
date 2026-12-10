// node swipe-test.mjs <hash> <selector> [width]   — real touch swipe; logs row height every frame
import { spawn } from 'node:child_process';
const [hash, sel, w = '390'] = process.argv.slice(2);
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9361;
const p = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${(await import('node:os')).tmpdir()}/fie-test-chr-swipe`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 3000));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); } if (d.method === 'Runtime.exceptionThrown') console.log('EXC', d.params.exceptionDetails.exception?.description?.slice(0,200)); };
await new Promise(r => ws.onopen = r);
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: Number(w), height: 844, deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await send('Page.navigate', { url: 'http://localhost:4310/#/' }); await wait(2000);
await ev(`localStorage.setItem('fie.demo-auth', JSON.stringify({email:'ama.owusu@example.com'})); 1`);
await send('Page.reload'); await wait(3500);
await ev('location.hash=' + JSON.stringify(hash)); await wait(2000);
const box = await ev(`(()=>{const t=document.querySelector(${JSON.stringify(sel)});t.scrollIntoView({block:'start'});window.scrollBy(0,-120);return 1})()`); await wait(600);
const rect = await ev(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.left+r.width*0.8,y:Math.min(r.top+120, 700)}})()`);
await ev(`(()=>{const t=document.querySelector(${JSON.stringify(sel)});window.__log=[];const y0=window.scrollY;const tick=()=>{window.__log.push([Math.round(t.scrollLeft),Math.round(t.getBoundingClientRect().height),Math.round(window.scrollY-y0)]);if(window.__log.length<200)requestAnimationFrame(tick)};requestAnimationFrame(tick);return 1})()`);
await send('Input.synthesizeScrollGesture', { x: rect.x, y: rect.y, xDistance: -260, yDistance: 0, speed: 260, gestureSourceType: 'touch', preventFling: true });
await wait(1500);
const log = await ev('JSON.stringify(window.__log)');
const arr = JSON.parse(log);
// Compress: keep changes only.
const out = []; let prev = '';
for (const r of arr) { const k = r.join(','); if (k !== prev) out.push(r); prev = k; }
console.log('scrollLeft,height,pageScrollDelta:', JSON.stringify(out));
let maxJump = 0; for (let i = 1; i < arr.length; i++) maxJump = Math.max(maxJump, Math.abs(arr[i][1] - arr[i-1][1]));
console.log('largest height change in one frame:', maxJump, 'px');
ws.close(); p.kill();