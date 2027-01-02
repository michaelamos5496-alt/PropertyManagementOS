/**
 * "Tenant portal" on a tenant's profile: send them their private link on
 * WhatsApp, see whether they have opened it, or turn it off. Stays hidden
 * when the server has no portal (e.g. its migration hasn't been run).
 */
import { html, mount, delegate } from '../utils/dom.js';
import { timeAgo, date } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { waLink, waNumber, greetingName } from '../utils/whatsapp.js';
import { icon } from './icons.js';
import { cardHead } from './ui.js';
import { confirmDialog, openModal } from './modal.js';
import { toast } from './toast.js';
import { setBusy } from './formKit.js';

const TEXT = {
  off: 'They can see what they owe, their receipts and their lease on their own phone. View only: nobody else’s details, and nothing they can change.',
  invited: 'Link made. They haven’t chosen their PIN yet.',
  expired: 'Their link ran out before they used it. Send a new one.',
  locked: 'Locked after too many wrong PINs. Send a new link to let them back in.',
  active: 'On.',
};

export function mountTenantPortalCard(root, { tenant, landlord }) {
  let alive = true;
  let status = null;
  const draw = () => {
    const on = status.state !== 'off';
    mount(root, html`
      ${cardHead('Tenant portal')}
      <p class="muted">${TEXT[status.state]}${status.state === 'active' ? ` ${status.lastSeen ? `Last opened ${timeAgo(status.lastSeen)}.` : ''}` : ''}</p>
      <div class="toolbar" style="margin:14px 0 0">
        <button class="btn btn--${on ? 'secondary' : 'primary'} btn--sm" type="button" data-portal-invite>${icon('message', 14)} ${on ? 'Send a new link' : 'Give access'}</button>
        ${on ? html`<button class="btn btn--ghost btn--sm" type="button" data-portal-off>Turn off</button>` : ''}
      </div>`);
    root.hidden = false;
  };
  const load = async () => {
    try { status = await repo.tenantPortal('status', tenant.id); if (alive) draw(); } catch { if (alive) root.hidden = true; }
  };
  const problem = (e) => toast({ tone: 'danger', title: 'That didn’t work', text: e.message });

  const stopInvite = delegate(root, 'click', '[data-portal-invite]', async (_e, button) => {
    if (['active', 'invited', 'locked'].includes(status.state) && !(await confirmDialog({ title: 'Send a new link?', text: 'Their old link and PIN stop working, and they choose a new PIN.', confirmLabel: 'Make a new link' }))) return;
    setBusy(button, true, 'Give access');
    try {
      const r = await repo.tenantPortal('invite', tenant.id);
      showLink(r);
      await load();
    } catch (e) { problem(e); if (alive) draw(); }
  });
  const stopOff = delegate(root, 'click', '[data-portal-off]', async () => {
    if (!(await confirmDialog({ title: `Turn off the portal for ${tenant.name}?`, text: 'They are signed out and can’t open it again until you send a new link.', confirmLabel: 'Turn off', tone: 'danger' }))) return;
    try { await repo.tenantPortal('off', tenant.id); toast({ title: 'Portal turned off', tone: 'success' }); await load(); } catch (e) { problem(e); }
  });

  function showLink(r) {
    const text = `Hello ${greetingName(tenant.type === 'company' ? tenant.contactName || tenant.name : tenant.name)}, this is ${landlord}. You can now see your rent, receipts and lease online. Open this private link and choose a PIN: ${r.link}\n\nIt is only for you, so please don’t forward it.`;
    const dialog = openModal({
      title: 'Their portal link',
      subtitle: `Works once, until ${date(r.expiresAt.slice(0, 10))}. After that they sign in with their PIN.`,
      body: html`
        <p class="muted" style="margin-bottom:12px">Send it only to ${tenant.name}${tenant.phone ? ` (${tenant.phone})` : ''}. Whoever opens it first chooses the PIN.</p>
        <input class="input" style="width:100%" readonly value="${r.link}" aria-label="Portal link" data-portal-link>`,
      footer: html`
        <button class="btn btn--secondary" type="button" data-copy-link>Copy link</button>
        ${waNumber(tenant.phone) ? html`<a class="btn btn--primary" href="${waLink(tenant.phone, text)}" target="_blank" rel="noopener">${icon('message', 14)} Send on WhatsApp</a>` : ''}`,
    });
    const copy = dialog.element.querySelector('[data-copy-link]');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(r.link); copy.textContent = 'Copied'; } catch { dialog.element.querySelector('[data-portal-link]').select(); }
    });
  }

  load();
  return () => { alive = false; stopInvite?.(); stopOff?.(); };
}
