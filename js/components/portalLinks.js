/**
 * Sending tenants their portal link. Adding a tenant sets up their sign-in
 * straight away and shows the link, ready for WhatsApp or email; an import
 * offers the same for everyone it added. The person presses Send themselves,
 * from their own WhatsApp or email. The link is the tenant's credential: it
 * works once, and the tenant chooses the PIN, so staff never know it.
 */
import { html, delegate } from '../utils/dom.js';
import { date, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { waLink, waNumber, greetingName, openWhatsAppWhenReady } from '../utils/whatsapp.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';

/** Tells an open tenant page that this tenant's portal access changed. */
export const PORTAL_CHANGED = 'fie:portal-changed';

async function makeLink(tenant) {
  const made = await repo.tenantPortal('invite', tenant.id);
  window.dispatchEvent(new CustomEvent(PORTAL_CHANGED, { detail: tenant.id }));
  return made;
}

const messageFor = (tenant, link) => `Hello ${greetingName(tenant.type === 'company' ? tenant.contactName || tenant.name : tenant.name)}, this is ${repo.currentCompanyName()}. You can now see your rent, receipts and lease online. Open this private link and choose a PIN: ${link}\n\nIt is only for you, so please don’t forward it. After the first time, sign in with your PIN.`;
const mailFor = (tenant, link) => `mailto:${encodeURIComponent(tenant.email).replace('%40', '@')}?subject=${encodeURIComponent(`Your tenant portal: ${repo.currentCompanyName()}`)}&body=${encodeURIComponent(messageFor(tenant, link).replace(/\n/g, '\r\n'))}`;

/** One tenant's link, already made: send it, or copy it. */
export function showPortalLink(tenant, made, { added = false } = {}) {
  const wa = waNumber(tenant.phone);
  const dialog = openModal({
    title: added ? `${tenant.name}’s portal is ready` : 'Their portal link',
    subtitle: `The link works once, until ${date(made.expiresAt.slice(0, 10))}. After that they sign in with their PIN.`,
    body: html`
      <p class="muted" style="margin-bottom:12px">Send it only to ${tenant.name}${tenant.phone ? ` (${tenant.phone})` : ''}. They open it and choose their own PIN.</p>
      <input class="input" style="width:100%" readonly value="${made.link}" aria-label="Portal link" data-portal-link>
      ${added ? html`<p class="meta" style="margin-top:12px">Not now? You can send a new link from their profile at any time.</p>` : ''}`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-copy-link>Copy link</button>
      ${tenant.email ? html`<a class="btn btn--${wa ? 'secondary' : 'primary'}" href="${mailFor(tenant, made.link)}" data-portal-email>${icon('mail', 14)} Email</a>` : ''}
      ${wa ? html`<a class="btn btn--primary" href="${waLink(tenant.phone, messageFor(tenant, made.link))}" target="_blank" rel="noopener" data-portal-wa>${icon('message', 14)} WhatsApp</a>` : ''}`,
  });
  const copy = dialog.element.querySelector('[data-copy-link]');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(made.link); copy.textContent = 'Copied'; } catch { dialog.element.querySelector('[data-portal-link]').select(); }
  });
  return dialog;
}

/** Make a link and show it (used by the tenant's profile). */
export async function sendPortalLink(tenant, options) {
  return showPortalLink(tenant, await makeLink(tenant), options);
}

/** After a tenant is added: their sign-in and link, without being asked. */
export async function welcomeTenant(tenant) {
  if (!repo.portalAvailable()) return;
  try { await sendPortalLink(tenant, { added: true }); } catch (e) {
    toast({ tone: 'warning', title: 'Their portal link isn’t ready', text: `${tenant.name} was added. Use “Give access” on their profile to make the link. (${e.message})`, duration: 8000 });
  }
}

/**
 * After an import: everyone it added, each with their own send buttons. A
 * tenant's link is made when it is first sent, so closing the list loses
 * nothing and no 7-day link runs out unused.
 */
export function openPortalLinkList(tenants) {
  const links = new Map();
  const linkOf = (t) => {
    if (!links.has(t.id)) links.set(t.id, makeLink(t).catch((e) => { links.delete(t.id); throw e; }));
    return links.get(t.id);
  };
  const dialog = openModal({
    title: 'Send portal links',
    subtitle: `${pluralize(tenants.length, 'tenant')} added. Each link is private to that tenant; they choose their own PIN.`,
    size: 'wide',
    body: html`<div class="list">${tenants.map((t) => html`
      <div class="list-row" data-tenant="${t.id}" style="flex-wrap:wrap">
        <span class="list-row__body"><span class="list-row__title" style="display:block">${t.name}</span><span class="list-row__sub" style="display:block" data-sent>${t.phone || t.email || ''}</span></span>
        <span class="row gap-2">
          ${waNumber(t.phone) ? html`<button class="btn btn--primary btn--sm" type="button" data-send="wa" aria-label="WhatsApp ${t.name}">${icon('message', 14)} WhatsApp</button>` : ''}
          ${t.email ? html`<button class="btn btn--secondary btn--sm" type="button" data-send="email" aria-label="Email ${t.name}">${icon('mail', 14)} Email</button>` : ''}
          <button class="btn btn--ghost btn--sm" type="button" data-send="copy" aria-label="Copy ${t.name}’s link">Copy</button>
        </span>
      </div>`)}</div>`,
    footer: html`<button class="btn btn--primary" type="button" data-modal-close>Done</button>`,
  });
  delegate(dialog.element, 'click', '[data-send]', async (_e, button) => {
    const row = button.closest('[data-tenant]');
    const t = tenants.find((x) => x.id === row.dataset.tenant);
    button.disabled = true;
    try {
      const how = button.dataset.send;
      if (how === 'wa') await openWhatsAppWhenReady(linkOf(t).then((m) => ({ phone: t.phone, text: messageFor(t, m.link) })));
      else {
        const { link } = await linkOf(t);
        if (how === 'email') window.location.href = mailFor(t, link); else await navigator.clipboard.writeText(link);
      }
      row.querySelector('[data-sent]').textContent = { wa: 'Opened in WhatsApp', email: 'Opened in your email', copy: 'Link copied' }[how];
    } catch (e) { toast({ tone: 'danger', title: 'That didn’t work', text: e.message }); }
    button.disabled = false;
  });
  return dialog;
}
