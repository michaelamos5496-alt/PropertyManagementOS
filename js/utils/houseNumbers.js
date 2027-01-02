/**
 * House numbers in an estate, as people write them: "1-40", "1 to 12, 14, 24B".
 * Returns { labels: ['House 1', …], problem } (problem: a sentence, or '').
 */
export const MAX_HOUSES = 400;

/** "24" or "24b" → "House 24B"; a name such as "Villa Rose" stays as typed. */
export function houseLabel(value) {
  const t = String(value ?? '').trim().replace(/\s+/g, ' ');
  const m = t.match(/^(?:house\s*(?:no\.?|number)?\s*)?([A-Za-z]?-?\d+[A-Za-z]?)$/i);
  return m ? `House ${m[1].toUpperCase()}` : t;
}

export function parseHouseNumbers(value) {
  const labels = [];
  const seen = new Set();
  const stop = (problem) => ({ labels: [], problem });
  for (const raw of String(value ?? '').split(/[,;\n]+/)) {
    const part = raw.trim();
    if (!part) continue;
    const range = part.match(/^(\d+)\s*(?:-|–|—|to)\s*(\d+)$/i);
    let found;
    if (range) {
      const [from, to] = [Number(range[1]), Number(range[2])];
      if (to < from) return stop(`“${part}” runs backwards. Write the lower number first, e.g. ${to}-${from}.`);
      if (to - from >= MAX_HOUSES) return stop(`Add at most ${MAX_HOUSES} houses at once.`);
      found = Array.from({ length: to - from + 1 }, (_x, i) => `House ${from + i}`);
    } else {
      found = [houseLabel(part)];
      if (found[0].length > 24) return stop(`“${part.slice(0, 30)}” is too long. Separate the numbers with commas, e.g. 1-40, 42, 24B.`);
    }
    for (const label of found) {
      if (seen.has(label.toLowerCase())) return stop(`${label} is there twice.`);
      seen.add(label.toLowerCase());
      labels.push(label);
    }
    if (labels.length > MAX_HOUSES) return stop(`Add at most ${MAX_HOUSES} houses at once.`);
  }
  return { labels, problem: '' };
}
