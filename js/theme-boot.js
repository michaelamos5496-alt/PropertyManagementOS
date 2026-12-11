/*
 * Light / dark appearance, applied before the first paint so the page never
 * flashes the wrong colours. A classic script (not inline) so the Content
 * Security Policy (script-src 'self') allows it.
 *
 * The choice is stored per device: 'system' (default), 'light' or 'dark'.
 * js/utils/theme.js changes it from the app.
 */
(function () {
  var KEY = 'fie.theme';
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function choice() {
    try {
      var v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch (e) { return 'system'; }
  }

  function apply() {
    var c = choice();
    var dark = c === 'dark' || (c === 'system' && media && media.matches);
    var root = document.documentElement;
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    root.setAttribute('data-theme-choice', c);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#121614' : '#F3F2EE');
  }

  apply();
  if (media) {
    var onChange = function () { if (choice() === 'system') apply(); };
    if (media.addEventListener) media.addEventListener('change', onChange);
    else if (media.addListener) media.addListener(onChange);
  }
  window.__fieApplyTheme = apply;
})();
