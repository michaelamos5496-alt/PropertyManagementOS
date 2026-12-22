/**
 * Back and forward, like a browser's, for the app's own pages.
 *
 * Browsers don't say whether there is a page to go back or forward to, so each
 * history entry the app makes is numbered (history.state.fieIdx) and the
 * furthest number is kept for the tab (sessionStorage). Going back or forward
 * lands on a numbered entry; a new page gets the next number and becomes the
 * furthest, which drops the forward pages, just as in a browser.
 */

const KEY = 'fie.history';
let cur = 0;
let max = 0;
let first = 0; // the entry the tab opened the app on: no going back past it

const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ max, first })); } catch { /* private mode */ } };
const stamp = (idx) => history.replaceState({ ...(history.state || {}), fieIdx: idx }, '');

function onMove() {
  const idx = history.state?.fieIdx;
  if (Number.isInteger(idx)) cur = idx;
  else {
    cur += 1;
    max = cur;
    stamp(cur);
  }
  save();
}

(function start() {
  try { ({ max = 0, first = 0 } = JSON.parse(sessionStorage.getItem(KEY)) || {}); } catch { /* fresh tab */ }
  const idx = history.state?.fieIdx;
  if (Number.isInteger(idx)) cur = idx;
  else {
    // A fresh tab (or the address typed in): this entry is where the app starts.
    cur = max ? max + 1 : 0;
    first = cur;
    max = cur;
    stamp(cur);
  }
  save();
  window.addEventListener('hashchange', onMove);
  window.addEventListener('popstate', onMove);
}());

export const canGoBack = () => cur > first;
export const canGoForward = () => cur < max;
export const goBack = () => { if (canGoBack()) history.back(); };
export const goForward = () => { if (canGoForward()) history.forward(); };
