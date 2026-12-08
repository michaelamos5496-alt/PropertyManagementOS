/**
 * Swipeable card rows.
 *
 * Mark a container with data-swipe and, on phones (≤600px), CSS turns it
 * into a horizontal, scroll-snapping row of cards (see css/mobile.css).
 * This module adds position dots that track the scroll and can be tapped.
 *
 *   data-swipe            phones only, cards ≈ 86% wide
 *   data-swipe="tiles"    phones only, two small tiles visible
 *   data-swipe="always"   every screen size (photo galleries)
 *
 * Native scrolling does the work: momentum, rubber-banding and snapping come
 * from the browser, so it feels right on iOS and Android and stays
 * interruptible. Call watchSwipers(container) once; new rows are enhanced
 * automatically as pages render.
 */

const phone = window.matchMedia('(max-width: 600px)');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/** The visible cards of a row (looks through display:contents wrappers). */
function slidesOf(track) {
  const out = [];
  for (const child of track.children) {
    if (child.classList.contains('swipe-dots')) continue;
    if (getComputedStyle(child).display === 'contents') out.push(...child.children);
    else out.push(child);
  }
  return out.filter((el) => el.getClientRects().length);
}

function setup(track) {
  track.dataset.swipeReady = '1';
  const mode = track.dataset.swipe;
  const dots = document.createElement('div');
  dots.className = 'swipe-dots';
  dots.setAttribute('role', 'group');
  dots.setAttribute('aria-label', track.dataset.swipeLabel || 'Cards');
  track.after(dots);

  let slides = [];
  let active = -1;
  let frame = 0;

  const enabled = () => mode === 'always' || phone.matches;

  const nearest = () => {
    const left = track.getBoundingClientRect().left + parseFloat(getComputedStyle(track).scrollPaddingLeft || 0);
    let best = 0;
    let bestDist = Infinity;
    slides.forEach((el, i) => {
      const d = Math.abs(el.getBoundingClientRect().left - left);
      if (d < bestDist) { best = i; bestDist = d; }
    });
    // At the very end, the last card may not be able to reach the start edge.
    if (track.scrollLeft + track.clientWidth >= track.scrollWidth - 2) best = slides.length - 1;
    return best;
  };

  // data-swipe-fit: the row takes the height of the card in view, so a tall
  // neighbour doesn't leave a gap under a short one.
  const fit = (i) => {
    const want = track.hasAttribute('data-swipe-fit') && enabled() && slides[i]
      ? `${Math.ceil(slides[i].offsetHeight + parseFloat(getComputedStyle(track).paddingTop) + parseFloat(getComputedStyle(track).paddingBottom))}px`
      : '';
    if (track.style.height !== want) track.style.height = want;
  };

  const paint = () => {
    frame = 0;
    const i = nearest();
    fit(i);
    if (i === active) return;
    active = i;
    [...dots.children].forEach((dot, n) => dot.setAttribute('aria-current', String(n === i)));
    track.dispatchEvent(new CustomEvent('swipe:change', { detail: { index: i } }));
  };

  const build = () => {
    slides = slidesOf(track);
    // Watch each slide too, so a slide that grows (e.g. "Show all") resizes a fitted row.
    if (track.hasAttribute('data-swipe-fit')) slides.forEach((s) => { if (!s.__swipeObserved) { s.__swipeObserved = true; slideResize.observe(s); } });
    const overflowing = track.scrollWidth > track.clientWidth + 2;
    const show = enabled() && overflowing && slides.length > 1 && slides.length <= 24;
    dots.hidden = !show;
    track.toggleAttribute('data-swipe-active', enabled() && overflowing);
    if (enabled() && overflowing) {
      track.tabIndex = 0; // scrollable regions must be reachable by keyboard
      track.setAttribute('role', 'region');
      track.setAttribute('aria-label', `${track.dataset.swipeLabel || 'Cards'}, swipe or use arrow keys`);
    } else {
      track.removeAttribute('tabindex');
      track.removeAttribute('role');
      track.removeAttribute('aria-label');
    }
    if (!show) { fit(-1); return; }
    if (dots.children.length !== slides.length) {
      dots.innerHTML = slides.map((_s, n) => `<button class="swipe-dots__dot" type="button" data-to="${n}" aria-label="Show item ${n + 1} of ${slides.length}"></button>`).join('');
      active = -1;
    }
    paint();
  };

  const goTo = (i) => {
    const target = slides[Math.max(0, Math.min(i, slides.length - 1))];
    if (!target) return;
    const offset = target.getBoundingClientRect().left - track.getBoundingClientRect().left - parseFloat(getComputedStyle(track).scrollPaddingLeft || 0);
    track.scrollBy({ left: offset, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  };
  track.swipeTo = goTo;

  track.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(paint); }, { passive: true });
  dots.addEventListener('click', (event) => {
    const dot = event.target.closest('[data-to]');
    if (dot) goTo(Number(dot.dataset.to));
  });
  track.addEventListener('keydown', (event) => {
    if (event.target !== track || !track.hasAttribute('data-swipe-active')) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      goTo(nearest() + (event.key === 'ArrowRight' ? 1 : -1));
    }
  });

  const slideResize = new ResizeObserver(() => { if (active >= 0) fit(active); });
  const resize = new ResizeObserver(() => build());
  resize.observe(track);
  const mutations = new MutationObserver(() => build());
  mutations.observe(track, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden'] });
  phone.addEventListener('change', build);
  build();
}

/** Enhance every data-swipe row inside root, now and whenever content changes. */
export function watchSwipers(root) {
  const scan = () => root.querySelectorAll('[data-swipe]:not([data-swipe-ready])').forEach(setup);
  new MutationObserver(scan).observe(root, { childList: true, subtree: true });
  scan();
}
