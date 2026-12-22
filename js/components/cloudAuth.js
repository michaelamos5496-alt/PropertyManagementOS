/**
 * Sign-in, password and first-run screens for real accounts (Supabase mode).
 *
 * Same look as the demonstration sign-in (css/auth.css). Screens:
 *   start         team sign-in (company → your name → PIN) or email sign-in
 *   teamSignIn    company name, then your name from the team, then your PIN
 *                 (or, the first time, your setup code and a new PIN)
 *   join          a setup link or its QR code: "Hi Yaw, choose your PIN"
 * On a personal device the person who signed in is remembered (next time:
 * straight to their PIN); on a shared device nobody is, and the app signs
 * out after 15 minutes left alone (see app.js).
 *   register      ask for a company workspace (approved by the FIE team)
 *   signIn        email + password, keep me signed in, forgot password
 *   forgot        request a password-reset email
 *   setPassword   choose a password (from a reset or invitation link)
 *   onboarding    welcome, create the company workspace, or explore a demo
 *   blocked       the account has no usable company (disabled / not on pilot)
 *   configError   this deployment is misconfigured (never shows a secret)
 *
 * Each screen resolves a promise when the person completes it.
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';
import * as sb from '../services/supabase.js';
import { environment } from '../services/environment.js';
import { publicAccess } from '../services/cloudWorkspace.js';
import { brandLogo, brandWord } from './brand.js';
import { sweepIn, sweepSwap } from './rowSweep.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
let root = null;

const ENV_LABEL = { development: 'Development', pilot: '', production: '', local: 'Local' };

function shell(card) {
  // Moving between screens: the old card's rows leave in a wave as the new one's arrive.
  const oldCard = root?.querySelector('.signin__panel > .signin__card:not([data-sweep-ghost])') || null;
  const oldRect = oldCard?.getBoundingClientRect();
  const first = !root;
  if (!root) {
    root = document.createElement('div');
    root.className = 'signin';
    root.setAttribute('role', 'main');
    document.body.append(root);
    document.documentElement.setAttribute('data-signed-out', '');
  }
  mount(root, html`
    <section class="signin__art" aria-hidden="true">
      <div class="signin__brand">${brandLogo({ className: 'fie-logo--on-dark' })}</div>
      <div class="signin__pitch">
        <h1 class="signin__headline">Every property, tenant and payment, in one calm place.</h1>
        <p>Portfolios, leases, rent, deposits, arrears and maintenance for property companies and landlords.</p>
      </div>
    </section>
    <section class="signin__panel">
      ${card}
      <p class="signin__foot">© ${new Date().getFullYear()} FIE${ENV_LABEL[environment.name] ? ` · ${ENV_LABEL[environment.name]}` : ''} · <a class="signin__link" href="/">About FIE</a> · A product of <a class="signin__link" href="https://theimagedept.vercel.app" target="_blank" rel="noopener">TheImageDept</a></p>
    </section>`);
  const newCard = root.querySelector('.signin__panel > .signin__card');
  if (first) sweepIn(newCard, { delay: 160 });
  else sweepSwap(oldCard, oldRect, newCard, root);
  return root;
}

function close() {
  if (!root) return;
  const el = root;
  root = null;
  el.classList.add('is-leaving');
  document.documentElement.removeAttribute('data-signed-out');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(() => el.remove(), reduce ? 0 : 380);
}

const brandSmall = () => html`<div class="signin__brand signin__brand--small">${brandLogo()}</div>`;

/*
 * The company this device signs in to: remembered once someone has signed in
 * here (logo and name only), so the sign-in screens carry its branding. Not
 * shown when requesting access or on the demo.
 */
const BRAND_KEY = 'fie.company-brand';
const savedBrand = () => { try { return JSON.parse(localStorage.getItem(BRAND_KEY) || 'null'); } catch { return null; } };
/** Called by the app once a company's workspace is open (and when its details change). */
export function rememberBrand(company) {
  try {
    if (!company?.companyId || !company.name) return;
    const value = JSON.stringify({ companyId: company.companyId, name: company.name, logo: company.logo || '' });
    if (localStorage.getItem(BRAND_KEY) !== value) localStorage.setItem(BRAND_KEY, value);
  } catch { /* full or private: no branding next time */ }
}
const initialsOf = (name) => String(name || '?').replace(/\(.*?\)/g, '').split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w) && !/^(ltd|limited|plc|inc|llc|co|the|and|&)$/i.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
/** The company's logo and name at the top of a sign-in card, or FIE's (companyId: only for that company). */
function brandHead(companyId = null) {
  const b = savedBrand();
  if (!b || (companyId && b.companyId !== companyId)) return brandSmall();
  return html`
    <div class="signin__company">
      <span class="signin__company-mark ${b.logo ? 'has-logo' : ''}">${b.logo ? html`<img src="${b.logo}" alt="">` : initialsOf(b.name)}</span>
      <span class="signin__company-name"><b>${b.name}</b><span>on ${brandWord({ label: 'FIE' })}</span></span>
    </div>`;
}

