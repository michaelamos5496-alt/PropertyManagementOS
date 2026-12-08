/**
 * Suggest names for new rooms / units by continuing the pattern of the
 * existing ones: A-104 → A-105, Room 9 → Room 10, Shop A → Shop B,
 * 3A, 3B → 3C, PH-01 → PH-02. Pure functions; no data access.
 */

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Split a label into a numeric or letter sequence it can continue. */
export function parseLabel(label) {
  const text = String(label || '').trim();
  let m = text.match(/^(.*?)(\d+)([^\d]*)$/);
  if (m) return { kind: 'number', prefix: m[1], digits: m[2], suffix: m[3] };
  m = text.match(/^(.*[\s\-_.])?([A-Za-z])$/);
  if (m) return { kind: 'letter', prefix: m[1] || '', letter: m[2] };
  return { kind: 'none', base: text };
}

const nextLetter = (c) => {
  const upper = c === c.toUpperCase();
  const n = c.toUpperCase().charCodeAt(0) - 64 + 1;
  if (n > 26) return null;
  const out = String.fromCharCode(64 + n);
  return upper ? out : out.toLowerCase();
};

/**
 * Turn a template label into a generator of candidate labels, starting after
 * the highest label in `peers` that follows the same pattern.
 */
function sequenceFrom(template, peers) {
  const t = parseLabel(template);
  if (t.kind === 'number') {
    const same = peers.map(parseLabel).filter((p) => p.kind === 'number' && p.prefix === t.prefix && p.suffix === t.suffix);
    // 3A, 3B … : the same number with a single-letter suffix counts by letter.
    if (/^[A-Za-z]$/.test(t.suffix)) {
      const lettered = peers.map(parseLabel).filter((p) => p.kind === 'number' && p.prefix === t.prefix && p.digits === t.digits && /^[A-Za-z]$/.test(p.suffix));
      if (lettered.length > 1) {
        let c = lettered.map((p) => p.suffix).sort(collator.compare).at(-1);
        return () => { c = c && nextLetter(c); return c ? `${t.prefix}${t.digits}${c}` : null; };
      }
    }
    let n = Math.max(...same.map((p) => Number(p.digits)), Number(t.digits));
    const width = t.digits.length;
    return () => { n += 1; return `${t.prefix}${String(n).padStart(width, '0')}${t.suffix}`; };
  }
  if (t.kind === 'letter') {
    const same = peers.map(parseLabel).filter((p) => p.kind === 'letter' && p.prefix === t.prefix && /[A-Za-z]/.test(p.letter));
    let c = [t.letter, ...same.map((p) => p.letter)].sort(collator.compare).at(-1);
    return () => { c = c && nextLetter(c); return c ? `${t.prefix}${c}` : null; };
  }
  // "Penthouse" → "Penthouse 2", "Penthouse 3" …
  let n = 1;
  return () => { n += 1; return `${t.base} ${n}`; };
}

/**
 * Re-base a label from a unit on another floor onto a new floor, when its
 * number starts with that floor's level: A-104 (level 1) → A-201 (level 2),
 * A-G03 (ground) → A-101 (level 1). Returns null when there is no such trend.
 */
export function shiftToLevel(template, fromLevel, toLevel) {
  if (!(toLevel >= 1)) return null;
  const t = parseLabel(template);
  if (t.kind !== 'number') return null;
  if (fromLevel >= 1) {
    const lv = String(fromLevel);
    const rest = t.digits.length - lv.length;
    if (!t.digits.startsWith(lv) || rest < 2) return null; // 104 is level-coded; 14 is just a number
    return `${t.prefix}${toLevel}${'1'.padStart(rest, '0')}${t.suffix}`;
  }
  if (fromLevel === 0 && /G$/i.test(t.prefix)) {
    return `${t.prefix.slice(0, -1)}${toLevel}${'1'.padStart(t.digits.length, '0')}${t.suffix}`;
  }
  return null;
}

/**
 * Pick `count` unused labels.
 *   template  the label to continue (e.g. the last unit added on this floor)
 *   peers     labels that may share its pattern (to continue after the highest)
 *   taken     every live label in the property (compared case-insensitively)
 *   start     optional first label to try as-is (e.g. a re-based A-201)
 *   fallback  (n) => label, used when there is no template or it runs out
 */
export function suggestLabels({ template = '', peers = [], taken = [], count = 1, start = '', fallback }) {
  const used = new Set(taken.map((l) => String(l).toLowerCase()));
  const out = [];
  const take = (label) => {
    if (!label || label.length > 24 || used.has(label.toLowerCase())) return false;
    used.add(label.toLowerCase());
    out.push(label);
    return true;
  };
  if (start) take(start);
  const next = template || start ? sequenceFrom(start || template, start ? [] : peers) : null;
  for (let guard = 0; next && out.length < count && guard < 2000; guard += 1) {
    const label = next();
    if (label === null) break;
    take(label);
  }
  for (let n = 1; out.length < count && n < 10000; n += 1) take(fallback(n));
  return out.slice(0, count);
}

/** Newest first; units created together are ordered by label, highest first. */
export const latestFirst = (a, b) => (new Date(b.createdAt) - new Date(a.createdAt)) || collator.compare(b.label, a.label);
