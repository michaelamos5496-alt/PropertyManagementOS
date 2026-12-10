/**
 * Send feedback: a short form any tester can open from the sidebar, the
 * account menu or the mobile menu. Records the category, the module (taken
 * from the page they're on, editable), a description, the page and the
 * date. The company and the person are added by the server.
 */

import { html, $ } from '../utils/dom.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, setBusy, applyServerError, formErrorBanner } from './formKit.js';
import { icon } from './icons.js';
import * as repo from '../services/repository.js';

export function openFeedback({ path = '/' } = {}) {
  const moduleId = repo.feedbackModuleOf(path);
  const dialog = openModal({
    title: 'Send feedback',
    subtitle: 'Found a problem, got stuck, or missing something? Tell the FIE team. Every message is read.',
    body: html`
      <form class="form" id="feedback-form" novalidate>
        ${formErrorBanner()}
        <fieldset class="feedback-kinds">
          <legend class="field__label">What kind of feedback?</legend>
          ${Object.entries(repo.FEEDBACK_CATEGORIES).map(([key, label], i) => html`
            <label class="feedback-kind"><input type="radio" name="category" value="${key}" ${i === 0 ? 'checked' : ''}><span>${label}</span></label>`)}
        </fieldset>
        ${field({ name: 'module', label: 'Which part of FIE?', control: html`<select class="input" name="module">${Object.entries(repo.FEEDBACK_MODULES).map(([key, label]) => html`<option value="${key}" ${key === moduleId ? 'selected' : ''}>${label}</option>`)}</select>` })}
        ${field({ name: 'description', label: 'What happened, or what would help?', control: html`<textarea class="input" name="description" rows="5" maxlength="4000" placeholder="For a problem: what you did, what you expected, and what happened instead." autofocus></textarea>` })}
        <p class="meta">${icon('info', 14)} We’ll also note the page you were on (${path || '/'}) and the date. ${repo.isCloud ? 'Only the FIE team and your company’s owners and managers can read it.' : 'In the demo, feedback is kept in this browser.'} Please don’t include passwords or tenants’ ID numbers.</p>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="feedback-form" data-submit>Send feedback</button>`,
  });
  const form = $('#feedback-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setBusy(submit, true, 'Send feedback');
    try {
      await repo.submitFeedback({
        category: form.elements.category.value,
        module: form.elements.module.value,
        description: form.elements.description.value,
        path,
      });
      dialog.close();
      toast({ title: 'Thank you, feedback sent', text: 'The FIE team reviews every message.', tone: 'success' });
    } catch (error) {
      setBusy(submit, false, 'Send feedback');
      applyServerError(form, error);
    }
  });
}
