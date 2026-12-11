/*
 * Decide, before the first paint, whether to open on the FIE home page
 * (js/components/home.js) instead of the splash: for visitors who are signed
 * out on a device where nobody has signed in to FIE before, or anyone at
 * /?home who is signed out. Never for sign-in, reset or setup links, nor the
 * FIE Console. A classic script (not inline) so the Content Security Policy
 * allows it; app.js reads the data-home attribute it sets.
 */
(function () {
  var env = window.FIE_ENV || {};
  if (env.dataSource !== 'cloud') return;
  if (location.pathname !== '/' && location.pathname !== '/index.html') return;
  if (/access_token=|error_description=|^#join=/.test(location.hash || '')) return;
  function has(key) {
    try { return localStorage.getItem(key) || sessionStorage.getItem(key); } catch (e) { return null; }
  }
  if (has('fie.auth')) return; // signed in: straight to the app
  var asked = /[?&]home(=|&|$)/.test(location.search);
  var usedHere = has('fie.team-person') || has('fie.signin-mode');
  if (!asked && usedHere) return; // people who use FIE here go straight to sign-in
  document.documentElement.setAttribute('data-home', '');
})();
