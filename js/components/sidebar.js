/**
 * Sidebar — brand, primary navigation, demo-data notice and collapse control.
 */

import { html, mount, $, $$ } from '../utils/dom.js';
import { createNavPill } from './navPill.js';
import { store } from '../utils/store.js';
import { navFor } from '../navigation.js';
import { can, isCloud } from '../services/repository.js';
import { icon } from './icons.js';
import { brandMark, brandWord } from './brand.js';

const initials = (name) => String(name || '?').replace(/\(.*?\)/g, '').split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w) && !/^(ltd|limited|plc|inc|llc|co|the|and|&)$/i.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

/*
 * The company's own logo and name head the sidebar (Settings → Edit details),
 * with a small "on FIE" underneath. Without a company yet, FIE's logo.
 */
export function createSidebar(el, { onToggle, onFeedback, isDemoCompany = () => false, company = () => null } = {}) {
  let counts = {};

  // Drops the bottom fade once the menu list is scrolled to its end (or fits).
  const markEnd = () => {
    const nav = el.querySelector('.sidebar__nav');
    if (nav) nav.classList.toggle('is-end', nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 2);
  };
  el.addEventListener('scroll', markEnd, { capture: true, passive: true });
  new ResizeObserver(markEnd).observe(el);

  function render() {
    const collapsed = document.getElementById('app')?.dataset.sidebar === 'collapsed';
    const refocus = document.activeElement?.closest?.('[data-action="toggle-sidebar"]') && el.contains(document.activeElement);
    queueMicrotask(() => { if (refocus) el.querySelector('[data-action="toggle-sidebar"]')?.focus(); });
    mount(el, html`
      ${(() => {
        const c = company();
        if (!c?.name) return html`
          <div class="sidebar__brand">
            <span class="brand-mark">${brandMark()}</span>
            <span class="brand-name" data-collapsible>${brandWord({ label: 'FIE' })}</span>
          </div>`;
        return html`
          <a class="sidebar__brand sidebar__brand--company" href="#/" title="${c.name}">
            <span class="company-mark ${c.logo ? 'has-logo' : ''}">${c.logo ? html`<img src="${c.logo}" alt="">` : html`<span aria-hidden="true">${initials(c.name)}</span>`}</span>
            <span class="company-name" data-collapsible>
              <span class="company-name__text">${c.name}</span>
              <span class="company-name__on">on ${brandWord({ label: 'FIE' })}</span>
            </span>
          </a>`;
      })()}

      <nav class="sidebar__nav" aria-label="Main navigation">
        ${navFor(can).map((section) => html`
          <div class="sidebar__section-label eyebrow" data-collapsible>${section.label}</div>
          ${section.items.map((item) => {
            const count = counts[item.id];
            return html`
              <a class="nav-link" href="${item.href}" data-nav="${item.id}" title="${item.label}">
                ${icon(item.icon, 19)}
                <span class="nav-link__label" data-collapsible>${item.label}</span>
                ${count?.value ? html`<span class="nav-link__count ${count.alert ? 'nav-link__count--alert' : ''}" aria-label="${count.value} ${count.hint || ''}">${count.value}</span>` : ''}
              </a>`;
          })}
        `)}
      </nav>

      <div class="sidebar__footer">
        ${isCloud ? html`
          ${isDemoCompany() ? html`<div class="demo-flag" title="Sankofa Homes is a fictional company for exploring FIE. Your own company is kept separately.">${icon('info', 15)}<span>Demo company: sample data.</span></div>` : ''}
          <button class="sidebar__feedback" type="button" data-action="feedback" title="Send feedback">
            ${icon('message', 18)}
            <span data-collapsible>Send feedback</span>
          </button>` : html`
        <div class="demo-flag" title="All records are fictional demonstration data. Changes last for this browser session only.">
          ${icon('info', 15)}
          <span>Demonstration data, saved in this browser only.</span>
        </div>`}
        <button class="sidebar__collapse" type="button" data-action="toggle-sidebar" aria-pressed="${collapsed}" aria-label="${collapsed ? 'Expand sidebar' : 'Collapse sidebar'}">
          ${icon('chevronLeft', 18)}
          <span data-collapsible>Collapse</span>
        </button>
      </div>
    `);
    pill?.destroy();
    pill = createNavPill($('.sidebar__nav', el));
    setActive(currentId, { animate: false });
    markEnd();
  }

  let currentId = null;
  let pill = null;
  /** Mark the current page; the highlight stretches across to it (navPill.js). */
  function setActive(id, { animate = true } = {}) {
    currentId = id;
    let current = null;
    $$('[data-nav]', el).forEach((link) => {
      if (link.dataset.nav === id) { link.setAttribute('aria-current', 'page'); current = link; }
      else link.removeAttribute('aria-current');
    });
    if (animate) pill?.moveTo(current);
    else pill?.snap(current);
  }

  function setCounts(next) {
    counts = next;
    render();
  }

  el.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="toggle-sidebar"]')) {
      onToggle?.();
    }
    if (event.target.closest('[data-action="feedback"]')) onFeedback?.();
    if (event.target.closest('.nav-link')) store.set({ navOpen: false });
  });

  render();
  return { render, setActive, setCounts };
}
