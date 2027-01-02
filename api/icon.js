/**
 * GET /api/icon: the app icon phones and computers show for FIE once it is
 * added to a home screen or desktop. Public: they fetch it without signing in.
 *
 *   ?c=<company id>&app=app|portal              the web app manifest
 *   …&app=portal&t=<ref>                         the same, opening that tenant's own portal
 *   ?c=<company id>&app=…&kind=icon|mask&v=…    the PNG, drawn from the company's logo
 *
 * Without a logo of its own (or before migration 0025) it is FIE's icon.
 * The manifest's address never changes, so an installed app that checks it
 * again finds the new icon; `v` changes with the logo.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The same as assets/icons/{fie,portal}.webmanifest, which are used before a company is known. */
export const MANIFESTS = {
  app: { id: '/', name: 'FIE Property Management', short_name: 'FIE', description: 'Properties, tenants, leases, rent and receipts.', start_url: '/#/', scope: '/', display: 'standalone', background_color: '#F3F2EE', theme_color: '#F3F2EE' },
  portal: { id: '/portal', name: 'Tenant portal', short_name: 'Tenant portal', start_url: '/portal', scope: '/portal', display: 'browser', background_color: '#F3F2EE', theme_color: '#F3F2EE' },
};
const png = (src, size, purpose) => ({ src, sizes: `${size}x${size}`, type: 'image/png', purpose });
export const FIE_ICONS = [png('/assets/icons/fie-192.png', 192, 'any'), png('/assets/icons/fie-512.png', 512, 'any'), png('/assets/icons/fie-maskable-512.png', 512, 'maskable')];

export function createIcon(env = process.env, fetchImpl = fetch) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  async function find(company, kind) {
    if (!url || !key) return null;
    try {
      const r = await fetchImpl(`${url}/rest/v1/rpc/svc_company_icon`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_company: company, p_kind: kind }) });
      return r.ok ? JSON.parse(await r.text()) : null;
    } catch { return null; }
  }
  return async function handle({ method, query }) {
    if (method !== 'GET' && method !== 'HEAD') return { status: 405, headers: {}, body: '' };
    const company = query.get('c') || '';
    const app = query.get('app') === 'portal' ? 'portal' : 'app';
    const kind = query.get('kind');
    if (!UUID.test(company)) return { status: 400, headers: {}, body: '' };
    if (kind === 'icon' || kind === 'mask') {
      const found = await find(company, kind);
      if (!found?.data) return { status: 302, headers: { Location: kind === 'mask' ? FIE_ICONS[2].src : FIE_ICONS[1].src, 'Cache-Control': 'no-store' }, body: '' };
      return { status: 200, headers: { 'Content-Type': 'image/png', 'Cache-Control': query.get('v') === found.version ? 'public, max-age=31536000, immutable' : 'no-store' }, body: Buffer.from(found.data, 'base64') };
    }
    const tenant = app === 'portal' && UUID.test(query.get('t') || '') ? `/portal?t=${query.get('t')}` : '';
    const own = tenant ? { id: tenant, start_url: tenant } : {};
    const found = await find(company, 'version');
    const src = (k) => `/api/icon?c=${company}&app=${app}&kind=${k}&v=${found.version}`;
    const icons = found?.version ? [png(src('icon'), 512, 'any'), png(src('mask'), 512, 'maskable')] : FIE_ICONS;
    return { status: 200, headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-store' }, body: JSON.stringify({ ...MANIFESTS[app], ...own, icons }) };
  };
}

export default async function handler(req, res) {
  const r = await createIcon()({ method: req.method, query: new URL(req.url, 'http://x').searchParams }).catch(() => ({ status: 500, headers: {}, body: '' }));
  res.statusCode = r.status;
  for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
  res.end(req.method === 'HEAD' ? '' : r.body);
}
