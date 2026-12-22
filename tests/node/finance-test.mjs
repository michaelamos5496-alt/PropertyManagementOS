const root = process.argv[2];
const repo = await import(root + '/js/services/repository.js');
const { db } = await import(root + '/js/services/demoDatabase.js');
const { ymd, addDays } = await import(root + '/js/utils/dates.js');

// Tenants need contact and ID details: test tenants get made-up ones unless a test sets them.
let __idSeq = 0;
const withId = (o = {}) => (o && typeof o === 'object' && !Array.isArray(o) ? { email: `t${Date.now().toString(36)}${(__idSeq += 1)}@example.com`, postalAddress: 'P.O. Box 1, Accra', idType: 'passport', idNumber: `P${100000 + __idSeq}`, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== '' || !['email', 'postalAddress', 'idType', 'idNumber'].includes(k))) } : o);

const assert = (cond, msg) => { if (!cond) { console.log('FAIL', msg); process.exitCode = 1; } else console.log('ok  ', msg); };
const org = 'org-g29';
const today = ymd();

// Fresh tenant + vacant unit
const unit = db.units.find((u) => u.organisationId === org && u.status === 'vacant' && !u.archivedAt && !db.leases.some((l) => l.unitId === u.id && l.endDate >= today));
const tenant = await repo.createTenant(org, withId({ type: 'individual', name: 'Kofi Test Mensah', phone: '0244000111', email: '' }));
// Test 1: lease activation generates schedule; repeat doesn't duplicate
const start = ymd(new Date(new Date().getFullYear(), new Date().getMonth() - 2, 1));
const lease = await repo.createLease(org, { tenantId: tenant.id, unitId: unit.id, startDate: start, termMonths: 12, rent: 3000, rentFrequency: 'monthly', deposit: 6000, paymentDay: 1 });
const n1 = db.charges.filter((c) => c.leaseId === lease.id).length;
assert(n1 === 12, `T1 lease schedule generated: ${n1} charges`);
const again = await repo.generateLeaseCharges(lease.id);
const n2 = db.charges.filter((c) => c.leaseId === lease.id).length;
assert(again.created === 0 && n2 === 12, `T1 repeat creates none (${again.created}), still ${n2}`);
const period = await repo.generateChargesForPeriod(org, { from: start, to: addDays(start, 400) });
assert(db.charges.filter((c) => c.leaseId === lease.id).length === 12, `T1 org-wide period generation: no duplicates (created ${period.created} elsewhere)`);
let dup = null; try { await repo.createCharge(org, { leaseId: lease.id, kind: 'rent', description: 'Rent dup', amount: '3000', dueDate: start, periodStart: start }); } catch (e) { dup = e.message; }
assert(dup && /already has a rent charge/.test(dup), 'T1 manual duplicate rent charge refused');

