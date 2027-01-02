/**
 * Messages with tenants (the other side is the tenant portal). Real companies
 * only. The server decides which conversations a person is sent, from the
 * topic, their role and their properties (migration 0022); until that has
 * been run, Messages stays hidden.
 */
import { cloudMessages, currentCompany } from './cloudWorkspace.js';
import { isCloud } from './environment.js';
import { navFlags } from '../navigation.js';

export const MESSAGES_CHANGED = 'fie:messages';
export const TOPICS = { general: 'General', rent: 'Rent & payments', repair: 'Repairs', lease: 'Lease' };

let inbox = null;
export const messageInbox = () => inbox;
export const unreadMessages = () => (inbox?.threads || []).reduce((n, t) => n + t.unread, 0);
export const threadHref = (tenantId, topic) => `#/messages?tenant=${encodeURIComponent(tenantId)}&topic=${topic}`;
/** Topics this person may write about. */
export const writableTopics = () => Object.keys(TOPICS).filter((t) => (inbox?.topics?.[t] || 0) >= 2);

/** Ask the server for the conversations. Returns true if anything changed. */
export async function refreshMessages() {
  if (!isCloud || !currentCompany() || currentCompany().isDemo) return false;
  let next = inbox;
  try { next = await cloudMessages('message_threads'); } catch (e) { if (e.code !== 'network' && !inbox) next = null; }
  const changed = JSON.stringify(next) !== JSON.stringify(inbox);
  inbox = next;
  navFlags.messages = Boolean(inbox && Object.values(inbox.topics || {}).some((level) => level > 0));
  if (changed) window.dispatchEvent(new CustomEvent(MESSAGES_CHANGED));
  return changed;
}

export const openThread = (tenantId, topic) => cloudMessages('message_thread', { p_tenant: tenantId, p_topic: topic });
export const sendMessage = (tenantId, topic, body) => cloudMessages('send_message', { p_tenant: tenantId, p_topic: topic, p_body: body });
export const sendNotice = (propertyId, topic, body) => cloudMessages('send_notice', { p_property: propertyId || null, p_topic: topic, p_body: body });

/** Bell entries for conversations with something new from the tenant. */
export const messageNotifications = () => (inbox?.threads || []).filter((t) => t.unread).map((t) => ({
  id: `ntf-msg-${t.tenantId}-${t.topic}-${t.lastId}`, kind: 'info', icon: 'message', at: t.at,
  title: `Message from ${t.tenantName}`, text: `${TOPICS[t.topic]}: ${t.text}`, href: threadHref(t.tenantId, t.topic),
}));
