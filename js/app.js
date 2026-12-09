/**
 * FIE — application bootstrap (formerly EstateOS).
 *
 * Wires the shell (sidebar, topbar, dock), the router and page modules.
 * Pages are async functions that receive a context and return:
 *   { title, breadcrumbs, actions, hero, html, mount(root) → cleanup, onAction(id) }
 */

import { $, html, mount, prefersReducedMotion } from './utils/dom.js';
import { config } from './config.js';
import { setCurrency } from './utils/format.js';
import { store } from './utils/store.js';
import { createRouter } from './router.js';
import { activeNavId } from './navigation.js';
import * as repo from './services/repository.js';
import { createSidebar } from './components/sidebar.js';
import { createTopbar } from './components/topbar.js';
import { createDock } from './components/dock.js';
import { createMobileActions } from './components/mobileActions.js';
import { createMobileNav } from './components/mobileNav.js';
import { isSignedIn, showSignIn, hideSplash, signOut, currentDemoAuth } from './components/signIn.js';
import { watchSwipers } from './components/swipe.js';
import { openCommandPalette } from './components/commandPalette.js';
import { openMaintenanceModal } from './components/forms.js';
import { openRecordPayment, openExpenseForm } from './components/financeForms.js';
import { openPropertyForm } from './components/propertyForm.js';
import { openTenantForm, openLeaseForm } from './components/tenancyForms.js';
import { closeActivePopover } from './components/popover.js';
import { toast } from './components/toast.js';
import { pageSkeleton, emptyState } from './components/ui.js';
import { icon } from './components/icons.js';
import { installFigureFit } from './utils/fit.js';

const routes = [
  { path: '/', load: () => import('./pages/overview.js') },
  { path: '/properties', load: () => import('./pages/properties.js') },
  { path: '/properties/:id', load: () => import('./pages/propertyDetail.js') },
  { path: '/properties/:id/units/:unitId', load: () => import('./pages/unitDetail.js') },
  { path: '/tenants', load: () => import('./pages/tenants.js') },
  { path: '/tenants/:id', load: () => import('./pages/tenantDetail.js') },
  { path: '/leases', load: () => import('./pages/leases.js') },
  { path: '/leases/:id', load: () => import('./pages/leaseDetail.js') },
  { path: '/finance', load: () => import('./pages/finance.js') },
  { path: '/charges', load: () => import('./pages/charges.js') },
  { path: '/charges/:id', load: () => import('./pages/chargeDetail.js') },
  { path: '/payments', load: () => import('./pages/payments.js') },
  { path: '/payments/:id', load: () => import('./pages/paymentDetail.js') },
  { path: '/receipts/:id', load: () => import('./pages/receipt.js') },
  { path: '/arrears', load: () => import('./pages/arrears.js') },
  { path: '/deposits', load: () => import('./pages/deposits.js') },
  { path: '/deposits/:id', load: () => import('./pages/depositDetail.js') },
  { path: '/expenses', load: () => import('./pages/expenses.js') },
  { path: '/expenses/:id', load: () => import('./pages/expenseDetail.js') },
  { path: '/maintenance', load: () => import('./pages/maintenance.js') },
  { path: '/reports', load: () => import('./pages/reports.js') },
  { path: '/settings', load: () => import('./pages/settings.js') },
  { path: '/team', load: () => import('./pages/team.js') },
  { path: '/team/:id', load: () => import('./pages/teamMember.js') },
];

/* ---------------------------------------------------------------------- */
/* Access: pages and buttons follow the member's role and clearance        */
/* ---------------------------------------------------------------------- */

// Page buttons that only read (export, print, open a receipt).
const READ_ONLY_ACTIONS = new Set(['csv', 'print', 'pdf']);
// Buttons that change another area than the page they sit on.
const ACTION_MODULE = {
  issue: 'maintenance', 'log-maintenance': 'maintenance', log: 'maintenance',
  record: 'finance', 'record-payment': 'finance', payment: 'finance', expense: 'finance',
  'new-lease': 'leases', renew: 'leases', status: 'leases', lease: 'leases',
};

/** Which record a detail route shows, so pages outside the member's properties are refused. */
function recordOfPath(path) {
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'properties' && parts[1]) return parts[3] ? ['unit', parts[3]] : ['property', parts[1]];
  const kinds = { tenants: 'tenant', leases: 'lease', charges: 'charge', payments: 'payment', receipts: 'payment', deposits: 'deposit', expenses: 'expense' };
  return kinds[parts[0]] && parts[1] ? [kinds[parts[0]], parts[1]] : null;
}