// Test 2: partial payment — take the charge due this month (or create a dedicated 3,000 charge due today)
const charge = await repo.createCharge(org, { leaseId: lease.id, kind: 'other', description: 'Test charge GHS 3,000', amount: '3000', dueDate: today });
const p1 = await repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '2000', paidOn: today, method: 'mobile_money', transactionRef: 'MM-T-0001', momoNetwork: 'mtn', senderNumber: '0244000111', allocations: [{ chargeId: charge.id, amount: '2000' }] });
let c = await repo.getCharge(charge.id);
assert(c.amountDue === 3000 && c.amountPaid === 2000 && c.balance === 1000 && c.status === 'partial', `T2 charged ${c.amountDue}, paid ${c.amountPaid}, outstanding ${c.balance}, status ${c.status}`);
// Test 3: final payment
const p2 = await repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '1000', paidOn: today, method: 'cash', allocations: [{ chargeId: charge.id, amount: '1000' }] });
c = await repo.getCharge(charge.id);
assert(c.status === 'paid' && c.balance === 0 && c.allocations.length === 2, `T3 status ${c.status}, balance ${c.balance}, ${c.allocations.length} allocations`);
// Test 4: receipt
const r = await repo.getReceipt(p2.id);
assert(r.amount === 1000 && r.lines.length === 1 && r.lines[0].applied === 1000 && r.lines[0].remaining === 0 && r.receiptNumber && r.method === 'Cash', `T4 receipt ${r.receiptNumber}: ${r.amount}, applied ${r.lines[0].applied}, remaining ${r.lines[0].remaining}`);
const r1 = await repo.getReceipt(p1.id);
assert(r1.lines[0].remaining === 1000, `T4 first receipt still shows 1,000 remaining at that time (${r1.lines[0].remaining})`);
// overpayment guard & duplicate ref
let e1 = null; try { await repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '500', paidOn: today, method: 'cash', allocations: [] }); } catch (e) { e1 = e; }
assert(e1?.field === 'acceptCredit', 'unallocated amount refused without explicit credit');
let e2 = null; try { await repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '10', paidOn: today, method: 'mobile_money', transactionRef: 'mm-t-0001', allocations: [], acceptCredit: true }); } catch (e) { e2 = e; }
assert(e2?.field === 'transactionRef', 'duplicate transaction reference refused');
{
  const firstMomo = db.payments.find((x) => x.organisationId === org && x.transactionRef && x.status !== 'reversed' && x.tenantId !== tenant.id);
  const otherRef = firstMomo.transactionRef;
  const sameTenantLease = db.leases.find((l) => l.tenantId === firstMomo.tenantId);
  let eSame = null; try { await repo.recordPayment(org, { tenantId: firstMomo.tenantId, leaseId: sameTenantLease.id, amount: '10', paidOn: today, method: 'mobile_money', transactionRef: otherRef, allocations: [], acceptCredit: true }); } catch (e) { eSame = e; }
  assert(eSame?.field === 'transactionRef', 'a MoMo ID is refused twice for the same tenant');
  const reused = await repo.recordPayment(org, { tenantId: firstMomo.tenantId, leaseId: sameTenantLease.id, amount: '10', paidOn: today, method: 'mobile_money', transactionRef: otherRef, allocations: [], acceptCredit: true, confirmReuse: true });
  assert(reused?.id && db.payments.find((x) => x.id === reused.id).referenceReuseConfirmed === true, 'with the box ticked, the same tenant can reuse a reference, and the payment notes it was confirmed');
  await repo.reversePayment(reused.id, { reason: 'Test of a confirmed reused reference' });
  const third = db.leases.find((l) => l.organisationId === org && l.tenantId !== tenant.id && l.tenantId !== firstMomo.tenantId && !db.payments.some((x) => x.tenantId === l.tenantId && x.transactionRef === otherRef));
  const chkShared = await repo.checkPaymentReference(org, otherRef, third.tenantId);
  assert(!chkShared.duplicate && chkShared.shared?.id === firstMomo.id, 'the form notes a MoMo ID shared with another tenant, without refusing it');
  const shared = await repo.recordPayment(org, { tenantId: third.tenantId, leaseId: third.id, amount: '10', paidOn: today, method: 'mobile_money', transactionRef: otherRef, allocations: [], acceptCredit: true });
  assert(shared?.id, 'the same MoMo ID can be recorded for a different tenant (one transfer, two tenants)');
  await repo.reversePayment(shared.id, { reason: 'Test of a shared MoMo ID' });
}
let e3 = null; try { await repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '5000', paidOn: today, method: 'cash', allocations: [{ chargeId: charge.id, amount: '10' }] }); } catch (e) { e3 = e; }
assert(e3?.field === 'allocations', 'allocation beyond balance refused');
// multi-charge payment + credit
const open = (await repo.listOpenCharges(org, { leaseId: lease.id })).filter((x) => x.isDue);
const total = open.reduce((s, x) => s + x.balance, 0);
const p3 = await repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: String(total + 250), paidOn: today, method: 'bank_transfer', transactionRef: 'FT-TEST-77', allocations: open.map((x) => ({ chargeId: x.id, amount: String(x.balance) })), acceptCredit: true });
assert(p3.unapplied === 250 && (await repo.getPayment(p3.id)).allocations.length === open.length, `multi-charge payment: ${open.length} allocations, ${p3.unapplied} credit`);
// reversal
await repo.reversePayment(p2.id, { reason: 'Recorded against the wrong tenant' });
c = await repo.getCharge(charge.id);
assert(c.balance === 1000 && c.status === 'partial', `reversal reopens charge: balance ${c.balance}`);
// apply credit
const applied = await repo.applyCredit(tenant.id);
c = await repo.getCharge(charge.id);
assert(applied.applied === 250 && c.balance === 750, `credit applied ${applied.applied}; charge balance ${c.balance}`);

// Test 5: overdue
const past = addDays(today, -10);
const od = await repo.createCharge(org, { leaseId: lease.id, kind: 'other', description: 'Overdue test', amount: '400', dueDate: past, issueDate: addDays(past, -5) });
const arrears = await repo.getArrears(org, { tenantId: tenant.id });
const row = arrears.rows.find((x) => x.id === od.id);
assert(row && row.daysOverdue === 10 && row.bucket === 'd8_30' && row.status === 'overdue', `T5 overdue ${row?.daysOverdue} days, bucket ${row?.bucket}`);

