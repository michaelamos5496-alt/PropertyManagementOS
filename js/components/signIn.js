/**
 * Splash screen and demonstration sign-in.
 *
 * The splash is written into index.html so it shows the moment the page
 * opens; hideSplash() fades it out once the app (or the sign-in screen) is
 * ready.
 *
 * Sign-in is a DEMONSTRATION only: there is no authentication. The demo
 * account's email is accepted with any password of 4+ characters, and the
 * "signed in" flag lives in this browser's localStorage. Real accounts
 * arrive with Supabase Auth (email + password / magic link, server-issued
 * sessions); nothing here should be mistaken for security.
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';

const AUTH_KEY = 'fie.demo-auth';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const shownAt = performance.now();

export function currentDemoAuth() {
  try { return JSON.parse(localStorage.getItem(AUTH_KEY) || sessionStorage.getItem(AUTH_KEY) || 'null'); } catch { return null; }
}

export const isSignedIn = () => Boolean(currentDemoAuth()?.email);

export function signOut() {
  try { localStorage.removeItem(AUTH_KEY); sessionStorage.removeItem(AUTH_KEY); } catch { /* ignore */ }
  location.hash = '#/';
  location.reload();
}

function remember(email, persist) {
  const value = JSON.stringify({ email, at: new Date().toISOString() });
  try { (persist ? localStorage : sessionStorage).setItem(AUTH_KEY, value); } catch { /* private mode: session-only */ }
}

/** Fade the splash out, keeping it up for a short minimum so it doesn't flash. */
export function hideSplash({ min = 700 } = {}) {
  const el = document.getElementById('splash');
  if (!el) return Promise.resolve();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = Math.max(0, min - (performance.now() - shownAt));
  return new Promise((resolve) => {
    setTimeout(() => {
      el.classList.add('is-leaving');
      setTimeout(() => { el.remove(); resolve(); }, reduce ? 0 : 420);
    }, reduce ? 0 : wait);
  });
}

/**
 * Show the sign-in screen. Resolves when the demo user signs in.
 * user: { name, email }
 */
export function showSignIn(user) {
  const root = document.createElement('div');
  root.className = 'signin';
  root.setAttribute('role', 'main');
  document.body.append(root);
  document.documentElement.setAttribute('data-signed-out', '');

  mount(root, html`
    <section class="signin__art" aria-hidden="true">
      <div class="signin__brand"><span class="signin__mark">${icon('logo', 26, { strokeWidth: 1.8 })}</span><span>FIE</span></div>
      <div class="signin__pitch">
        <h1 class="signin__headline">Every property, tenant and payment, in one calm place.</h1>
        <p>Portfolios, leases, rent, deposits, arrears and maintenance for property companies and landlords.</p>
      </div>
    </section>
    <section class="signin__panel">
      <form class="signin__card" novalidate>
        <div class="signin__brand signin__brand--small"><span class="signin__mark">${icon('logo', 22, { strokeWidth: 1.8 })}</span><span>FIE</span></div>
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

        <div class="signin__demo">
          ${icon('info', 16)}
          <span><strong>Demonstration sign-in.</strong> There is no real authentication yet: the demo account (${user.name}, ${user.email}) signs in with any password, and nothing leaves this browser. Secure accounts arrive with Supabase Auth.</span>
        </div>
      </form>
      <p class="signin__foot">© ${new Date().getFullYear()} FIE · Demonstration build</p>
    </section>`);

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
  root.querySelector('[data-forgot]').addEventListener('click', () => showError('Password reset arrives with Supabase Auth. In this demo, any password of 4 or more characters works.'));

  return new Promise((resolve) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const email = form.elements.email.value.trim().toLowerCase();
      const password = form.elements.password.value;
      if (!EMAIL.test(email)) return showError('Enter a valid email address.', 'email');
      if (email !== user.email.toLowerCase()) return showError(`There is no demo account for that email. Use ${user.email}.`, 'email');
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
      resolve();
    });
    requestAnimationFrame(() => form.elements.password.focus());
  });
}
