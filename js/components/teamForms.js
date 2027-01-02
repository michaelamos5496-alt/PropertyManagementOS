/**
 * Team member form: profile, role and property clearance. Used to add a
 * mini account and to change someone's role or the properties they are in
 * charge of.
 */

import { qrSvg } from '../utils/qr.js';
import { html, raw, $, mount } from '../utils/dom.js';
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

/**
 * Change what one job role can do in this company (CEOs and Leadership). The
 * server checks again: Leadership can't change their own role or go above it.
 */
export async function openRoleAccessDialog({ role, onSaved }) {
  const catalog = await repo.listRoles();
  const r = catalog.roles.find((x) => x.id === role);
  const areas = catalog.modules.filter((m) => m.id !== 'team');
  const dialog = openModal({
    title: `What a ${r.label} can do`,
    subtitle: 'For everyone with this job role in your company. Changes apply the next time each person opens FIE.',
    size: 'wide',
    body: html`
      <form id="role-form" class="stack gap-3" novalidate>
        <div class="role-edit">
          ${areas.map((m) => html`
            <label class="role-edit__row">
              <span class="role-edit__area">${m.label}</span>
              <select class="input role-edit__level" name="${m.id}">
                ${repo.roleLevelChoices(role, m.id).map((l) => html`<option value="${l}" ${r.access[m.id] === l ? 'selected' : ''}>${catalog.levels[l]}</option>`)}
              </select>
              ${r.defaultAccess[m.id] !== r.access[m.id] ? html`<span class="meta">FIE default: ${catalog.levels[r.defaultAccess[m.id] || 'none']}</span>` : html`<span></span>`}
            </label>`)}
        </div>
        <p class="meta">${icon('info', 14)} Team &amp; access isn’t set here: it follows each person’s level (CEO, Leadership, Administrator, Assistant, Team member). Property clearance stays as set on each person.</p>
        <div class="form-error" data-form-error hidden></div>
      </form>`,
    footer: html`
      ${r.customised ? html`<button class="btn btn--ghost" type="button" data-reset>Reset to FIE’s defaults</button>` : ''}
      <button class="btn btn--secondary" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="role-form">Save</button>`,
  });
  const form = $('#role-form', dialog.element);
  const showError = (message) => { const box = $('[data-form-error]', form); box.textContent = message; box.hidden = false; };
  const done = (title) => { dialog.close(); toast({ tone: 'success', title, text: 'FIE’s server checks this on every save.' }); onSaved?.(); };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = dialog.element.querySelector('[form=role-form][type=submit]');
    setBusy(submit, true, 'Save');
    const access = Object.fromEntries(areas.map((m) => [m.id, form.elements[m.id].value]));
    try { await repo.setRoleAccess(role, access); done(`${r.label}: access updated`); } catch (error) { setBusy(submit, false, 'Save'); showError(error.message); }
  });
  dialog.element.querySelector('[data-reset]')?.addEventListener('click', async () => {
    try { await repo.resetRoleAccess(role); done(`${r.label}: back to FIE’s defaults`); } catch (error) { showError(error.message); }
  });
  return dialog;
}

/**
 * Change what one person can do, area by area, on top of their job role
 * (CEOs and Leadership). Only the differences from the role are stored.
 */
