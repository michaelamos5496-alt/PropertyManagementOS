/**
 * Messages: conversations with tenants who use the tenant portal, one per
 * tenant and topic. Each person is only sent the topics their role covers,
 * for tenants at their properties.
 */
import { html, mount, $, delegate, createCleanup } from '../utils/dom.js';
import { timeAgo, date, time, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import * as messages from '../services/messages.js';
import { icon } from '../components/icons.js';
import { emptyState, avatar } from '../components/ui.js';
import { openModal } from '../components/modal.js';
import { field, options, setBusy } from '../components/formKit.js';
import { toast } from '../components/toast.js';

const { TOPICS } = messages;

/** Write to one tenant, or to everyone at a property. */
export async function openNewMessage({ orgId, tenantId = '', onSent }) {
  const inbox = messages.messageInbox();
  const topics = messages.writableTopics();
  const properties = (await repo.listProperties(orgId)).filter((p) => !p.archived);
  if (!inbox?.tenants.length) { toast({ tone: 'warning', title: 'No tenants to message yet', text: 'Give tenants access to the portal first, from their profile.' }); return; }
  const dialog = openModal({
    title: 'New message',
    subtitle: 'They read it in their tenant portal and can answer there.',
    body: html`
      <form class="form" id="message-form" novalidate>
        ${field({ name: 'to', label: 'To', control: html`<select class="input" name="to">
          <optgroup label="One tenant">${options(inbox.tenants.map((t) => [`t:${t.id}`, t.name]), `t:${tenantId}`)}</optgroup>
          <optgroup label="Everyone renting now">${options([['p:', 'All properties'], ...properties.map((p) => [`p:${p.id}`, `Everyone at ${p.name}`])], '')}</optgroup></select>` })}
        ${field({ name: 'topic', label: 'About', hint: 'This decides which colleagues see the message and the answer.', control: html`<select class="input" name="topic">${options(topics.map((t) => [t, TOPICS[t]]), topics[0])}</select>` })}
        ${field({ name: 'body', label: 'Message', control: html`<textarea class="input" name="body" rows="5" maxlength="2000"></textarea>` })}
        <p class="field__error" role="alert" data-problem></p>
      </form>`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Cancel</button><button class="btn btn--primary" type="submit" form="message-form" data-submit>Send</button>`,
  });
  const form = $('#message-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = form.elements.body.value.trim();
    const problem = $('[data-problem]', form);
    problem.textContent = body ? '' : 'Write a message first.';
    if (!body) { form.elements.body.focus(); return; }
    const to = form.elements.to.value;
    const topic = form.elements.topic.value;
    const id = to.slice(2);
    setBusy(submit, true, 'Send');
    try {
      if (to.startsWith('t:')) {
        await messages.sendMessage(id, topic, body);
        toast({ tone: 'success', title: 'Message sent' });
      } else {
        const r = await messages.sendNotice(id, topic, body);
        toast({ tone: 'success', title: `Sent to ${pluralize(r.sent, 'tenant')}`, text: r.without ? `${pluralize(r.without, 'tenant')} there can’t see it yet: no portal access.` : '', duration: 7000 });
      }
      dialog.close();
      await messages.refreshMessages();
      onSent?.(to.startsWith('t:') ? messages.threadHref(id, topic) : '#/messages');
    } catch (e) { setBusy(submit, false, 'Send'); problem.textContent = e.message; }
  });
}

const row = (t, open) => html`
  <a class="thread-row ${open ? 'is-open' : ''}" href="${messages.threadHref(t.tenantId, t.topic)}" ${open ? html`aria-current="true"` : ''}>
    ${avatar(t.tenantName, { size: 'sm', tenant: t.tenantId })}
    <span class="thread-row__body"><strong>${t.tenantName}</strong><span class="meta">${TOPICS[t.topic]} · ${timeAgo(t.at)}</span><span class="thread-row__text">${t.fromTenant ? '' : 'Office: '}${t.text}</span></span>
    ${t.unread ? html`<span class="nav-link__count nav-link__count--alert" aria-label="${t.unread} new">${t.unread}</span>` : ''}
  </a>`;

const bubbles = (thread) => (thread.messages.length ? thread.messages.map((m) => html`
  <div class="bubble ${m.fromTenant ? '' : 'bubble--office'}">
    <p>${m.text}</p>
    <span class="meta">${m.fromTenant ? thread.tenantName : m.author || 'Office'}${m.notice ? ' · sent to everyone' : ''} · ${date(m.at)}, ${time(m.at)}${!m.fromTenant && m.id <= thread.seenByTenant ? ' · Seen' : ''}</span>
  </div>`) : html`<p class="meta">No messages about this yet.</p>`);

export default async function messagesPage(ctx) {
  const { orgId, query } = ctx;
  await messages.refreshMessages();
  const inbox = messages.messageInbox();
  const canWrite = messages.writableTopics().length > 0;
  let thread = null;
  let problem = '';
  if (inbox && query.tenant && TOPICS[query.topic]) {
    try { thread = await messages.openThread(query.tenant, query.topic); await messages.refreshMessages(); } catch (e) { problem = e.message; }
  }
  const isOpen = (t) => thread && t.tenantId === thread.tenantId && t.topic === thread.topic;
  const list = () => { const rows = messages.messageInbox()?.threads || []; return rows.length ? rows.map((t) => row(t, isOpen(t))) : emptyState({ iconName: 'message', title: 'No messages yet', text: 'Messages to and from tenants about what you look after show here.' }); };

  return {
    title: 'Messages',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Messages' }],
    actions: canWrite ? [{ id: 'new-message', label: 'New message', icon: 'plus', variant: 'primary' }] : [],
    html: html`
      <section class="page-head"><div><h1 class="display page-head__title">Messages</h1>
        <p class="page-head__lede">Talk to tenants in their portal. You see the topics your role covers.</p></div></section>
      ${!inbox ? html`<div class="card">${emptyState({ iconName: 'message', title: 'Messages aren’t available', text: 'They work for real companies once FIE’s server is up to date.' })}</div>` : html`
      <div class="threads ${thread ? 'has-thread' : ''}">
        <div class="card threads__list" data-threads>${list()}</div>
        <div class="card threads__open">
          ${thread ? html`
            <div class="threads__head"><a class="btn btn--ghost btn--sm threads__back" href="#/messages">${icon('chevronLeft', 14)} All</a>
              <div><h2 class="h3">${repo.can('tenants') ? html`<a href="#/tenants/${thread.tenantId}" style="color:inherit">${thread.tenantName}</a>` : thread.tenantName}</h2><span class="meta">${TOPICS[thread.topic]}</span></div></div>
            <div class="threads__messages" data-bubbles tabindex="0" aria-label="Messages">${bubbles(thread)}</div>
            ${!thread.portal ? html`<p class="meta">Their portal access is off, so they can’t get new messages.</p>` : !thread.canReply ? html`<p class="meta">You can read this topic but not answer it.</p>` : html`
              <form class="threads__reply" data-reply novalidate>
                <label class="sr-only" for="reply">Your answer</label>
                <textarea class="input" id="reply" name="body" rows="2" maxlength="2000" placeholder="Write an answer"></textarea>
                <button class="btn btn--primary" type="submit">Send</button>
              </form>`}` : emptyState({ iconName: 'message', title: problem ? 'Can’t open this conversation' : 'Choose a conversation', text: problem })}
        </div>
      </div>`}`,
    onAction(id) { if (id === 'new-message') openNewMessage({ orgId, onSent: (href) => (location.hash === href ? ctx.reload() : ctx.navigate(href)) }); },
    mount(root) {
      const cleanup = createCleanup();
      const box = $('[data-bubbles]', root);
      const bottom = () => { if (box) box.scrollTop = box.scrollHeight; };
      bottom();
      let alive = true;
      // Only the lists are redrawn, so an answer being typed is never lost.
      const redraw = async () => {
        if (thread) {
          const key = messages.messageInbox()?.threads.find(isOpen);
          if (key && key.lastId !== thread.messages.at(-1)?.id) {
            try { const fresh = await messages.openThread(thread.tenantId, thread.topic); if (!alive) return; thread = fresh; mount(box, html`${bubbles(thread)}`); bottom(); messages.refreshMessages(); } catch { /* next time */ }
          }
        }
        const el = $('[data-threads]', root);
        if (alive && el) mount(el, html`${list()}`);
      };
      window.addEventListener(messages.MESSAGES_CHANGED, redraw);
      cleanup.add(() => { alive = false; window.removeEventListener(messages.MESSAGES_CHANGED, redraw); });
      cleanup.add(delegate(root, 'submit', '[data-reply]', async (event, form) => {
        event.preventDefault();
        const body = form.elements.body.value.trim();
        if (!body) return;
        const button = form.querySelector('button');
        button.disabled = true;
        try { await messages.sendMessage(thread.tenantId, thread.topic, body); form.elements.body.value = ''; await messages.refreshMessages(); } catch (e) { toast({ tone: 'danger', title: 'Not sent', text: e.message }); }
        button.disabled = false;
      }));
      return cleanup.run;
    },
  };
}
