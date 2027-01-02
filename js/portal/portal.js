/**
 * The tenant portal (/portal): what a tenant owes, their receipts, their
 * lease, repairs they report, messages with the office and updates.
 *
 * It talks to /api/portal and nothing else; the session is a cookie this
 * script can't read. The link is /portal#<ref>.<code>: the fragment is never
 * sent to a server, and is taken out of the address bar at once.
 */
import { html, mount } from '../utils/dom.js';
import { icon } from '../components/icons.js';
import { FIE_ICON } from '../components/brand.js';
import { waNumber, waLink } from '../utils/whatsapp.js';
import { fromMinor } from '../utils/money.js';
import { ymd, toDay, daysBetweenDays } from '../utils/dates.js';
import { PAYMENT_METHODS, RENT_FREQUENCIES, MAINTENANCE_CATEGORIES } from '../data/catalog.js';
import { summarise } from './summary.js';

const $ = (s) => document.querySelector(s);
const main = $('#main');
const tabs = $('#tabs');
const sheet = $('#sheet');
const REF = 'fie.portal-ref';
const remember = (ref) => { try { localStorage.setItem(REF, ref); } catch { /* private browsing */ } };
const remembered = () => { try { return localStorage.getItem(REF) || ''; } catch { return ''; } };

let data = null;
let sum = null;
let ref = '';
let code = '';

const currency = () => data.company.currency;
const amount = (minor, cur = currency()) => fromMinor(minor, cur).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const symbol = (cur = currency()) => (cur === 'USD' ? 'US$' : 'GH₵');
const money = (minor, cur = currency()) => `${symbol(cur)}${amount(minor, cur)}`;
const date = (day) => toDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const firstName = () => (data.tenant.type === 'company' ? data.tenant.contactName || data.tenant.name : data.tenant.name).trim().split(/\s+/)[0];
const home = () => sum.current[0] || sum.upcoming[0] || data.leases[0] || null;
const place = (l) => [l?.unit, l?.property].filter(Boolean).join(', ');

