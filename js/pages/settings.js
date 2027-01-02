/**
 * Settings — organisation profile, interface preferences, and the honest
 * state of data and integrations in Phase 1.
 */

import { openPayToForm, payToLines } from '../components/payToForm.js';
import { html, delegate, createCleanup } from '../utils/dom.js';
import { number, timeAgo, currency } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { store } from '../utils/store.js';
import { config } from '../config.js';
import { icon } from '../components/icons.js';
import { badge } from '../components/ui.js';
import { toast } from '../components/toast.js';
import { confirmDialog } from '../components/modal.js';
import { THEME_CHOICES, themeChoice, setThemeChoice } from '../utils/theme.js';
import { openCompanyProfileForm } from '../components/companyProfileForm.js';
import { openCompanyCurrencyForm } from '../components/companyCurrencyForm.js';

export default async function settingsPage(ctx) {
  const { orgId, session } = ctx;
  const org = session.organisations.find((o) => o.id === orgId);
  const prefs = store.get();
  const payTo = repo.companyProfile(orgId)?.payTo || {};
  const data = await repo.getDataStatus();
  const kb = Math.round(data.bytes / 1024);

  const toggle = (name, checked, label) => html`
    <label class="switch">
      <input type="checkbox" role="switch" data-pref="${name}" ${checked ? 'checked' : ''} aria-label="${label}">
      <span class="switch__track"></span><span class="switch__thumb"></span>
    </label>`;

  return {
    title: 'Settings',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Settings' }],
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">${org?.name} · ${org?.role}</p>
          <h1 class="display page-head__title">Settings</h1>
        </div>
      </section>

      <div class="settings-layout">
        <nav class="settings-nav" aria-label="Settings sections">
          <a class="nav-link" href="#settings-org" data-scroll="settings-org">${icon('building', 18)} Organisation</a>
          <a class="nav-link" href="#settings-pay" data-scroll="settings-pay">${icon('wallet', 18)} How tenants pay</a>
          <a class="nav-link" href="#settings-prefs" data-scroll="settings-prefs">${icon('sliders', 18)} Preferences</a>
          <a class="nav-link" href="#settings-data" data-scroll="settings-data">${icon('database', 18)} Data &amp; integrations</a>
          <a class="nav-link" href="#settings-about" data-scroll="settings-about">${icon('info', 18)} About</a>
        </nav>

        <div class="stack gap-4">
          <article class="card" id="settings-org">
            <div class="card__head"><h2 class="card__title">Organisation</h2>${org?.plan ? badge(`${org.plan} plan`, 'accent') : ''}${org && repo.canEditCompanyProfile() ? html`<button class="btn btn--secondary btn--sm ml-auto" type="button" data-edit-company>${icon('edit', 14)} Edit details</button>` : ''}</div>
            <dl class="kv">
              <dt>Logo</dt><dd>${org?.logo ? html`<img class="settings-logo" src="${org.logo}" alt="${org.name} logo">` : html`<span class="subtle">None yet, so the FIE logo is shown${repo.canEditCompanyProfile() ? '. Add yours to replace it, also on receipts and statements' : ''}</span>`}</dd>
              <dt>Name</dt><dd>${org?.name}</dd>
              <dt>Head office</dt><dd>${org?.address || [org?.city, 'Ghana'].filter(Boolean).join(', ')}</dd>
              ${org?.phone ? html`<dt>Phone</dt><dd>${org.phone}</dd>` : ''}
              ${org?.email ? html`<dt>Email</dt><dd>${org.email}</dd>` : ''}
              ${org?.website ? html`<dt>Website</dt><dd><a href="${org.website}" target="_blank" rel="noopener noreferrer">${org.website.replace(/^https?:\/\//, '')}</a></dd>` : ''}
              ${org?.tagline ? html`<dt>Tagline</dt><dd>${org.tagline}</dd>` : ''}
              <dt>Registration number</dt><dd>${org?.registrationNumber || html`<span class="muted">None yet</span>`}</dd>
              <dt>Currency</dt><dd>${currency().name} (${currency().code}, ${currency().symbol})${org && repo.canChangeCurrency() ? html` <button class="btn btn--ghost btn--sm" type="button" data-change-currency>Change</button>` : ''}</dd>
              <dt>Data</dt><dd>${data.cloud ? (data.company?.isDemo ? 'Demo company: fictional sample data' : 'Your company’s own records, kept in FIE’s secure database') : org?.client ? 'Client portfolio from its published listings; units, tenants and payments are demonstration data' : 'Demonstration data'}</dd>
              <dt>Your role</dt><dd>${org?.role}${session.user.scope ? ` · ${session.user.scope === 'assigned' ? `${session.user.propertyIds.length} ${session.user.propertyIds.length === 1 ? 'property' : 'properties'}` : 'all properties'}` : ''}${session.user.id ? html` · <a href="#/team/${session.user.id}">See what you can access</a>` : ''}</dd>
              <dt>Signed in as</dt><dd>${session.user.name} · ${session.user.email}</dd>
            </dl>
            ${repo.can('team', 'manage')
              ? html`<div class="notice" style="margin-top:20px">${icon('shield', 16)}<span>Add team members, change their roles and choose which properties they can see in <a href="#/team">Team &amp; access</a>. Company details on receipts and statements are edited above.</span></div>`
              : html`<div class="notice" style="margin-top:20px">${icon('info', 16)}<span>Your role and properties are set by an owner or portfolio manager.</span></div>`}
          </article>

          <article class="card" id="settings-pay">
            <div class="card__head"><h2 class="card__title">How tenants pay</h2>${org && repo.canEditCompanyProfile() ? html`<button class="btn btn--secondary btn--sm ml-auto" type="button" data-edit-payto>${icon('edit', 14)} Edit</button>` : ''}</div>
            ${payToLines(payTo).length ? html`<dl class="kv">${payToLines(payTo).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>` : html`<p class="subtle">Nothing added yet. Add your Mobile Money or bank details and tenants see them when they press Make a payment in their portal.</p>`}
          </article>

          <article class="card" id="settings-prefs">
            <div class="card__head"><h2 class="card__title">Preferences</h2></div>
            <div class="setting-row">
              <div><div class="setting-row__title">Appearance</div><div class="setting-row__text">Light, dark, or follow this device’s setting. Saved on this device.</div></div>
              <div class="segmented" role="group" aria-label="Appearance">
                ${THEME_CHOICES.map((t) => html`<button class="segmented__option" type="button" data-theme-choice="${t.id}" aria-pressed="${themeChoice() === t.id}">${t.label}</button>`)}
              </div>
            </div>
            <div class="setting-row">
              <div><div class="setting-row__title">Collapse the sidebar</div><div class="setting-row__text">Show icons only to give the workspace more room. Shortcut: [</div></div>
              ${toggle('sidebarCollapsed', prefs.sidebarCollapsed, 'Collapse the sidebar')}
            </div>
            <div class="setting-row">
              <div><div class="setting-row__title">Motion and transparency</div><div class="setting-row__text">FIE follows your system settings for reduced motion, reduced transparency and increased contrast.</div></div>
              ${badge('Follows system', '')}
            </div>
            <div class="setting-row">
              <div><div class="setting-row__title">Clear saved interface preferences</div><div class="setting-row__text">Resets the sidebar, selected organisation and read notifications stored in this browser.</div></div>
              <button class="btn btn--secondary btn--sm" type="button" data-action="clear-prefs">Clear</button>
            </div>
          </article>

          <article class="card" id="settings-data">
            <div class="card__head"><h2 class="card__title">Data &amp; integrations</h2></div>
            ${data.cloud ? cloudRows(data) : demoRows(data, kb)}
            ${data.canReset ? html`<div class="setting-row">
              <div><div class="setting-row__title">${data.cloud ? 'Reset this demo company' : 'Reset demonstration data'}</div><div class="setting-row__text">${data.cloud ? `Regenerate ${data.company?.name || 'the demo company'} with fresh sample records. Only this demo company is affected; your real company is not touched.` : 'Discard everything you have added or changed in this browser and regenerate the sample portfolio.'}</div></div>
              <button class="btn btn--secondary btn--sm" type="button" data-action="reset-data">${icon('refresh', 14)} Reset</button>
            </div>` : ''}
          </article>

          <article class="card" id="settings-about">
            <div class="card__head"><h2 class="card__title">About</h2></div>
            <dl class="kv">
              <dt>Product</dt><dd>${config.appName}</dd>
              <dt>Version</dt><dd class="num">${config.version}</dd>
              <dt>Release</dt><dd>${config.phase}</dd>
              <dt>Built with</dt><dd>HTML, CSS and JavaScript modules. No frameworks.</dd>
            </dl>
          </article>
        </div>
      </div>`,
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-edit-company]', () => { if (org) openCompanyProfileForm({ org }); }));
      cleanup.add(delegate(root, 'click', '[data-edit-payto]', () => openPayToForm({ orgId, payTo })));
      cleanup.add(delegate(root, 'click', '[data-change-currency]', () => { if (org) openCompanyCurrencyForm({ org }); }));
      cleanup.add(delegate(root, 'change', '[data-pref]', (_e, el) => {
        store.set({ [el.dataset.pref]: el.checked });
        toast({ title: 'Preference saved', text: 'Stored in this browser.', tone: 'success', duration: 2200 });
      }));
      const syncTheme = () => root.querySelectorAll('[data-theme-choice]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeChoice === themeChoice())));
      cleanup.add(delegate(root, 'click', '[data-theme-choice]', (_e, el) => { setThemeChoice(el.dataset.themeChoice); syncTheme(); }));
      window.addEventListener('fie:theme', syncTheme);
      cleanup.add(() => window.removeEventListener('fie:theme', syncTheme));
      cleanup.add(delegate(root, 'click', '[data-scroll]', (event, el) => {
        event.preventDefault(); // keep the hash route intact
        document.getElementById(el.dataset.scroll)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));
      cleanup.add(delegate(root, 'click', '[data-action]', async (_e, el) => {
        if (el.dataset.action === 'reset-data') {
          const ok = await confirmDialog(data.cloud
            ? { title: 'Reset this demo company?', text: 'Every change made in this demo company, by anyone in it, will be replaced with fresh sample data. Your real company is not affected.', confirmLabel: 'Reset demo company', tone: 'danger' }
            : { title: 'Reset demonstration data?', text: 'Every property, building, floor, room, payment and request you added or changed in this browser will be discarded. This cannot be undone.', confirmLabel: 'Reset data', tone: 'danger' });
          if (ok) {
            try {
              await repo.resetDemoData();
              window.location.reload();
            } catch (error) {
              toast({ title: 'Couldn’t reset', text: error.message, tone: 'danger' });
            }
          }
        }
        if (el.dataset.action === 'reload') window.location.reload();
        if (el.dataset.action === 'clear-prefs') {
          const ok = await confirmDialog({ title: 'Clear saved preferences?', text: 'The page will reload with default interface settings.', confirmLabel: 'Clear and reload' });
          if (ok) {
            localStorage.removeItem('estateos.ui.v1');
            window.location.reload();
          }
        }
      }));
      return cleanup.run;
    },
  };
}

const SYNC_LABEL = { saved: ['Saved', 'success'], saving: ['Saving…', ''], offline: ['Not saved yet', 'warning'], conflict: ['Reload needed', 'danger'], error: ['Not saving', 'danger'] };

function cloudRows(data) {
  const [label, tone] = SYNC_LABEL[data.status] || ['Saved', 'success'];
  return html`
    <div class="setting-row">
      <div><div class="setting-row__title">Where your data is kept</div><div class="setting-row__text">${data.company?.isDemo ? 'Sample data for exploring FIE, kept separately from your real company. ' : ''}Records for ${data.company?.name || 'this company'} are saved to FIE’s secure database and are visible only to people you add to this company.${data.savedAt ? ` Last saved ${timeAgo(data.savedAt)}.` : ''}</div>${data.error ? html`<div class="notice notice--warning" style="margin-top:10px">${icon('alert', 16)}<span>${data.error}</span>${data.status === 'conflict' || data.status === 'error' ? html` <button class="btn btn--secondary btn--sm" type="button" data-action="reload">Reload</button>` : ''}</div>` : ''}</div>
      ${badge(label, tone)}
    </div>
    <div class="setting-row">
      <div><div class="setting-row__title">Environment</div><div class="setting-row__text">${['pilot', 'production'].includes(config.environment) ? 'Live. Use “Send feedback” in the menu to report anything that goes wrong.' : 'Test version (development): FIE is still being built and tested on this site.'}</div></div>
      ${badge(['pilot', 'production'].includes(config.environment) ? 'Live' : 'Development', ['pilot', 'production'].includes(config.environment) ? 'success' : 'warning')}
    </div>`;
}

function demoRows(data, kb) {
  return html`
    <div class="setting-row">
      <div><div class="setting-row__title">Data source</div><div class="setting-row__text">Fictional demonstration data, saved in this browser’s local storage (${number(kb)} KB${data.savedAt ? `, last saved ${timeAgo(data.savedAt)}` : ''}). Properties, buildings, floors, rooms, payments and requests you add survive a refresh, but stay on this device only and are not backed up or shared.</div>${data.lastError ? html`<div class="notice notice--warning" style="margin-top:10px">${icon('alert', 16)}<span>${data.lastError}</span></div>` : ''}</div>
      ${badge(data.lastError ? 'Not saving' : 'Demonstration data', 'warning')}
    </div>`;
}
