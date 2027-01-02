/**
 * The tenant portal (/portal): what a tenant owes, their receipts, their
 * lease and how to reach the office. View only.
 *
 * It talks to /api/portal and nothing else; the session is a cookie this
 * script can't read. The link is /portal#<ref>.<code>: the fragment is never
 * sent to a server, and is taken out of the address bar at once.
 */
import { html, mount } from '../utils/dom.js';
import { icon } from '../components/icons.js';
import { waNumber, waLink } from '../utils/whatsapp.js';
import { fromMinor } from '../utils/money.js';
import { ymd, toDay, daysBetweenDays } from '../utils/dates.js';
import { PAYMENT_METHODS, RENT_FREQUENCIES } from '../data/catalog.js';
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
    too_many_attempts: 'Too many tries from this connection. Wait a few minutes and try again.',
  }[out.error] || out.message || 'Something went wrong. Please try again in a moment.';
  throw Object.assign(new Error(text), { code: out.error || 'server_error' });
}

/* ---- Signing in ------------------------------------------------------- */

const brand = (name, logo) => html`<div class="co">${logo ? html`<img src="${logo}" alt="">` : html`<b aria-hidden="true">${name.trim().slice(0, 1).toUpperCase()}</b>`}<span>${name}</span></div>`;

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

const VIEWS = {
  home: () => html`
    <div class="view">
      <section class="hero">${brand(data.company.name, data.company.logo)}
        <h1>${sum.owedMinor ? `Hello ${firstName()}, you owe` : `Hello ${firstName()}, you are up to date`}</h1>
        <p class="big"><small>${symbol()}</small>${amount(sum.owedMinor)}</p>
        <p>${sum.overdueMinor ? `${money(sum.overdueMinor)} of this is overdue.` : sum.owedMinor ? 'Due today.' : sum.next ? `Nothing to pay until ${date(sum.next.dueDate)}.` : 'Nothing to pay.'}</p>
        ${sum.owedMinor ? html`<a class="btn" href="#contact">Contact the office to pay</a>` : ''}
      </section>
      ${sum.due.length ? html`<section><h2>To pay now</h2><div class="card list">${sum.due.map(chargeRow)}</div></section>` : ''}
      ${sum.creditMinor ? html`<section class="card row"><div><h2>Credit</h2><p class="sub">Paid in advance, not yet used</p></div><strong class="num">${money(sum.creditMinor)}</strong></section>` : ''}
      ${sum.next ? html`<section class="card row"><div><h2>Next payment</h2><p class="sub">${sum.next.description}, due ${date(sum.next.dueDate)}</p></div><strong class="num">${money(sum.next.leftMinor, sum.next.currency)}</strong></section>` : ''}
      <section><div class="row"><h2>Latest payments</h2>${data.payments.length > 3 ? html`<a class="link" href="#payments">See all</a>` : ''}</div>
        <div class="card list">${data.payments.length ? data.payments.slice(0, 3).map(payment) : html`<p class="sub">No payments recorded yet.</p>`}</div></section>
    </div>`,
  payments: () => html`
    <div class="view"><h1>Payments</h1>
      <section class="card"><p class="sub">Total paid</p><p class="big">${money(sum.paidMinor)}</p><p class="sub">${sum.owedMinor ? `${money(sum.owedMinor)} still to pay` : 'Everything due so far is paid'}</p></section>
      <section><h2>Receipts</h2><div class="card list">${data.payments.length ? data.payments.map(payment) : html`<p class="sub">Your receipts show here once the office records a payment.</p>`}</div></section>
      <section><h2>Rent and charges</h2><div class="card list">${sum.charges.length ? [...sum.charges].reverse().map(chargeRow) : html`<p class="sub">No charges yet.</p>`}</div></section>
    </div>`,
  lease: () => {
    const today = ymd();
    const list = data.leases;
    return html`
      <div class="view"><h1>Your lease</h1>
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
    const c = data.company;
    const l = home();
    const text = `Hello, this is ${data.tenant.name}${l ? ` from ${place(l)}` : ''}. `;
    return html`
      <div class="view"><h1>Contact the office</h1>
        <p>If a payment is missing or a figure looks wrong, send the office your receipt or transfer reference.</p>
        ${waNumber(c.phone) ? html`<section class="card"><h2>Message on WhatsApp</h2><p class="sub">Your name and home are already filled in.</p><a class="btn wa" href="${waLink(c.phone, text)}" target="_blank" rel="noopener">${icon('message', 18)} Write a message</a></section>` : ''}
        ${c.phone || c.email || c.address ? html`<section class="card">${dl([['Phone', c.phone ? html`<a href="tel:${c.phone}">${c.phone}</a>` : ''], ['Email', c.email ? html`<a href="mailto:${c.email}">${c.email}</a>` : ''], ['Address', c.address]])}</section>` : html`<p class="card sub">${c.name} hasn’t added its contact details yet.</p>`}
        <button class="link" type="button" data-signout>Sign out</button>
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
  const id = Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  if (sheet.open) sheet.close();
  mount(main, VIEWS[id]());
  main.scrollTop = 0;
  tabs.hidden = false;
  mount(tabs, html`${[['home', 'home', 'Home'], ['payments', 'receipt', 'Payments'], ['lease', 'lease', 'Lease'], ['contact', 'message', 'Contact']].map(([t, i, label]) => html`<a href="#${t}" ${t === id ? html`aria-current="page"` : ''}>${icon(i, 22)}${label}</a>`)}`);
  if (focus) main.focus({ preventScroll: true });
}

document.addEventListener('click', async (event) => {
  const b = event.target.closest('button');
  if (event.target === sheet || b?.hasAttribute('data-close')) sheet.close();
  else if (b?.dataset.receipt) receipt(data.payments.find((p) => p.id === b.dataset.receipt));
  else if (b?.hasAttribute('data-print')) window.print();
  else if (b?.hasAttribute('data-retry')) start();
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