async function api(action, body = {}) {
  let res;
  try {
    res = await fetch('/api/portal', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
  } catch { throw Object.assign(new Error('You seem to be offline. Check your internet connection and try again.'), { code: 'network' }); }
  const out = await res.json().catch(() => ({}));
  if (res.ok) return out;
  const wait = out.until ? ` Try again after ${new Date(out.until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.` : ' Ask the office to send you a new link.';
  const text = {
    signin_failed: `That PIN isn’t right.${out.attemptsLeft ? ` You have ${out.attemptsLeft} ${out.attemptsLeft === 1 ? 'try' : 'tries'} left.` : ''}`,
    locked: `Too many wrong PINs.${wait}`,
    code_expired: 'This link has expired. Ask the office to send you a new one.',
    code_blocked: 'This link no longer works. Ask the office to send you a new one.',
    invalid_code: 'This link is not complete or has already been used. Ask the office to send you a new one.',
    needs_setup: 'Ask the office to send you a new link.',
    link_not_found: 'This link no longer works. Ask the office to send you a new one.',
    invalid_message: 'Write a message first.',
    too_many_messages: 'You have sent many messages in the last hour. Wait a little, or call the office.',
    invalid_report: 'Say what is wrong in a few words, then send it again.',
    no_current_lease: 'You can report repairs while you have an active lease. Contact the office instead.',
    too_many_reports: 'You already have several open reports. Contact the office if something new needs fixing.',
    not_signed_in: 'You have been signed out. Open the portal again and enter your PIN.',
    too_many_attempts: 'Too many tries from this connection. Wait a few minutes and try again.',
  }[out.error] || out.message || 'Something went wrong. Please try again in a moment.';
  throw Object.assign(new Error(text), { code: out.error || 'server_error' });
}

/* ---- Signing in ------------------------------------------------------- */

const brand = (name, logo) => html`<div class="co"><img src="${logo || FIE_ICON}" alt=""><span>${name}</span></div>`;

function message(title, text, retry = false) {
  tabs.hidden = true;
  mount(main, html`<div class="view signin"><section class="hero"><h1>${title}</h1><p>${text}</p></section>${retry ? html`<div class="pad"><button class="btn" type="button" data-retry>Try again</button></div>` : ''}</div>`);
}

async function signIn() {
  if (!ref) return message('Your tenant portal', 'Open the link your landlord’s office sent you. If you can’t find it, ask them for a new one.');
  let who;
  try { who = await api('info', { ref }); } catch (e) {
    return message(e.code === 'link_not_found' ? 'This link doesn’t work' : 'Can’t open the portal', e.message, e.code !== 'link_not_found');
  }
  if (who.needsSetup && !code) return message(`Hello ${who.name}`, `Open the whole link ${who.company} sent you to choose your PIN, or ask them for a new one.`);
  const setup = who.needsSetup;
  tabs.hidden = true;
  const pin = (name, label, auto) => html`<label for="${name}">${label}</label><input id="${name}" name="${name}" type="password" inputmode="numeric" maxlength="6" autocomplete="${auto}" aria-describedby="err" required>`;
  mount(main, html`
    <div class="view signin">
      <section class="hero">${brand(who.company)}<h1>Hello ${who.name}</h1><p>${setup ? 'Choose a PIN to open your account.' : 'Enter your PIN to open your account.'}</p></section>
      <form class="pad" novalidate data-setup="${setup}">
        ${pin('pin', setup ? 'Choose a 6-digit PIN' : 'Your 6-digit PIN', setup ? 'new-password' : 'current-password')}
        ${setup ? pin('again', 'Type it again', 'new-password') : ''}
        <p class="err" id="err" role="alert"></p>
        <button class="btn">${setup ? 'Save PIN and open' : 'Open my account'}</button>
        <p class="sub">${setup ? 'Don’t share your PIN. The office will never ask you for it.' : 'Forgot your PIN? Ask the office to send you a new link.'}</p>
      </form>
    </div>`);
}

main.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.hasAttribute('data-report')) return sendReport(form);
  if (form.hasAttribute('data-message')) return sendMessage(form);
  const setup = form.dataset.setup === 'true';
  const err = form.querySelector('#err');
  const button = form.querySelector('.btn');
  const pin = form.pin.value.trim();
  const fail = (text) => { err.textContent = text; form.pin.focus(); };
  if (!/^\d{6}$/.test(pin)) return fail('Your PIN is 6 digits.');
  if (setup && form.again.value.trim() !== pin) return fail('The two PINs are different. Type the same one twice.');
  err.textContent = '';
  button.disabled = true;
  try {
    await api(setup ? 'setup' : 'signin', setup ? { ref, code, pin } : { ref, pin });
    code = '';
    await start();
  } catch (e) { button.disabled = false; form.pin.value = ''; if (form.again) form.again.value = ''; fail(e.message); }
});

/* ---- Screens ---------------------------------------------------------- */

