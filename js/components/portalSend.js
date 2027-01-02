/** Receipts and invoices in the tenant portal: whether the tenant can see one, and a message that points them to it. */
import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';
import { toast } from './toast.js';
import * as repo from '../services/repository.js';
import { messageInbox, sendMessage, writableTopics } from '../services/messages.js';

const maySend = () => repo.hasPortal() && (!messageInbox() || writableTopics().includes('rent'));

/** What to tell staff about this tenant's portal. `it` is "receipt" or "invoice". */
export const portalState = (state, name, it) => ({
  active: `${name} can see this ${it} in their portal.`,
  invited: `${name} will see this ${it} once they open their portal and choose a PIN.`,
  expired: `${name}’s portal link ran out. Send a new one from their profile so they can see this ${it}.`,
  locked: `${name}’s portal is locked. Send a new link from their profile so they can see this ${it}.`,
  off: `${name} doesn’t have the tenant portal. Send this ${it} another way, or give them access from their profile.`,
  unsaved: `This ${it} isn’t saved on the server yet, so ${name} can’t see it.`,
}[state] || '');

export const portalButton = () => (maySend() ? html`<button class="btn btn--secondary btn--sm" type="button" data-portal-send title="Sends the tenant a message in their portal">${icon('bell', 15)} Send in portal</button>` : '');
export const portalNote = () => (repo.hasPortal() ? html`<p class="meta no-print portal-note" data-portal-note role="status"></p>` : '');

export async function showPortalNote(root, tenantId, name, it) {
  const el = root.querySelector('[data-portal-note]');
  if (!el) return;
  const text = portalState(await repo.billDelivery(tenantId), name, it);
  if (text && el.isConnected) mount(el, html`${text}`);
}

export async function sendInPortal(button, tenantId, body, it) {
  button.disabled = true;
  try {
    await sendMessage(tenantId, 'rent', body);
    toast({ tone: 'success', title: `${it === 'receipt' ? 'Receipt' : 'Invoice'} sent`, text: 'The tenant has a message in their portal.' });
  } catch (e) {
    button.disabled = false;
    toast({ tone: 'danger', title: 'Not sent', text: e.message });
  }
}
