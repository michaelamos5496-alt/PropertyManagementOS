/**
 * The website's laptop in 3D (three.js): an aluminium laptop whose lid
 * opens on its hinge as you scroll, the screen lighting up with the FIE
 * dashboard (light or dark, with the website's theme). The flat laptop
 * picture stays underneath as the fallback: no WebGL, reduced motion, or
 * anything going wrong leaves the page exactly as it was.
 *
 * mountLaptop3d(page) → Promise<boolean> (true once the 3D laptop shows).
 */
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, MeshStandardMaterial, MeshBasicMaterial,
  PlaneGeometry, BoxGeometry, TextureLoader, CanvasTexture, SRGBColorSpace, PMREMGenerator,
  ACESFilmicToneMapping, Color, MathUtils, Vector3, Shape, ShapeGeometry,
  RoundedBoxGeometry, RoomEnvironment,
} from '../../assets/vendor/three-0.187.0/three-laptop.js';

const SHOTS = { light: 'assets/images/home/overview.jpg', dark: 'assets/images/home/overview-dark.jpg' };

// Laptop dimensions (centimetres, roughly a 14-inch notebook).
const W = 31.2;        // width
const D = 22;          // depth of the base
const T = 1.05;        // base thickness
const LT = 0.55;       // lid thickness
const LH = 21.2;       // lid height
const SCREEN = { w: 28.6, h: 17.9, y: 10.9 }; // 16:10 panel, centre height on the lid

const OPEN = -0.24;           // fully open: a little past upright (≈104°)
const SHUT = Math.PI / 2;     // lid flat on the keyboard

const theme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (n) => Math.min(1, Math.max(0, n));

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

/** A rounded rectangle as a flat shape (bezel, trackpad). */
function roundedRect(w, h, r) {
  const s = new Shape();
  const x = -w / 2; const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return new ShapeGeometry(s, 8);
}

/** The keyboard, drawn once onto a canvas: keys on a dark well. */
function keyboardTexture() {
  const c = document.createElement('canvas');
  c.width = 1400; c.height = 560;
  const g = c.getContext('2d');
  g.fillStyle = '#1b1c1f';
  g.beginPath(); g.roundRect(0, 0, c.width, c.height, 26); g.fill();
  const key = (x, y, w, h) => {
    g.fillStyle = '#0d0d0f';
    g.beginPath(); g.roundRect(x, y, w, h, 10); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.05)';
    g.beginPath(); g.roundRect(x + 2, y + 2, w - 4, h * 0.45, 8); g.fill();
  };
  const pad = 22; const gap = 12;
  const unit = (c.width - pad * 2 - gap * 13) / 14;
  const rowH = (c.height - pad * 2 - gap * 5) / 6;
  // Function row (shorter), then five rows with a few wider keys.
  const rows = [
    { h: rowH * 0.6, keys: Array(14).fill(1) },
    { keys: [...Array(13).fill(1), 1] },
    { keys: [1.5, ...Array(12).fill(1), 0.5] },
    { keys: [1.8, ...Array(11).fill(1), 1.2] },
    { keys: [2.3, ...Array(10).fill(1), 1.7] },
    { keys: [1, 1, 1.25, 5.5, 1.25, 1, 1, 1, 1] },
  ];
  let y = pad;
  for (const row of rows) {
    const h = row.h || rowH;
    const total = row.keys.reduce((a, b) => a + b, 0);
    const scale = (c.width - pad * 2 - gap * (row.keys.length - 1)) / (total * unit);
    let x = pad;
    for (const k of row.keys) {
      const w = k * unit * scale;
      key(x, y, w, h);
      x += w + gap;
    }
    y += h + gap + (row.h ? (rowH - h) : 0);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A soft shadow under the laptop. */
function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 127);
  grad.addColorStop(0, 'rgba(0,0,0,0.38)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.14)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  return new CanvasTexture(c);
}

const METAL = {
  light: { color: '#d4d6da', roughness: 0.32 },
  dark: { color: '#55575d', roughness: 0.38 },
};