const STATUS = { paid: ['Paid', ''], overdue: ['Overdue', 'w'], partial: ['Part paid', 'w'], due: ['Due today', 'w'], upcoming: ['Upcoming', ''] };
const tag = (status) => html`<span class="tag ${STATUS[status][1]}">${STATUS[status][0]}</span>`;
const dl = (rows) => html`<dl>${rows.filter(([, v]) => v).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const what = (p) => { const names = p.lines.map((l) => sum.charges.find((c) => c.id === l.chargeId)?.description).filter(Boolean); return names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0] || 'Payment'; };
const method = (p) => PAYMENT_METHODS[p.method]?.label || 'Payment';
const payment = (p) => html`<button class="item" type="button" data-receipt="${p.id}"><span class="ic">${icon('receipt', 20)}</span><span><strong>${what(p)}</strong><small>${date(p.paidOn)} · ${method(p)}</small></span><span class="num">${money(p.amountMinor, p.currency)}</span></button>`;
const chargeRow = (c) => html`<div class="item"><span class="grow"><strong>${c.description}</strong><small>Due ${date(c.dueDate)}${c.paidMinor && c.leftMinor ? ` · ${money(c.paidMinor, c.currency)} paid` : ''}</small></span><span class="end"><span class="num">${money(c.leftMinor || c.amountMinor, c.currency)}</span>${tag(c.status)}</span></div>`;

/* Repairs: only what this tenant reported. Cooling is "HVAC" to the office. */
const REPAIR = { open: ['Received', 'w'], scheduled: ['Scheduled', ''], in_progress: ['Being fixed', ''], resolved: ['Fixed', ''] };
const CATEGORY = { HVAC: 'Air conditioning', Structural: 'Walls, roof, doors or windows', Grounds: 'Compound or shared areas', Other: 'Something else' };
const canReport = () => Array.isArray(data.repairs);
const openRepairs = () => (data.repairs || []).filter((r) => r.status !== 'resolved');
const repairNote = (r) => (r.status === 'resolved' && r.resolvedAt ? `Fixed ${date(r.resolvedAt.slice(0, 10))}` : r.scheduledFor ? `Planned for ${date(r.scheduledFor.slice(0, 10))}` : `Reported ${date(r.reportedAt.slice(0, 10))}`);
const STEPS = Object.keys(REPAIR);
const repairKey = (r) => `repair-${r.id}-${r.status}-${r.scheduledFor || ''}`;
const repairMoved = (r) => r.status !== 'open' || Boolean(r.scheduledFor);
const repairRow = (r, seen) => { const [label, tone] = REPAIR[r.status] || REPAIR.open; const step = Math.max(0, STEPS.indexOf(r.status)); return html`<div class="item"><span class="ic">${icon(r.status === 'resolved' ? 'check' : 'wrench', 20)}</span><span><strong>${r.title}</strong><small>${CATEGORY[r.category] || r.category} · ${repairNote(r)}</small><span class="steps" aria-hidden="true">${STEPS.map((_, n) => html`<i class="${n <= step ? 'on' : ''}"></i>`)}</span>${repairMoved(r) && !seen.has(repairKey(r)) ? html`<small class="new">New update</small>` : ''}</span><span class="tag ${tone}">${label}</span></div>`; };
const reportList = () => { const seen = seenUpdates(); return data.repairs.length ? html`<section><h2>Your reports</h2><div class="card list">${data.repairs.map((r) => repairRow(r, seen))}</div></section>` : ''; };
/** Their repairs have been looked at: nothing about them counts as new any more. */
const keepSeen = (ids) => { try { localStorage.setItem(SEEN(), JSON.stringify(ids)); } catch { /* private browsing */ } };
const markRepairsSeen = () => { const seen = seenUpdates(); keepSeen(updates().map((u) => u.id).filter((id) => seen.has(id) || id.startsWith('repair-'))); };
let sent = false;

async function sendReport(form) {
  const err = form.querySelector('#err');
  const button = form.querySelector('.btn');
  const title = form.elements.title.value.trim();
  if (title.length < 3) { err.textContent = 'Say what is wrong in a few words.'; form.elements.title.focus(); return; }
  err.textContent = '';
  button.disabled = true;
  try {
    await api('report', { leaseId: form.elements.leaseId.value, category: form.elements.category.value, title, description: form.elements.description.value.trim(), urgent: form.elements.urgent.checked });
  } catch (e) { button.disabled = false; err.textContent = e.message; return; }
  sent = true;
  // It is saved even if this refresh fails: say so, never invite a second report.
  try { data = await api('data'); sum = summarise(data, ymd()); } catch { /* shown next time */ }
  show();
}

/* Messages with the office. The topic decides which of its staff see them. */
const TOPIC = { general: 'Something else', rent: 'Rent and payments', repair: 'A repair', lease: 'My lease' };
const canMessage = () => Array.isArray(data.messages);
const when = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const bubble = (m) => html`<div class="bubble ${m.fromTenant ? 'me' : ''}"><small>${m.fromTenant ? 'You' : m.author ? `${m.author}, ${data.company.name}` : data.company.name} · ${TOPIC[m.topic]}</small><p>${m.text}</p><small>${when(m.at)}</small></div>`;
const bubbles = () => (data.messages.length ? data.messages.map(bubble) : html`<p class="sub">No messages yet. Write to the office below.</p>`);

/* Updates: worked out from their own records; which ones were seen stays on this phone. */
const SEEN = () => `fie.portal-seen.${ref}`;
const seenUpdates = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN()) || '[]')); } catch { return new Set(); } };
function updates() {
  const today = ymd();
  const days = (day) => daysBetweenDays(today, day);
  return [
    ...sum.due.map((c) => ({ id: `due-${c.id}-${c.status}`, icon: 'alert', title: c.status === 'overdue' ? `${c.description} is overdue` : `${c.description} is due today`, text: `${money(c.leftMinor, c.currency)}, due ${date(c.dueDate)}`, href: '#payments' })),
    ...(sum.next && days(sum.next.dueDate) <= 7 ? [{ id: `next-${sum.next.id}`, icon: 'calendar', title: 'Payment due soon', text: `${sum.next.description}, ${money(sum.next.leftMinor, sum.next.currency)} on ${date(sum.next.dueDate)}`, href: '#payments' }] : []),
    ...sum.current.filter((l) => days(l.terminatedOn || l.endDate) <= 60).map((l) => ({ id: `lease-${l.id}-${l.terminatedOn || l.endDate}`, icon: 'lease', title: 'Your lease ends soon', text: `${place(l)}, on ${date(l.terminatedOn || l.endDate)}`, href: '#lease' })),
    ...(data.repairs || []).filter((r) => repairMoved(r) && !(r.resolvedAt && days(r.resolvedAt.slice(0, 10)) < -30)).map((r) => ({ id: repairKey(r), icon: 'wrench', title: `${r.title}: ${(REPAIR[r.status] || REPAIR.open)[0].toLowerCase()}`, text: repairNote(r), href: '#repairs' })),
    ...data.payments.filter((p) => days(p.paidOn) >= -30).map((p) => ({ id: `pay-${p.id}`, icon: 'receipt', title: 'Payment recorded', text: `${money(p.amountMinor, p.currency)} on ${date(p.paidOn)}`, href: '#payments' })),
  ];
}
const fresh = () => { const seen = seenUpdates(); return updates().filter((u) => !seen.has(u.id)); };
const ofRepair = (u) => u.id.startsWith('repair-');
/** New items per tab: repairs on Repairs, messages and other updates on Messages. */
const counts = () => ({ repairs: fresh().filter(ofRepair).length, contact: canMessage() ? data.messages.filter((m) => m.unread).length + fresh().filter((u) => !ofRepair(u)).length : 0 });
const updateList = () => { const seen = seenUpdates(); const list = updates(); return list.length ? html`<section><h2>Updates</h2><div class="card list">${list.slice(0, 6).map((u) => html`<a class="item plain" href="${u.href}"><span class="ic">${icon(u.icon, 20)}</span><span><strong>${u.title}</strong><small>${u.text}</small></span>${seen.has(u.id) ? '' : html`<span class="tag">New</span>`}</a>`)}</div></section>` : ''; };

/** Ask for new messages; `seen` marks everything shown as read. */
async function pull(seen) {
  try { data.messages = (await api('messages', seen ? { seen } : {})).messages; } catch { /* next time */ }
}
function markSeen() {
  keepSeen(updates().map((u) => u.id));
  const last = data.messages.at(-1)?.id;
  if (data.messages.some((m) => m.unread)) pull(last).then(() => { if (data) drawTabs(); });
}
async function sendMessage(form) {
  const err = form.querySelector('#err');
  const button = form.querySelector('.btn');
  const text = form.elements.text.value.trim();
  if (!text) { err.textContent = 'Write a message first.'; form.elements.text.focus(); return; }
  err.textContent = '';
  button.disabled = true;
  try { await api('message', { topic: form.elements.topic.value, text }); } catch (e) { button.disabled = false; err.textContent = e.message; return; }
  form.elements.text.value = '';
  await pull();
  button.disabled = false;
  const box = $('[data-bubbles]');
  if (box) { mount(box, html`${bubbles()}`); box.scrollTop = box.scrollHeight; }
}
/**
 * Changes the office makes (a repair's status, a payment, a message) arrive
 * while the portal is open. On pages with a form only the lists are redrawn,
 * so nothing being typed is lost.
 */
async function refresh() {
  if (!data || document.visibilityState !== 'visible') return;
  let got;
  try { got = await api('data'); } catch { return; /* next time */ }
  if (!data || got.ref !== ref) return;
  const records = (d) => JSON.stringify({ ...d, messages: null });
  const last = data.messages?.at(-1)?.id;
  got.repairs ??= data.repairs;
  got.messages ??= data.messages;
  const changed = records(got) !== records(data);
  data = got;
  sum = summarise(data, ymd());
  const reports = $('[data-reports]');
  const news = $('[data-updates]');
  if (reports) { if (changed) { mount(reports, html`${reportList()}`); markRepairsSeen(); } }
  else if (news) {
    if (changed) mount(news, html`${updateList()}`);
    if (data.messages.at(-1)?.id !== last) { const box = $('[data-bubbles]'); mount(box, html`${bubbles()}`); box.scrollTop = box.scrollHeight; }
    markSeen();
  } else if (changed && !sheet.open) { const top = main.scrollTop; show(false); main.scrollTop = top; }
  drawTabs();
}
setInterval(refresh, 20_000);
document.addEventListener('visibilitychange', refresh);

const officeDetails = () => {
  const c = data.company;
  const l = home();
  const text = `Hello, this is ${data.tenant.name}${l ? ` from ${place(l)}` : ''}. `;
  return html`
    ${waNumber(c.phone) ? html`<section class="card"><h2>Message on WhatsApp</h2><p class="sub">Your name and home are already filled in.</p><a class="btn wa" href="${waLink(c.phone, text)}" target="_blank" rel="noopener">${icon('message', 18)} Write a message</a></section>` : ''}
    ${c.phone || c.email || c.address ? html`<section class="card">${dl([['Phone', c.phone ? html`<a href="tel:${c.phone}">${c.phone}</a>` : ''], ['Email', c.email ? html`<a href="mailto:${c.email}">${c.email}</a>` : ''], ['Address', c.address]])}</section>` : html`<p class="card sub">${c.name} hasn’t added its contact details yet.</p>`}
    <button class="link" type="button" data-signout>Sign out</button>`;
};

/* Added to a home screen, the portal has no browser refresh button. */
const refreshButton = () => html`<button class="refresh" type="button" data-refresh aria-label="Refresh" title="Refresh">${icon('refresh', 20)}</button>`;
const head = (title) => html`<header class="row"><h1>${title}</h1>${refreshButton()}</header>`;
/** Reload, unless something is being typed (then only the lists are updated) or there is no connection. */
async function refreshNow(button) {
  button.disabled = true;
  const typing = [...main.querySelectorAll('textarea, input:not([type=hidden]):not([type=checkbox])')].some((f) => f.value.trim());
  if (navigator.onLine && !typing) return location.reload();
  if (navigator.onLine) await refresh();
  button.disabled = false;
  main.querySelector('.refreshed')?.remove();
  const note = document.createElement('p');
  note.className = 'refreshed sub';
  note.setAttribute('role', 'status');
  note.textContent = navigator.onLine ? 'Up to date.' : 'You seem to be offline. Check your internet connection and try again.';
  button.closest('.row').after(note);
}

const VIEWS = {
  home: () => html`
    <div class="view">
      <section class="hero"><div class="row">${brand(data.company.name, data.company.logo)}${refreshButton()}</div>
        <h1>${sum.owedMinor ? `Hello ${firstName()}, you owe` : `Hello ${firstName()}, you are up to date`}</h1>
        <p class="big"><small>${symbol()}</small>${amount(sum.owedMinor)}</p>
        <p>${sum.overdueMinor ? `${money(sum.overdueMinor)} of this is overdue.` : sum.owedMinor ? 'Due today.' : sum.next ? `Nothing to pay until ${date(sum.next.dueDate)}.` : 'Nothing to pay.'}</p>
        ${sum.owedMinor ? html`<a class="btn" href="#contact">Contact the office to pay</a>` : ''}
      </section>
      ${sum.due.length ? html`<section><h2>To pay now</h2><div class="card list">${sum.due.map(chargeRow)}</div></section>` : ''}
      ${sum.creditMinor ? html`<section class="card row"><div><h2>Credit</h2><p class="sub">Paid in advance, not yet used</p></div><strong class="num">${money(sum.creditMinor)}</strong></section>` : ''}
      ${sum.next ? html`<section class="card row"><div><h2>Next payment</h2><p class="sub">${sum.next.description}, due ${date(sum.next.dueDate)}</p></div><strong class="num">${money(sum.next.leftMinor, sum.next.currency)}</strong></section>` : ''}
      ${canReport() ? html`<section class="card row"><div><h2>Repairs</h2><p class="sub">${openRepairs().length ? `${openRepairs()[0].title}: ${(REPAIR[openRepairs()[0].status] || REPAIR.open)[0].toLowerCase()}${openRepairs().length > 1 ? `, and ${openRepairs().length - 1} more` : ''}` : 'Something broken? Tell the office.'}</p></div><a class="link" href="#repairs">${openRepairs().length ? 'See progress' : 'Report a repair'}</a></section>` : ''}
      <section><div class="row"><h2>Latest payments</h2>${data.payments.length > 3 ? html`<a class="link" href="#payments">See all</a>` : ''}</div>
        <div class="card list">${data.payments.length ? data.payments.slice(0, 3).map(payment) : html`<p class="sub">No payments recorded yet.</p>`}</div></section>
    </div>`,
  payments: () => html`
    <div class="view">${head('Payments')}
      <section class="card"><p class="sub">Total paid</p><p class="big">${money(sum.paidMinor)}</p><p class="sub">${sum.owedMinor ? `${money(sum.owedMinor)} still to pay` : 'Everything due so far is paid'}</p></section>
      <section><h2>Receipts</h2><div class="card list">${data.payments.length ? data.payments.map(payment) : html`<p class="sub">Your receipts show here once the office records a payment.</p>`}</div></section>
      <section><h2>Rent and charges</h2><div class="card list">${sum.charges.length ? [...sum.charges].reverse().map(chargeRow) : html`<p class="sub">No charges yet.</p>`}</div></section>
    </div>`,
  repairs: () => {
    const phone = data.company.phone;
    const thanks = sent;
    sent = false;
    return html`
      <div class="view">${head('Repairs')}
        ${thanks ? html`<section class="card" role="status"><h2>Report sent</h2><p class="sub">The office can see it now. Check back here to follow it.</p></section>` : ''}
        <div data-reports aria-live="polite">${reportList()}</div>
        ${sum.current.length ? html`
          <section class="card"><h2>Report a repair</h2>
            <p class="sub">In danger from fire, gas or electricity? Get to safety, then ${phone ? html`<a href="tel:${phone}">call the office</a>` : 'call the office'}.</p>
            <form class="pad report" novalidate data-report>
              ${sum.current.length > 1 ? html`<label for="leaseId">Which home?</label><select id="leaseId" name="leaseId">${sum.current.map((l) => html`<option value="${l.id}">${place(l) || l.reference}</option>`)}</select>` : html`<input type="hidden" name="leaseId" value="${sum.current[0].id}">`}
              <label for="category">What kind of problem?</label>
              <select id="category" name="category">${MAINTENANCE_CATEGORIES.filter((c) => c !== 'Renovation').map((c) => html`<option value="${c}">${CATEGORY[c] || c}</option>`)}</select>
              <label for="title">What is wrong?</label>
              <input id="title" name="title" maxlength="140" autocomplete="off" placeholder="Kitchen tap is leaking" aria-describedby="err" required>
              <label for="description">More details (optional)</label>
              <textarea id="description" name="description" rows="3" maxlength="1000" placeholder="When it started, and when someone can come"></textarea>
              <label class="check"><input type="checkbox" name="urgent"> This is urgent</label>
              <p class="err" id="err" role="alert"></p>
              <button class="btn">Send to the office</button>
            </form></section>` : html`<p class="card sub">You can report repairs here while your lease is active. Until then, contact the office.</p>`}
      </div>`;
  },
  lease: () => {
    const today = ymd();
    const list = data.leases;
    return html`
      <div class="view">${head('Your lease')}
        ${list.length ? list.map((l) => {
          const last = l.terminatedOn || l.endDate;
          const left = daysBetweenDays(today, last);
          const state = l.startDate > today ? 'Starts soon' : left < 0 ? 'Ended' : 'Active';
          const done = Math.min(100, Math.max(0, (daysBetweenDays(l.startDate, today) / Math.max(1, daysBetweenDays(l.startDate, last))) * 100));
          return html`
            <section class="card"><div class="row"><h2>${place(l) || 'Your home'}</h2><span class="tag">${state}</span></div>
              ${state === 'Active' ? html`<progress max="100" value="${Math.round(done)}" aria-label="Lease time used"></progress><p class="sub">${left === 0 ? 'Ends today' : `${left} ${left === 1 ? 'day' : 'days'} left`}</p>` : ''}
              ${dl([['Starts', date(l.startDate)], ['Ends', date(last)], ['Rent', l.rent ? `${symbol()}${Number(l.rent).toLocaleString('en-GB', { minimumFractionDigits: 2 })} per ${RENT_FREQUENCIES[l.rentFrequency]?.per || 'month'}` : ''], ['Area', [l.area, l.city].filter(Boolean).join(', ')], ['Lease number', l.reference]])}
            </section>`;
        }) : html`<p class="card sub">No lease on record yet.</p>`}
        ${data.depositHeldMinor > 0 ? html`<section class="card row"><div><h2>Deposit held</h2><p class="sub">Kept by the office under your lease</p></div><strong class="num">${money(data.depositHeldMinor)}</strong></section>` : ''}
      </div>`;
  },
  contact: () => {
    if (!canMessage()) {
      return html`<div class="view">${head('Contact the office')}
        <p>If a payment is missing or a figure looks wrong, send the office your receipt or transfer reference.</p>${officeDetails()}</div>`;
    }
    const topic = data.messages.findLast((m) => !m.fromTenant)?.topic || (sum.owedMinor ? 'rent' : 'general');
    return html`
      <div class="view">${head('Messages')}
        <div data-updates>${updateList()}</div>
        <section class="card"><h2>${data.company.name}</h2>
          <div class="bubbles" data-bubbles tabindex="0" aria-label="Messages" aria-live="polite">${bubbles()}</div>
          <form class="pad report" novalidate data-message>
            <label for="topic">About</label>
            <select id="topic" name="topic">${['rent', 'repair', 'lease', 'general'].map((t) => html`<option value="${t}" ${t === topic ? 'selected' : ''}>${TOPIC[t]}</option>`)}</select>
            <label for="text">Your message</label>
            <textarea id="text" name="text" rows="3" maxlength="2000" aria-describedby="err"></textarea>
            <p class="err" id="err" role="alert"></p>
            <button class="btn">Send</button>
          </form></section>
        ${officeDetails()}
      </div>`;
  },
};

function receipt(p) {
  const l = data.leases.find((x) => x.id === p.leaseId);
  mount(sheet, html`
    <div class="row noprint"><h2 id="sheet-title">Receipt</h2><button class="x" type="button" data-close aria-label="Close">${icon('close', 20)}</button></div>
    <div class="paper">${brand(data.company.name, data.company.logo)}<p class="big">${money(p.amountMinor, p.currency)}</p>
      ${dl([['Receipt', p.receiptNumber], ['Date', date(p.paidOn)], ['Received from', data.tenant.name], ['Home', place(l)], ['Paid by', method(p)], ...p.lines.map((x) => [sum.charges.find((c) => c.id === x.chargeId)?.description || 'Charge', money(x.amountMinor, p.currency)])])}</div>
    <button class="btn noprint" type="button" data-print>Print or save as PDF</button>`);
  sheet.showModal();
}

function show(focus = true) {
  if (!data) return;
  const asked = location.hash.slice(1);
  const id = Object.hasOwn(VIEWS, asked) && (asked !== 'repairs' || canReport()) ? asked : 'home';
  if (sheet.open) sheet.close();
  mount(main, VIEWS[id]());
  main.scrollTop = 0;
  tabs.hidden = false;
  if (id === 'contact' && canMessage()) { const box = $('[data-bubbles]'); box.scrollTop = box.scrollHeight; markSeen(); }
  if (id === 'repairs') markRepairsSeen();
  drawTabs();
  if (focus) main.focus({ preventScroll: true });
}

function drawTabs() {
  const asked = location.hash.slice(1);
  const id = Object.hasOwn(VIEWS, asked) && (asked !== 'repairs' || canReport()) ? asked : 'home';
  const count = counts();
  mount(tabs, html`${[['home', 'home', 'Home'], ['payments', 'receipt', 'Payments'], ...(canReport() ? [['repairs', 'wrench', 'Repairs']] : []), ['lease', 'lease', 'Lease'], ['contact', 'message', canMessage() ? 'Messages' : 'Contact']].map(([t, i, label]) => html`<a href="#${t}" ${t === id ? html`aria-current="page"` : ''}>${icon(i, 22)}${label}${count[t] ? html`<b class="count" aria-label="${count[t]} new">${count[t] > 9 ? '9+' : count[t]}</b>` : ''}</a>`)}`);
}

document.addEventListener('click', async (event) => {
  const b = event.target.closest('button');
  if (event.target === sheet || b?.hasAttribute('data-close')) sheet.close();
  else if (b?.dataset.receipt) receipt(data.payments.find((p) => p.id === b.dataset.receipt));
  else if (b?.hasAttribute('data-print')) window.print();
  else if (b?.hasAttribute('data-retry')) start();
  else if (b?.hasAttribute('data-refresh')) refreshNow(b);
  else if (b?.hasAttribute('data-signout')) {
    try { await api('signout'); } catch (e) { b.textContent = e.message; return; }
    data = null;
    history.replaceState(null, '', location.pathname);
    signIn();
  }
});

async function start() {
  try {
    const got = await api('data');
    // A link for someone else on a shared phone: ask for their PIN instead.
    if (ref && got.ref !== ref) return signIn();
    data = got;
    ref = got.ref;
    remember(ref);
    sum = summarise(data, ymd());
    document.title = `${data.company.name} · Tenant portal`;
    show(false);
  } catch (e) {
    data = null;
    if (e.code === 'not_signed_in') return signIn();
    message('Can’t open the portal', e.message, true);
  }
}

function readLink() {
  const link = /^#([0-9a-f-]{36})(?:\.([A-Z0-9-]{8,9}))?$/i.exec(location.hash);
  if (!link) return false;
  [, ref, code = ''] = link;
  remember(ref);
  history.replaceState(null, '', location.pathname);
  return true;
}
window.addEventListener('hashchange', () => { if (readLink()) start(); else show(); });
if (!readLink()) ref = remembered();
start();
