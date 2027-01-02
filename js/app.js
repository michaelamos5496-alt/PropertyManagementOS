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
import { isSignedIn, showSignIn, hideSplash, restartSplash, signOut, currentDemoAuth, enterVisitorDemo } from './components/signIn.js';
import { watchSwipers } from './components/swipe.js';
import { openCommandPalette } from './components/commandPalette.js';
import { openMaintenanceModal } from './components/forms.js';
import { openRecordPayment, openExpenseForm } from './components/financeForms.js';
import { openPropertyForm } from './components/propertyForm.js';
import { openTenantForm, openLeaseForm } from './components/tenancyForms.js';
import { closeActivePopover } from './components/popover.js';
import { toast } from './components/toast.js';
import { openCompanyForm } from './components/companyForm.js';
import { pageSkeleton, emptyState } from './components/ui.js';
import { icon } from './components/icons.js';
import { installFigureFit } from './utils/fit.js';
import { isCloud, isPublicDemo, environment, DEMO_DB_KEY } from './services/environment.js';
import * as sb from './services/supabase.js';
import * as cloud from './services/cloudWorkspace.js';
import { useCompanyIcon, useFieIcon, useLastIcon, logoVersion, drawAppIcons } from './utils/appIcon.js';
import { startFaces } from './components/faces.js';
import * as cloudAuth from './components/cloudAuth.js';
import { openFeedback } from './components/feedback.js';
import { createSyncBanner } from './components/syncBanner.js';
import { createDemoStrip, fitHeroToStrip } from './components/demoStrip.js';
import { sweepPage } from './components/rowSweep.js';
import { ROLES } from './data/team.js';
import { NOTICES_CHANGED, noticeNotifications, noticesToCheck, refreshNotices } from './services/paymentNotices.js';
import { keepUpdated, unfinished } from './utils/autoUpdate.js';
import { SEEN_CHANGED, loadSeen } from './services/seen.js';
import { MESSAGES_CHANGED, messageNotifications, refreshMessages, unreadMessages } from './services/messages.js';
import { countUp } from './utils/countUp.js';

const routes = [
  { path: '/', load: () => import('./pages/overview.js') },
  { path: '/properties', load: () => import('./pages/properties.js') },
  { path: '/properties/:id', load: () => import('./pages/propertyDetail.js') },
  { path: '/properties/:id/units/:unitId', load: () => import('./pages/unitDetail.js') },
  { path: '/properties/:id/rooms/:room', load: () => import('./pages/roomDetail.js') },
  { path: '/tenants', load: () => import('./pages/tenants.js') },
  { path: '/tenants/:id', load: () => import('./pages/tenantDetail.js') },
  { path: '/leases', load: () => import('./pages/leases.js') },
  { path: '/leases/:id', load: () => import('./pages/leaseDetail.js') },
  { path: '/finance', load: () => import('./pages/finance.js') },
  { path: '/charges', load: () => import('./pages/charges.js') },
  { path: '/charges/:id', load: () => import('./pages/chargeDetail.js') },
  { path: '/invoices/:id', load: () => import('./pages/invoice.js') },
  { path: '/payments', load: () => import('./pages/payments.js') },
  { path: '/payments/:id', load: () => import('./pages/paymentDetail.js') },
  { path: '/confirm-payments', load: () => import('./pages/confirmPayments.js') },
  { path: '/receipts/:id', load: () => import('./pages/receipt.js') },
  { path: '/arrears', load: () => import('./pages/arrears.js') },
  { path: '/deposits', load: () => import('./pages/deposits.js') },
  { path: '/deposits/:id', load: () => import('./pages/depositDetail.js') },
  { path: '/expenses', load: () => import('./pages/expenses.js') },
  { path: '/expenses/:id', load: () => import('./pages/expenseDetail.js') },
  { path: '/messages', load: () => import('./pages/messages.js') },
  { path: '/maintenance', load: () => import('./pages/maintenance.js') },
  { path: '/reports', load: () => import('./pages/reports.js') },
  { path: '/settings', load: () => import('./pages/settings.js') },
  { path: '/team', load: () => import('./pages/team.js') },
  { path: '/team/:id/card', load: () => import('./pages/staffCard.js') },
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
  if (session?.user.id && [`/team/${session.user.id}`, `/team/${session.user.id}/card`].includes(path)) return true; // everyone may see their own access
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

const sidebar = createSidebar($('#sidebar'), {
  onToggle: toggleSidebar,
  onFeedback: () => openFeedback({ path: current?.path || '/' }),
  isDemoCompany: () => Boolean(cloud.currentCompany()?.isDemo),
  company: () => {
    const id = store.get().organisationId;
    const org = id && (repo.companyProfile(id) || session?.organisations?.find((o) => o.id === id));
    return org?.name ? { name: org.name, logo: org.logo || '' } : null;
  },
});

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
  onSignOut: () => (isCloud ? cloudSignOut() : signOut()),
  onFeedback: () => openFeedback({ path: current?.path || '/' }),
  getCloud: () => (isCloud ? {
    flush: cloud.flush,
    syncStatus: cloud.syncStatus,
    isAdmin: Boolean(cloud.context()?.isAdmin),
    hasDemo: (cloud.context()?.companies || []).some((c) => c.isDemo),
    hasOwnCompany: (cloud.context()?.companies || []).some((c) => !c.isDemo),
    canCreate: Boolean(cloud.context()?.canCreateCompany),
  } : null),
  onAddDemo: () => addDemoCompany(),
  onCreateCompany: () => openOwnCompanyForm(),
  getNotifications: () => notifications,
});

