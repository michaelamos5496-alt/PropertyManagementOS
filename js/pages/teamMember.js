/**
 * A team member's profile: role, what it lets them do, the properties in
 * their charge, account details and history. Everyone can open their own
 * profile; owners and portfolio managers can open and change anyone's.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { date, timeAgo, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { avatar, badge, emptyState, cardHead, ACTIVITY_ICONS } from '../components/ui.js';
import { openMemberForm, openMemberStatusDialog, openAssignPropertiesDialog, openSetupCodeDialog, openResetLinkDialog, openMemberAccessDialog, accessList } from '../components/teamForms.js';
import { toast } from '../components/toast.js';
import { signInAs } from '../components/signIn.js';
import { confirmDialog } from '../components/modal.js';
import { cropAndSave } from '../components/tenantPhotos.js';

const kv = (rows) => html`<dl class="kv">${rows.filter((r) => r && r[1]).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;

export default async function teamMemberPage(ctx) {
  const { orgId } = ctx;
  const [m, catalog, allProperties] = await Promise.all([repo.getMember(ctx.params.id), repo.listRoles(), repo.listProperties(orgId)]);
  if (!m) {
    return {
      title: 'Team member not found',
      breadcrumbs: [{ label: 'Team & access', href: '#/team' }, { label: 'Not found' }],
      html: html`<div class="card">${emptyState({ iconName: 'users', title: 'This team member was not found', action: html`<a class="btn btn--secondary" href="#/team">Back to the team</a>` })}</div>`,
    };
  }
  const manage = repo.can('team', 'manage');
  const active = m.status === 'active';

  const edit = () => openMemberForm({ orgId, member: m, onSaved: () => ctx.reload() });
  const changeStatus = () => openMemberStatusDialog({ member: m, onSaved: () => ctx.reload() });
  const switchTo = async () => {
    const ok = await confirmDialog({
      title: `Sign in as ${m.name}?`,
      text: `Demonstration: you’ll be signed out and FIE reopens as ${m.name} (${m.roleLabel}), showing only what they can see. Sign out to come back.`,
      confirmLabel: `Sign in as ${m.name.split(' ')[0]}`,
    });
    if (ok) signInAs(m.email);
  };

  const pinMember = repo.isCloud && m.signIn === 'pin' && m.userId;
  const newCode = async () => {
    const ok = await confirmDialog({
      title: `New setup link for ${m.name}?`,
      text: `For a forgotten PIN, or if someone else used their link. Their current PIN stops working, and anyone signed in as them is signed out straight away. They open the new link and choose a new PIN.`,
      confirmLabel: 'Make a new link',
    });
    if (!ok) return;
    try { openSetupCodeDialog(await repo.newSetupCode(m.id)); ctx.reload(); } catch (error) { toast({ tone: 'warning', title: 'No link made', text: error.message }); }
  };
  const emailMember = repo.isCloud && m.signIn !== 'pin' && m.userId;
  const resetLink = async () => {
    const ok = await confirmDialog({
      title: `Make a password reset link for ${m.name}?`,
      text: `For when the “Forgot password?” email doesn’t reach them. You send them the link yourself; they choose a new password. Their current password keeps working until they do.`,
      confirmLabel: 'Make a link',
    });
    if (!ok) return;
    try { openResetLinkDialog(await repo.passwordResetLink(m.id)); } catch (error) { toast({ tone: 'warning', title: 'No link made', text: error.message }); }
  };
  const remove = async () => {
    const ok = await confirmDialog({
      title: `Remove ${m.name} from the company?`,
      text: `They lose access straight away, on every device${m.signIn === 'pin' ? ', and their PIN stops working for good' : ''}. Nothing they did is changed or deleted: their payments, repairs, notes, feedback and activity entries all stay, with their name on them. To bring them back later you’d add them again. (Suspend instead if it might be temporary.)`,
      confirmLabel: `Remove ${m.name.split(' ')[0]}`,
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await repo.removeMember(m.id);
      toast({ tone: 'success', title: `${m.name} removed`, text: 'They can no longer sign in to this company.' });
      location.hash = '#/team';
    } catch (error) { toast({ tone: 'warning', title: 'Not removed', text: error.message }); }
  };
  const unlock = async () => {
    try { await repo.unlockMember(m.id); toast({ tone: 'success', title: `${m.name} unlocked`, text: 'They can sign in with their PIN again.' }); ctx.reload(); } catch (error) { toast({ tone: 'warning', title: 'Not unlocked', text: error.message }); }
  };

  // 320 px prints sharply at the card's 29 mm.
  const savePhoto = async (dataUrl) => {
    await repo.setMemberPhoto(m.id, dataUrl);
    toast({ tone: 'success', title: dataUrl ? 'Photo saved' : 'Photo removed', text: m.name });
    ctx.reload();
  };
  const removePhoto = async () => {
    if (!(await confirmDialog({ title: `Remove the photo of ${m.name}?`, text: 'Their initials are shown instead, on their ID card too.', confirmLabel: 'Remove', tone: 'danger' }))) return;
    try { await savePhoto(null); } catch (error) { toast({ tone: 'warning', title: 'Not removed', text: error.message }); }
  };

  const actions = manage ? [
    // Demo only: with real accounts nobody can open another person's account.
    ...(active && !m.isYou && !repo.isCloud ? [{ id: 'switch', label: 'Sign in as them', icon: 'swap' }] : []),
    ...(pinMember && m.locked && !m.isYou ? [{ id: 'unlock', label: 'Unlock', icon: 'restore' }] : []),
    ...(pinMember && active && !m.isYou ? [{ id: 'code', label: 'New setup link', icon: 'lock' }] : []),
    ...(emailMember && active && !m.isYou ? [{ id: 'reset', label: 'Password reset link', icon: 'lock' }] : []),
    ...(!m.isYou ? [{ id: 'status', label: active ? 'Suspend' : 'Reactivate', icon: active ? 'lock' : 'restore' }] : []),
    ...(!m.isYou && repo.canRemoveMember(m.id) ? [{ id: 'remove', label: 'Remove', icon: 'trash' }] : []),
    { id: 'edit', label: 'Edit', icon: 'edit', variant: 'primary' },
  ] : [];

  const properties = m.scope === 'assigned' ? m.properties : allProperties.map((p) => ({ id: p.id, name: p.name, area: p.area }));
  const canOpenProperty = (id) => repo.canSeeProperty(id);
  // Owners and portfolio managers always see everything; anyone else's properties can be changed here.
  const editProps = manage && !['owner', 'manager'].includes(m.role);

  const addProperties = () => openAssignPropertiesDialog({ orgId, member: m, onSaved: () => ctx.reload() });
  const removeProperty = async (id) => {
    const p = m.properties.find((x) => x.id === id);
    if (!p) return;
    const last = m.properties.length === 1;
    const ok = await confirmDialog({
      title: `Remove ${p.name} from ${m.name}?`,
      text: last
        ? `It’s the only property in their charge, so they won’t see any property, tenant or maintenance request until you add another.`
        : `They’ll no longer see ${p.name}, its rooms, tenants or maintenance. Anything they recorded there keeps their name.`,
      confirmLabel: 'Remove property',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await repo.assignProperties(m.id, { propertyIds: m.propertyIds.filter((x) => x !== id) });
      toast({ tone: 'success', title: `${p.name} removed`, text: `${m.name} is now in charge of ${last ? 'no properties' : pluralize(m.properties.length - 1, 'property', 'properties')}.` });
      ctx.reload();
    } catch (error) {
      toast({ tone: 'warning', title: 'Not changed', text: error.message });
    }
  };
  const allPropertiesAccess = async () => {
    const ok = await confirmDialog({
      title: `Give ${m.name} every property?`,
      text: `They’ll see all ${pluralize(allProperties.length, 'property', 'properties')}, within what their role (${m.roleLabel}) allows.`,
      confirmLabel: 'Give all properties',
    });
    if (!ok) return;
    try {
      await repo.assignProperties(m.id, { scope: 'all' });
      toast({ tone: 'success', title: `${m.name} now sees every property` });
      ctx.reload();
    } catch (error) {
      toast({ tone: 'warning', title: 'Not changed', text: error.message });
    }
  };

  return {
    title: m.name,
    hero: 'compact',
    breadcrumbs: manage ? [{ label: 'Team & access', href: '#/team' }, { label: m.name }] : [{ label: 'Overview', href: '#/' }, { label: 'My role & access' }],
    actions,
    onAction(id) {
      if (id === 'edit') edit();
      if (id === 'status') changeStatus();
      if (id === 'switch') switchTo();
      if (id === 'code') newCode();
      if (id === 'reset') resetLink();
      if (id === 'remove') remove();
      if (id === 'unlock') unlock();
    },
    html: html`
      <section class="page-head">
        <div class="row gap-4" style="align-items:center">
          <div class="staff-portrait">
            ${avatar(m.name, { size: 'xl', photo: m.photo })}
            ${manage ? html`<span class="staff-portrait__tools">
              <label class="btn btn--glass btn--xs">${m.photo ? 'Change' : 'Add photo'}<input class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" data-staff-photo aria-label="Photo of ${m.name}"></label>
              ${m.photo ? html`<button class="btn btn--glass btn--xs" type="button" data-staff-photo-remove aria-label="Remove the photo of ${m.name}">Remove</button>` : ''}
            </span>` : ''}
          </div>
          <div>
            <p class="page-head__meta">${m.jobTitle} · ${m.groupLabel}${m.isYou ? ' · This is you' : ''}</p>
            <h1 class="display page-head__title" style="max-width:none">${m.name}</h1>
            <div class="property-head__tags">
              <span class="glass-tag">${m.authorityLabel}</span>
              <span class="glass-tag">${m.roleLabel}</span>
              <span class="glass-tag">${m.clearanceLabel}</span>
              ${active ? '' : html`<span class="glass-tag">Suspended</span>`}
            </div>
          </div>
        </div>
      </section>

      ${active && m.locked ? html`
        <div class="notice notice--warning archived-banner" role="status">
          ${icon('lock', 16)}<span>Locked after too many wrong PINs. ${m.name} can’t sign in until the lock ends${manage ? ' or you unlock them' : ''}.</span>
          ${manage && !m.isYou ? html`<button class="btn btn--secondary btn--sm" type="button" data-action="unlock">${icon('restore', 14)} Unlock</button>` : ''}
        </div>` : ''}
      ${active ? '' : html`
        <div class="notice notice--warning archived-banner" role="status">
          ${icon('lock', 16)}<span>Suspended: ${m.name} can’t sign in. Everything they recorded keeps their name.</span>
          ${manage ? html`<button class="btn btn--secondary btn--sm" type="button" data-action="status">${icon('restore', 14)} Reactivate</button>` : ''}
        </div>`}

      <div class="grid grid--2" style="align-items:start">
        <article class="card">
          ${cardHead('Role & access', manage ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="edit">${icon('edit', 14)} Change</button>` : '')}
          <p class="role-summary__blurb"><strong>${m.authorityLabel}.</strong> ${m.authorityBlurb}</p>
          <p class="role-summary__blurb"><strong>${m.roleLabel}.</strong> ${m.roleBlurb}</p>
          ${m.customAccess ? html`<p>${badge('Set for this person', 'accent')} <span class="meta">differs from their job role</span></p>` : ''}
          ${accessList(m.access, catalog)}
          ${repo.canEditMemberAccess(m.id) ? html`<button class="btn btn--secondary btn--sm" type="button" data-action="edit-access" style="margin-top:12px">${icon('edit', 14)} Edit what ${m.name.split(' ')[0]} can do</button>` : ''}
          <p class="meta" style="margin-top:12px">“View only” areas can be opened but nothing in them can be changed. Areas with no access are hidden from their menus and search.</p>
        </article>

        <article class="card">
          ${cardHead(m.scope === 'assigned' ? 'Properties in their charge' : 'Properties', editProps && m.scope === 'assigned'
            ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="add-properties">${icon('plus', 14)} Add</button>`
            : html`<span class="meta">${m.scope === 'assigned' ? pluralize(properties.length, 'property', 'properties') : 'All'}</span>`)}
          ${m.scope === 'assigned'
            ? (properties.length ? html`
              <ul class="member-props">
                ${properties.map((p) => html`<li>
                  ${canOpenProperty(p.id)
                    ? html`<a href="#/properties/${p.id}">${icon('building', 15)} <span>${p.name}</span> <span class="meta">${p.area || ''}</span></a>`
                    : html`<span>${icon('building', 15)} <span>${p.name}</span></span>`}
                  ${editProps ? html`<button class="icon-btn icon-btn--sm member-props__remove" type="button" data-unassign="${p.id}" aria-label="Remove ${p.name} from ${m.name}" title="Remove">${icon('close', 15)}</button>` : ''}
                </li>`)}
              </ul>
              <p class="meta" style="margin-top:12px">${pluralize(properties.length, 'property', 'properties')}. They see these properties’ rooms, tenants and maintenance, and nothing at other properties.</p>`
              : emptyState({ iconName: 'building', title: 'No properties yet', text: 'They can’t see any property until one is added.', action: editProps ? html`<button class="btn btn--primary btn--sm" type="button" data-action="add-properties">${icon('plus', 14)} Add properties</button>` : '' }))
            : html`<p class="muted">${editProps ? 'This account' : 'Owners and portfolio managers'} can see every property (${pluralize(allProperties.length, 'property', 'properties')}).</p>`}
          ${editProps ? html`
            <div class="row gap-2 member-props__actions">
              ${m.scope === 'assigned'
                ? html`${properties.length ? html`<button class="btn btn--secondary btn--sm" type="button" data-action="add-properties">${icon('plus', 14)} Add properties</button>` : ''}
                  <button class="btn btn--ghost btn--sm" type="button" data-action="all-properties">${icon('building', 14)} Give all properties</button>`
                : html`<button class="btn btn--secondary btn--sm" type="button" data-action="add-properties">${icon('pin', 14)} Limit to chosen properties</button>`}
            </div>` : ''}
        </article>

        <article class="card">
          ${cardHead('Account', active ? html`<a class="btn btn--secondary btn--sm" href="#/team/${m.id}/card" data-id-card-link>${icon('print', 14)} Print ID card</a>` : '')}
          ${kv([
            ['Staff ID', m.staffId ? html`<strong class="num">${m.staffId}</strong>` : ''],
            ['Signs in with', m.signIn === 'pin' ? 'Company name, their name and a PIN' : 'Email and password'],
            ['Sign-in email', m.email ? html`<a href="mailto:${m.email}">${m.email}</a>` : ''],
            ['PIN', m.signIn === 'pin' ? (m.locked ? badge('Locked', 'danger') : m.pinSet ? badge('Set', 'success') : badge('Waiting for first sign-in', 'warning')) : ''],
            ['Phone', m.phone ? html`<a class="num" href="tel:${m.phone}">${m.phone}</a>` : ''],
            ['Team', m.groupLabel],
            ['Status', active ? badge('Active', 'success') : badge('Suspended', 'danger')],
            ['Last sign-in', m.lastSignInAt ? `${date(m.lastSignInAt)} (${timeAgo(m.lastSignInAt)})` : 'Not yet'],
            ['Account added', `${date(m.createdAt)} by ${m.createdBy}`],
            ['Source', m.source === 'g29-website' ? 'G29’s published team (name, title, photo); role and email are demonstration values' : m.source === 'demo' ? 'Demonstration account' : 'Added in FIE'],
          ])}
        </article>

        <article class="card">
          ${cardHead('History')}
          ${m.history.length ? html`<div class="list">${m.history.map((h) => html`
            <div class="list-row">
              <span class="building__icon">${icon('shield', 16)}</span>
              <span class="list-row__body"><span class="list-row__title" style="display:block;white-space:normal">${h.text}</span><span class="list-row__sub" style="display:block">by ${h.by}</span></span>
              <span class="list-row__end meta">${timeAgo(h.at)}</span>
            </div>`)}</div>` : emptyState({ iconName: 'clock', title: 'No changes yet', text: 'Role, clearance and status changes are listed here.' })}
        </article>
      </div>

      <article class="card" style="margin-top:var(--space-5)">
        ${cardHead('What they recorded recently')}
        ${m.activity.length ? html`<div class="list">${m.activity.map((a) => html`
          <div class="list-row">
            <span class="building__icon">${icon((ACTIVITY_ICONS[a.type] || ['clock'])[0], 16)}</span>
            <span class="list-row__body"><span class="list-row__title" style="display:block">${a.title}</span><span class="list-row__sub" style="display:block">${[a.propertyName, a.detail].filter(Boolean).join(' · ')}</span></span>
            <span class="list-row__end meta">${timeAgo(a.at)}</span>
          </div>`)}</div>` : emptyState({ iconName: 'clock', title: 'Nothing recorded yet' })}
      </article>`,
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'change', '[data-staff-photo]', (_e, el) => {
        if (el.files?.[0]) cropAndSave(el.files[0], m.name, savePhoto, 320);
        el.value = '';
      }));
      cleanup.add(delegate(root, 'click', '[data-staff-photo-remove]', removePhoto));
      cleanup.add(delegate(root, 'click', '[data-action="edit"]', edit));
      cleanup.add(delegate(root, 'click', '[data-action="edit-access"]', () => openMemberAccessDialog({ member: m, onSaved: () => ctx.reload() })));
      cleanup.add(delegate(root, 'click', '[data-action="status"]', changeStatus));
      cleanup.add(delegate(root, 'click', '[data-action="unlock"]', unlock));
      cleanup.add(delegate(root, 'click', '[data-action="add-properties"]', addProperties));
      cleanup.add(delegate(root, 'click', '[data-action="all-properties"]', allPropertiesAccess));
      cleanup.add(delegate(root, 'click', '[data-unassign]', (_e, el) => removeProperty(el.dataset.unassign)));
      return cleanup.run;
    },
  };
}
