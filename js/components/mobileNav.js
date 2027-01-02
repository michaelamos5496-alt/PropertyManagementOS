/**
 * Mobile tab bar — primary navigation pinned to the bottom of the screen
 * below 900px, within thumb reach: Properties, Tenants, Overview (centre,
 * larger), Finance and Menu (opens the full navigation drawer).
 *
 * The page-actions bar (mobileActions.js) floats just above it.
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';
import { store } from '../utils/store.js';
import { can } from '../services/repository.js';

const mq = window.matchMedia('(max-width: 900px)');

// Overview sits in the middle as the larger, raised home button.
const TABS = [
  { id: 'properties', label: 'Properties', href: '#/properties', icon: 'building', match: /^\/properties/ },
  { id: 'tenants', module: 'tenants', label: 'Tenants', href: '#/tenants', icon: 'users', match: /^\/tenants/ },
  { id: 'overview', label: 'Overview', href: '#/', icon: 'overview', match: /^\/$/, home: true },
  { id: 'finance', module: 'finance', label: 'Finance', href: '#/finance', icon: 'wallet', match: /^\/(finance|charges|payments|receipts|arrears|deposits|expenses)/ },
];
// Shown in place of Finance or Tenants for roles without them (e.g. facility
// staff), then Settings when both are out of reach (maintenance officers).
const MAINTENANCE_TAB = { id: 'maintenance', label: 'Maintenance', href: '#/maintenance', icon: 'wrench', match: /^\/maintenance/ };
const SETTINGS_TAB = { id: 'settings', label: 'Settings', href: '#/settings', icon: 'settings', match: /^\/settings/ };
const tabsFor = () => {
  const spare = [...(can('maintenance') ? [MAINTENANCE_TAB] : []), SETTINGS_TAB];
  return TABS.map((t) => (t.module && !can(t.module) ? spare.shift() : t)).filter(Boolean);
};

export function createMobileNav(el) {
  let path = '/';
  let counts = {};

  const render = () => {
    const tabs = tabsFor();
    const active = tabs.find((t) => t.match.test(path))?.id || 'menu';
    const navOpen = Boolean(store.get().navOpen);
    const badge = (c) => (c?.value ? html`<span class="mobile-nav__badge ${c.alert ? 'mobile-nav__badge--alert' : ''}" aria-label="${c.value} ${c.hint || ''}">${c.value > 99 ? '99+' : c.value}</span>` : '');
    mount(el, html`
      ${tabs.map((t) => html`
        <a class="mobile-nav__tab${t.home ? ' mobile-nav__tab--home' : ''}" href="${t.href}" aria-current="${t.id === active && !navOpen ? 'page' : 'false'}">
          <span class="mobile-nav__icon">${icon(t.icon, t.home ? 26 : 21)}${badge(counts[t.id])}</span>
          <span class="mobile-nav__label">${t.label}</span>
        </a>`)}
      <button class="mobile-nav__tab" type="button" data-mobile-menu aria-controls="sidebar" aria-expanded="${navOpen}" aria-current="${active === 'menu' || navOpen ? 'page' : 'false'}">
        <span class="mobile-nav__icon">${icon('menu', 21)}${badge(counts.menu)}</span>
        <span class="mobile-nav__label">Menu</span>
      </button>`);
  };

  const sync = () => {
    el.hidden = !mq.matches;
    document.documentElement.toggleAttribute('data-mobile-nav', mq.matches);
  };

  el.addEventListener('click', (event) => {
    if (event.target.closest('[data-mobile-menu]')) store.set((s) => ({ navOpen: !s.navOpen }));
    else if (event.target.closest('a')) store.set({ navOpen: false });
  });
  mq.addEventListener('change', sync);
  store.subscribe?.((state, prev) => { if (state.navOpen !== prev?.navOpen) render(); });
  sync();
  render();

  return {
    setPath(next) { path = next; render(); },
    setCounts(next) { counts = next; render(); },
  };
}
