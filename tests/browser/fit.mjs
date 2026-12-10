// node fit.mjs <email> <width> <hash...>   — reports text spilling out of its box at a given width.
import { spawn } from 'node:child_process';
const [email, w, ...hashes] = process.argv.slice(2);
const width = Number(w);
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9351;
const p = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${(await import('node:os')).tmpdir()}/fie-test-chr-fit`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 3000));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') console.log('EXC', d.params.exceptionDetails.exception?.description?.slice(0,200)); };
await new Promise(r => ws.onopen = r);
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 2, mobile: width < 900 });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await send('Page.navigate', { url: 'http://localhost:4310/#/' }); await wait(2000);
await ev(`localStorage.setItem('fie.demo-auth', JSON.stringify({email:${JSON.stringify(email)}})); 1`);
await send('Page.reload'); await wait(3500);
const CHECK = `(() => {
  const out = new Set(); const W = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > W + 1) out.add('PAGE SCROLLS SIDEWAYS ' + document.documentElement.scrollWidth);
  const BOX = '.card,.stat-tile,.kpi-tile,.glass-tag,.badge,.chip,.tag,.btn,button,.segmented__option,.property-card,.list-row,.tab,[class*="__chip"],[class*="pill"]';
  const walker = document.createTreeWalker(document.querySelector('#app') || document.body, NodeFilter.SHOW_TEXT);
  let n; while ((n = walker.nextNode())) {
    if (!n.textContent.trim()) continue;
    const el = n.parentElement; if (!el || !el.offsetParent) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden') continue;
    if (el.closest('[aria-hidden="true"],.sr-only,.visually-hidden,svg')) continue;
    const r = document.createRange(); r.selectNodeContents(n); const rects = [...r.getClientRects()]; if (!rects.length) continue;
    const box = el.closest(BOX); if (!box) continue;
    const b = box.getBoundingClientRect(); if (b.width < 2) continue;
    // Ignore text clipped on purpose (ellipsis / hidden overflow between the text and the box).
    let clipped = false; for (let a = el; a && a !== box.parentElement; a = a.parentElement) { const s = getComputedStyle(a); if (s.textOverflow === 'ellipsis' || s.overflowX === 'hidden' || s.overflowX === 'clip' || s.overflowX === 'auto' || s.overflowX === 'scroll') { if (a !== box || s.overflowX !== 'visible') { clipped = true; break; } } }
    const t = n.textContent.trim().slice(0, 40);
    const right = Math.max(...rects.map(x => x.right)), left = Math.min(...rects.map(x => x.left));
    if (!clipped && (right > b.right + 1 || left < b.left - 1)) out.add('SPILLS ' + (box.className.toString().split(' ')[0]) + ': "' + t + '" by ' + Math.round(Math.max(right - b.right, b.left - left)) + 'px');
    // Pills that wrap onto two lines.
    if (parseFloat(getComputedStyle(box).borderRadius) >= 12 && box.matches('.glass-tag,.badge,.chip,.tag,.btn,button,.segmented__option,[class*="pill"],[class*="__chip"]') && rects.length > 1 && new Set(rects.map(x => Math.round(x.top))).size > 1) out.add('PILL WRAPS ' + box.className.toString().split(' ')[0] + ': "' + t + '"');
  }
  return [...out];
})()`;
for (const h of hashes) {
  await ev('location.hash = ' + JSON.stringify(h)); await wait(1600);
  // Walk through each swipe row so off-screen slides render too (they are measured regardless).
  const res = await ev(CHECK);
  console.log(`${width} ${h}  ${res?.length ? '\n   ' + res.join('\n   ') : 'ok'}`);
}
ws.close(); p.kill();