const P = process.argv[2];
const { generateDemoDatabase } = await import(P + '/js/data/generate.js');
const strip = (db) => { const c = structuredClone(db); return JSON.stringify(c, (k, v) => (['at', 'createdAt', 'updatedAt', 'recordedAt', 'savedAt', 'generatedAt'].includes(k) ? undefined : v)); };
// The app always generates from 06:00 on the day (demoDatabase.generationTime),
// so two devices on the same day must get identical data.
const at6 = (s) => { const d = new Date(s); d.setHours(6, 0, 0, 0); return d; };
const a = generateDemoDatabase(at6('2026-12-09T08:00:00'));
const b = generateDemoDatabase(at6('2026-12-09T23:10:00'));
const sa = strip(a), sb = strip(b);
console.log('identical (ignoring timestamps):', sa === sb, 'charges', a.charges.length, b.charges.length, 'payments', a.payments.length, b.payments.length);
if (sa !== sb) { let i = 0; while (sa[i] === sb[i]) i++; console.log('first diff:', sa.slice(i - 80, i + 60), '\n vs', sb.slice(i - 80, i + 60)); }