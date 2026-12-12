/**
 * Splash screen and demonstration sign-in.
 *
 * The splash is written into index.html so it shows the moment the page
 * opens; hideSplash() fades it out once the app (or the sign-in screen) is
 * ready.
 *
 * Sign-in is a DEMONSTRATION only: there is no authentication. Any active
 * team member's email (Settings → Team & access) is accepted with any
 * password of 4+ characters, and the "signed in" flag lives in this
 * browser's localStorage. Each member then sees only what their role and
 * property clearance allow. Real accounts
 * arrive with Supabase Auth (email + password / magic link, server-issued
 * sessions); nothing here should be mistaken for security.
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';
import { avatar } from './ui.js';
import { brandLogo } from './brand.js';
import { sweepIn } from './rowSweep.js';
import { DEMO_AUTH_KEY, isPublicDemo } from '../services/environment.js';

const AUTH_KEY = DEMO_AUTH_KEY;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
let shownAt = performance.now();

export function currentDemoAuth() {
  try { return JSON.parse(localStorage.getItem(AUTH_KEY) || sessionStorage.getItem(AUTH_KEY) || 'null'); } catch { return null; }
}

export const isSignedIn = () => Boolean(currentDemoAuth()?.email);

export function signOut() {
  try { localStorage.removeItem(AUTH_KEY); sessionStorage.removeItem(AUTH_KEY); } catch { /* ignore */ }
  // Leaving the visitor demo goes back to the FIE website.
  if (isPublicDemo) { location.href = '/'; return; }
  location.hash = '#/';
  location.reload();
}

/** The visitor demo opens straight in, as the made-up company's owner (this tab only). */
export function enterVisitorDemo(email) { remember(email, false); }

function remember(email, persist) {
  const value = JSON.stringify({ email, at: new Date().toISOString() });
  try { (persist ? localStorage : sessionStorage).setItem(AUTH_KEY, value); } catch { /* private mode: session-only */ }
}

/** The splash shows again (after the website) for its usual minimum time. */
export function restartSplash() { shownAt = performance.now() - 400; }

/** Fade the splash out, keeping it up for a short minimum so it doesn't flash. */
export function hideSplash({ min = 1150 } = {}) {
  const el = document.getElementById('splash');
  if (!el) return Promise.resolve();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = Math.max(0, min - (performance.now() - shownAt));
  return new Promise((resolve) => {
    setTimeout(() => {
      // The splash fades away while the app fades in behind it
      // (css/motion.css: .splash.is-leaving and html.is-revealing).
      const root = document.documentElement;
      if (!reduce) root.classList.add('is-revealing');
      el.classList.add('is-leaving');
      setTimeout(() => { el.remove(); resolve(); }, reduce ? 0 : 950);
      setTimeout(() => root.classList.remove('is-revealing'), reduce ? 0 : 1800);
    }, reduce ? 0 : wait);
  });
}

/** Switch to another team member's account (demo): sign out and in as them. */
export function signInAs(email) {
  try { localStorage.removeItem(AUTH_KEY); sessionStorage.removeItem(AUTH_KEY); } catch { /* ignore */ }
  remember(email.toLowerCase(), true);
  location.hash = '#/';
  location.reload();
}

/**
 * Show the sign-in screen. Resolves with the email once someone signs in.
 * user: the default account { name, email }
 * check(email): the team member with that email, or null
 * accounts: active members [{ name, email, roleLabel, photo }] for the demo picker
 */
