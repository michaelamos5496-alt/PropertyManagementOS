const P = process.argv[2];
const repo = await import(P + '/js/services/repository.js');
const ops = await import(P + '/js/services/operations.js');
const { suggestAllocation } = await import(P + '/js/services/ledger.js');
const { db } = await import(P + '/js/services/demoDatabase.js');
let ok = 0, bad = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log('ok  ', name); } else { bad++; console.log('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra).slice(0, 400)); } };
const run = ops.runOperation;
const org = 'org-g29';
const code = (r) => r.ok ? 'ok' : r.error.code;

// ---- Shared business rule: allocation
const a = suggestAllocation([{ id: 'b', dueDate: '2026-02-01', outstandingMinor: 500 }, { id: 'a', dueDate: '2026-01-01', outstandingMinor: 300 }, { id: 'z', dueDate: '2025-12-01', outstandingMinor: 0 }], 600);
t('allocation: oldest first, capped, skips settled', JSON.stringify(a) === '{"lines":[{"chargeId":"a","amountMinor":300},{"chargeId":"b","amountMinor":300}],"unallocatedMinor":0}', a);
t('allocation: surplus reported', suggestAllocation([{ id: 'a', dueDate: '2026-01-01', outstandingMinor: 100 }], 250).unallocatedMinor === 150);

// ---- Manager
await repo.getSession('ama.owusu@example.com');
const list = ops.listOperations();
t('catalogue lists read, prepare and write ops', ['read', 'prepare', 'write'].every((k) => list.some((o) => o.kind === k)), list.map((o) => o.name).join());
t('catalogue never lists human-only changes', !list.some((o) => Object.hasOwn(ops.HUMAN_ONLY, o.name)));

for (const o of list.filter((o) => o.kind === 'read' && o.name !== 'lease.details')) {
  const input = o.input.propertyId?.required ? { propertyId: db.properties.find((p) => p.organisationId === org).id } : {};
  const r = await run(o.name, input);
  t(`read ${o.name}`, r.ok, r.error);
}
const ts = await run('tenants.search', { query: '', limit: 100 });
t('tenant search never returns ID numbers', ts.ok && ts.data.tenants.length && ts.data.tenants.every((x) => !('idNumber' in x) && !('idType' in x)));
t('manager sees balances', ts.data.tenants.some((x) => 'balance' in x));
const anyWithLease = ts.data.tenants.find((x) => x.leaseId);
const ld = await run('lease.details', { tenantId: anyWithLease.id });
t('lease details needs an id', code(await run('lease.details', {})) === 'invalid_input');
t('lease details by tenant', ld.ok && ld.data.id === anyWithLease.leaseId, ld.error);

t('unknown operation', code(await run('drop.tables')) === 'unknown_operation');
t('human-only refused', code(await run('payment.record', {})) === 'human_only' && code(await run('lease.terminate', {})) === 'human_only');
t('unknown input field refused (no organisationId override)', code(await run('tenants.search', { organisationId: 'org-other' })) === 'invalid_input');
t('wrong type refused', (await run('tenants.search', { limit: 'lots' })).error?.field === 'limit');
t('missing required field', (await run('property.details', {})).error?.field === 'propertyId');
t('not found', code(await run('property.details', { propertyId: 'prop-nope' })) !== 'ok');

// Prepare → confirm → write, tenant
const before = { tenants: db.tenants.length, audit: db.auditLog.length };
const draftIn = { name: 'Kwesi Ops Test', phone: '0244111222', email: 'kwesi.ops@example.com', postalAddress: 'P.O. Box 2, Accra', idType: 'ghana_card', idNumber: 'GHA-111222333-4' };
const tp = await run('tenant.prepare', draftIn);
t('tenant.prepare ok', tp.ok, tp.error);
t('draft hides ID number', tp.ok && tp.data.draft.idNumber === '[withheld]');
t('prepare saved nothing', db.tenants.length === before.tenants && db.auditLog.length === before.audit);
const badPhone = await run('tenant.prepare', { name: 'X Y', phone: '12' });
t('prepare applies the real phone rule', badPhone.error?.code === 'invalid_input' && badPhone.error.field === 'phone', badPhone.error);
const unconfirmed = await run('tenant.create', draftIn);
t('write needs confirmation', code(unconfirmed) === 'confirmation_required' && db.tenants.length === before.tenants);
const created = await run('tenant.create', draftIn, { confirmed: true });
t('confirmed write saves', created.ok && db.tenants.length === before.tenants + 1, created.error);
const ent = db.auditLog[0];
t('audit names the person and the assistant channel', ent.action === 'tenant.created' && ent.channel === 'assistant' && ent.actorId === 'mem-ama-owusu' && ent.actorRole === 'manager', ent);
t('channel back to app', repo.currentChannel() === 'app');
t('duplicate phone caught by business rule', (await run('tenant.prepare', draftIn)).error?.field === 'phone');

// Lease
const vacant = db.units.find((u) => u.organisationId === org && u.status === 'vacant' && !u.archivedAt && !db.leases.some((l) => l.unitId === u.id && l.endDate >= '2026-01-01'));
const leaseIn = { tenantId: created.data.id, unitId: vacant.id, startDate: new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10), termMonths: 12, rent: '800', rentFrequency: 'monthly', deposit: '1600', paymentDay: 1 };
const lp = await run('lease.prepare', leaseIn);
t('lease.prepare checks and returns a draft', lp.ok && lp.data.draft.unitId === vacant.id, lp.error);
const lc = await run('lease.create', leaseIn, { confirmed: true });
t('lease.create confirmed', lc.ok, lc.error);
t('lease signing audited as assistant', db.auditLog.some((e) => e.action === 'lease.signed' && e.channel === 'assistant' && e.entityId === lc.data?.id));
t('same dates now conflict', (await run('lease.prepare', { ...leaseIn })).error?.field === 'startDate');

// Expense
const ex = { title: 'Gate repair', category: 'maintenance', amount: '120', date: new Date().toISOString().slice(0, 10), method: 'cash', propertyId: vacant.propertyId };
t('expense.prepare', (await run('expense.prepare', ex)).ok);
t('expense.prepare rejects bad category', (await run('expense.prepare', { ...ex, category: 'party' })).error?.field === 'category');
const ec = await run('expense.create', ex, { confirmed: true });
t('expense.create audited as assistant', ec.ok && db.auditLog[0].action === 'expense.recorded' && db.auditLog[0].channel === 'assistant', ec.error || db.auditLog[0]);

// Maintenance
const mc = await run('maintenance.create', { propertyId: vacant.propertyId, title: 'Corridor light out', category: 'electrical', priority: 'low' }, { confirmed: true });
t('maintenance.create audited as assistant', mc.ok && db.auditLog[0].action === 'maintenance.created' && db.auditLog[0].channel === 'assistant', mc.error);

// Reminder + reports
const owing = (await run('rent.outstanding', {})).data.charges[0];
const rr = await run('rentReminder.prepare', { tenantId: owing.tenantId });
t('rent reminder drafted, not sent', rr.ok && rr.data.draft.message.includes('overdue') && /Not sent/.test(rr.data.note), rr.error);
for (const type of ['portfolio', 'arrears', 'collections', 'maintenance']) t(`report ${type}`, (await run('report.prepare', { type })).ok);

// ---- Facility officer: scoped, no finance
const s = await repo.getSession('belinda.yiadom@example.com');
const mine = s.user.propertyIds;
const other = db.properties.find((p) => p.organisationId === org && !mine.includes(p.id));
t('facility: finance read forbidden', code(await run('rent.outstanding')) === 'forbidden' && code(await run('payments.history')) === 'forbidden' && code(await run('finance.summary')) === 'forbidden');
t('facility: other property forbidden', code(await run('property.details', { propertyId: other.id })) === 'forbidden');
t('facility: occupancy of other property forbidden', code(await run('property.occupancy', { propertyId: other.id })) === 'forbidden');
t('facility: draft at other property forbidden', code(await run('maintenance.prepare', { propertyId: other.id, title: 'Leak in hall' })) === 'forbidden');
t('facility: draft at own property ok', (await run('maintenance.prepare', { propertyId: mine[0], title: 'Leak in hall' })).ok);
t('facility: tenant draft forbidden', code(await run('tenant.prepare', draftIn)) === 'forbidden');
t('facility: expense forbidden', code(await run('expense.create', ex, { confirmed: true })) === 'forbidden');
const fs = await run('tenants.search', {});
t('facility: tenant search has no money fields', fs.ok && fs.data.tenants.every((x) => !('balance' in x)));
const fsum = await run('portfolio.summary');
t('facility: summary without rent figures', fsum.ok && !('outstanding' in fsum.data) && fsum.data.properties === mine.length, fsum.data);
const fm = await run('maintenance.list', { propertyId: other.id });
t('facility: other property maintenance list empty', fm.ok && fm.data.total === 0);
t('facility: report arrears forbidden', code(await run('report.prepare', { type: 'arrears' })) === 'forbidden');


console.log(`\n${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