function canOpen(path) {
  if (session?.user.id && path === `/team/${session.user.id}`) return true; // everyone may see their own access
  const module = repo.moduleOfPath(path);
  if (module && !repo.can(module)) return false;
  const record = recordOfPath(path);
  return !record || repo.canSeeRecord(...record);
}

function allowedActions(list, path) {
  const module = repo.moduleOfPath(path);
  const keep = list.filter((a) => {
    if (READ_ONLY_ACTIONS.has(a.id) || (a.id === 'receipt' && /^\/payments\//.test(path))) return true;
    const m = ACTION_MODULE[a.id] || module;
    return !m || repo.can(m, 'manage');
  });
  // Facility staff can't use a property's "More" menu, so give them its maintenance button directly.
  if (keep.length < list.length && repo.can('maintenance', 'manage') && /^\/properties\/[^/]+/.test(path)
    && !keep.some((a) => ACTION_MODULE[a.id] === 'maintenance') && list.some((a) => a.id === 'more')) {
    const unit = /\/units\//.test(path);
    keep.push({ id: unit ? 'issue' : 'log-maintenance', label: 'Log issue', icon: 'wrench', variant: 'primary' });
  }
  return keep;
}

function deniedPage(path) {
  const module = repo.moduleOfPath(path);
  const outsideScope = !module || repo.can(module);
  return {
    title: 'No access',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'No access' }],
    html: html`
      <div class="page-head"><div><p class="page-head__meta">${session?.user.roleLabel || ''}</p><h1 class="display">You don’t have access to this</h1></div></div>
      <div class="card">${emptyState({
        iconName: 'lock',
        title: outsideScope ? 'This record is at a property outside your clearance' : 'Your role doesn’t include this part of FIE',
        text: outsideScope
          ? 'You can open the properties you are in charge of, with their rooms, tenants and maintenance. Ask an owner or portfolio manager if you need another property.'
          : `As ${session?.user.roleLabel || 'a team member'} you can reach: ${accessSummary()}. Ask an owner or portfolio manager if you need more.`,
        action: html`<a class="btn btn--secondary" href="#/">${icon('overview', 16)} Back to Overview</a>`,
      })}</div>`,
  };
}

const MODULE_NAMES = { overview: 'Overview', properties: 'properties', tenants: 'tenants', leases: 'leases', maintenance: 'maintenance', finance: 'rent & payments', reports: 'reports', team: 'the team' };
function accessSummary() {
  return Object.keys(MODULE_NAMES).filter((m) => repo.can(m)).map((m) => MODULE_NAMES[m]).join(', ');
}

const appEl = $('#app');
const view = $('#view');

let session = null;
let notifications = [];
let current = null; // { path, cleanup, page }
let navToken = 0;
let railExpanded = false;

/* ---------------------------------------------------------------------- */
/* Shell                                                                   */
/* ---------------------------------------------------------------------- */

const mqRail = window.matchMedia('(max-width: 1180px)');
const mqMobile = window.matchMedia('(max-width: 900px)');

function applyShellState() {
  const { sidebarCollapsed, navOpen } = store.get();
  let collapsed = sidebarCollapsed;
  if (mqMobile.matches) collapsed = false;
  else if (mqRail.matches) collapsed = !railExpanded;
  appEl.dataset.sidebar = collapsed ? 'collapsed' : 'expanded';
  appEl.dataset.navOpen = String(mqMobile.matches && navOpen);
  sidebar.render();
}

function toggleSidebar() {
  if (mqMobile.matches) store.set((s) => ({ navOpen: !s.navOpen }));
  else if (mqRail.matches) {
    railExpanded = !railExpanded;
    applyShellState();
  } else store.set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed }));
}

const sidebar = createSidebar($('#sidebar'), { onToggle: toggleSidebar });

/** Run a quick action only if the member's role allows it. */
const allow = (module, fn) => (...args) => {
  if (repo.can(module, 'manage')) return fn(...args);
  toast({ title: 'Not available for your role', text: `Ask an owner or portfolio manager. You can reach: ${accessSummary()}.`, tone: 'warning' });
  return undefined;
};

