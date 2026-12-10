/**
 * Team member form: profile, role and property clearance. Used to add a
 * mini account and to change someone's role or the properties they are in
 * charge of.
 */

import { html, $, mount } from '../utils/dom.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { pluralize } from '../utils/format.js';
import { icon } from './icons.js';
import {
  field, group, section, options, readForm, bindValidation, applyServerError, formErrorBanner, setBusy, rules,
} from './formKit.js';
import * as repo from '../services/repository.js';
import { isCloud } from '../services/environment.js';

const LEVEL_TONE = { none: 'access-level--none', view: 'access-level--view', manage: 'access-level--manage' };

/** Access per module for one role, as a compact list. */
export function accessList(access, { modules, levels }) {
  return html`
    <ul class="access-list">
      ${modules.map((m) => html`
        <li>
          <span>${m.label}</span>
          <span class="access-level ${LEVEL_TONE[access[m.id] || 'none']}">${levels[access[m.id] || 'none']}</span>
        </li>`)}
    </ul>`;
}

export async function openMemberForm({ orgId, member = null, onSaved }) {
  const editing = Boolean(member);
  const [catalog, properties] = await Promise.all([repo.listRoles(), repo.listProperties(orgId)]);
  const m = member || { role: 'facility_officer', scope: 'assigned', propertyIds: [], group: 'facilities' };
  const selected = new Set(m.propertyIds || []);
  const roleOf = (id) => catalog.roles.find((r) => r.id === id);

  const dialog = openModal({
    title: editing ? `Edit ${member.name}` : 'Add a team member',
    subtitle: editing ? 'Profile, role and clearance' : 'Create a mini account. They sign in with their email and see only what their role and properties allow.',
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="member-form" novalidate>
        ${formErrorBanner()}
        ${section('Person', html`
          <div class="form-grid">
            ${field({ name: 'name', label: 'Full name', control: html`<input class="input" name="name" value="${m.name || ''}" maxlength="80" autocomplete="off" autofocus>` })}
            ${field({ name: 'jobTitle', label: 'Job title', optional: true, control: html`<input class="input" name="jobTitle" value="${m.jobTitle || ''}" maxlength="80" autocomplete="off" placeholder="e.g. Facility Officer">` })}
            ${field({ name: 'email', label: 'Email (their sign-in)', control: html`<input class="input" name="email" type="email" value="${m.email || ''}" autocomplete="off" inputmode="email">` })}
            ${field({ name: 'phone', label: 'Phone', optional: true, control: html`<input class="input num" name="phone" type="tel" value="${m.phone || ''}" autocomplete="off" inputmode="tel" placeholder="024 412 3456">` })}
            ${field({ name: 'group', label: 'Team', control: html`<select class="input" name="group">${options(Object.entries(catalog.groups), m.group)}</select>` })}
          </div>`)}

        ${section('Role', html`
          <div class="role-cards" role="radiogroup" aria-label="Role">
            ${catalog.roles.map((r) => html`
              <label class="role-card">
                <input type="radio" name="role" value="${r.id}" ${m.role === r.id ? 'checked' : ''}>
                <span class="role-card__title">${r.label}</span>
                <span class="role-card__text">${r.blurb}</span>
              </label>`)}
          </div>
          <div class="role-preview" data-role-preview></div>`, { lede: 'The role decides which parts of FIE they can open, and whether they can change things or only look.' })}

        ${section('Clearance', html`
          ${group({
            name: 'scope',
            label: 'Which properties can they see?',
            body: html`
              <div class="scope-options" role="radiogroup" aria-label="Property clearance">
                <label class="scope-option"><input type="radio" name="scope" value="all" ${m.scope !== 'assigned' ? 'checked' : ''}><span>${icon('building', 16)} All properties</span></label>
                <label class="scope-option"><input type="radio" name="scope" value="assigned" ${m.scope === 'assigned' ? 'checked' : ''}><span>${icon('pin', 16)} Only properties they’re in charge of</span></label>
              </div>`,
          })}
          <div data-scope-pick>
            ${group({
              name: 'propertyIds',
              label: html`Properties in their charge <span class="meta" data-pick-count></span>`,
              hint: 'They see these properties’ rooms, tenants and maintenance, and nothing at other properties.',
              body: html`
                <div class="check-grid">
                  ${properties.map((p) => html`
                    <label class="check-chip">
                      <input type="checkbox" name="propertyIds" value="${p.id}" ${selected.has(p.id) ? 'checked' : ''}>
                      <span>${p.name}</span>
                    </label>`)}
                </div>`,
            })}
          </div>`)}

        <div class="notice">${icon('shield', 16)}<span>${isCloud ? 'They’ll get an email invitation to set a password. Their role and clearance apply from their first sign-in, and FIE’s server enforces them.' : 'Demonstration: the account is a record in this browser and the access rules run here. With Supabase the person gets an email invitation, and the database enforces the same role and clearance (Row Level Security).'}</span></div>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="member-form" data-submit>${editing ? 'Save changes' : 'Create account'}</button>`,
  });

  const form = $('#member-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const preview = $('[data-role-preview]', form);
  const pick = $('[data-scope-pick]', form);
  const count = $('[data-pick-count]', form);

  const sync = () => {
    const role = roleOf(form.elements.role.value);
    const fullRole = ['owner', 'manager'].includes(role?.id);
    // Owners and portfolio managers always see every property.
    form.querySelectorAll('input[name="scope"]').forEach((input) => { input.disabled = fullRole && input.value === 'assigned'; });
    if (fullRole) form.querySelector('input[name="scope"][value="all"]').checked = true;
    const assigned = form.querySelector('input[name="scope"]:checked')?.value === 'assigned';
    pick.hidden = !assigned;
    const n = form.querySelectorAll('input[name="propertyIds"]:checked').length;
    count.textContent = n ? `· ${n} chosen` : '';
    mount(preview, role ? html`
      <p class="eyebrow">What a ${role.label.toLowerCase()} can do</p>
      ${accessList(role.access, catalog)}` : '');
  };
  form.addEventListener('change', (event) => {
    if (event.target.name === 'role') {
      // A new role starts from its usual clearance.
      const role = roleOf(event.target.value);
      const scope = form.querySelector(`input[name="scope"][value="${role.scope}"]`);
      if (scope) scope.checked = true;
    }
    sync();
  });
  sync();

  const validate = bindValidation(form, {
    name: (v) => (v.trim().length >= 2 ? '' : 'Enter the person’s full name.'),
    email: (v) => (v ? rules.email(v) : 'Enter their email address. It is their sign-in.'),
    phone: (v) => (!v || /^(\+233|0)\d{9}$|^\+\d{7,15}$/.test(v.replace(/[\s-]/g, '')) ? '' : 'Enter a valid phone number, e.g. 024 412 3456.'),
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form, ['propertyIds']);
    const label = submit.textContent;
    setBusy(submit, true, label);
    try {
      const saved = editing ? await repo.updateMember(member.id, data) : await repo.createMember(orgId, data);
      dialog.close();
      toast({
        tone: 'success',
        title: editing ? `${saved.name} updated` : repo.isCloud ? `${saved.name} added` : `${saved.name} can now sign in`,
        text: editing ? `${saved.roleLabel} · ${saved.clearanceLabel}` : `${saved.roleLabel} · ${saved.clearanceLabel}. ${inviteNote(saved)}`,
      });
      onSaved?.(saved);
    } catch (error) {
      setBusy(submit, false, label);
      applyServerError(form, error);
    }
  });
  return dialog;
}

/** Suspend (with an optional reason) or reactivate a member. */
export function openMemberStatusDialog({ member, onSaved }) {
  const suspending = member.status === 'active';
  const dialog = openModal({
    title: suspending ? `Suspend ${member.name}?` : `Reactivate ${member.name}?`,
    subtitle: suspending
      ? 'They can no longer sign in. Their name stays on everything they recorded, and you can reactivate them later.'
      : `They can sign in again as ${member.roleLabel}, with the same clearance (${member.clearanceLabel}).`,
    body: html`
      <form class="form" id="member-status-form" novalidate>
        ${formErrorBanner()}
        ${suspending ? field({ name: 'reason', label: 'Reason', optional: true, full: true, control: html`<input class="input" name="reason" maxlength="200" placeholder="e.g. Left the company" autocomplete="off">` }) : ''}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn ${suspending ? 'btn--danger' : 'btn--primary'}" type="submit" form="member-status-form" data-submit>${suspending ? 'Suspend account' : 'Reactivate'}</button>`,
  });
  const form = $('#member-status-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const label = submit.textContent;
    setBusy(submit, true, label);
    try {
      const saved = await repo.setMemberStatus(member.id, suspending ? 'suspended' : 'active', { reason: form.elements.reason?.value || '' });
      dialog.close();
      toast({ tone: 'success', title: suspending ? `${saved.name} suspended` : `${saved.name} reactivated` });
      onSaved?.(saved);
    } catch (error) {
      setBusy(submit, false, label);
      applyServerError(form, error);
    }
  });
  return dialog;
}

