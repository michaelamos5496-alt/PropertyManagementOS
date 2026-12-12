/**
 * Row sweep: a card's rows (title, fields, buttons…) change over in one
 * gentle wave instead of all at once. Each row gets a start offset (0..1)
 * from a stretch of a sine curve, so the wave's edge bows as it travels but
 * never goes ragged; the curve's phase is new every time, so no two swaps
 * lead with the same row, yet each stays calm.
 *
 * Web Animations only (no library). Skipped when reduced motion is asked for.
 */

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';

/** Start offsets (0..1), one per row, along one gentle bow. */
export function rowOffsets(count) {
  const a = Math.random() * Math.PI * 2;
  const raw = Array.from({ length: count }, (_, i) => Math.sin(a + i * 0.13 * (10 / Math.max(count, 10))));
  const lo = Math.min(...raw);
  const hi = Math.max(...raw);
  return raw.map((v) => (hi === lo ? 0.5 : (v - lo) / (hi - lo)));
}

const rowsOf = (card) => [...card.children].filter((el) => !el.hidden && el.getClientRects().length);

/** Bring a card's rows in along a fresh bow. */
export function sweepIn(card, { delay = 0, spread = 220, duration = 460 } = {}) {
  if (!card || reduced() || !card.animate) return;
  const rows = rowsOf(card);
  const offsets = rowOffsets(rows.length);
  rows.forEach((row, i) => row.animate(
    [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
    { duration, delay: delay + offsets[i] * spread, easing: EASE_OUT, fill: 'backwards' },
  ));
}

/** Send a card's rows out along a fresh bow; resolves when they are gone. */
export function sweepOut(card, { spread = 120, duration = 200 } = {}) {
  if (!card || reduced() || !card.animate) return Promise.resolve();
  const rows = rowsOf(card);
  const offsets = rowOffsets(rows.length);
  const runs = rows.map((row, i) => row.animate(
    [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-10px)' }],
    { duration, delay: offsets[i] * spread, easing: EASE_IN, fill: 'forwards' },
  ));
  return Promise.all(runs.map((r) => r.finished.catch(() => {})));
}

/**
 * Swap one card for another: the outgoing card is held where it was (out of
 * the layout, inert) while its rows leave, and the new card's rows arrive
 * as the last of them fade. A swap started mid-sweep clears the previous ghost first.
 */
export function sweepSwap(oldCard, oldRect, newCard, host) {
  host.querySelectorAll('[data-sweep-ghost]').forEach((g) => g.remove());
  if (!oldCard || !oldRect || reduced() || !newCard?.animate) { sweepIn(newCard); return; }
  oldCard.setAttribute('data-sweep-ghost', '');
  oldCard.setAttribute('aria-hidden', 'true');
  oldCard.inert = true;
  Object.assign(oldCard.style, {
    position: 'fixed', top: `${oldRect.top}px`, left: `${oldRect.left}px`, width: `${oldRect.width}px`,
    margin: '0', pointerEvents: 'none', zIndex: '1',
  });
  host.append(oldCard);
  sweepOut(oldCard).then(() => oldCard.remove());
  sweepIn(newCard, { delay: 240 });
}