export async function openMemberAccessDialog({ member, onSaved }) {
  const catalog = await repo.listRoles();
  const areas = catalog.modules.filter((m) => m.id !== 'team');
  const first = String(member.name).split(' ')[0];
  const dialog = openModal({
    title: `What ${first} can do`,
    subtitle: `Starts from their job role (${member.roleLabel}). Change any area for ${first} only; everyone else with this role is unaffected.`,
    size: 'wide',
    body: html`
      <form id="member-access-form" class="stack gap-3" novalidate>
        <div class="role-edit">
          ${areas.map((m) => html`
            <label class="role-edit__row">
              <span class="role-edit__area">${m.label}</span>
              <select class="input role-edit__level" name="${m.id}">
                ${[...new Set([...repo.memberLevelChoices(member.id, m.id), member.access[m.id] || 'none'])].map((l) => html`<option value="${l}" ${(member.access[m.id] || 'none') === l ? 'selected' : ''}>${catalog.levels[l]}</option>`)}
              </select>
              ${(member.roleAccess[m.id] || 'none') !== (member.access[m.id] || 'none') ? html`<span class="meta">Job role: ${catalog.levels[member.roleAccess[m.id] || 'none']}</span>` : html`<span></span>`}
            </label>`)}
        </div>
        <p class="meta">${icon('info', 14)} Team &amp; access follows their level (${member.authorityLabel}). Which properties they see is set under “Properties”.</p>
        <div class="form-error" data-form-error hidden></div>
      </form>`,
    footer: html`
      ${member.customAccess ? html`<button class="btn btn--ghost" type="button" data-reset>Use the job role’s access</button>` : ''}
      <button class="btn btn--secondary" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="member-access-form">Save</button>`,
  });
  const form = $('#member-access-form', dialog.element);
  const showError = (message) => { const box = $('[data-form-error]', form); box.textContent = message; box.hidden = false; };
  const done = (title) => { dialog.close(); toast({ tone: 'success', title, text: 'FIE’s server checks this on every save.' }); onSaved?.(); };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = dialog.element.querySelector('[form=member-access-form][type=submit]');
    setBusy(submit, true, 'Save');
    const access = Object.fromEntries(areas.map((m) => [m.id, form.elements[m.id].value]));
    try { await repo.setMemberAccess(member.id, access); done(`${member.name}: access updated`); } catch (error) { setBusy(submit, false, 'Save'); showError(error.message); }
  });
  dialog.element.querySelector('[data-reset]')?.addEventListener('click', async () => {
    try { await repo.resetMemberAccess(member.id); done(`${member.name}: back to their job role’s access`); } catch (error) { showError(error.message); }
  });
  return dialog;
}