/**
 * Pick properties to put in a member's charge. Lists the properties they
 * don't have yet; the chosen ones are added to their current list.
 */
export async function openAssignPropertiesDialog({ orgId, member, onSaved }) {
  const properties = await repo.listProperties(orgId);
  const current = new Set(member.scope === 'assigned' ? member.propertyIds : []);
  const available = properties.filter((p) => !current.has(p.id));
  const limiting = member.scope !== 'assigned';
  const dialog = openModal({
    title: limiting ? `Limit ${member.name} to chosen properties` : `Add properties for ${member.name}`,
    subtitle: limiting
      ? `${member.name} sees every property now. Choose the ones they’re in charge of; they’ll see only those.`
      : 'They’ll see these properties’ rooms, tenants and maintenance as well as the ones they have.',
    size: 'wide',
    body: html`
      <form class="form" id="assign-form" novalidate>
        ${formErrorBanner()}
        ${available.length ? group({
          name: 'propertyIds',
          label: html`Properties <span class="meta" data-pick-count></span>`,
          body: html`
            <div class="check-grid">
              ${available.map((p) => html`
                <label class="check-chip">
                  <input type="checkbox" name="propertyIds" value="${p.id}">
                  <span>${p.name}</span>
                </label>`)}
            </div>`,
        }) : html`<p class="muted">${member.name} is already in charge of every property.</p>`}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      ${available.length ? html`<button class="btn btn--primary" type="submit" form="assign-form" data-submit disabled>Add properties</button>` : ''}`,
  });
  const form = $('#assign-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  if (!submit) return dialog;
  const count = $('[data-pick-count]', form);
  form.addEventListener('change', () => {
    const n = form.querySelectorAll('input[name="propertyIds"]:checked').length;
    count.textContent = n ? `· ${n} chosen` : '';
    submit.disabled = !n;
    submit.textContent = n ? `Add ${n} ${n === 1 ? 'property' : 'properties'}` : 'Add properties';
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const chosen = readForm(form, ['propertyIds']).propertyIds;
    if (!chosen.length) return;
    const label = submit.textContent;
    setBusy(submit, true, label);
    try {
      const saved = await repo.assignProperties(member.id, { propertyIds: [...current, ...chosen] });
      dialog.close();
      toast({ tone: 'success', title: `${pluralize(chosen.length, 'property', 'properties')} added`, text: `${saved.name} is now in charge of ${saved.clearanceLabel}.` });
      onSaved?.(saved);
    } catch (error) {
      setBusy(submit, false, label);
      applyServerError(form, error);
    }
  });
  return dialog;
}

/** What the person being added needs to do next, in plain words. */
function inviteNote(saved) {
  if (!repo.isCloud) return `Demo: they sign in with ${saved.email} and any password.`;
  const outcome = repo.lastInviteOutcome();
  if (outcome?.status === 'added') return 'They already have an FIE account, so they will see this company next time they sign in.';
  if (outcome?.emailed) return `An invitation email is on its way to ${saved.email}.`;
  if (outcome?.reason === 'already_registered') return `${saved.email} already has an FIE account: they can sign in now.`;
  return `Their access is saved, but no invitation email could be sent. Ask the FIE pilot team to send ${saved.email} an invitation.`;
}