// Test 5b: a transaction reference is recorded once, across rent payments and deposit receipts
{
  const depX = db.deposits.find((d) => d.leaseId === lease.id);
  let e5 = null; try { await repo.recordDepositTransaction(depX.id, { type: 'receipt', amount: '1', date: today, method: 'mobile_money', transactionRef: 'MM T 0001' }); } catch (e) { e5 = e; }
  assert(e5?.field === 'transactionRef' && /payment PAY-/.test(e5.message), `T5b deposit receipt reusing a rent payment's reference refused (${e5?.message})`);
  await repo.recordDepositTransaction(depX.id, { type: 'receipt', amount: '1', date: today, method: 'mobile_money', transactionRef: 'DEP-MM-9001' });
  let e6 = null; try { await repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '10', paidOn: today, method: 'mobile_money', transactionRef: 'dep-mm-9001', allocations: [], acceptCredit: true }); } catch (e) { e6 = e; }
  assert(e6?.field === 'transactionRef' && /deposit payment/.test(e6.message), 'T5b rent payment reusing a deposit receipt\'s reference refused');
  let e7 = null; try { await repo.recordDepositTransaction(depX.id, { type: 'receipt', amount: '1', date: today, method: 'bank_transfer', transactionRef: 'DEP-MM-9001' }); } catch (e) { e7 = e; }
  assert(e7?.field === 'transactionRef', 'T5b second deposit receipt with the same reference refused');
  const chk = await repo.checkPaymentReference(org, 'DEP MM 9001');
  assert(chk.duplicate && /deposit payment/.test(chk.message), 'T5b payment form warns about a reference used on a deposit');
  const txn = db.depositTransactions.find((t) => t.transactionRef === 'DEP-MM-9001');
  await repo.reverseDepositTransaction(txn.id, { reason: 'Test receipt, undone' });
  const free = await repo.checkPaymentReference(org, 'DEP-MM-9001');
  assert(!free.duplicate, 'T5b a reversed deposit receipt frees its reference');
}

// Test 6: deposit excluded from income
const period6 = { from: today, to: today };
const before = await repo.getFinanceOverview(org, period6);
const dep = db.deposits.find((d) => d.leaseId === lease.id);
await repo.recordDepositTransaction(dep.id, { type: 'receipt', amount: '6000', date: today, method: 'cash' });
const after = await repo.getFinanceOverview(org, period6);
assert(after.kpis.rentCollected === before.kpis.rentCollected && after.kpis.netIncome === before.kpis.netIncome && after.kpis.depositsHeld === before.kpis.depositsHeld + 6000, `T6 deposit: collected unchanged (${after.kpis.rentCollected}), held +6000 (${before.kpis.depositsHeld}→${after.kpis.depositsHeld})`);
let e4 = null; try { await repo.recordDepositTransaction(dep.id, { type: 'deduction', amount: '7000', date: today, reason: 'Damage' }); } catch (e) { e4 = e; }
assert(e4, 'deduction above held refused');
await repo.recordDepositTransaction(dep.id, { type: 'deduction', amount: '500', date: today, reason: 'Broken window' });
const dv = await repo.getDeposit(dep.id);
assert(dv.held === 5500 && dv.status === 'partially_refunded', `deposit after deduction: held ${dv.held}, ${dv.status}`);

// Test 7: expense in property report
const exp = await repo.createExpense(org, { title: 'Test plumbing repair', category: 'maintenance', amount: '850.50', date: today, propertyId: unit.propertyId, unitId: unit.id, method: 'cash', vendor: 'Test plumber' });
const rep7 = await repo.getFinancialReport(org, 'expenses', { from: today, to: today, propertyId: unit.propertyId });
assert(rep7.rows.some((x) => x.reference === exp.reference && x.amount === 850.5), `T7 expense in report (${rep7.rows.length} rows)`);
const net = await repo.getFinancialReport(org, 'net_operating', { from: today, to: today });
assert(net.rows.length > 0, 'net operating report produced');

// Test 8: dashboard updates
const after8 = await repo.getFinanceOverview(org, period6);
assert(Math.abs(after8.kpis.expenses - after.kpis.expenses - 850.5) < 1e-9, `T8 expenses KPI +850.50 (${after.kpis.expenses}→${after8.kpis.expenses})`);

// Test 9: tenant profile
const tf = await repo.getTenantFinance(tenant.id);
assert(tf.payments.length === 3 && tf.receipts.length === 2 && tf.totals.outstanding > 0, `T9 tenant: ${tf.payments.length} payments, ${tf.receipts.length} receipts, outstanding ${tf.totals.outstanding}, credit ${tf.totals.credit}`);
const st = await repo.getFinancialReport(org, 'tenant_statement', { from: start, to: today, tenantId: tenant.id });
const closing = st.totals.balance;
assert(Math.abs(closing - (tf.totals.outstanding - tf.totals.credit)) < 0.001, `T9 statement closing balance ${closing} = outstanding − credit (${tf.totals.outstanding} − ${tf.totals.credit})`);

// Test 10: persistence — save happened; reload snapshot
const saved = JSON.parse(globalThis.localStorage.getItem('estateos.demo-db'));
assert(saved.db.payments.some((p) => p.id === p1.id) && saved.db.expenses.some((e) => e.id === exp.id), 'T10 records persisted in snapshot');

// Lease termination cancels future charges
await repo.terminateLease(lease.id, { lastDay: addDays(today, 5), reason: 'Relocated for work' });
const cancelled = db.charges.filter((x) => x.leaseId === lease.id && x.cancelledAt).length;
assert(cancelled > 0, `termination cancelled ${cancelled} future charges`);

// precision
const { parseMoney, toMinor } = await import(root + '/js/utils/money.js');
assert(parseMoney('0.1') + parseMoney('0.2') === 30 && toMinor(1.005) === 101 && parseMoney('1,234.56') === 123456 && parseMoney('1.234') === null, 'money parsing in minor units');