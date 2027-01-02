/**
 * The icon this page gets on a home screen, desktop or browser tab: the
 * company's logo, or FIE's while it has none (api/icon.js, migration 0025).
 */
const KEY = (app) => `fie.app-icon.${app}`;
const read = (app) => { try { return JSON.parse(localStorage.getItem(KEY(app)) || 'null'); } catch { return null; } };

/** Point the page's icon links at this company's icon. version '' = no logo of its own. */
export function useCompanyIcon(app, company, version) {
  const base = `/api/icon?c=${encodeURIComponent(company)}&app=${app}`;
  for (const link of document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]')) {
    link.dataset.fie ??= link.getAttribute('href');
    const href = link.rel === 'manifest' ? base : version ? `${base}&kind=icon&v=${version}` : link.dataset.fie;
    if (link.rel === 'icon') link.type = version || !link.dataset.fie.endsWith('.svg') ? 'image/png' : 'image/svg+xml';
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
  }
  try { localStorage.setItem(KEY(app), JSON.stringify({ company, version })); } catch { /* private browsing */ }
}
/** What this device used last, so the icon is right before anyone has signed in. */
export function useLastIcon(app) {
  const last = read(app);
  if (last?.company) useCompanyIcon(app, last.company, last.version || '');
}

/** The logo's fingerprint, as the database works it out (logo_version). '' without a logo. */
export async function logoVersion(logo) {
  if (!String(logo || '').startsWith('data:image/')) return '';
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(logo)));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The logo on a 512 px square in its own background colour; `mask` leaves room for a round cut. Base64 PNGs. */
export async function drawAppIcons(logo) {
  const img = new Image();
  img.src = logo;
  await img.decode();
  const SIZE = 512;
  const draw = (share) => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const ctx = canvas.getContext('2d');
    const k = (SIZE * share) / Math.max(img.naturalWidth, img.naturalHeight);
    const w = img.naturalWidth * k; const h = img.naturalHeight * k;
    ctx.fillStyle = background(img);
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.drawImage(img, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    return canvas.toDataURL('image/png').split(',')[1];
  };
  return { icon: draw(0.84), mask: draw(0.62) };
}
/** The colour the logo already sits on, when its four corners agree; otherwise white. */
function background(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  const at = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
  const [r, b] = [canvas.width - 1, canvas.height - 1];
  const corners = [at(0, 0), at(r, 0), at(0, b), at(r, b)];
  const same = corners.every((c) => c.every((v, i) => Math.abs(v - corners[0][i]) <= 12));
  return same ? `rgb(${corners[0].join()})` : '#fff';
}
