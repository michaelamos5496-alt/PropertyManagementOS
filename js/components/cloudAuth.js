/**
 * Sign-in, password and first-run screens for real accounts (Supabase mode).
 *
 * Same look as the demonstration sign-in (css/auth.css). Screens:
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

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
let root = null;

const ENV_LABEL = { development: 'Development', pilot: 'Early-access pilot', production: '', local: 'Local' };

function shell(card) {
  if (!root) {
    root = document.createElement('div');
    root.className = 'signin';
    root.setAttribute('role', 'main');
    document.body.append(root);
    document.documentElement.setAttribute('data-signed-out', '');
  }
  mount(root, html`
    <section class="signin__art" aria-hidden="true">
      <div class="signin__brand"><span class="signin__mark">${icon('logo', 26, { strokeWidth: 1.8 })}</span><span>FIE</span></div>
      <div class="signin__pitch">
        <h1 class="signin__headline">Every property, tenant and payment, in one calm place.</h1>
        <p>Portfolios, leases, rent, deposits, arrears and maintenance for property companies and landlords.</p>
      </div>
    </section>
    <section class="signin__panel">
      ${card}
      <p class="signin__foot">© ${new Date().getFullYear()} FIE${ENV_LABEL[environment.name] ? ` · ${ENV_LABEL[environment.name]}` : ''}</p>
    </section>`);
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

const brandSmall = () => html`<div class="signin__brand signin__brand--small"><span class="signin__mark">${icon('logo', 22, { strokeWidth: 1.8 })}</span><span>FIE</span></div>`;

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
export function signIn({ notice = '', email = '' } = {}) {
  return new Promise((resolve) => {
    const r = shell(html`
      <form class="signin__card" novalidate>
        ${brandSmall()}
        <h2 class="signin__title">Sign in</h2>
        <p class="signin__lede">Welcome to FIE. Sign in with the email your invitation was sent to.</p>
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
      </form>`);
    const form = r.querySelector('form');
    form.querySelector('[data-forgot]').addEventListener('click', async () => {
      await forgot(form.elements.email.value.trim());
      resolve(await signIn({ email: form.elements.email.value.trim() }));
    });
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

/** Ask for a reset email. Resolves when the person goes back to sign-in. */
export function forgot(email = '') {
  return new Promise((resolve) => {
    const r = shell(html`
      <form class="signin__card" novalidate>
        ${brandSmall()}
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
      ui.note(`If there is an FIE account for ${value}, a reset link is on its way. It can take a few minutes; check your spam folder too. The link works once and expires after an hour.`);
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
        <p class="signin__lede">${invite ? `You’ve been invited to the FIE pilot${email ? ` as ${email}` : ''}. Choose a password to finish setting up your account.` : `For ${email || 'your account'}.`}</p>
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
export function onboarding({ email, canCreate, create, onSignOut }) {
  return new Promise((resolve) => {
    if (!canCreate) {
      blocked({
        title: 'Your account is ready',
        text: `${email} isn’t on the FIE pilot list yet, so a company workspace can’t be created. Ask the FIE pilot team to add your email, then sign in again.`,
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
export function blocked({ title, text, onSignOut }) {
  const r = shell(html`
    <div class="signin__card">
      ${brandSmall()}
      <h2 class="signin__title">${title}</h2>
      <p class="signin__lede">${text}</p>
      <button class="btn btn--primary signin__submit" type="button" data-signout>Sign out</button>
      <button class="btn btn--ghost signin__submit" type="button" data-retry>Try again</button>
    </div>`);
  r.querySelector('[data-signout]').addEventListener('click', () => onSignOut?.());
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
