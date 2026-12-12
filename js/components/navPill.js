/**
 * Stretching highlight for a vertical menu: one rounded pill sits behind the
 * current item. Moving to another item, the edge facing it leads and the
 * other edge catches up later, so the pill stretches toward the new item and
 * then settles on it. A move started mid-way carries on from where the pill
 * is (each edge animates from its current value).
 *
 * The pill is an absolutely placed element inside the (position: relative)
 * menu, so it scrolls with the menu and keeps its shadow. No library.
 */

const LEAD_MS = 360;
const TRAIL_MS = 550;
const ease = (t) => 1 - (1 - t) ** 4; // quartic ease-out
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function createNavPill(menu) {
  const pill = document.createElement('span');
  pill.className = 'nav-pill';
  pill.setAttribute('aria-hidden', 'true');
  menu.prepend(pill);
  menu.classList.add('has-pill');

  // Each edge: distance from the menu's top (t) and from its content bottom (b).
  const edges = { t: { now: 0, from: 0, to: 0, start: 0, dur: 0 }, b: { now: 0, from: 0, to: 0, start: 0, dur: 0 } };
  let target = null;
  let frame = 0;
  let placed = false;

  const goal = (el) => {
    const top = el.offsetTop;
    return { t: top, b: menu.scrollHeight - (top + el.offsetHeight) };
  };
  const paint = () => {
    pill.style.top = `${edges.t.now}px`;
    pill.style.bottom = `${edges.b.now}px`;
  };
  const sideways = (el) => {
    pill.style.left = `${el.offsetLeft}px`;
    pill.style.width = `${el.offsetWidth}px`;
  };
  const tick = (now) => {
    let moving = false;
    for (const e of Object.values(edges)) {
      const p = e.dur ? Math.min(1, (now - e.start) / e.dur) : 1;
      e.now = e.from + (e.to - e.from) * ease(p);
      if (p < 1) moving = true;
    }
    paint();
    frame = moving ? requestAnimationFrame(tick) : 0;
  };

  /** Snap to an item without moving (first show, resize, re-render). */
  function snap(el) {
    target = el;
    if (!el) { pill.hidden = true; return; }
    pill.hidden = false;
    cancelAnimationFrame(frame); frame = 0;
    const g = goal(el);
    for (const k of ['t', 'b']) Object.assign(edges[k], { now: g[k], from: g[k], to: g[k], dur: 0 });
    sideways(el);
    paint();
    placed = true;
  }

  /** Slide to an item: the leading edge first, the trailing edge catching up. */
  function moveTo(el) {
    if (!el) { snap(null); return; }
    if (!placed || pill.hidden || reduced() || el === target) { snap(el); return; }
    target = el;
    const g = goal(el);
    const down = g.t > edges.t.now; // moving down: the bottom edge leads
    const [lead, trail] = down ? ['b', 't'] : ['t', 'b'];
    const now = performance.now();
    Object.assign(edges[lead], { from: edges[lead].now, to: g[lead], start: now, dur: LEAD_MS });
    Object.assign(edges[trail], { from: edges[trail].now, to: g[trail], start: now, dur: TRAIL_MS });
    sideways(el);
    if (!frame) frame = requestAnimationFrame(tick);
  }

  // The menu's size changes (sidebar collapsed / expanded, window resized): re-place.
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (target && !frame) snap(target); }) : null;
  ro?.observe(menu);

  return {
    moveTo,
    snap,
    destroy() { cancelAnimationFrame(frame); ro?.disconnect(); pill.remove(); menu.classList.remove('has-pill'); },
  };
}