export async function openMemberForm({ orgId, member = null, onSaved }) {
  const editing = Boolean(member);
  const [catalog, properties, allowed] = await Promise.all([repo.listRoles(), repo.listProperties(orgId), repo.grantableFor(member?.id || null)]);
  // A new person starts on choices that can be saved as they stand: a job role
  // this person may give, and with no properties yet, all of them.
  const firstRole = allowed.roles.includes('facility_officer') ? 'facility_officer' : allowed.roles.find((id) => id !== 'owner');
  const m = member || {
    role: firstRole,
    authority: 'member',
    scope: properties.length && catalog.roles.find((r) => r.id === firstRole)?.scope === 'assigned' ? 'assigned' : 'all',
    propertyIds: properties.length === 1 ? [properties[0].id] : [],
    group: 'facilities',
    signIn: isCloud ? 'pin' : 'email',
  };
  const selected = new Set(m.propertyIds || []);
  const roleOf = (id) => catalog.roles.find((r) => r.id === id);
  const currentAuthority = m.authority || 'member';
  // Levels and job roles this person may give (the server checks again).
  const authorities = catalog.authorities.filter((a) => allowed.authorities.includes(a.id) || a.id === currentAuthority);
  const roles = catalog.roles.filter((r) => r.id !== 'owner' && (allowed.roles.includes(r.id) || r.id === m.role));
  const canPickAuthority = (id) => allowed.authorities.includes(id) || id === currentAuthority;
  const canPickRole = (id) => allowed.roles.includes(id) || id === m.role;
  const pin = (editing ? m.signIn : (isCloud ? 'pin' : 'email')) === 'pin';

  const dialog = openModal({
    title: editing ? `Edit ${member.name}` : 'Add a team member',
    subtitle: editing ? 'Profile, role and clearance' : 'Create a mini account for an employee. They see only what their job role and properties allow.',
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="member-form" novalidate>
        ${formErrorBanner()}
        ${section('Person', html`
          <div class="form-grid">
            ${field({ name: 'name', label: 'Full name', control: html`<input class="input" name="name" value="${m.name || ''}" maxlength="80" autocomplete="off" autofocus>` })}
            ${field({ name: 'jobTitle', label: 'Job title', optional: true, control: html`<input class="input" name="jobTitle" value="${m.jobTitle || ''}" maxlength="80" autocomplete="off" placeholder="e.g. Facility Officer">` })}
            ${field({ name: 'staffId', label: 'Staff ID', optional: true, hint: 'Tenants check this when the person comes for a repair. Use your own work ID, or leave it empty and FIE gives one.', control: html`<input class="input" name="staffId" value="${m.staffId || ''}" maxlength="20" autocomplete="off" placeholder="e.g. ST-204">` })}
            ${field({ name: 'email', label: 'Email (their sign-in)', control: html`<input class="input" name="email" type="email" value="${m.email || ''}" autocomplete="off" inputmode="email">` })}
            ${field({ name: 'phone', label: 'Phone', optional: true, control: html`<input class="input num" name="phone" type="tel" value="${m.phone || ''}" autocomplete="off" inputmode="tel" placeholder="024 412 3456">` })}
            ${field({ name: 'group', label: 'Team', control: html`<select class="input" name="group">${options(Object.entries(catalog.groups), m.group)}</select>` })}
          </div>`)}

        ${isCloud && !editing ? section('Sign-in', html`
          <div class="scope-options" role="radiogroup" aria-label="How they sign in">
            <label class="scope-option"><input type="radio" name="signIn" value="pin" checked><span>${icon('lock', 16)} Company name, their name and a PIN</span></label>
            <label class="scope-option"><input type="radio" name="signIn" value="email"><span>${icon('mail', 16)} Email and password</span></label>
          </div>`, { lede: 'Staff usually sign in with a PIN: you get a one-time setup code to give them, and they choose their own 6-digit PIN. Email suits people who also sign in to other companies.' }) : ''}

        ${section('Level', html`
          <div class="role-cards role-cards--levels" role="radiogroup" aria-label="Level">
            ${authorities.map((a) => html`
              <label class="role-card">
                <input type="radio" name="authority" value="${a.id}" ${currentAuthority === a.id ? 'checked' : ''} ${canPickAuthority(a.id) ? '' : 'disabled'}>
                <span class="role-card__title">${a.label}</span>
                <span class="role-card__text">${a.blurb}</span>
              </label>`)}
          </div>`, { lede: 'Who they can add and manage. You can give levels below your own.' })}

        <div data-role-section>
        ${section('Job role', html`
          <div class="role-cards" role="radiogroup" aria-label="Job role">
            ${roles.map((r) => html`
              <label class="role-card">
                <input type="radio" name="role" value="${r.id}" ${m.role === r.id ? 'checked' : ''} ${canPickRole(r.id) ? '' : 'disabled'}>
                <span class="role-card__title">${r.label}</span>
                <span class="role-card__text">${r.blurb}</span>
              </label>`)}
          </div>
          <div class="role-preview" data-role-preview></div>`, { lede: 'The job role decides which parts of FIE they can open, and whether they can change things or only look.' })}
        </div>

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
          ${properties.length ? '' : html`<p class="meta">${icon('info', 14)} You haven’t added any properties yet. Once you have, you can limit this person to some of them from their profile.</p>`}
          <div data-scope-pick>
            ${group({
              name: 'propertyIds',
              label: html`Properties in their charge <span class="meta" data-pick-count></span>`,
              hint: 'Tick at least one. They see only these properties, and nothing at the others.',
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

        <div class="notice">${icon('shield', 16)}<span data-signin-note>${isCloud ? (pin ? 'You’ll see a one-time setup code to give them. Their level, job role and clearance apply from their first sign-in, and FIE’s server enforces them.' : 'They’ll get an email invitation to set a password. Their level, job role and clearance apply from their first sign-in, and FIE’s server enforces them.') : 'Demonstration: the account is a record in this browser and the access rules run here. With Supabase the person gets an email invitation, and the database enforces the same role and clearance (Row Level Security).'}</span></div>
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

  const emailField = form.querySelector('[data-email-field]') || form.elements.email?.closest('.field');
  const roleSection = $('[data-role-section]', form);
  const signInNote = $('[data-signin-note]', dialog.element);
  const sync = () => {
    const usesPin = isCloud && (editing ? m.signIn === 'pin' : form.querySelector('input[name="signIn"]:checked')?.value === 'pin');
    if (emailField) emailField.hidden = usesPin;
    if (isCloud && signInNote && !editing) {
      signInNote.textContent = usesPin
        ? 'You’ll see a one-time setup code to give them. Their level, job role and clearance apply from their first sign-in, and FIE’s server enforces them.'
        : 'They’ll get an email invitation to set a password. Their level, job role and clearance apply from their first sign-in, and FIE’s server enforces them.';
    }
    const ceo = form.querySelector('input[name="authority"]:checked')?.value === 'ceo';
    roleSection.hidden = ceo;
    const role = ceo ? roleOf('owner') : roleOf(form.elements.role.value);
    const fullRole = ['owner', 'manager'].includes(role?.id);
    // Owners and portfolio managers always see every property.
    form.querySelectorAll('input[name="scope"]').forEach((input) => { input.disabled = (fullRole || (!properties.length && m.scope !== 'assigned')) && input.value === 'assigned'; });
    if (fullRole) form.querySelector('input[name="scope"][value="all"]').checked = true;
    const assigned = form.querySelector('input[name="scope"]:checked')?.value === 'assigned';
    pick.hidden = !assigned;
    const n = form.querySelectorAll('input[name="propertyIds"]:checked').length;
    count.textContent = n ? `· ${n} chosen` : '';
    mount(preview, role ? html`
      <p class="eyebrow">What a ${role.label.toLowerCase()} can do</p>
      ${accessList(role.access, catalog)}` : '');
  };
  const clearPick = () => {
    const wrap = form.querySelector('[data-field="propertyIds"]');
    wrap.classList.remove('has-error');
    $('.field__error', wrap).textContent = '';
  };
  form.addEventListener('change', (event) => {
    if (event.target.name === 'role') {
      // A new role starts from its usual clearance.
      const role = roleOf(event.target.value);
      const scope = form.querySelector(`input[name="scope"][value="${role.scope}"]`);
      if (scope && (properties.length || role.scope !== 'assigned')) scope.checked = true;
    }
    if (['role', 'scope', 'propertyIds'].includes(event.target.name) && form.querySelector('[data-field="propertyIds"].has-error')) clearPick();
    sync();
  });
  sync();

  const usesPinNow = () => isCloud && (editing ? m.signIn === 'pin' : form.querySelector('input[name="signIn"]:checked')?.value === 'pin');
  const validate = bindValidation(form, {
    name: (v) => (v.trim().length >= 2 ? '' : 'Enter the person’s full name.'),
    email: (v) => (usesPinNow() ? '' : // hidden, so never blocks the form
       (v ? rules.email(v) : 'Enter their email address. It is their sign-in.')),
    phone: (v) => (!v || /^(\+233|0)\d{9}$|^\+\d{7,15}$/.test(v.replace(/[\s-]/g, '')) ? '' : 'Enter a valid phone number, e.g. 024 412 3456.'),
    propertyIds: () => (form.querySelector('input[name="scope"]:checked')?.value === 'assigned' && !form.querySelector('input[name="propertyIds"]:checked')
      ? 'Tick at least one property for this person, or choose “All properties”.' : ''),
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form, ['propertyIds']);
    if (!editing && usesPinNow()) data.email = ''; // a browser may have filled the hidden box
    const label = submit.textContent;
    setBusy(submit, true, label);
    try {
      if (form.querySelector('input[name="authority"]:checked')?.value === 'ceo') data.role = 'owner';
      const saved = editing ? await repo.updateMember(member.id, data) : await repo.createMember(orgId, data);
      dialog.close();
      const setup = !editing && repo.lastSetupCode();
      if (setup) {
        openSetupCodeDialog(setup);
        onSaved?.(saved);
        return;
      }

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
  return `Their access is saved, but no invitation email could be sent. Use “Password reset link” on their page to send ${saved.email} a link yourself, or contact FIE support.`;
}

/**
 * The one-time setup code for someone who signs in with a PIN. Shown once:
 * only a hash is kept, so it can't be looked up again (make a new one instead).
 */
/**
 * A one-time password reset link, made when the reset email can't reach the
 * person. Shown once; whoever made it sends it to that person privately.
 */
export function openResetLinkDialog({ name, email, link, invite = false, note = '' }) {
  const dialog = openModal({
    title: invite ? `Invitation link for ${name}` : `Password reset link for ${name}`,
    subtitle: `${note ? `${note} ` : ''}Send this link to them privately, e.g. in a direct WhatsApp message. It is shown only once.`,
    body: html`
      <div class="setup-code">
        <p class="setup-code__link" data-link>${link}</p>
        <button class="btn btn--secondary btn--sm" type="button" data-copy>${icon('copy', 14)} Copy link</button>
      </div>
      <ol class="setup-steps">
        <li>They open the link on their phone or computer.</li>
        <li>FIE asks them to choose ${invite ? 'a' : 'a new'} password for <strong>${email}</strong>.</li>
        <li>They’re signed in straight away.</li>
      </ol>
      <p class="meta">The link works once and expires after about an hour (make a new one if it runs out). Anyone who has it can set this person’s password, so never post it in a group chat or open it yourself.${invite ? '' : ' Making it is recorded in the company’s audit log.'}</p>`,
    footer: html`<button class="btn btn--primary" type="button" data-modal-close>Done</button>`,
  });
  dialog.element.querySelector('[data-copy]').addEventListener('click', async (event) => {
    try { await navigator.clipboard.writeText(link); event.currentTarget.textContent = 'Copied'; } catch { /* the link is on screen */ }
  });
  return dialog;
}

export function openSetupCodeDialog({ name, code, expiresAt, link = null, company: companyName = null }) {
  const company = companyName || repo.currentCompanyName?.() || 'your company';
  const until = new Date(expiresAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const first = String(name).split(' ')[0];
  const canShare = Boolean(link && typeof navigator !== 'undefined' && navigator.share);
  const dialog = openModal({
    title: `Setup link for ${name}`,
    subtitle: link ? `${first} scans this with their phone camera, or opens the link, and chooses their own PIN. It’s shown only once.` : 'Give this code to them in person or by phone. It is shown only once.',
    body: html`
      ${link ? html`
        <div class="setup-qr">
          <div class="setup-qr__code" data-qr>${raw(qrSvg(link, { size: 216, label: `Setup link for ${name}` }))}</div>
          <div class="setup-qr__actions">
            ${canShare ? html`<button class="btn btn--primary btn--sm" type="button" data-share>${icon('share', 14)} Send the link</button>` : ''}
            <button class="btn btn--secondary btn--sm" type="button" data-copy-link>${icon('copy', 14)} Copy link</button>
          </div>
        </div>
        <ol class="setup-steps">
          <li><strong>In person:</strong> ${first} points their phone camera at the code and taps the link.</li>
          <li><strong>Not in person:</strong> send the link in a <em>direct</em> message (never a group chat).</li>
          <li>FIE opens on “Hi ${first}, choose your PIN”. That’s all.</li>
        </ol>
        <details class="setup-fallback">
          <summary>Can’t scan or open links? Use the code instead</summary>
          <div class="setup-code">
            <p class="setup-code__value num" aria-label="Setup code ${[...code].join(' ')}">${code}</p>
            <button class="btn btn--secondary btn--sm" type="button" data-copy>${icon('copy', 14)} Copy code</button>
          </div>
          <p class="meta">They open FIE, type <strong>${company}</strong>, choose <strong>${name}</strong>, then enter this code and a PIN.</p>
        </details>`
      : html`
        <div class="setup-code">
          <p class="setup-code__value num" aria-label="Setup code ${[...code].join(' ')}">${code}</p>
          <button class="btn btn--secondary btn--sm" type="button" data-copy>${icon('copy', 14)} Copy code</button>
        </div>
        <ol class="setup-steps">
          <li>On their phone or computer, they open FIE and type <strong>${company}</strong>.</li>
          <li>They choose their name: <strong>${name}</strong>.</li>
          <li>They enter this code and choose their own 6-digit PIN.</li>
        </ol>`}
      <p class="meta">Works once and expires ${until}. If someone else uses it, open ${first}’s profile and make a new link (whoever used it is signed out at once), or remove them from the company.</p>`,
    footer: html`<button class="btn btn--primary" type="button" data-modal-close>Done</button>`,
  });
  const copy = (sel, value) => dialog.element.querySelector(sel)?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    try { await navigator.clipboard.writeText(value); btn.textContent = 'Copied'; } catch { /* it is on screen */ }
  });
  copy('[data-copy]', code);
  if (link) copy('[data-copy-link]', link);
  dialog.element.querySelector('[data-share]')?.addEventListener('click', () => {
    navigator.share({ title: 'Your FIE setup link', text: `Hi ${first}, open this to set up your FIE PIN for ${company}:`, url: link }).catch(() => {});
  });
  return dialog;
}
