/**
 * "Tenant portal" on a tenant's profile: send them their private link on
 * WhatsApp or by email, see whether they have opened it, or turn it off. Stays hidden
 * when the server has no portal (e.g. its migration hasn't been run).
 */
import { html, mount, delegate } from '../utils/dom.js';
import { timeAgo } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from './icons.js';
import { cardHead } from './ui.js';
import { confirmDialog } from './modal.js';
import { PORTAL_CHANGED, sendPortalLink } from './portalLinks.js';
import { toast } from './toast.js';
import { setBusy } from './formKit.js';
import { writableTopics, refreshMessages } from '../services/messages.js';
import { openNewMessage } from '../pages/messages.js';

const TEXT = {
  off: 'They can see what they owe, their receipts and their lease on their own phone, report repairs and message the office. Nobody else’s details, and no records they can change.',
  invited: 'Link made. They haven’t chosen their PIN yet.',
  expired: 'Their link ran out before they used it. Send a new one.',
  locked: 'Locked after too many wrong PINs. Send a new link to let them back in.',
  active: 'On.',
};

export function mountTenantPortalCard(root, { tenant }) {
  let alive = true;
  let status = null;
  const draw = () => {
    const on = status.state !== 'off';
    mount(root, html`
      ${cardHead('Tenant portal')}
      <p class="muted">${TEXT[status.state]}${status.state === 'active' ? ` ${status.lastSeen ? `Last opened ${timeAgo(status.lastSeen)}.` : ''}` : ''}</p>
      <div class="toolbar" style="margin:14px 0 0">
        <button class="btn btn--${on ? 'secondary' : 'primary'} btn--sm" type="button" data-portal-invite>${icon('message', 14)} ${on ? 'Send a new link' : 'Give access'}</button>
        ${on && writableTopics().length ? html`<button class="btn btn--secondary btn--sm" type="button" data-portal-message>Message</button>` : ''}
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
      await sendPortalLink(tenant);
    } catch (e) { problem(e); if (alive) draw(); }
  });
  const stopOff = delegate(root, 'click', '[data-portal-off]', async () => {
    if (!(await confirmDialog({ title: `Turn off the portal for ${tenant.name}?`, text: 'They are signed out and can’t open it again until you send a new link.', confirmLabel: 'Turn off', tone: 'danger' }))) return;
    try { await repo.tenantPortal('off', tenant.id); toast({ title: 'Portal turned off', tone: 'success' }); await load(); } catch (e) { problem(e); }
  });

  const stopMessage = delegate(root, 'click', '[data-portal-message]', async () => {
    await refreshMessages(); // they may have been given access a moment ago
    openNewMessage({ orgId: tenant.organisationId, tenantId: tenant.id, onSent: (href) => { location.hash = href; } });
  });
  const changed = (e) => { if (e.detail === tenant.id) load(); };
  window.addEventListener(PORTAL_CHANGED, changed);
  load();
  return () => { alive = false; stopInvite(); stopOff(); stopMessage(); window.removeEventListener(PORTAL_CHANGED, changed); };
}