const actions = {
  addProperty: () => openPropertyForm({
    orgId: store.get().organisationId,
    orgName: session?.organisations.find((o) => o.id === store.get().organisationId)?.name,
    onSaved: (p) => router.navigate(`#/properties/${p.id}`),
  }),
  editProperty: (property) => openPropertyForm({ orgId: property.organisationId, property }),
  recordPayment: (preset = {}) => openRecordPayment({
    orgId: store.get().organisationId,
    ...(typeof preset === 'string' ? { chargeId: preset } : preset),
    onSaved: (p) => router.navigate(`#/payments/${p.id}`),
  }),
  addExpense: (preset = {}) => openExpenseForm({ orgId: store.get().organisationId, preset, onSaved: (e) => router.navigate(`#/expenses/${e.id}`) }),
  logMaintenance: (opts = {}) => openMaintenanceModal({ orgId: store.get().organisationId, ...opts }),
  addTenant: () => openTenantForm({ orgId: store.get().organisationId, onSaved: (t) => router.navigate(`#/tenants/${t.id}`) }),
  newLease: (preset = {}) => openLeaseForm({ orgId: store.get().organisationId, preset, onSaved: (l) => router.navigate(`#/leases/${l.id}`) }),
  openSearch: (initialQuery = '') => openCommandPalette({
    can: (module) => repo.can(module),
    orgId: store.get().organisationId,
    initialQuery,
    navigate: (href) => router.navigate(href),
    actions: [
      { id: 'add-property', label: 'Add a property', icon: 'plus', run: actions.addProperty },
      { id: 'add-tenant', label: 'Add a tenant', icon: 'user', run: actions.addTenant },
      { id: 'new-lease', label: 'Sign a new lease', icon: 'lease', run: () => actions.newLease() },
      { id: 'record-payment', label: 'Record a payment', icon: 'wallet', run: () => actions.recordPayment() },
      { id: 'record-expense', label: 'Record an expense', icon: 'receipt', run: () => actions.addExpense() },
      { id: 'log-maintenance', label: 'Log a maintenance request', icon: 'wrench', run: () => actions.logMaintenance(), module: 'maintenance' },
    ].filter((a) => repo.can(a.module || { 'add-property': 'properties', 'add-tenant': 'tenants', 'new-lease': 'leases' }[a.id] || 'finance', 'manage')),
  }),
};
for (const [name, module] of Object.entries({ addProperty: 'properties', editProperty: 'properties', recordPayment: 'finance', addExpense: 'finance', logMaintenance: 'maintenance', addTenant: 'tenants', newLease: 'leases' })) {
  actions[name] = allow(module, actions[name]);
}

const topbar = createTopbar($('#topbar'), {
  onSearch: () => actions.openSearch(),
  onPageAction: (id, trigger) => current?.page?.onAction?.(id, trigger),
  onSwitchOrganisation: switchOrganisation,
  getSession: () => session,
  onSignOut: signOut,
  getNotifications: () => notifications,
});

const mobileActions = createMobileActions($('#mobile-actions'), {
  onAction: (id, trigger) => current?.page?.onAction?.(id, trigger),
});

const mobileNav = createMobileNav($('#mobile-nav'));

watchSwipers(view);

const dock = createDock($('#dock'), {
  onSearch: () => actions.openSearch(),
  onShortcuts: () => topbar.openShortcuts(),
});

async function refreshChrome() {
  const orgId = store.get().organisationId;
  const none = Promise.resolve(null);
  const [notes, maintenance, expiringList, arrearsData] = await Promise.all([
    repo.listNotifications(orgId),
    repo.can('maintenance') ? repo.listMaintenance(orgId, { status: 'active' }) : Promise.resolve([]),
    repo.can('leases') ? repo.listLeases(orgId, { filter: 'expiring' }) : none,
    repo.can('finance') ? repo.getArrears(orgId, { status: 'overdue' }) : none,
  ]);
  const expiring = expiringList || [];
  const arrears = arrearsData || { tenants: 0, rows: [] };
  notifications = notes;
  sidebar.setCounts({
    maintenance: { value: maintenance.length, alert: maintenance.some((m) => m.priority === 'urgent'), hint: 'open requests' },
    leases: { value: expiring.length, hint: 'expiring soon' },
    arrears: { value: arrears.tenants, alert: arrears.rows.some((r) => r.daysOverdue > 30), hint: 'tenants overdue' },
  });
  mobileNav.setCounts({
    finance: { value: arrears.tenants, alert: arrears.rows.some((r) => r.daysOverdue > 30), hint: 'tenants overdue' },
    menu: { value: maintenance.length, alert: maintenance.some((m) => m.priority === 'urgent'), hint: 'open maintenance requests' },
    maintenance: { value: maintenance.length, alert: maintenance.some((m) => m.priority === 'urgent'), hint: 'open maintenance requests' },
  });
  topbar.render();
}

