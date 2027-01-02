/**
 * Topbar — breadcrumbs, page actions, search, notifications and the
 * profile / organisation switcher.
 */

import { canGoBack, canGoForward, goBack, goForward } from '../utils/historyNav.js';
import { html, mount, $ } from '../utils/dom.js';
import { store } from '../utils/store.js';
import { timeAgo, money } from '../utils/format.js';
import { icon } from './icons.js';
import { FIE_ICON } from './brand.js';
import { avatar } from './ui.js';
import { openPopover, closeActivePopover } from './popover.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { currentTheme, toggleTheme } from '../utils/theme.js';

const NOTIFICATION_ICONS = { danger: 'alert', warning: 'wrench', info: 'calendar', success: 'checkCircle' };

export function createTopbar(el, { onSearch, onPageAction, onSwitchOrganisation, getSession, getNotifications, onSignOut, onFeedback, getCloud, onAddDemo, onCreateCompany }) {
  let breadcrumbs = [];
  let actions = [];

  const unreadCount = () => {
    const read = new Set(store.get().readNotificationIds);
    return getNotifications().filter((n) => !read.has(n.id)).length;
  };

  function render() {
    const session = getSession();
    const org = session?.organisations.find((o) => o.id === store.get().organisationId);
    const unread = unreadCount();

    mount(el, html`
      <button class="icon-btn topbar__menu" type="button" data-action="open-nav" aria-label="Open navigation" aria-controls="sidebar" aria-expanded="${store.get().navOpen}">
        ${icon('menu', 19)}
      </button>

      <div class="topbar__history" role="group" aria-label="Page history">
        <button class="icon-btn topbar__nav-btn" type="button" data-action="back" aria-label="Back" title="Back" ${canGoBack() ? '' : 'disabled'}>${icon('chevronLeft', 18)}</button>
        <button class="icon-btn topbar__nav-btn" type="button" data-action="forward" aria-label="Forward" title="Forward" ${canGoForward() ? '' : 'disabled'}>${icon('chevronRight', 18)}</button>
        <button class="icon-btn topbar__nav-btn" type="button" data-action="refresh" aria-label="Refresh" title="Refresh">${icon('refresh', 16)}</button>
      </div>

      <div class="topbar__context">
        <nav aria-label="Breadcrumb">
          <ol class="breadcrumbs">
            ${breadcrumbs.map((crumb, i) => html`
              <li>${i === breadcrumbs.length - 1
                ? html`<span aria-current="page">${crumb.label}</span>`
                : html`<a href="${crumb.href}">${crumb.label}</a>`}</li>`)}
          </ol>
        </nav>
      </div>

      <div class="topbar__actions">
        <div class="topbar__actions topbar__page-actions">
          ${actions.map((a) => html`
            <button class="btn ${a.variant === 'primary' ? 'btn--light' : 'btn--glass'} btn--sm topbar__page-action" type="button" data-page-action="${a.id}">
              ${a.icon ? icon(a.icon, 15) : ''}${a.label}
            </button>`)}
        </div>

        <button class="search-pill" type="button" data-action="search" aria-label="Search (Command K)">
          ${icon('search', 17)}
          <span class="search-pill__label">Search…</span>
          <span class="kbd" aria-hidden="true">⌘K</span>
        </button>

        <button class="icon-btn topbar__theme" type="button" data-action="theme" aria-label="${currentTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}" title="${currentTheme() === 'dark' ? 'Light mode' : 'Dark mode'}">
          ${icon(currentTheme() === 'dark' ? 'sun' : 'moon', 18)}
        </button>

        <button class="icon-btn" type="button" data-action="notifications" aria-haspopup="dialog" aria-expanded="false" aria-label="Notifications${unread ? `, ${unread} unread` : ''}">
          ${icon('bell', 18)}
          ${unread ? html`<span class="icon-btn__dot" aria-hidden="true"></span>` : ''}
        </button>

        <span class="topbar__divider" aria-hidden="true"></span>

        <button class="profile-pill" type="button" data-action="profile" aria-haspopup="dialog" aria-expanded="false" aria-label="Account and organisation">
          ${avatar(session?.user.name || '', { size: 'sm', photo: session?.user.photo })}
          <span class="profile-pill__text">
            <span class="profile-pill__name">${session?.user.name}</span>
            <span class="profile-pill__org">${session?.user.roleLabel || org?.shortName || ''}</span>
          </span>
          ${icon('chevronDown', 15)}
        </button>
      </div>
    `);
  }

  /* ---- Popovers ---- */

  function notificationsContent() {
    const read = new Set(store.get().readNotificationIds);
    const items = getNotifications();
    const unread = items.filter((n) => !read.has(n.id)).length;
    return html`
      <div class="popover__head">
        <span class="popover__title">Notifications ${unread ? html`<span class="badge badge--accent badge--plain">${unread} new</span>` : ''}</span>
        ${unread ? html`<button class="btn btn--ghost btn--sm" type="button" data-notif-action="read-all">Mark all as read</button>` : ''}
      </div>
      <div class="popover__section">
        ${items.length ? items.map((n) => html`
          <a class="notification ${read.has(n.id) ? '' : 'is-unread'}" href="${n.href}" data-notification="${n.id}">
            <span class="list-row__icon list-row__icon--${n.kind}">${icon(n.icon === 'message' || n.icon === 'wallet' ? n.icon : n.icon === 'alert' ? 'alert' : NOTIFICATION_ICONS[n.kind] || 'info', 16)}</span>
            <span class="notification__body">
              <span class="notification__title" style="display:block">${n.title}</span>
              <span class="notification__text" style="display:block">${n.text}${n.amount ? html` · <span class="num">${money(n.amount)}</span>` : ''}</span>
              <span class="notification__time" style="display:block">${timeAgo(n.at)}</span>
            </span>
          </a>`) : html`<p class="meta" style="padding:16px">You're all caught up.</p>`}
      </div>`;
  }

  function openNotifications(trigger) {
    const pop = openPopover(trigger, {
      content: notificationsContent(),
      width: 380,
      label: 'Notifications',
      onOpen: (api) => {
        api.el.addEventListener('click', (event) => {
          const readAll = event.target.closest('[data-notif-action="read-all"]');
          const item = event.target.closest('[data-notification]');
          if (readAll) {
            store.set({ readNotificationIds: getNotifications().map((n) => n.id) });
            api.el.innerHTML = String(notificationsContent());
            render();
            toast({ title: 'All notifications marked as read', tone: 'success', duration: 2400 });
          } else if (item) {
            const ids = new Set(store.get().readNotificationIds);
            ids.add(item.dataset.notification);
            store.set({ readNotificationIds: [...ids] });
            api.close({ restoreFocus: false });
            render();
          }
        });
      },
    });
    return pop;
  }

  function profileContent() {
    const session = getSession();
    const currentOrg = store.get().organisationId;
    const cloudInfo = getCloud?.() || null;
    return html`
      <div class="popover__head" style="justify-content:flex-start">
        ${avatar(session.user.name, { size: 'lg', photo: session.user.photo })}
        <div style="min-width:0">
          <div class="popover__title">${session.user.name}</div>
          <div class="meta truncate">${session.user.email || session.user.jobTitle || ''}</div>
          ${session.user.roleLabel ? html`<div class="meta truncate">${session.user.roleLabel}${session.user.scope === 'assigned' ? ` · ${session.user.propertyIds.length} ${session.user.propertyIds.length === 1 ? 'property' : 'properties'}` : ' · All properties'}</div>` : ''}
        </div>
      </div>
      <div class="popover__section">
        <div class="popover__label eyebrow">Organisation</div>
        ${session.organisations.map((o) => html`
          <button class="menu-item" type="button" data-org="${o.id}" aria-pressed="${o.id === currentOrg}" ${session.organisations.length === 1 ? 'disabled style="opacity:1;cursor:default"' : ''}>
            <span class="avatar avatar--sm avatar--square avatar--logo" style="--avatar-bg:${o.avatarBg}" aria-hidden="true"><img src="${o.logo || FIE_ICON}" alt=""></span>
            <span class="grow">
              <span style="display:block">${o.name}</span>
              <span class="meta">${o.demo ? 'Demo company' : o.pilot ? 'Your company' : o.client ? 'Client' : 'Sample data'} · ${o.role} · ${o.currency}</span>
            </span>
            ${o.id === currentOrg && session.organisations.length > 1 ? html`<span class="menu-item__end">${icon('check', 16)}</span>` : ''}
          </button>`)}
      </div>
      <div class="popover__section">
        ${session.user.id ? html`<a class="menu-item" href="#/team/${session.user.id}">${icon('shield', 17)} My role &amp; access</a>` : ''}
        <a class="menu-item" href="#/settings">${icon('settings', 17)} Settings</a>
        ${onFeedback ? html`<button class="menu-item" type="button" data-profile-action="feedback">${icon('message', 17)} Send feedback</button>` : ''}
        ${cloudInfo?.canCreate && !cloudInfo.hasOwnCompany ? html`<button class="menu-item" type="button" data-profile-action="create-company">${icon('building', 17)} Set up your company</button>` : ''}
        ${cloudInfo?.canCreate && !cloudInfo.hasDemo ? html`<button class="menu-item" type="button" data-profile-action="add-demo">${icon('plus', 17)} Add a demo company to explore</button>` : ''}
        <button class="menu-item" type="button" data-profile-action="shortcuts">${icon('help', 17)} Keyboard shortcuts</button>
        <button class="menu-item" type="button" data-profile-action="signout">${icon('logout', 17)} Sign out or switch account</button>
      </div>`;
  }

  function openProfile(trigger) {
    openPopover(trigger, {
      content: profileContent(),
      width: 320,
      label: 'Account',
      onOpen: (api) => {
        api.el.addEventListener('click', (event) => {
          const orgBtn = event.target.closest('[data-org]');
          const action = event.target.closest('[data-profile-action]');
          if (event.target.closest('a[href]')) api.close({ restoreFocus: false });
          if (orgBtn) {
            api.close({ restoreFocus: false });
            if (orgBtn.dataset.org !== store.get().organisationId) onSwitchOrganisation(orgBtn.dataset.org);
          }
          if (action?.dataset.profileAction === 'shortcuts') {
            api.close({ restoreFocus: false });
            openShortcuts();
          }
          if (action?.dataset.profileAction === 'feedback') {
            api.close({ restoreFocus: false });
            onFeedback?.();
          }
          if (action?.dataset.profileAction === 'create-company') {
            api.close({ restoreFocus: false });
            onCreateCompany?.();
          }
          if (action?.dataset.profileAction === 'add-demo') {
            api.close({ restoreFocus: false });
            onAddDemo?.();
          }
          if (action?.dataset.profileAction === 'signout') {
            api.close({ restoreFocus: false });
            onSignOut?.();
          }
        });
      },
    });
  }

  function openShortcuts() {
    const row = (keys, label) => html`<div class="setting-row"><span class="muted">${label}</span><span class="row gap-1">${keys.map((k) => html`<span class="kbd" style="opacity:.8">${k}</span>`)}</span></div>`;
    openModal({
      title: 'Keyboard shortcuts',
      body: html`
        ${row(['⌘', 'K'], 'Open search')}
        ${row(['/'], 'Open search')}
        ${row(['['], 'Collapse or expand the sidebar')}
        ${row(['G', 'O'], 'Go to Overview')}
        ${row(['G', 'P'], 'Go to Properties')}
        ${row(['Esc'], 'Close dialogs and menus')}`,
    });
  }

  /**
   * An installed app has no browser refresh button. Changes on their way are
   * saved first; without a connection the page stays (reloading would leave
   * an empty window).
   */
  async function refresh(button) {
    if (button.disabled) return;
    button.disabled = true;
    button.classList.add('is-busy');
    if (navigator.onLine) await getCloud?.()?.flush?.();
    const unsaved = getCloud?.()?.syncStatus?.();
    if (!navigator.onLine || (unsaved?.dirty && unsaved.status !== 'conflict')) {
      button.disabled = false;
      button.classList.remove('is-busy');
      toast({ title: 'Not refreshed', text: navigator.onLine ? 'Your last change isn’t saved yet. FIE keeps trying; refresh again in a moment.' : 'You’re offline. Check your internet connection and try again.', tone: 'warning' });
      return;
    }
    if (location.hash.length < 2) history.replaceState(history.state, '', `${location.pathname}${location.search}#/`); // stay in the app, not the website
    location.reload();
  }

  /* ---- Events ---- */

  el.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    const pageAction = event.target.closest('[data-page-action]')?.dataset.pageAction;
    if (pageAction) onPageAction(pageAction, event.target.closest('[data-page-action]'));
    if (action === 'back') goBack();
    if (action === 'forward') goForward();
    if (action === 'refresh') refresh(event.target.closest('[data-action]'));
    if (action === 'search') onSearch();
    if (action === 'theme') {
      const next = toggleTheme();
      const btn = event.target.closest('[data-action]');
      btn.innerHTML = String(icon(next === 'dark' ? 'sun' : 'moon', 18));
      btn.setAttribute('aria-label', next === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      btn.title = next === 'dark' ? 'Light mode' : 'Dark mode';
    }
    if (action === 'notifications') openNotifications(event.target.closest('[data-action]'));
    if (action === 'profile') openProfile(event.target.closest('[data-action]'));
    if (action === 'open-nav') store.set({ navOpen: true });
  });

  /* Condense into a light glass bar once content scrolls beneath it. */
  let ticking = false;
  const updateCondensed = () => {
    ticking = false;
    const hero = $('.hero-canvas');
    const threshold = (hero?.offsetHeight || 300) - el.offsetHeight - 24;
    el.classList.toggle('is-condensed', window.scrollY > threshold);
  };
  window.addEventListener('scroll', () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(updateCondensed);
    }
  }, { passive: true });

  return {
    render,
    update({ breadcrumbs: nextCrumbs = [], actions: nextActions = [] }) {
      breadcrumbs = nextCrumbs;
      actions = nextActions;
      closeActivePopover();
      render();
      updateCondensed();
    },
    refresh: updateCondensed,
    openShortcuts,
  };
}