/** Wire a form: error display, busy state, and submit → handler. */
function wire(form, onSubmit) {
  const error = form.querySelector('.signin__error');
  const note = form.querySelector('.signin__note');
  const submit = form.querySelector('[type="submit"]');
  const label = submit?.textContent;
  const api = {
    error(msg, field) {
      error.textContent = msg || '';
      error.hidden = !msg;
      form.querySelectorAll('.input').forEach((i) => i.removeAttribute('aria-invalid'));
      if (field && form.elements[field]) { form.elements[field].setAttribute('aria-invalid', 'true'); form.elements[field].focus(); }
    },
    note(msg) { if (note) { note.textContent = msg || ''; note.hidden = !msg; } },
    busy(on, text) { if (!submit) return; submit.disabled = on; submit.textContent = on ? text : label; },
  };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    api.error('');
    try { await onSubmit(api); } catch (e) { api.busy(false); api.error(e.message || 'Something went wrong. Try again.', e.field); }
  });
  form.querySelectorAll('[data-reveal]').forEach((btn) => btn.addEventListener('click', () => {
    const input = btn.parentElement.querySelector('input');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }));
  return api;
}

const passwordField = (name, labelText, autocomplete) => html`
  <label class="signin__field">
    <span>${labelText}</span>
    <span class="signin__password">
      <input class="input" name="${name}" type="password" autocomplete="${autocomplete}" required>
      <button class="icon-btn icon-btn--sm icon-btn--bare" type="button" data-reveal aria-label="Show password" aria-pressed="false">${icon('eye', 16)}</button>
    </span>
  </label>`;

/* ---------------------------------------------------------------------- */

/** Sign in. Resolves with the user { id, email }. `notice` shows above the form (e.g. "link expired"). */
export function signIn({ notice = '', email = '', console: forConsole = false } = {}) {
  return new Promise((resolve) => {
    const r = shell(html`
      <form class="signin__card" novalidate>
        ${forConsole ? brandSmall() : brandHead()}
        <h2 class="signin__title">${forConsole ? 'FIE Console' : 'Sign in'}</h2>
        <p class="signin__lede">${forConsole ? 'Developer sign-in. Company accounts can’t open the console.' : 'Welcome to FIE. Sign in with the email your invitation was sent to.'}</p>
        <p class="signin__note" role="status" ${notice ? '' : 'hidden'}>${notice}</p>
        <label class="signin__field">
          <span>Email</span>
          <input class="input" name="email" type="email" autocomplete="username" inputmode="email" value="${email}" required>
        </label>
        ${passwordField('password', 'Password', 'current-password')}
        <div class="signin__row">
          <label class="signin__check"><input type="checkbox" name="remember" checked> Keep me signed in</label>
          <button class="signin__link" type="button" data-forgot>Forgot password?</button>
        </div>
        <p class="signin__error" role="alert" hidden></p>
        <button class="btn btn--primary signin__submit" type="submit">Sign in</button>
        <p class="signin__help meta">On a shared computer, untick “Keep me signed in” and sign out when you finish.</p>
        ${forConsole ? '' : html`
        <div class="signin__divider"><span>or</span></div>
        <button class="btn btn--secondary signin__submit" type="button" data-team>Sign in with your company and PIN</button>
        <p class="signin__alt meta">New to FIE? <button class="signin__link" type="button" data-register>Request access for your company</button></p>`}
      </form>`);
    const form = r.querySelector('form');
    form.querySelector('[data-forgot]').addEventListener('click', async () => {
      await forgot(form.elements.email.value.trim());
      resolve(await signIn({ email: form.elements.email.value.trim(), console: forConsole }));
    });
    form.querySelector('[data-team]')?.addEventListener('click', async () => { rememberMode('team'); resolve(await teamSignIn()); });
    form.querySelector('[data-register]')?.addEventListener('click', async () => { await register(); resolve(await signIn({ email })); });
    wire(form, async (ui) => {
      const value = form.elements.email.value.trim().toLowerCase();
      if (!EMAIL.test(value)) return ui.error('Enter the email address you were invited with.', 'email');
      if (!form.elements.password.value) return ui.error('Enter your password.', 'password');
      ui.busy(true, 'Signing in…');
      const user = await sb.signIn(value, form.elements.password.value, { remember: form.elements.remember.checked });
      resolve(user);
    });
    requestAnimationFrame(() => (email ? form.elements.password : form.elements.email).focus());
  });
}

/* ---------------------------------------------------------------------- */
/* Team sign-in: company → your name → PIN                                 */
/* ---------------------------------------------------------------------- */

const MODE_KEY = 'fie.signin-mode';
const COMPANY_KEY = 'fie.team-company';
const PERSON_KEY = 'fie.team-person';
const SHARED_KEY = 'fie.shared-device';
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const rememberMode = (mode) => store.set(MODE_KEY, mode);
const savedMode = () => store.get(MODE_KEY) || 'team';
const savedCompany = () => store.get(COMPANY_KEY) || '';
const rememberCompanyName = (name) => store.set(COMPANY_KEY, name);

/** Is this a device several people use (office tablet, shared phone)? */
export const isSharedDevice = () => store.get(SHARED_KEY) === '1';
const setShared = (on) => store.set(SHARED_KEY, on ? '1' : null);