/** Money is shown in the organisation's own currency (GHS or USD). */
function applyOrganisation(orgId) {
  const org = session.organisations.find((o) => o.id === orgId);
  setCurrency(org?.currency);
  appEl.dataset.currency = org?.currency || 'GHS';
  return org;
}

function switchOrganisation(orgId) {
  store.set({ organisationId: orgId });
  const org = applyOrganisation(orgId);
  toast({
    title: `Switched to ${org.name}`,
    text: org.client ? `Portfolio from ${org.shortName}’s listings, in ${org.currency}. Units, tenants and payments are demonstration data.` : 'Showing this organisation’s portfolio.',
    tone: 'success',
  });
  refreshChrome();
  if (current?.path?.startsWith('/properties/')) router.navigate('#/properties');
  else router.reload();
}

/* ---------------------------------------------------------------------- */
/* Routing                                                                 */
/* ---------------------------------------------------------------------- */

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function renderRoute({ route, params, query, path }, { preserveScroll = false } = {}) {
  const token = ++navToken;
  const samePage = current?.path === path;
  closeActivePopover();
  if (store.get().navOpen) store.set({ navOpen: false });

  current?.cleanup?.();
  current = { path, cleanup: null, page: null };

  sidebar.setActive(activeNavId(path));
  mobileNav.setPath(path);
  dock.setVisible(path === '/');

  if (!samePage && view.childElementCount && !prefersReducedMotion()) {
    view.classList.remove('is-entering');
    view.classList.add('is-leaving');
    await wait(140);
  }

  // Only show a skeleton when loading is noticeably slow.
  const skeletonTimer = setTimeout(() => {
    if (token === navToken) {
      view.classList.remove('is-leaving');
      mount(view, pageSkeleton());
    }
  }, 220);

  let page;
  try {
    if (!canOpen(path)) throw Object.assign(new Error('No access'), { denied: true });
    const module = await route.load();
    page = await module.default({
      params,
      query,
      orgId: store.get().organisationId,
      session,
      actions,
      navigate: (href) => router.navigate(href),
      setQuery: (patch) => router.setQuery(patch),
      reload: () => router.reload(),
    });
  } catch (error) {
    if (error?.denied) page = deniedPage(path);
    else {
      console.error('[FIE] page failed to render', error);
      page = errorPage(error);
    }
  }
  clearTimeout(skeletonTimer);
  if (token !== navToken) return; // superseded by a newer navigation

  appEl.dataset.hero = page.hero || 'compact';
  document.title = `${page.title} · ${config.appName}`;
  const pageActions = allowedActions(page.actions || [], path);
  topbar.update({ breadcrumbs: page.breadcrumbs || [{ label: page.title }], actions: pageActions });
  mobileActions.update(pageActions);

  view.classList.remove('is-leaving', 'is-entering');
  mount(view, page.html);
  if (!samePage) {
    void view.offsetWidth; // restart the enter animation
    view.classList.add('is-entering');
    if (!preserveScroll) window.scrollTo({ top: 0, behavior: 'instant' });
    view.focus({ preventScroll: true });
  }

  current.page = page;
  current.cleanup = page.mount?.(view) || null;
  topbar.refresh();
}

function errorPage(error) {
  return {
    title: 'Something went wrong',
    html: html`
      <div class="page-head"><div><h1 class="display">Something went wrong</h1></div></div>
      <div class="card">${emptyState({ iconName: 'alert', title: 'This page could not be displayed', text: `${error?.message || 'Unexpected error.'} If this keeps happening, the demonstration data saved in this browser may come from an older version.`, action: html`<div class="row gap-3" style="justify-content:center"><a class="btn btn--secondary" href="#/">Back to Overview</a><button class="btn btn--ghost" type="button" onclick="window.__fieReset && window.__fieReset()">Reset demonstration data</button></div>` })}</div>`,
  };
}

