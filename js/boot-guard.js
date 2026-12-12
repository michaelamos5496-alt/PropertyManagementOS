/*
 * Safety net (classic script, loaded before the app): if FIE cannot start —
 * a script fails to load, the connection drops, or demonstration data saved
 * by an older version is unreadable — say so with a way out, instead of a
 * blank page. A separate file (not inline) so the Content Security Policy
 * (script-src 'self') allows it.
 */
(function () {
  var errors = [];
  window.__fieErrors = errors;
  window.addEventListener('error', function (e) { errors.push(e.message || String(e.error || 'Script error')); });
  window.addEventListener('unhandledrejection', function (e) { errors.push(String((e.reason && e.reason.message) || e.reason)); });
  var cloud = window.FIE_ENV && window.FIE_ENV.dataSource === 'cloud';

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (text) n.textContent = text;
    return n;
  }

  setTimeout(function () {
    if (window.__fieBooted) return;
    var splash = document.getElementById('splash');
    if (splash) splash.remove();
    var view = document.getElementById('view');
    if (!view) return;
    view.textContent = '';
    var head = el('div', { class: 'page-head' });
    head.appendChild(el('div', {})).appendChild(el('h1', { class: 'display' }, 'FIE could not start'));
    var card = el('div', { class: 'card', style: 'padding:24px;max-width:640px' });
    card.appendChild(el('p', {}, errors.length ? errors[0] : 'The application did not finish loading.'));
    card.appendChild(el('p', { class: 'meta' }, cloud
      ? 'Check your internet connection and reload. If it keeps happening, use Send feedback after signing in, or contact FIE support.'
      : 'This usually means demonstration data saved in this browser by an older version. Resetting replaces it with fresh sample data.'));
    var actions = el('p', { style: 'margin-top:16px;display:flex;gap:8px;flex-wrap:wrap' });
    if (!cloud) {
      var reset = el('button', { class: 'btn btn--primary', type: 'button' }, 'Reset demonstration data');
      reset.addEventListener('click', function () {
        try { localStorage.removeItem(window.FIE_ENV && window.FIE_ENV.publicDemo ? 'fie.visitor-demo.db' : 'estateos.demo-db'); } catch (err) { /* ignore */ }
        location.hash = '#/';
        location.reload();
      });
      actions.appendChild(reset);
    }
    var reload = el('button', { class: 'btn ' + (cloud ? 'btn--primary' : 'btn--ghost'), type: 'button' }, 'Reload');
    reload.addEventListener('click', function () { location.reload(); });
    actions.appendChild(reload);
    card.appendChild(actions);
    view.appendChild(head);
    view.appendChild(card);
  }, cloud ? 15000 : 8000);
})();
