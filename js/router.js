/**
 * Hash router: #/path/:param?query=value
 *
 * Hash routing needs no server rewrites, so the app runs from any static
 * host (Vercel, a local server) without configuration. Page modules are
 * loaded lazily with dynamic import().
 */

function compile(path) {
  const keys = [];
  const pattern = path
    .replace(/\/+$/, '')
    .replace(/:([A-Za-z_]+)/g, (_m, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return { regex: new RegExp(`^${pattern || ''}/?$`), keys };
}

export function parseLocation(hash = window.location.hash) {
  const raw = hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = `/${pathPart.replace(/^\/+|\/+$/g, '')}`;
  return { path, query: Object.fromEntries(new URLSearchParams(queryPart)) };
}

export function createRouter(routes, { onRoute, onNotFound }) {
  const table = routes.map((route) => ({ ...route, ...compile(route.path) }));

  function resolve() {
    const { path, query } = parseLocation();
    for (const route of table) {
      const match = path.match(route.regex);
      if (match) {
        const params = Object.fromEntries(route.keys.map((key, i) => [key, decodeURIComponent(match[i + 1])]));
        return onRoute({ route, params, query, path });
      }
    }
    return onNotFound({ path, query });
  }

  return {
    /** Resolves once the first page has been drawn. */
    start() {
      window.addEventListener('hashchange', resolve);
      return Promise.resolve(resolve());
    },
    /** Navigate to "#/path?x=y" (or "/path"). Re-resolves if already there. */
    navigate(href) {
      const target = href.startsWith('#') ? href : `#${href}`;
      if (window.location.hash === target) resolve();
      else window.location.hash = target;
    },
    /** Update query parameters without a navigation (e.g. tab state). */
    setQuery(patch) {
      const { path, query } = parseLocation();
      const next = { ...query, ...patch };
      Object.keys(next).forEach((k) => (next[k] === null || next[k] === undefined || next[k] === '') && delete next[k]);
      const qs = new URLSearchParams(next).toString();
      history.replaceState(history.state, '', `#${path}${qs ? `?${qs}` : ''}`); // keeps back/forward numbering
    },
    reload: resolve,
  };
}