const router = createRouter(routes, {
  onRoute: (match) => renderRoute(match),
  onNotFound: ({ path }) => {
    current?.cleanup?.();
    current = { path, cleanup: null, page: null };
    appEl.dataset.hero = 'compact';
    document.title = `Page not found · ${config.appName}`;
    sidebar.setActive(null);
    dock.setVisible(false);
    topbar.update({ breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Not found' }] });
    mount(view, html`
      <div class="page-head"><div><p class="page-head__meta">Error 404</p><h1 class="display">Page not found</h1></div></div>
      <div class="card">${emptyState({ iconName: 'search', title: `Nothing lives at “${path}”`, text: 'The link may be out of date. Use search or the sidebar to find what you need.', action: html`<a class="btn btn--primary" href="#/">${icon('overview', 16)} Go to Overview</a>` })}</div>`);
  },
});

/* Re-render the current page when data changes (e.g. a payment is recorded). */
repo.onDataChange((event) => {
  if (event.persistenceError) toast({ title: 'Not saved in this browser', text: event.persistenceError, tone: 'warning', duration: 8000 });
  refreshChrome();
  router.reload();
});

/* ---------------------------------------------------------------------- */
/* Global interactions                                                     */
/* ---------------------------------------------------------------------- */

$('#sidebar-scrim').addEventListener('click', () => store.set({ navOpen: false }));

let lastKey = '';
let lastKeyAt = 0;
document.addEventListener('keydown', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const typing = target?.closest('input, textarea, select, [contenteditable="true"]');
  const modalOpen = document.querySelector('.modal-layer');

  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (!modalOpen) actions.openSearch();
    return;
  }
  if (typing || modalOpen || event.metaKey || event.ctrlKey || event.altKey) return;

  if (event.key === 'Escape' && store.get().navOpen) store.set({ navOpen: false });
  if (event.key === '/') {
    event.preventDefault();
    actions.openSearch();
  }
  if (event.key === '[') toggleSidebar();

  const now = Date.now();
  if (lastKey === 'g' && now - lastKeyAt < 900) {
    const map = { o: '#/', p: '#/properties', t: '#/tenants', l: '#/leases', y: '#/payments', m: '#/maintenance', r: '#/reports', s: '#/settings', a: '#/team' };
    if (map[event.key]) router.navigate(map[event.key]);
    lastKey = '';
    return;
  }
  lastKey = event.key.toLowerCase();
  lastKeyAt = now;
});

store.subscribe((state, prev) => {
  if (state.sidebarCollapsed !== prev.sidebarCollapsed || state.navOpen !== prev.navOpen) applyShellState();
});
mqRail.addEventListener('change', applyShellState);
mqMobile.addEventListener('change', () => {
  store.set({ navOpen: false });
  applyShellState();
});

/* ---------------------------------------------------------------------- */
/* Boot                                                                    */
/* ---------------------------------------------------------------------- */

async function boot() {
  installFigureFit();
  session = await repo.getSession(currentDemoAuth()?.email);
  // Signed out, or the saved account was suspended or removed: show sign-in.
  if (!isSignedIn() || session.user.email !== currentDemoAuth()?.email?.toLowerCase()) {
    // Demonstration sign-in (no real authentication; see signIn.js).
    window.__fieBooted = true; // the app loaded; waiting for the user is not a failure
    const signedIn = showSignIn(session.user, {
      check: (email) => repo.memberForEmail(email),
      accounts: (await repo.listTeam(session.organisations[0].id, { status: 'active' })).map((m) => ({ name: m.name, email: m.email, roleLabel: m.roleLabel, photo: m.photo })),
    });
    await hideSplash();
    const email = await signedIn;
    session = await repo.getSession(email);
  }
  document.documentElement.dataset.role = session.user.role || '';
  const saved = store.get().organisationId;
  // Open the first client (G29) when the data is new, e.g. after an upgrade.
  const fresh = (await repo.getDataStatus()).generated;
  if (fresh || !session.organisations.some((o) => o.id === saved)) store.set({ organisationId: session.organisations[0].id });
  applyOrganisation(store.get().organisationId);
  applyShellState();
  await refreshChrome();
  router.start();
  window.__fieBooted = true;
  hideSplash();
}

boot().catch((error) => {
  console.error('[FIE] failed to start', error);
  hideSplash({ min: 0 });
  mount(view, errorPage(error).html);
});