/**
 * On a personal device FIE remembers who signs in here, so next time it opens
 * straight on their PIN. Never on a shared device. Only what the sign-in list
 * shows anyway: company, first name and initial, and the random reference.
 */
const savedPerson = () => { try { return JSON.parse(store.get(PERSON_KEY) || 'null'); } catch { return null; } };
function rememberPerson(found, person, shared) {
  setShared(shared);
  if (shared) { store.set(PERSON_KEY, null); return; }
  store.set(PERSON_KEY, JSON.stringify({ companyId: found.companyId, company: found.name, ref: person.ref, label: person.label }));
  rememberCompanyName(found.name);
  rememberMode('team');
}
const forgetPerson = () => store.set(PERSON_KEY, null);

/** The CEO renamed the company: what this device remembers for sign-in follows. */
export function companyRenamed(companyId, name) {
  const me = savedPerson();
  if (me?.companyId === companyId) store.set(PERSON_KEY, JSON.stringify({ ...me, company: name }));
  if (savedCompany()) rememberCompanyName(name);
}

/** The device choice, on every PIN screen. Unticked means "keep me signed in". */
const sharedChoice = () => html`
  <label class="signin__check signin__check--block">
    <input type="checkbox" name="shared" ${isSharedDevice() ? 'checked' : ''}>
    <span>This is a shared device<span class="signin__check-hint">Other people use it too: sign me out when FIE is closed or left alone for 15 minutes, and don’t remember me.</span></span>
  </label>`;

/**
 * The first screen: team sign-in (the usual way for staff) or email sign-in
 * (CEOs and people invited by email), whichever this device used last. On a
 * personal device where a team member signed in before, straight to their PIN.
 * Resolves with the signed-in user { id, email }.
 */
export function start({ notice = '' } = {}) {
  if (notice || savedMode() === 'email') return signIn({ notice });
  const me = !isSharedDevice() && savedPerson();
  if (me?.companyId && me?.ref) {
    return enterPin({ companyId: me.companyId, name: me.company, members: null }, { ref: me.ref, label: me.label });
  }
  return teamSignIn();
}

const initials = (label) => String(label).split(/[\s·.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function lockedText(until) {
  if (!until) return 'This account is locked after too many wrong PINs. Ask your manager to unlock it (Team & access → your name → Unlock).';
  const minutes = Math.max(1, Math.ceil((new Date(until) - Date.now()) / 60000));
  return `Too many wrong PINs. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or ask your manager to unlock your account.`;
}

/** Step 1: the company's name. */
export function teamSignIn({ notice = '' } = {}) {
  return new Promise((resolve) => {
    const r = shell(html`
      <form class="signin__card" novalidate>
        ${brandHead()}
        <h2 class="signin__title">Sign in</h2>
        <p class="signin__lede">Enter your company’s name. You’ll pick your name next, then your PIN.</p>
        <p class="signin__note" role="status" ${notice ? '' : 'hidden'}>${notice}</p>
        <label class="signin__field">
          <span>Company name</span>
          <input class="input" name="company" autocomplete="organization" maxlength="120" value="${savedCompany()}" placeholder="e.g. Kwahu Lettings Ltd" required>
        </label>
        <p class="signin__error" role="alert" hidden></p>
        <button class="btn btn--primary signin__submit" type="submit">Continue</button>
        <div class="signin__divider"><span>or</span></div>
        <button class="btn btn--secondary signin__submit" type="button" data-email>Sign in with email</button>
        <p class="signin__alt meta">New to FIE? <button class="signin__link" type="button" data-register>Request access for your company</button></p>
      </form>`);
    const form = r.querySelector('form');
    form.querySelector('[data-email]').addEventListener('click', async () => { rememberMode('email'); resolve(await signIn()); });
    form.querySelector('[data-register]').addEventListener('click', async () => { await register(); resolve(await teamSignIn()); });
    wire(form, async (ui) => {
      const company = form.elements.company.value.trim();
      if (company.length < 2) return ui.error('Enter your company’s name.', 'company');
      ui.busy(true, 'Finding your company…');
      const found = await publicAccess.lookup(company).catch((e) => { throw Object.assign(e, { field: e.code === 'company_not_found' ? 'company' : null }); });
      rememberCompanyName(company);
      rememberMode('team');
      resolve(await pickPerson(found));
    });
    requestAnimationFrame(() => form.elements.company.focus());
  });
}

/** Step 2: your name, from the company's team. */
function pickPerson(found) {
  return new Promise((resolve) => {
    const people = found.members || [];
    const r = shell(html`
      <div class="signin__card signin__card--wide">
        ${brandHead(found.companyId)}
        <h2 class="signin__title">Who’s signing in?</h2>
        <p class="signin__lede">${found.name}</p>
        ${people.length > 6 ? html`
          <label class="signin__field">
            <span class="sr-only">Find your name</span>
            <input class="input" type="search" placeholder="Find your name" autocomplete="off" data-find>
          </label>` : ''}
        ${people.length ? html`
          <ul class="signin__people" role="list">
            ${people.map((p, i) => html`
              <li><button class="signin__person" type="button" data-person="${i}">
                <span class="signin__avatar" aria-hidden="true">${initials(p.label)}</span>
                <span class="signin__person-name">${p.label}</span>
                ${p.needsSetup ? html`<span class="signin__person-tag">First sign-in</span>` : ''}
                ${icon('chevronRight', 16)}
              </button></li>`)}
          </ul>
          <p class="signin__empty meta" hidden data-none>No one by that name. Check the spelling, or ask your manager to add you.</p>`
        : html`<p class="signin__note">No one at ${found.name} signs in with a PIN yet. Ask your manager to add you in Team &amp; access, or sign in with email.</p>`}
        <button class="btn btn--ghost signin__submit" type="button" data-back>Not your company? Go back</button>
      </div>`);
    const find = r.querySelector('[data-find]');
    find?.addEventListener('input', () => {
      const q = find.value.trim().toLowerCase();
      let shown = 0;
      r.querySelectorAll('[data-person]').forEach((btn) => {
        const match = !q || people[Number(btn.dataset.person)].label.toLowerCase().includes(q);
        btn.parentElement.hidden = !match;
        shown += match ? 1 : 0;
      });
      r.querySelector('[data-none]').hidden = shown > 0;
    });
    r.querySelector('[data-back]').addEventListener('click', async () => resolve(await teamSignIn()));
    r.querySelectorAll('[data-person]').forEach((btn) => btn.addEventListener('click', async () => {
      const person = people[Number(btn.dataset.person)];
      resolve(await (person.needsSetup ? setUpPin(found, person) : enterPin(found, person)));
    }));
    requestAnimationFrame(() => (find || r.querySelector('[data-person]'))?.focus());
  });
}

const pinInput = (name, labelText, autocomplete) => html`
  <label class="signin__field">
    <span>${labelText}</span>
    <input class="input signin__pin" name="${name}" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="${autocomplete}" required>
  </label>`;

const digitsOnly = (input) => input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); });

