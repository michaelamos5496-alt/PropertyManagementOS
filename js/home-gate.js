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
  // "Try the demo" (/?demo): this tab runs FIE on a made-up company kept in
  // the browser only. The Supabase settings are dropped, so the demo can
  // never reach a real company's data.
  if (/(?:^|&)demo(?:=|&|$)/.test(location.search.slice(1))) {
    window.FIE_ENV = Object.assign({}, env, { dataSource: 'demo', supabaseUrl: '', supabaseAnonKey: '', publicDemo: true });
    document.documentElement.setAttribute('data-public-demo', '');
    return;
  }
  if (env.dataSource !== 'cloud') return;
  if (location.pathname !== '/' && location.pathname !== '/index.html') return;
  var hash = location.hash || '';
  if (hash.length > 1) return; // #/… (a page in the app), #join=…, #access_token=…
  document.documentElement.setAttribute('data-home', '');
  // The website's animation library (Motion, MIT licence), fetched now so it
  // is ready by the time the website appears. The app itself never loads it.
  var motion = document.createElement('script');
  motion.src = 'assets/vendor/motion-15.0.2/motion.js';
  motion.async = true;
  document.head.appendChild(motion);
})();
