/*
 * Decide, before the first paint, whether to open on the FIE website
 * (js/components/home.js): anyone opening the main address with no link into
 * the app (no #/…), signed in or not. Sign-in, password-reset and setup
 * links, app links and the FIE Console (/admin) go straight in. A classic
 * script (not inline) so the Content Security Policy allows it; app.js reads
 * the data-home attribute it sets.
 */
(function () {
  var env = window.FIE_ENV || {};
  if (env.dataSource !== 'cloud') return;
  if (location.pathname !== '/' && location.pathname !== '/index.html') return;
  var hash = location.hash || '';
  if (hash.length > 1) return; // #/… (a page in the app), #join=…, #access_token=…
  document.documentElement.setAttribute('data-home', '');
})();