/** Step 3: your PIN. found.members is null when the device remembered this person. */
function enterPin(found, person) {
  const remembered = !found.members;
  const first = person.label.split(' ')[0];
  return new Promise((resolve) => {
    const r = shell(html`
      <form class="signin__card" novalidate>
        ${brandHead(found.companyId)}
        <h2 class="signin__title">Hello, ${first}</h2>
        <p class="signin__lede">${found.name}</p>
        ${pinInput('pin', 'Your 6-digit PIN', 'current-password')}
        ${sharedChoice()}
        <p class="signin__error" role="alert" hidden></p>
        <button class="btn btn--primary signin__submit" type="submit">Sign in</button>
        <div class="signin__row">
          <button class="signin__link" type="button" data-back>Not ${first}?</button>
          <button class="signin__link" type="button" data-forgot>Forgot your PIN?</button>
        </div>
        <p class="signin__note" hidden data-forgot-note>Ask your manager for a new setup link (Team &amp; access → your name → New setup link) and open it, or scan its QR code. If they gave you a code instead, choose “I have a setup code”.</p>
        <button class="btn btn--ghost signin__submit" type="button" data-code hidden>I have a setup code</button>
      </form>`);
    const form = r.querySelector('form');
    const pin = form.elements.pin;
    form.querySelector('[data-back]').addEventListener('click', async () => {
      if (remembered) { forgetPerson(); resolve(await teamSignIn()); } else resolve(await pickPerson(found));
    });
    form.querySelector('[data-forgot]').addEventListener('click', () => {
      form.querySelector('[data-forgot-note]').hidden = false;
      form.querySelector('[data-code]').hidden = false;
    });
    form.querySelector('[data-code]').addEventListener('click', async () => resolve(await setUpPin(found, person)));
    wire(form, async (u) => {
      if (!/^\d{6}$/.test(pin.value)) return u.error('Enter your 6-digit PIN.', 'pin');
      const shared = form.elements.shared.checked;
      u.busy(true, 'Signing in…');
      try {
        const user = await publicAccess.signIn(found.companyId, person.ref, pin.value, { remember: !shared });
        rememberPerson(found, person, shared);
        resolve(user);
      } catch (e) {
        pin.value = '';
        if (e.code === 'needs_setup') { resolve(await setUpPin(found, person)); return; }
        u.busy(false);
        if (e.code === 'locked') return u.error(lockedText(e.until), 'pin');
        if (e.code === 'signin_failed' && e.attemptsLeft != null) {
          return u.error(`That PIN isn’t right. ${e.attemptsLeft} ${e.attemptsLeft === 1 ? 'try' : 'tries'} left before the account locks for 15 minutes.`, 'pin');
        }
        if (e.code === 'signin_failed' && remembered) forgetPerson(); // e.g. removed from the company
        throw e;
      }
    });
    // Six digits typed: sign in straight away.
    pin.addEventListener('input', () => {
      pin.value = pin.value.replace(/\D/g, '').slice(0, 6);
      if (pin.value.length === 6) form.requestSubmit();
    });
    requestAnimationFrame(() => pin.focus());
  });
}

