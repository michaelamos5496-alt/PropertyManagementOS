/**
 * Fit a photo into the round frame tenants' photos are shown in: drag to
 * move it, pinch, scroll or use the slider to zoom; arrow keys and + / - too.
 *
 *   const crop = await openCropper(box, fileOrUrl);   draws into `box`
 *   crop.toDataUrl()   the square inside the frame, as a small JPEG
 */
import { html } from './dom.js';
import { ImageError, checkImageFile } from './images.js';

const OUT = 480;
const MAX_ZOOM = 5;

export async function openCropper(box, source) {
  const isFile = typeof source !== 'string';
  if (isFile) checkImageFile(source);
  const url = isFile ? URL.createObjectURL(source) : source;
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch { throw new ImageError('This file could not be read as an image.'); } finally { if (isFile) setTimeout(() => URL.revokeObjectURL(url), 60_000); }
  const W = img.naturalWidth; const H = img.naturalHeight;

  box.innerHTML = String(html`
    <div class="cropper" tabindex="0" role="group" aria-label="Your photo in its frame. Arrow keys move it, plus and minus zoom."></div>
    <label class="cropper-zoom">Zoom <input type="range" min="1" max="${MAX_ZOOM}" step="0.01" value="1" data-zoom></label>`);
  const frame = box.querySelector('.cropper');
  const slider = box.querySelector('[data-zoom]');
  img.alt = '';
  img.draggable = false;
  frame.append(img);

  // The point of the photo at the middle of the frame, and how far it is zoomed in.
  const side = Math.min(W, H);
  let zoom = 1;
  let x = W / 2;
  let y = H > W ? side / 2 + (H - W) * 0.3 : H / 2; // faces are usually in the upper part
  const view = () => side / zoom; // the width of photo inside the frame
  const draw = () => {
    const half = view() / 2;
    x = Math.min(W - half, Math.max(half, x));
    y = Math.min(H - half, Math.max(half, y));
    const k = frame.clientWidth / view();
    img.style.transform = `translate(${(half - x) * k}px, ${(half - y) * k}px) scale(${k})`;
    slider.value = String(zoom);
  };
  const setZoom = (z) => { zoom = Math.min(MAX_ZOOM, Math.max(1, z)); draw(); };
  const move = (dx, dy) => { const k = view() / frame.clientWidth; x -= dx * k; y -= dy * k; draw(); };

  const fingers = new Map();
  const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
  frame.addEventListener('pointerdown', (e) => { try { frame.setPointerCapture(e.pointerId); } catch { /* already gone */ } fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
  frame.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId);
    if (!was) return;
    const before = fingers.size === 2 ? spread() : 0;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    move((e.clientX - was.x) / fingers.size, (e.clientY - was.y) / fingers.size);
    if (before) setZoom(zoom * (spread() / before));
  });
  for (const type of ['pointerup', 'pointercancel']) frame.addEventListener(type, (e) => fingers.delete(e.pointerId));
  frame.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(zoom * Math.exp(-e.deltaY / 400)); }, { passive: false });
  frame.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] }[e.key];
    if (step) move(...step);
    else if (e.key === '+' || e.key === '=') setZoom(zoom * 1.1);
    else if (e.key === '-') setZoom(zoom / 1.1);
    else return;
    e.preventDefault();
  });
  slider.addEventListener('input', () => setZoom(Number(slider.value)));
  new ResizeObserver(draw).observe(frame);
  draw();

  return {
    toDataUrl(size = OUT) {
      const canvas = document.createElement('canvas');
      canvas.width = size; canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, size, size);
      ctx.imageSmoothingQuality = 'high';
      const w = view();
      ctx.drawImage(img, x - w / 2, y - w / 2, w, w, 0, 0, size, size);
      return canvas.toDataURL('image/jpeg', 0.84);
    },
  };
}
