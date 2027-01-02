/**
 * An open app moves to a new version of FIE by itself. Every few minutes, and
 * when someone comes back to it, it asks which version is published (/env.js).
 * If that is a newer one, the page reloads, but only while nobody is using it
 * and nothing typed or unsaved would be lost. Records and messages don't wait
 * for this: they are refreshed separately, every 20 to 30 seconds.
 */
const EVERY = 5 * 60_000; // between checks
const AGAIN = 60_000;     // at least this long between two checks
const IDLE = 60_000;      // no touch or key for this long
const TRIED = 'fie.updated-to';

export const releaseIn = (text) => /"?release"?\s*:\s*"([^"]+)"/.exec(text)?.[1] || '';
async function published() {
  const res = await fetch('/env.js', { cache: 'no-store' });
  return res.ok ? releaseIn(await res.text()) : '';
}

/** Something typed but not sent, or a dialog open. */
export function unfinished(root = document) {
  return Boolean(root.querySelector('dialog[open], .modal-layer'))
    || [...root.querySelectorAll('textarea, input')].some((f) => (['checkbox', 'radio'].includes(f.type) ? f.checked !== f.defaultChecked : f.type !== 'hidden' && f.value !== f.defaultValue));
}

/** current: this page's version ('' = the one published now). busy: true = don't reload yet. */
export function keepUpdated({ current = '', busy = unfinished, load = published, reload = () => location.reload() } = {}) {
  let mine = current;
  let waiting = '';
  let checked = 0;
  let used = Date.now();
  const visible = () => document.visibilityState === 'visible';
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(type, () => { used = Date.now(); }, { passive: true, capture: true });

  function apply(back = false) {
    if (!waiting || !navigator.onLine || (!back && Date.now() - used < IDLE) || busy()) return;
    // Once per version: if the reload didn't bring it, never loop.
    try {
      if (sessionStorage.getItem(TRIED) === waiting) return;
      sessionStorage.setItem(TRIED, waiting);
    } catch { return; }
    reload();
  }
  async function check(back = false) {
    if (!visible()) return;
    if (!waiting && Date.now() - checked >= AGAIN) {
      checked = Date.now();
      const now = await load().catch(() => '');
      if (now && !mine) mine = now;
      else if (now && now !== mine) waiting = now;
    }
    apply(back);
  }
  let away = false;
  document.addEventListener('visibilitychange', () => {
    if (!visible()) { away = true; return; }
    const back = away;
    away = false;
    check(back);
  });
  setInterval(() => { if (waiting || Date.now() - checked >= EVERY) check(); }, 30_000);
  if (!mine) check();
  return check;
}