/** Choose a PIN (twice) and save it with a setup code; shared by the two setup screens. */
async function savePin(form, ui, found, person, code) {
  if (!/^\d{6}$/.test(form.elements.pin.value)) return ui.error('Your PIN must be exactly 6 digits.', 'pin');
  if (form.elements.pin.value !== form.elements.confirm.value) return ui.error('The two PINs don’t match.', 'confirm');
  const shared = form.elements.shared.checked;
  ui.busy(true, 'Saving your PIN…');
  const user = await publicAccess.setUp(found.companyId, person.ref, code, form.elements.pin.value, { remember: !shared });
  rememberPerson(found, person, shared);
  return user;
}

/** First sign-in, or after a forgotten PIN, with a typed setup code. */
function setUpPin(found, person) {
  return new Promise((resolve) => {
    const r = shell(html`
      <form class="signin__card" novalidate>
        ${brandHead(found.companyId)}
        <h2 class="signin__title">Set up your PIN</h2>
        <p class="signin__lede">${person.label} · ${found.name}. Enter the setup code you were given, then choose a 6-digit PIN only you know.</p>
        <label class="signin__field">
          <span>Setup code</span>
          <input class="input signin__code" name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="9" placeholder="ABCD-2345" required>
        </label>
        ${pinInput('pin', 'New PIN (6 digits)', 'new-password')}
        ${pinInput('confirm', 'Repeat the PIN', 'new-password')}
        <p class="meta">Avoid easy PINs like 123456, 111111 or your birth year twice. The setup code works once and expires 3 days after it was made.</p>
        ${sharedChoice()}
        <p class="signin__error" role="alert" hidden></p>
        <button class="btn btn--primary signin__submit" type="submit">Save PIN and sign in</button>
        <button class="btn btn--ghost signin__submit" type="button" data-back>Back</button>
      </form>`);
    const form = r.querySelector('form');
    form.querySelector('[data-back]').addEventListener('click', async () => resolve(await (found.members ? pickPerson(found) : teamSignIn())));
    digitsOnly(form.elements.pin); digitsOnly(form.elements.confirm);
    form.elements.code.addEventListener('input', (e) => {
      const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      e.target.value = v.length > 4 ? `${v.slice(0, 4)}-${v.slice(4)}` : v;
    });
    wire(form, async (ui) => {
      if (form.elements.code.value.replace(/-/g, '').length !== 8) return ui.error('Enter the 8-character setup code, e.g. ABCD-2345.', 'code');
      const user = await savePin(form, ui, found, person, form.elements.code.value);
      if (user) resolve(user);
    });
    requestAnimationFrame(() => form.elements.code.focus());
  });
}

