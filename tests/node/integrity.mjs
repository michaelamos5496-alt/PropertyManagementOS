const root = process.argv[2];
const { db } = await import(root + '/js/services/demoDatabase.js');
const { chargeState, paymentState, depositState } = await import(root + '/js/services/ledger.js');
const { rentPeriods } = await import(root + '/js/services/rentSchedule.js');
let bad = 0; const fail = (m) => { if (bad++ < 15) console.log('BAD', m); };
for (const c of db.charges) { const s = chargeState(c); if (s.paidMinor > s.effectiveMinor) fail(`overpaid charge ${c.id}`); if (!Number.isInteger(c.amountMinor)) fail(`non-integer ${c.id}`); }
for (const p of db.payments) { const s = paymentState(p); if (s.allocatedMinor > p.amountMinor) fail(`over-allocated payment ${p.id}`); }
for (const d of db.deposits) { const t = depositState(d); if (t.heldMinor < 0) fail(`neg deposit ${d.id}`); }
const keys = new Set(); for (const c of db.charges.filter((c) => c.kind === 'rent')) { const k = c.leaseId + c.periodStart; if (keys.has(k)) fail(`dup period ${k}`); keys.add(k); }
for (const r of ['payments', 'charges']) { const refs = new Set(); for (const x of db[r]) { const k = x.organisationId + x.reference; if (refs.has(k)) fail(`dup ref ${k}`); refs.add(k); } }
const tx = new Set(); for (const p of db.payments.filter((p) => p.transactionRef && p.status !== 'reversed')) { const k = p.organisationId + p.transactionRef.toUpperCase(); if (tx.has(k)) fail(`dup txn ref ${k}`); tx.add(k); }
// schedule: total scheduled per full-term lease == rent * months/step
let over = 0; for (const l of db.leases.filter((l) => !l.terminatedOn && l.rentFrequency !== 'daily')) { const ps = rentPeriods(l, { currency: 'GHS' }); const n = ps.length; const step = { monthly: 1, quarterly: 3, biannual: 6, annual: 12 }[l.rentFrequency]; if (step && l.termMonths && n !== Math.ceil(l.termMonths / step)) over++; }
console.log('leases with unexpected period count:', over);
console.log(`charges ${db.charges.length}, payments ${db.payments.length}, allocations ${db.allocations.length}, deposits ${db.deposits.length}, expenses ${db.expenses.length}; problems: ${bad}`);
console.log('snapshot size KB', Math.round(JSON.stringify(db).length / 1024));