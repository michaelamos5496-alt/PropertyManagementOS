/**
 * Sync banner (cloud mode only). Quiet while saves succeed; appears when
 * changes are not reaching the server, so nobody believes work is saved
 * when it isn't.
 *   offline  : saving will retry on its own
 *   conflict : someone else saved this company first; reload to continue
 *   error    : access ended or session expired; reload / sign in again
 */

import { icon } from './icons.js';

export function createSyncBanner(parent, cloud) {
  const el = document.createElement('div');
  el.className = 'sync-banner';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  parent.appendChild(el);

  const render = ({ status, error }) => {
    if (status === 'saved' || status === 'saving' || !status) { el.hidden = true; el.innerHTML = ''; return; }
    const tone = status === 'offline' ? 'warning' : 'danger';
    const text = status === 'conflict'
      ? 'Someone else in your company saved changes at the same time. Reload to see the latest version; your last change was not saved.'
      : (error || 'Your latest changes have not been saved.');
    el.dataset.tone = tone;
    el.innerHTML = `<span class="sync-banner__icon">${icon('alert', 16)}</span><span class="sync-banner__text"></span>${status === 'offline' ? '' : '<button type="button" class="btn btn--secondary btn--sm" data-sync-reload>Reload</button>'}`;
    el.querySelector('.sync-banner__text').textContent = text;
    el.hidden = false;
  };

  el.addEventListener('click', (event) => {
    if (event.target.closest('[data-sync-reload]')) window.location.reload();
  });
  const stop = cloud.onSyncChange(render);
  render(cloud.syncStatus());
  return () => { stop(); el.remove(); };
}