const mobileActions = createMobileActions($('#mobile-actions'), {
  onAction: (id, trigger) => current?.page?.onAction?.(id, trigger),
});

const mobileNav = createMobileNav($('#mobile-nav'));

/* Messages from tenants: looked for while the app is on screen. */
for (const change of [MESSAGES_CHANGED, NOTICES_CHANGED, SEEN_CHANGED]) window.addEventListener(change, () => { if (session) refreshChrome(); });
if (isCloud) {
  const look = () => { if (session && document.visibilityState === 'visible') { refreshMessages(); refreshNotices(); } };
  setInterval(look, 30_000);
  document.addEventListener('visibilitychange', look);
  window.addEventListener('online', look);
  keepUpdated({ current: environment.release, busy: () => unfinished() || busyEditing() || cloud.syncStatus().dirty || cloud.syncStatus().status === 'saving' });
}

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
  notifications = [...noticeNotifications(), ...messageNotifications(), ...notes].sort((a, b) => new Date(b.at) - new Date(a.at));
  sidebar.setCounts({
    maintenance: { value: maintenance.length, alert: maintenance.some((m) => m.priority === 'urgent'), hint: 'open requests' },
    messages: { value: unreadMessages(), alert: true, hint: 'new messages' },
    notices: { value: noticesToCheck().length, alert: true, hint: 'payments to confirm' },
    leases: { value: expiring.length, hint: 'expiring soon' },
    arrears: { value: arrears.tenants, alert: arrears.rows.some((r) => r.daysOverdue > 30), hint: 'tenants overdue' },
  });
  mobileNav.setCounts({
    finance: noticesToCheck().length ? { value: noticesToCheck().length, alert: true, hint: 'payments to confirm' } : { value: arrears.tenants, alert: arrears.rows.some((r) => r.daysOverdue > 30), hint: 'tenants overdue' },
    menu: unreadMessages() ? { value: unreadMessages(), alert: true, hint: 'new messages' } : { value: maintenance.length, alert: maintenance.some((m) => m.priority === 'urgent'), hint: 'open maintenance requests' },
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

function openOwnCompanyForm() {
  const direct = Boolean(cloud.context()?.canCreateOwnCompany);
  openCompanyForm({
    displayName: session?.user?.name || '',
    email: cloud.context()?.email || '',
    create: (input) => cloud.createCompany(input),
    onCreated: (id) => switchOrganisation(id),
    request: direct ? null : (input) => cloud.publicAccess.register(input),
  });
}

async function switchOrganisation(orgId) {
  if (isCloud) {
    // Each company is its own workspace: save, then reload into the other one.
    await cloud.flush();
    cloud.rememberCompany(orgId);
    location.hash = '#/';
    location.reload();
    return;
  }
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

  // The old page fades while the new one loads (in parallel, not one after the other).
  let leaving = null;
  if (!samePage && view.childElementCount && !prefersReducedMotion()) {
    view.classList.remove('is-entering');
    view.classList.add('is-leaving');
    leaving = wait(90);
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
  await leaving;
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
    sweepPage(view);
    if (!preserveScroll) window.scrollTo({ top: 0, behavior: 'instant' });
    view.focus({ preventScroll: true });
  }

  current.page = page;
  const pageCleanup = page.mount?.(view) || null;
  // Figures count up when a page is arrived at (not when it refreshes in place).
  const stopCount = samePage ? null : countUp(view);
  const stopFit = fitHeroToHead(view);
  current.cleanup = () => { stopCount?.(); pageCleanup?.(); stopFit(); };
  topbar.refresh();
}

function errorPage(error) {
  const cloud = config.dataSource === 'cloud';
  return {
    title: 'Something went wrong',
    html: html`
      <div class="page-head"><div><h1 class="display">Something went wrong</h1></div></div>
      <div class="card">${emptyState({
        iconName: 'alert',
        title: 'This page could not be displayed',
        text: `${error?.message || 'Unexpected error.'} ${cloud ? 'Your saved records are not affected. Reload, and if it happens again, tell us with Send feedback.' : 'If this keeps happening, the demonstration data saved in this browser may come from an older version.'}`,
        action: html`<div class="row gap-3" style="justify-content:center"><a class="btn btn--secondary" href="#/">Back to Overview</a>${cloud
          ? html`<button class="btn btn--ghost" type="button" data-error-action="reload">Reload</button>`
          : html`<button class="btn btn--ghost" type="button" data-error-action="reset">Reset demonstration data</button>`}</div>`,
      })}</div>`,
    // No inline handlers: the Content Security Policy blocks them.
    mount(root) {
      const onClick = (e) => {
        const action = e.target.closest('[data-error-action]')?.dataset.errorAction;
        if (action === 'reset') { try { localStorage.removeItem(DEMO_DB_KEY); } catch { /* ignore */ } location.hash = '#/'; location.reload(); }
        if (action === 'reload') location.reload();
      };
      root.addEventListener('click', onClick);
      return () => root.removeEventListener('click', onClick);
    },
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

repo.onCompanyRenamed((id, name) => cloudAuth.companyRenamed(id, name));

/* Re-render the current page when data changes (e.g. a payment is recorded). */
repo.onDataChange((event) => {
  if (event.persistenceError && !isCloud) toast({ title: 'Not saved in this browser', text: event.persistenceError, tone: 'warning', duration: 8000 });
  // Company details (logo, contacts) can change while signed in: keep the session's copy current.
  if (session?.organisations) session.organisations = session.organisations.map((o) => ({ ...o, ...(repo.companyProfile(o.id) || {}) }));
  rememberCompanyBrand();
  if (event.external) return showExternalChange();
  refreshChrome();
  router.reload();
});

/*
 * Changes made by someone else (another tab, or a colleague in Supabase
 * mode) are already loaded. Redraw at once, unless this person is typing in
 * the page or has a form open: then redraw as soon as they finish, so
 * nothing they are entering is thrown away.
 */
let externalPending = false;
const busyEditing = () => Boolean(document.querySelector('.modal-layer'))
  || Boolean(document.activeElement?.closest?.('#view input, #view textarea, #view select'));
function showExternalChange() {
  if (busyEditing()) {
    if (!externalPending) {
      externalPending = true;
      const retry = () => setTimeout(() => { if (externalPending && !busyEditing()) { externalPending = false; showExternalChange(); } else if (externalPending) retry(); }, 1500);
      retry();
    }
    return;
  }
  refreshChrome();
  router.reload();
  toast({ title: 'Updated', text: 'Showing the latest changes made elsewhere.', tone: 'info', duration: 3000 });
}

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

/* ---------------------------------------------------------------------- */
/* Real accounts (Supabase mode)                                           */
/* ---------------------------------------------------------------------- */

/** Which kind of account is signed in on this device, so the website can say what its button opens. */
const SIGNED_IN_AS = 'fie.signed-in-as';
function signedInAs() { try { return localStorage.getItem(SIGNED_IN_AS) || ''; } catch { return ''; } }
function setSignedInAs(kind) { try { if (kind) localStorage.setItem(SIGNED_IN_AS, kind); else localStorage.removeItem(SIGNED_IN_AS); } catch { /* private mode */ } }

/** Inside a company: its icon at once. Signed out: FIE's. The website (data-home) keeps FIE's either way. */
function startIcon() {
  if (!isCloud || /^\/admin/.test(location.pathname)) return;
  if (sb.hasStoredSession()) useLastIcon('app'); else useFieIcon('app');
}
if (!document.documentElement.hasAttribute('data-home')) startIcon();

/** This device's sign-in screens show the company's logo and name (not for a demo company). */
function rememberCompanyBrand() {
  if (!isCloud || cloud.currentCompany()?.isDemo) return;
  const id = cloud.currentCompany()?.id;
  const p = id && repo.companyProfile(id);
  if (p?.name) cloudAuth.rememberBrand({ companyId: id, name: p.name, logo: p.logo });
  followLogo(id, p?.logo || '');
}

/** The app's icon is the company's logo: kept up to date whenever the logo changes. */
let iconFor = null;
async function followLogo(id, logo) {
  if (iconFor === id + logo) return;
  iconFor = id + logo;
  try {
    const version = await logoVersion(logo);
    if (version && repo.canEditCompanyProfile()) await cloud.syncCompanyIcon(version, () => drawAppIcons(logo)).catch(() => { /* tried again next time FIE opens */ });
    if (iconFor === id + logo) useCompanyIcon('app', id, version);
  } catch { /* FIE's icon stays */ }
}

async function cloudSignOut() {
  try { await cloud.flush(); } catch { /* signing out anyway */ }
  await sb.signOut();
  setSignedInAs(null);
  useFieIcon('app');
  // From the FIE Console, back to the website (not the console's own sign-in).
  if (/^\/admin\/?$/.test(location.pathname)) { location.replace('/'); return; }
  location.hash = '#/';
  location.reload();
}

async function addDemoCompany() {
  try {
    const id = await cloud.createCompany({ name: 'Sankofa Homes (Demo)', city: 'Accra', currency: 'GHS', demo: true, displayName: session?.user?.name || '' });
    await switchOrganisation(id);
  } catch (e) {
    toast({ title: 'Couldn’t create the demo company', text: e.message, tone: 'danger' });
  }
}

const companyLabel = (c) => ({
  id: c.id,
  name: c.name,
  shortName: c.name.length > 28 ? `${c.name.slice(0, 26).trim()}…` : c.name,
  currency: c.currency,
  role: ROLES[c.role]?.label || c.role,
  demo: c.isDemo,
  pilot: true,
  avatarBg: c.isDemo ? 'linear-gradient(145deg, #C9A27A, #8C6440)' : 'linear-gradient(145deg, #7E9C8A, #3F5E4A)',
});

/** Sign in (or finish a reset/invite link), pick or create the company, load it. */
async function bootCloud() {
  // A reset or invitation link opened in a tab where FIE is already running
  // only changes the #fragment; start again so the link is handled at boot.
  window.addEventListener('hashchange', () => {
    if (/access_token=|error_description=|^#join=/.test(location.hash)) location.reload();
  });
  if (environment.configProblem) {
    window.__fieBooted = true;
    await hideSplash();
    return cloudAuth.configError(environment.configProblem);
  }
  // The FIE website comes first at the main address (js/home-gate.js). Its
  // buttons lead on: the splash shows again while the app or sign-in loads.
  let homeChoice = null;
  if (document.documentElement.hasAttribute('data-home')) {
    window.__fieBooted = true; // waiting for the visitor is not a failure to start
    const { showHome } = await import('./components/home.js');
    const signedInHere = sb.hasStoredSession();
    homeChoice = await showHome({ signedIn: signedInHere, who: signedInHere ? signedInAs() : '' });
    if (homeChoice === 'signout') {
      try { await sb.signOut(); } catch { /* signed out locally anyway */ }
      setSignedInAs(null);
      useFieIcon('app');
      location.replace('/');
      return;
    }
    // Inside the app from here on: reloading keeps you in, not on the website.
    history.replaceState(null, '', `${location.pathname}${location.search}#/`);
    restartSplash();
    startIcon();
  }
  // A team member's setup link (or its QR code): straight to "choose your PIN".
  const joining = cloudAuth.consumeJoinLink();
  if (joining) {
    window.__fieBooted = true;
    await hideSplash();
    await cloudAuth.join(joining);
  }
  const link = sb.consumeAuthLink();
  let user = null;
  let notice = '';
  if (link?.error) notice = link.error;
  else if (link) {
    try { user = await sb.loadUser(); } catch { notice = 'This link has expired or was already used. Request a new one below.'; await sb.signOut(); }
    if (user && ['recovery', 'invite', 'signup'].includes(link.type)) {
      window.__fieBooted = true;
      await hideSplash();
      await cloudAuth.setPassword({ invite: link.type !== 'recovery', email: user.email });
      notice = '';
    }
  }
  // The developer's FIE Console lives at /admin, apart from the company app.
  const atConsole = /^\/admin\/?$/.test(location.pathname);
  user ||= await sb.restoreSession();
  if (!user) {
    if (!atConsole) useFieIcon('app'); // e.g. the sign-in had expired
    window.__fieBooted = true;
    // Put the sign-in (or the request form) in place first, then fade the
    // splash, so the empty app never shows in between.
    const signedIn = () => (atConsole ? cloudAuth.signIn({ notice, console: true }) : cloudAuth.start({ notice }));
    if (homeChoice === 'request' || homeChoice === 'buy') {
      const requested = cloudAuth.register({ demo: homeChoice === 'request' });
      await hideSplash();
      await requested;
      user = await signedIn();
    } else {
      const pending = signedIn();
      await hideSplash();
      user = await pending;
    }
  }

  let ctx = await cloud.loadContext();
  // The developer (platform owner) account belongs to no company: it opens the
  // FIE Console, never a company workspace (migration 0011).
  const developer = Boolean(ctx?.isAdmin) && !(ctx.companies || []).some((c) => !c.isDemo);
  setSignedInAs(developer ? 'console' : 'company');
  if (developer && !atConsole) { location.replace('/admin'); return; }
  if (atConsole) {
    window.__fieBooted = true;
    await hideSplash();
    if (!developer) {
      return cloudAuth.blocked({
        title: 'This account can’t open the FIE Console',
        text: 'The console is only for the FIE developer account. Company accounts, CEOs included, use FIE at the main address.',
        onSignOut: cloudSignOut,
      });
    }
    cloudAuth.done();
    const { openConsole } = await import('./components/console.js');
    return openConsole({ email: user.email, onSignOut: cloudSignOut });
  }
  let companyId = cloud.preferredCompanyId(ctx);
  if (!companyId) {
    window.__fieBooted = true;
    await hideSplash();
    const ended = ctx.companies.find((c) => c.disabledReason === 'trial_ended' && c.memberStatus === 'active');
    if (ended) {
      return cloudAuth.blocked({
        title: 'Your 15-day trial has ended',
        text: `${ended.name}’s FIE trial is over, so it’s locked for now. Everything you entered is kept safe. ${ended.authority === 'ceo' ? 'Request full access with this same email and, once FIE approves it, your company opens again exactly as you left it.' : 'Ask your company’s CEO to request full access; once FIE approves it, everything opens again.'}`,
        action: ended.authority === 'ceo' ? { label: 'Request full access', run: async () => { await cloudAuth.register({ demo: false }); location.reload(); } } : null,
        onSignOut: cloudSignOut,
      });
    }
    if (ctx.companies.length) {
      return cloudAuth.blocked({
        title: 'Your access is paused',
        text: 'Your company’s FIE workspace is not available right now (it may have been paused, or your access removed). Contact FIE support or your company’s owner.',
        onSignOut: cloudSignOut,
      });
    }
    companyId = await cloudAuth.onboarding({ email: user.email, canCreate: ctx.canCreateCompany, canCreateOwn: ctx.canCreateOwnCompany !== false, create: (input) => cloud.createCompany(input), onSignOut: cloudSignOut });
    ctx = await cloud.loadContext();
  }

  try {
    await cloud.openWorkspace(companyId, { userId: user.id, email: user.email });
  } catch (error) {
    window.__fieBooted = true;
    await hideSplash();
    return cloudAuth.blocked({ title: 'This workspace couldn’t be opened', text: error.message, onSignOut: cloudSignOut });
  }
  cloud.installErrorReporting();
  cloud.logEvent('sign_in');
  createSyncBanner(document.body, cloud);
  createDemoStrip(view, {
    company: cloud.currentCompany(),
    companies: cloud.context()?.companies || [],
    canCreate: Boolean(cloud.context()?.canCreateCompany),
    onCreate: () => openOwnCompanyForm(),
    onSwitch: (id) => switchOrganisation(id),
  });

  session = await repo.getSession(user.email, { userId: user.id });
  if (session.user?.userId !== user.id) {
    return cloudAuth.blocked({ title: 'Your access is paused', text: 'Your account is suspended in this company. Ask its owner to reactivate it.', onSignOut: cloudSignOut });
  }
  session.organisations = ctx.companies.filter((c) => c.status === 'active' && c.memberStatus === 'active').map(companyLabel);
  store.set({ organisationId: companyId });
  document.documentElement.dataset.role = session.user.role || '';
  document.documentElement.dataset.environment = environment.name;
  applyOrganisation(companyId);
  applyShellState();
  rememberCompanyBrand();
  loadSeen(user.id);
  await refreshChrome();
  refreshMessages();
  refreshNotices();
  startFaces();
  await firstPage();
  // The splash or the sign-in screen stays until the first page is drawn,
  // so the empty app frame never shows on its own.
  cloudAuth.done();
  window.__fieBooted = true;
  hideSplash();
  if (cloudAuth.isSharedDevice()) installIdleSignOut();
  // A trial company: how many of its 15 days are left.
  const trial = ctx.companies.find((c) => c.id === companyId)?.trialUntil;
  if (trial) {
    const left = Math.max(0, Math.ceil((new Date(trial) - Date.now()) / 86400000));
    toast({ tone: left <= 3 ? 'warning' : 'info', title: `FIE trial: ${left} ${left === 1 ? 'day' : 'days'} left`, text: 'After the trial the company locks until you buy FIE. Nothing you enter is lost. To buy, sign out and choose Request access with this email, or contact the FIE team.' });
  }
}

/** On a shared device: sign out after 15 minutes without use. */
const IDLE_LIMIT = 15 * 60 * 1000;
function installIdleSignOut() {
  let last = Date.now();
  const touch = () => { last = Date.now(); };
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(type, touch, { passive: true, capture: true });
  const check = () => { if (Date.now() - last >= IDLE_LIMIT) cloudSignOut(); };
  setInterval(check, 30 * 1000);
  // A phone that slept: check as soon as it is looked at again.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}

async function boot() {
  installFigureFit();
  if (isCloud) return bootCloud();
  // The visitor demo has no sign-in: it opens as the demo company's owner.
  if (isPublicDemo && !isSignedIn()) enterVisitorDemo((await repo.getSession()).user.email);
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
  if (isPublicDemo) createVisitorDemoStrip(view);
  await firstPage();
  window.__fieBooted = true;
  hideSplash();
}

/**
 * The hero artwork grows to hold the page's header (title, tags, previous /
 * next) when that header runs taller than the artwork, as it does on phones.
 */
function fitHeroToHead(root) {
  const hero = document.querySelector('.hero-canvas');
  const head = root.querySelector('.property-head, .page-head');
  if (!hero || !head) { appEl.style.removeProperty('--hero-fit'); return () => {}; }
  const fit = () => {
    const pad = parseFloat(getComputedStyle(head).paddingBottom) || 0;
    const need = head.getBoundingClientRect().bottom - hero.getBoundingClientRect().top - pad + 24;
    appEl.style.setProperty('--hero-fit', `${Math.ceil(need)}px`);
  };
  fit();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
  ro?.observe(head);
  root.addEventListener('animationend', fit);
  return () => { ro?.disconnect(); root.removeEventListener('animationend', fit); };
}

/** The visitor demo says what it is, and offers the way out and the way in. */
function createVisitorDemoStrip(before) {
  const el = document.createElement('div');
  el.className = 'demo-strip demo-strip--visitor';
  el.setAttribute('role', 'note');
  mount(el, html`
    <span class="demo-strip__icon">${icon('sparkle', 16)}</span>
    <span class="demo-strip__text">You’re trying FIE with a made-up company. Explore freely: changes stay in this browser and nobody else sees them.</span>
    <a class="btn btn--ghost btn--sm" href="/">Exit demo</a>
    <a class="btn btn--primary btn--sm" href="/">Get FIE</a>`);
  before.parentNode.insertBefore(el, before);
  fitHeroToStrip(el);
}

/** Draw the first page (at most a few seconds' wait: a slow page then finishes in view). */
function firstPage() {
  const drawn = router.start().catch(() => {});
  return Promise.race([drawn, new Promise((resolve) => setTimeout(resolve, 6000))]);
}

boot().catch((error) => {
  console.error('[FIE] failed to start', error);
  hideSplash({ min: 0 });
  const failed = errorPage(error);
  mount(view, failed.html);
  failed.mount(view);
});