/* ---------------------------------------------------------------------- */
/* Setup link (or its QR code): straight to "choose your PIN"              */
/* ---------------------------------------------------------------------- */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read a setup link (#join=<company>.<person>.<code>) from the address bar and
 * remove it straight away, so it isn't left in the history or on screen.
 * Returns { companyId, ref, code } or null.
 */
export function consumeJoinLink() {
  const m = /^#join=([^.]+)\.([^.]+)\.([A-Za-z0-9-]{8,9})$/.exec(location.hash || '');
  if (!m) return null;
  history.replaceState(null, '', `${location.pathname}${location.search}#/`);
  if (!UUID_RE.test(m[1]) || !UUID_RE.test(m[2])) return null;
  return { companyId: m[1], ref: m[2], code: m[3] };
}

/** "Hi Yaw, choose your PIN": the whole first sign-in, from a setup link. */
export function join({ companyId, ref, code }) {
  return new Promise((resolve) => {
    shell(html`<div class="signin__card">${brandSmall()}<p class="signin__lede">Opening your setup link…</p></div>`);
    publicAccess.joinInfo(companyId, ref).then((info) => {
      const found = { companyId, name: info.name, members: null };
      const person = { ref, label: info.label };
      const first = info.label.split(' ')[0];
      const r = shell(html`
        <form class="signin__card" novalidate>
          ${brandSmall()}
          <h2 class="signin__title">Hi ${first}, choose your PIN</h2>
          <p class="signin__lede">Welcome to ${info.name} on FIE. Choose a 6-digit PIN only you know; you’ll use it to sign in.</p>
          ${pinInput('pin', 'New PIN (6 digits)', 'new-password')}
          ${pinInput('confirm', 'Repeat the PIN', 'new-password')}
          <p class="meta">Avoid easy PINs like 123456, 111111 or your birth year twice.</p>
          ${sharedChoice()}
          <p class="signin__error" role="alert" hidden></p>
          <button class="btn btn--primary signin__submit" type="submit">Save PIN and sign in</button>
          <p class="signin__alt meta">Not ${info.label}? <button class="signin__link" type="button" data-other>Go to sign in</button></p>
        </form>`);
      const form = r.querySelector('form');
      digitsOnly(form.elements.pin); digitsOnly(form.elements.confirm);
      form.querySelector('[data-other]').addEventListener('click', async () => resolve(await teamSignIn()));
      wire(form, async (ui) => {
        try {
          const user = await savePin(form, ui, found, person, code);
          if (user) resolve(user);
        } catch (e) {
          if (['invalid_code', 'code_expired', 'code_blocked'].includes(e.code)) {
            throw Object.assign(new Error('This setup link has already been used or has expired. Ask your manager for a new one (Team & access → your name → New setup link).'), { field: null });
          }
          throw e;
        }
      });
      requestAnimationFrame(() => form.elements.pin.focus());
    }).catch(async (e) => {
      const notice = e.code === 'link_not_found'
        ? 'That setup link is no longer valid: it was replaced by a newer one, or you were removed from the team. Ask your manager for a new link.'
        : e.message;
      resolve(await teamSignIn({ notice }));
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Registration request                                                    */
/* ---------------------------------------------------------------------- */

/**
 * Ask for a company workspace. Resolves when the person goes back to sign-in.
 * demo: they came from the website's "Request a demo" (same request, worded for it).
 */
export function register({ demo = false } = {}) {
  return new Promise((resolve) => {
    const r = shell(html`
      <form class="signin__card signin__card--wide" novalidate>
        ${brandSmall()}
        <h2 class="signin__title">${demo ? 'Request a demo' : 'Request access'}</h2>
        <p class="signin__lede">${demo
          ? 'Try FIE free for 15 days with your own company. The FIE team will get in touch to show you FIE and help you set it up. When your request is approved, you’ll get a link to set your password and open your workspace. After 15 days the trial locks until you buy FIE; nothing you entered is lost.'
          : 'Buy FIE for your company. The FIE team reviews every request and gets in touch about payment; once it’s approved, you’ll get a link to set your password and open your company’s workspace. Already on a trial? Use the same email and your trial company carries on with everything in it.'}</p>
        <label class="signin__field">
          <span>Company name</span>
          <input class="input" name="companyName" autocomplete="organization" maxlength="120" placeholder="e.g. Kwahu Lettings Ltd" required>
        </label>
        <div class="signin__pair">
          <label class="signin__field">
            <span>City or town</span>
            <input class="input" name="city" maxlength="80" placeholder="e.g. Accra">
          </label>
          <label class="signin__field">
            <span>Currency</span>
            <select class="input" name="currency"><option value="GHS" selected>Ghana cedi (GHS)</option><option value="USD">US dollar (USD)</option></select>
          </label>
        </div>
        <label class="signin__field">
          <span>Your full name (CEO or owner)</span>
          <input class="input" name="ceoName" autocomplete="name" maxlength="120" required>
        </label>
        <div class="signin__pair">
          <label class="signin__field">
            <span>Email</span>
            <input class="input" name="email" type="email" autocomplete="email" inputmode="email" required>
          </label>
          <label class="signin__field">
            <span>Phone</span>
            <input class="input" name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="20" placeholder="024 412 3456">
          </label>
        </div>
        <label class="signin__field">
          <span>How many properties do you manage?</span>
          <select class="input" name="estimate">
            <option value="">Choose…</option><option>1–5</option><option>6–20</option><option>21–50</option><option>More than 50</option>
          </select>
        </label>
        <label class="signin__field">
          <span>Anything we should know? (optional)</span>
          <textarea class="input" name="message" rows="3" maxlength="1000"></textarea>
        </label>
        <label class="signin__trap" aria-hidden="true">Website <input name="website" tabindex="-1" autocomplete="off"></label>
        <p class="signin__error" role="alert" hidden></p>
        <button class="btn btn--primary signin__submit" type="submit">Send request</button>
        <button class="btn btn--ghost signin__submit" type="button" data-back>Back to sign in</button>
      </form>`);
    const form = r.querySelector('form');
    form.querySelector('[data-back]').addEventListener('click', () => resolve());
    wire(form, async (ui) => {
      const v = (name) => form.elements[name].value.trim();
      if (v('companyName').length < 2) return ui.error('Enter your company’s name.', 'companyName');
      if (v('ceoName').length < 2) return ui.error('Enter your full name.', 'ceoName');
      if (!EMAIL.test(v('email'))) return ui.error('Enter a valid email address. We’ll send the approval there.', 'email');
      if (v('phone') && !/^\+?[\d\s-]{7,20}$/.test(v('phone'))) return ui.error('Enter a valid phone number, e.g. 024 412 3456.', 'phone');
      ui.busy(true, 'Sending…');
      await publicAccess.register({
        companyName: v('companyName'), city: v('city'), currency: v('currency'), ceoName: v('ceoName'), email: v('email').toLowerCase(),
        phone: v('phone'), estimate: v('estimate'), message: v('message'), website: form.elements.website.value,
        kind: demo ? 'demo' : 'access',
      });
      await requestSent(v('email').toLowerCase());
      resolve();
    });
    requestAnimationFrame(() => form.elements.companyName.focus());
  });
}

/** The request is in; what happens next. */
function requestSent(email) {
  return new Promise((resolve) => {
    const r = shell(html`
      <div class="signin__card">
        ${brandSmall()}
        <span class="signin__done" aria-hidden="true">${icon('check', 26)}</span>
        <h2 class="signin__title">Request received</h2>
        <p class="signin__lede">Thank you. The FIE team will review your request, usually within one working day.</p>
        <ol class="onboard-steps">
          <li><strong>Approval.</strong> We check your details and set up your company’s workspace.</li>
          <li><strong>Email to ${email}.</strong> It has a link to choose your password. The link works once.</li>
          <li><strong>Your team.</strong> You add your administrators, assistants and staff. Staff sign in with your company’s name, their name and a PIN.</li>
        </ol>
        <p class="meta">Nothing arrived after a day? Check your spam folder, or contact the FIE team.</p>
        <button class="btn btn--primary signin__submit" type="button" data-back>Back to sign in</button>
      </div>`);
    r.querySelector('[data-back]').addEventListener('click', () => resolve());
    requestAnimationFrame(() => r.querySelector('[data-back]').focus());
  });
}

/** Ask for a reset email. Resolves when the person goes back to sign-in. */
export function forgot(email = '') {
  return new Promise((resolve) => {
    const r = shell(html`
      <form class="signin__card" novalidate>
        ${brandHead()}
        <h2 class="signin__title">Reset your password</h2>
        <p class="signin__lede">Enter your email. We’ll send you a link to choose a new password.</p>
        <label class="signin__field">
          <span>Email</span>
          <input class="input" name="email" type="email" autocomplete="username" inputmode="email" value="${email}" required>
        </label>
        <p class="signin__note" role="status" hidden></p>
        <p class="signin__error" role="alert" hidden></p>
        <button class="btn btn--primary signin__submit" type="submit">Send reset link</button>
        <button class="btn btn--ghost signin__submit" type="button" data-back>Back to sign in</button>
      </form>`);
    const form = r.querySelector('form');
    form.querySelector('[data-back]').addEventListener('click', () => resolve());
    wire(form, async (ui) => {
      const value = form.elements.email.value.trim().toLowerCase();
      if (!EMAIL.test(value)) return ui.error('Enter a valid email address.', 'email');
      ui.busy(true, 'Sending…');
      await sb.requestPasswordReset(value, `${location.origin}${location.pathname}`);
      ui.busy(false);
      // The same answer whether or not an account exists (no account discovery).
      ui.note(`If there is an FIE account for ${value}, a reset link is on its way. It can take a few minutes; check your spam folder too. The link works once and expires after an hour. Nothing after 10 minutes? Ask your manager for a reset link (CEOs: ask the FIE team).`);
    });
    requestAnimationFrame(() => form.elements.email.focus());
  });
}

/** Choose a password after a reset or invitation link. Resolves when saved. */
export function setPassword({ invite = false, email = '' } = {}) {
  return new Promise((resolve) => {
    const r = shell(html`
      <form class="signin__card" novalidate>
        ${brandSmall()}
        <h2 class="signin__title">${invite ? 'Welcome to FIE' : 'Choose a new password'}</h2>
        <p class="signin__lede">${invite ? `You’ve been invited to FIE${email ? ` as ${email}` : ''}. Choose a password to finish setting up your account.` : `For ${email || 'your account'}.`}</p>
        ${passwordField('password', 'New password', 'new-password')}
        ${passwordField('confirm', 'Repeat the password', 'new-password')}
        <p class="meta">At least 10 characters, with letters and at least one number.</p>
        <p class="signin__error" role="alert" hidden></p>
        <button class="btn btn--primary signin__submit" type="submit">Save password</button>
      </form>`);
    const form = r.querySelector('form');
    wire(form, async (ui) => {
      const pw = form.elements.password.value;
      const problem = sb.passwordProblem(pw);
      if (problem) return ui.error(problem, 'password');
      if (pw !== form.elements.confirm.value) return ui.error('The two passwords don’t match.', 'confirm');
      ui.busy(true, 'Saving…');
      await sb.updatePassword(pw);
      resolve();
    });
    requestAnimationFrame(() => form.elements.password.focus());
  });
}

/**
 * First run: explain FIE and create the company workspace (or a demo).
 * create({ name, city, currency, demo, displayName }) → company id.
 * Resolves with the new company's id.
 */
export function onboarding({ email, canCreate, canCreateOwn = true, create, onSignOut }) {
  return new Promise((resolve) => {
    if (!canCreateOwn) {
      // No self-service companies: request one (approved by the FIE team),
      // and explore the demo company meanwhile if allowed.
      const r = shell(html`
        <div class="signin__card signin__card--wide">
          ${brandSmall()}
          <h2 class="signin__title">Your account is ready</h2>
          <p class="signin__lede">${email} isn’t part of a company on FIE yet. If you run a property company, ask for a workspace: the FIE team approves each one. If you work for a company already on FIE, ask your manager to add you.</p>
          <button class="btn btn--primary signin__submit" type="button" data-request>Request access for your company</button>
          ${canCreate ? html`<button class="btn btn--secondary signin__submit" type="button" data-demo>Explore a demo company</button>` : ''}
          <button class="signin__link" type="button" data-signout>Sign out</button>
        </div>`);
      r.querySelector('[data-request]').addEventListener('click', async () => { await register(); resolve(await onboarding({ email, canCreate, canCreateOwn, create, onSignOut })); });
      r.querySelector('[data-signout]').addEventListener('click', () => onSignOut?.());
      r.querySelector('[data-demo]')?.addEventListener('click', async (event) => {
        event.currentTarget.disabled = true;
        resolve(await create({ name: 'Sankofa Homes (Demo)', city: 'Accra', currency: 'GHS', demo: true, displayName: '' }));
      });
      return;
    }
    if (!canCreate) {
      blocked({
        title: 'Your account is ready',
        text: `${email} doesn’t belong to a company on FIE yet. Ask your company’s CEO to add you, or request access for a new company.`,
        onSignOut,
      });
      return;
    }
    const r = shell(html`
      <form class="signin__card signin__card--wide" novalidate>
        ${brandSmall()}
        <h2 class="signin__title">Welcome to FIE</h2>
        <p class="signin__lede">FIE keeps your properties, rooms, tenants, leases, rent, deposits, expenses and maintenance together, and shows what needs attention each day.</p>
        <ol class="onboard-steps">
          <li><strong>Create your company workspace.</strong> Only people you invite can see it.</li>
          <li><strong>Add your first property</strong>, with its buildings, floors and rooms.</li>
          <li><strong>Register tenants and leases.</strong> FIE schedules the rent automatically.</li>
          <li><strong>Record payments</strong> as they come in. FIE tracks balances, receipts and arrears.</li>
        </ol>
        <label class="signin__field">
          <span>Company name</span>
          <input class="input" name="name" autocomplete="organization" maxlength="120" placeholder="e.g. Kwahu Lettings Ltd" required>
        </label>
        <div class="signin__pair">
          <label class="signin__field">
            <span>Your name</span>
            <input class="input" name="displayName" autocomplete="name" maxlength="120" required>
          </label>
          <label class="signin__field">
            <span>City or town</span>
            <input class="input" name="city" maxlength="80" placeholder="e.g. Accra">
          </label>
        </div>
        <label class="signin__field">
          <span>Currency for rent and payments</span>
          <select class="input" name="currency"><option value="GHS" selected>Ghana cedi (GHS)</option><option value="USD">US dollar (USD)</option></select>
        </label>
        <p class="signin__error" role="alert" hidden></p>
        <button class="btn btn--primary signin__submit" type="submit">Create my workspace</button>
        <div class="signin__divider"><span>or</span></div>
        <button class="btn btn--secondary signin__submit" type="button" data-demo>Explore a demo company first</button>
        <p class="meta">The demo company (“Sankofa Homes”) is fictional sample data in Ghana cedis. It is kept separate from your own records, and you can reset it at any time. Set up your own company whenever you’re ready, from the menu under your name.</p>
        <button class="signin__link" type="button" data-signout>Sign out</button>
      </form>`);
    const form = r.querySelector('form');
    const ui = wire(form, async (u) => {
      const name = form.elements.name.value.trim();
      const displayName = form.elements.displayName.value.trim();
      if (name.length < 2) return u.error('Enter your company’s name.', 'name');
      if (displayName.length < 2) return u.error('Enter your name, as your team should see it.', 'displayName');
      u.busy(true, 'Creating your workspace…');
      resolve(await create({ name, displayName, city: form.elements.city.value.trim(), currency: form.elements.currency.value }));
    });
    form.querySelector('[data-demo]').addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Preparing the demo company…';
      try {
        resolve(await create({ name: 'Sankofa Homes (Demo)', city: 'Accra', currency: 'GHS', demo: true, displayName: form.elements.displayName.value.trim() }));
      } catch (e) {
        btn.disabled = false;
        btn.textContent = 'Explore a demo company first';
        ui.error(e.message);
      }
    });
    form.querySelector('[data-signout]').addEventListener('click', () => onSignOut?.());
    requestAnimationFrame(() => form.elements.name.focus());
  });
}

/** A dead end with an explanation and a way out (never resolves). */
export function blocked({ title, text, onSignOut, action = null }) {
  const r = shell(html`
    <div class="signin__card">
      ${brandSmall()}
      <h2 class="signin__title">${title}</h2>
      <p class="signin__lede">${text}</p>
      ${action ? html`<button class="btn btn--primary signin__submit" type="button" data-blocked-action>${action.label}</button>` : ''}
      <button class="btn ${action ? 'btn--secondary' : 'btn--primary'} signin__submit" type="button" data-signout>Sign out</button>
      <button class="btn btn--ghost signin__submit" type="button" data-retry>Try again</button>
    </div>`);
  r.querySelector('[data-signout]').addEventListener('click', () => onSignOut?.());
  r.querySelector('[data-blocked-action]')?.addEventListener('click', () => action.run());
  r.querySelector('[data-retry]').addEventListener('click', () => location.reload());
  return new Promise(() => {});
}

/** This deployment can't start (missing settings, or a secret key was supplied). */
export function configError(problem) {
  shell(html`
    <div class="signin__card">
      ${brandSmall()}
      <h2 class="signin__title">FIE is not available right now</h2>
      <p class="signin__lede">${problem === 'secret'
        ? 'This deployment was configured with a key that must never be used in a browser, so FIE has stopped for safety. The FIE team has to correct the configuration.'
        : 'This deployment is missing its database settings. The FIE team has to finish setting it up.'}</p>
    </div>`);
  return new Promise(() => {});
}

/** Remove the sign-in screens once the app is ready. */
export const done = () => close();