export function showSignIn(user, { check = () => user, accounts = [] } = {}) {
  const root = document.createElement('div');
  root.className = 'signin';
  root.setAttribute('role', 'main');
  document.body.append(root);
  document.documentElement.setAttribute('data-signed-out', '');

  mount(root, html`
    <section class="signin__art" aria-hidden="true">
      <div class="signin__brand">${brandLogo({ className: 'fie-logo--on-dark' })}</div>
      <div class="signin__pitch">
        <h1 class="signin__headline">Every property, tenant and payment, in one calm place.</h1>
        <p>Portfolios, leases, rent, deposits, arrears and maintenance for property companies and landlords.</p>
      </div>
    </section>
    <section class="signin__panel">
      <form class="signin__card" novalidate>
        <div class="signin__brand signin__brand--small">${brandLogo()}</div>
        <h2 class="signin__title">Sign in</h2>
        <p class="signin__lede">Welcome back. Sign in to your workspace.</p>

        <label class="signin__field">
          <span>Email</span>
          <input class="input" name="email" type="email" autocomplete="username" inputmode="email" value="${user.email}" required>
        </label>
        <label class="signin__field">
          <span>Password</span>
          <span class="signin__password">
            <input class="input" name="password" type="password" autocomplete="current-password" value="demo-password" required minlength="4">
            <button class="icon-btn icon-btn--sm icon-btn--bare" type="button" data-reveal aria-label="Show password" aria-pressed="false">${icon('eye', 16)}</button>
          </span>
        </label>
        <div class="signin__row">
          <label class="signin__check"><input type="checkbox" name="remember" checked> Keep me signed in</label>
          <button class="signin__link" type="button" data-forgot>Forgot password?</button>
        </div>
        <p class="signin__error" role="alert" hidden></p>
        <button class="btn btn--primary signin__submit" type="submit">Sign in</button>

        ${accounts.length > 1 ? html`
          <details class="signin__accounts">
            <summary>${icon('users', 16)} Sign in as another team member <span class="meta">${accounts.length}</span></summary>
            <ul>
              ${accounts.map((a) => html`
                <li><button type="button" data-account="${a.email}">
                  ${avatar(a.name, { size: 'sm', photo: a.photo })}
                  <span><strong>${a.name}</strong><span class="meta">${a.roleLabel}</span></span>
                </button></li>`)}
            </ul>
          </details>` : ''}

        <div class="signin__demo">
          ${icon('info', 16)}
          <span class="signin__demo-short"><strong>Demonstration sign-in.</strong> Any team member’s email, any password; nothing leaves this browser.</span><span class="signin__demo-long"><strong>Demonstration sign-in.</strong> There is no real authentication yet: any team member’s email signs in with any password, and nothing leaves this browser. Each person sees only what their role allows. Secure accounts arrive with Supabase Auth.</span>
        </div>
      </form>
      <p class="signin__foot">© ${new Date().getFullYear()} FIE · Demonstration build</p>
    </section>`);
  sweepIn(root.querySelector('.signin__card'), { delay: 160 });

  const form = root.querySelector('form');
  const error = root.querySelector('.signin__error');
  const showError = (msg, field) => {
    error.textContent = msg;
    error.hidden = !msg;
    form.querySelectorAll('.input').forEach((i) => i.removeAttribute('aria-invalid'));
    if (field) { form.elements[field].setAttribute('aria-invalid', 'true'); form.elements[field].focus(); }
  };

  root.querySelector('[data-reveal]').addEventListener('click', (event) => {
    const btn = event.currentTarget;
    const show = form.elements.password.type === 'password';
    form.elements.password.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
  root.querySelectorAll('[data-account]').forEach((btn) => btn.addEventListener('click', () => {
    form.elements.email.value = btn.dataset.account;
    showError('');
    form.elements.password.focus();
  }));
  root.querySelector('[data-forgot]').addEventListener('click', () => showError('Password reset arrives with Supabase Auth. In this demo, any password of 4 or more characters works.'));

  return new Promise((resolve) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const email = form.elements.email.value.trim().toLowerCase();
      const password = form.elements.password.value;
      if (!EMAIL.test(email)) return showError('Enter a valid email address.', 'email');
      const member = check(email);
      if (!member) return showError(`There is no account for that email. Try ${user.email}, or pick a team member below.`, 'email');
      if (member.status === 'suspended') return showError('This account is suspended. Ask an owner or portfolio manager to reactivate it.', 'email');
      if (password.length < 4) return showError('Enter your password (at least 4 characters).', 'password');
      showError('');
      const submit = form.querySelector('.signin__submit');
      submit.disabled = true;
      submit.textContent = 'Signing in…';
      await new Promise((r) => setTimeout(r, 450));
      remember(email, form.elements.remember.checked);
      root.classList.add('is-leaving');
      document.documentElement.removeAttribute('data-signed-out');
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      setTimeout(() => root.remove(), reduce ? 0 : 380);
      resolve(email);
    });
    requestAnimationFrame(() => form.elements.password.focus());
  });
}