export async function mountLaptop3d(page) {
  const device = page.querySelector('.home-device');
  const stage = page.querySelector('.home-device-stage');
  if (!device || !stage || !webglAvailable()) return false;

  let renderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch { return false; }
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.className = 'home-device__3d';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', device.querySelector('img')?.alt || 'The FIE dashboard on a laptop');

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  pmrem.dispose();

  const camera = new PerspectiveCamera(26, 1, 1, 400);

  /* ---- Materials ---- */
  const metal = new MeshStandardMaterial({ metalness: 0.92, ...METAL[theme()] });
  const black = new MeshStandardMaterial({ color: '#0a0a0b', metalness: 0.2, roughness: 0.5 });
  const trackpadMat = new MeshStandardMaterial({ metalness: 0.85, roughness: 0.22, color: new Color(METAL[theme()].color).multiplyScalar(0.94) });
  const keys = keyboardTexture();
  const keyboardMat = new MeshStandardMaterial({ map: keys, metalness: 0.3, roughness: 0.6 });
  const screenMat = new MeshBasicMaterial({ color: '#000000', toneMapped: false });
  const loader = new TextureLoader();
  const textures = {};
  const loadShot = (name) => {
    if (!textures[name]) {
      textures[name] = loader.loadAsync(SHOTS[name]).then((t) => { t.colorSpace = SRGBColorSpace; t.anisotropy = 8; return t; });
    }
    return textures[name];
  };

  /* ---- Model ---- */
  const laptop = new Group();
  scene.add(laptop);

  const base = new Mesh(new RoundedBoxGeometry(W, T, D, 4, 0.5), metal);
  base.position.y = T / 2;
  laptop.add(base);

  const keyboard = new Mesh(new PlaneGeometry(W * 0.84, W * 0.84 * (560 / 1400)), keyboardMat);
  keyboard.rotation.x = -Math.PI / 2;
  keyboard.position.set(0, T + 0.012, -D / 2 + 2.2 + (W * 0.84 * 0.4) / 2);
  laptop.add(keyboard);

  const trackpad = new Mesh(roundedRect(W * 0.38, 7.6, 0.7), trackpadMat);
  trackpad.rotation.x = -Math.PI / 2;
  trackpad.position.set(0, T + 0.01, D / 2 - 1.3 - 3.8);
  laptop.add(trackpad);

  const hingeMat = new MeshStandardMaterial({ color: '#2b2c30', metalness: 0.8, roughness: 0.4 });
  const hinge = new Mesh(new BoxGeometry(W * 0.8, LT * 0.9, 0.5), hingeMat);
  hinge.position.set(0, T + LT * 0.45, -D / 2 + 0.25);
  laptop.add(hinge);

  // The lid turns on the back edge of the base.
  const pivot = new Group();
  pivot.position.set(0, T + LT / 2 + 0.02, -D / 2 + 0.55);
  laptop.add(pivot);
  const lid = new Group();
  pivot.add(lid);
  const shell = new Mesh(new RoundedBoxGeometry(W, LH, LT, 4, 0.26), metal);
  shell.position.set(0, LH / 2 - LT / 2, 0);
  lid.add(shell);
  const bezel = new Mesh(roundedRect(W - 0.5, LH - 0.5, 0.75), black);
  bezel.position.set(0, LH / 2 - LT / 2, LT / 2 + 0.006);
  lid.add(bezel);
  const screen = new Mesh(new PlaneGeometry(SCREEN.w, SCREEN.h), screenMat);
  screen.position.set(0, SCREEN.y - LT / 2, LT / 2 + 0.012);
  lid.add(screen);

  const shadow = new Mesh(new PlaneGeometry(W * 1.45, D * 1.45), new MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, toneMapped: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.01;
  laptop.add(shadow);

  /* ---- Theme ---- */
  const applyTheme = async () => {
    const name = theme();
    metal.color.set(METAL[name].color);
    metal.roughness = METAL[name].roughness;
    trackpadMat.color.set(METAL[name].color).multiplyScalar(0.94);
    try {
      const tex = await loadShot(name);
      if (theme() !== name) return;
      screenMat.map = tex;
      screenMat.needsUpdate = true;
    } catch { /* the screen stays dark */ }
    wake();
  };

  /* ---- Camera path: from above the shut laptop to facing the open screen ---- */
  const camFrom = new Vector3(0, 46, 50);
  const camTo = new Vector3(0, 13, 64);
  const lookFrom = new Vector3(0, 0, 2);
  const lookTo = new Vector3(0, 10.9, -D / 2);
  const camPos = new Vector3();
  const look = new Vector3();

  let target = 0;   // progress from the scroll position
  let shown = 0;    // eased towards target, for a little inertia
  let running = false;
  let visible = true;
  let destroyed = false;

  const progressFromScroll = () => {
    const h = page.clientHeight;
    const r = stage.getBoundingClientRect();
    const start = h * 0.55;                 // starts as the laptop comes up the screen
    const span = start - (h - r.height);    // ends as the stage's end reaches the bottom
    return clamp01((start - r.top) / Math.max(1, span));
  };

  const resize = () => {
    const w = canvas.clientWidth; const hh = canvas.clientHeight;
    if (!w || !hh) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, w < 600 ? 1.75 : 2));
    renderer.setSize(w, hh, false);
    camera.aspect = w / hh;
    // Keep the open laptop's width in frame on narrow (portrait) screens.
    camera.fov = camera.aspect < 1.25 ? 26 * (1.25 / camera.aspect) ** 0.85 : 26;
    camera.updateProjectionMatrix();
    wake();
  };

  const draw = () => {
    const p = ease(shown);
    pivot.rotation.x = MathUtils.lerp(SHUT, OPEN, ease(clamp01(shown * 1.1)));
    camPos.lerpVectors(camFrom, camTo, p);
    look.lerpVectors(lookFrom, lookTo, p);
    camera.position.copy(camPos);
    camera.lookAt(look);
    laptop.rotation.y = MathUtils.lerp(-0.42, 0, p);
    // The screen wakes as the lid rises.
    const glow = clamp01((shown - 0.35) / 0.5);
    screenMat.color.setScalar(screenMat.map ? 0.05 + 0.95 * glow : 0);
    renderer.render(scene, camera);
  };

  const tick = () => {
    if (destroyed) return;
    if (!page.isConnected) { destroy(); return; }
    target = progressFromScroll();
    shown += (target - shown) * 0.14;
    if (Math.abs(target - shown) < 0.0005) shown = target;
    draw();
    if (shown !== target && visible) requestAnimationFrame(tick);
    else running = false;
  };
  function wake() {
    if (running || destroyed || !visible) return;
    running = true;
    requestAnimationFrame(tick);
  }

  const onScroll = () => wake();
  const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) wake(); }, { root: page, rootMargin: '200px 0px' });
  const sized = new ResizeObserver(resize);
  const themeWatch = new MutationObserver(() => { applyTheme(); });

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    page.removeEventListener('scroll', onScroll);
    seen.disconnect(); sized.disconnect(); themeWatch.disconnect();
    scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    [metal, black, hingeMat, trackpadMat, keyboardMat, screenMat, shadow.material].forEach((m) => { m.map?.dispose?.(); m.dispose(); });
    Object.values(textures).forEach((t) => t.then((x) => x.dispose()).catch(() => {}));
    envTarget.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }

  // Show the 3D laptop over the flat one, which stays in the page.
  device.prepend(canvas);
  page.classList.add('home--3d');
  page.addEventListener('scroll', onScroll, { passive: true });
  seen.observe(stage);
  sized.observe(canvas);
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  resize();
  shown = target = progressFromScroll();
  await applyTheme();
  draw();
  requestAnimationFrame(() => canvas.classList.add('is-ready'));
  return true;
}
