/**
 * FIE Console — the developer's (platform owner's) own dashboard.
 *
 * Separate from every company: the platform owner's account belongs to no
 * company (the database enforces it, migration 0011), and signing in with it
 * opens this console instead of a company workspace. No company sidebar, no
 * company data: only Administration (dashboard, requests, companies,
 * people, activity log, access list, feedback, errors, developers).
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';
import { currentTheme, toggleTheme } from '../utils/theme.js';
import { brandMark } from './brand.js';

export async function openConsole({ email, onSignOut }) {
  document.documentElement.dataset.console = '';
  document.title = 'FIE Console';
  const root = document.createElement('div');
  root.className = 'console';
  root.innerHTML = String(html`
    <header class="console__bar">
      <div class="console__brand">
        <span class="console__mark">${brandMark({ className: 'fie-logo--on-dark' })}</span>
        <span class="console__name">FIE Console</span>
        <span class="console__tag">Developer</span>
      </div>
      <div class="console__right">
        <span class="console__who">${email || ''}</span>
        <button class="icon-btn" type="button" data-console="theme" aria-label="${currentTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}">${icon(currentTheme() === 'dark' ? 'sun' : 'moon', 18)}</button>
        <button class="btn btn--glass btn--sm" type="button" data-console="signout">${icon('logout', 15)} Sign out</button>
      </div>
    </header>
    <main class="console__main" id="console-view" tabindex="-1"><p class="meta">Loading…</p></main>`);
  document.body.append(root);

  root.querySelector('.console__bar').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-console]');
    if (!btn) return;
    if (btn.dataset.console === 'signout') onSignOut();
    if (btn.dataset.console === 'theme') {
      const next = toggleTheme();
      btn.innerHTML = String(icon(next === 'dark' ? 'sun' : 'moon', 18));
      btn.setAttribute('aria-label', next === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    }
  });

  const main = root.querySelector('.console__main');
  try {
    const { default: administrationPage } = await import('../pages/administration.js');
    const query = Object.fromEntries(new URLSearchParams(location.hash.replace(/^#\/?/, '').split('?').pop()));
    const page = await administrationPage({ query, params: {}, setQuery() {}, navigate() {}, reload: () => location.reload() });
    mount(main, page.html);
    page.mount?.(main);
  } catch (error) {
    main.addEventListener('click', (e) => { if (e.target.closest('[data-console-retry]')) location.reload(); });
    mount(main, html`<div class="card"><h1 class="display">FIE Console</h1><p class="muted">The console couldn’t load: ${error.message}</p><button class="btn btn--secondary" type="button" data-console-retry>Try again</button></div>`);
  }
}
