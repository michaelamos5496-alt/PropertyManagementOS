/**
 * "I have paid" notices from tenants (migration 0023). A notice is not a
 * payment: someone with finance access checks the money arrived and records
 * it as usual; only then does the balance change and the tenant see it as
 * received. Real companies only; hidden until the migration has been run.
 */
import { cloudFunction, currentCompany, flush, syncStatus } from './cloudWorkspace.js';
import { db } from './demoDatabase.js';
import { isCloud } from './environment.js';
import { can } from './access.js';
import { navFlags } from '../navigation.js';
import { PAYMENT_METHODS } from '../data/catalog.js';
import { fromMinor } from '../utils/money.js';
import { money } from '../utils/format.js';

export const NOTICES_CHANGED = 'fie:payment-notices';
export const MISSING = { transaction_id: 'transaction ID', reference: 'reference', sender: 'sender’s name' };
const real = () => isCloud && Boolean(currentCompany()) && !currentCompany().isDemo;

let data = null;
export const noticesReady = () => Boolean(data?.level);
export const allNotices = () => data?.notices || [];
export const isOpen = (n) => !['received', 'refused'].includes(n.status);
/** Still to check by the office (not waiting for the tenant's answer). */
export const noticesToCheck = () => allNotices().filter((n) => ['waiting', 'confirming'].includes(n.status));
export const findNotice = (id) => allNotices().find((n) => n.id === id) || null;
export const noticeAmount = (n) => money(fromMinor(n.amountMinor, n.currency));
/** "transaction ID and reference", or ''. For cash the reference is who took it. */
export function missingText(n) {
  const words = n.missing.map((m) => (n.method === 'cash' && m === 'reference' ? 'who received the cash' : MISSING[m]));
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0] || '';
}

/** The payment recorded from a notice, if there is one (and it wasn't reversed). */
export const recordedFrom = (id) => db.payments.find((p) => p.noticeId === id && p.status !== 'reversed') || null;

export async function refreshNotices() {
  if (!real() || !can('finance')) { data = null; navFlags.notices = false; return false; }
  let next = data;
  try {
    next = await cloudFunction('payment_notices_list');
    // Recorded, but the connection dropped before the notice was closed: close it now.
    if (next.level >= 2 && !syncStatus().dirty) {
      const late = next.notices.filter((n) => isOpen(n) && recordedFrom(n.id));
      for (const n of late) await review(n.id, 'received', { paymentId: recordedFrom(n.id).id }).catch(() => {});
      if (late.length) next = await cloudFunction('payment_notices_list');
    }
  } catch (e) { if (e.code !== 'network' && !data) next = null; }
  const changed = JSON.stringify(next) !== JSON.stringify(data);
  data = next;
  navFlags.notices = noticesReady();
  if (changed) window.dispatchEvent(new CustomEvent(NOTICES_CHANGED));
  return changed;
}

const review = (id, action, p = {}) => cloudFunction('review_payment_notice', { p_id: id, p_action: action, p });
/** Hold a notice while recording it, so a colleague can't record it as well. */
export const claimNotice = (id, details) => review(id, 'claim', details);
export const releaseNotice = (id) => review(id, 'release').catch(() => {});
export async function finishNotice(id, paymentId) {
  await flush(); // the payment must be on the server before the tenant is told
  await review(id, 'received', { paymentId });
}
export const askTenant = (id, text) => review(id, 'ask', { text });
export const refuseNotice = (id, text) => review(id, 'refused', { text });

/** Bell entries. */
export const noticeNotifications = () => noticesToCheck().map((n) => ({
  id: `ntf-paid-${n.id}-${n.updatedAt}`, kind: n.missing.length ? 'warning' : 'info', icon: n.missing.length ? 'alert' : 'wallet', at: n.updatedAt,
  title: `${n.tenantName} says they paid ${noticeAmount(n)}`,
  text: n.missing.length ? `Missing: ${missingText(n)}. Check before you confirm.` : `${PAYMENT_METHODS[n.method].label}. Check it arrived, then confirm.`,
  href: `#/confirm-payments?notice=${n.id}`,
}));

/* ---- Photos ------------------------------------------------------------- */

export const photosAvailable = real;
const src = (data64) => `data:image/jpeg;base64,${data64}`;
/** kind: 'repair' (maintenance id) | 'payment' (notice id) | 'profile' (tenant id) */
export const tenantPhotos = async (kind, entity) => (await cloudFunction('tenant_photo_list', { p_kind: kind, p_entity: entity })).map((f) => ({ id: f.id, at: f.at, src: src(f.data) }));
export const setTenantPhoto = (tenantId, dataUrl) => cloudFunction('set_tenant_photo', { p_tenant: tenantId, p_data: dataUrl ? dataUrl.split(',')[1] : null });
