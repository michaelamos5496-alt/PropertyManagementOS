/**
 * What a tenant owes, from the portal's data. Pure, and the same rules as
 * the office's ledger (js/services/ledger.js), so both always agree: a charge
 * counts as owed from its due date; the day after, it is overdue.
 * Amounts are integer minor units; the server already added adjustments.
 */
export function summarise(data, today) {
  const charges = data.charges.map((c) => {
    const left = Math.max(0, c.amountMinor - c.paidMinor);
    const status = !left ? 'paid' : c.dueDate < today ? 'overdue' : c.paidMinor > 0 ? 'partial' : c.dueDate === today ? 'due' : 'upcoming';
    return { ...c, leftMinor: left, status, bill: data.bills?.[c.id] || null };
  });
  const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);
  const due = charges.filter((c) => c.leftMinor && c.dueDate <= today);
  const leases = data.leases.filter((l) => (l.terminatedOn || l.endDate) >= l.startDate);
  return {
    charges,
    due,
    owedMinor: sum(due, 'leftMinor'),
    overdueMinor: sum(due.filter((c) => c.status === 'overdue'), 'leftMinor'),
    next: charges.filter((c) => c.leftMinor && c.dueDate > today).sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1))[0] || null,
    paidMinor: sum(data.payments, 'amountMinor'),
    creditMinor: data.payments.reduce((n, p) => n + Math.max(0, p.amountMinor - sum(p.lines, 'amountMinor')), 0),
    current: leases.filter((l) => l.startDate <= today && (l.terminatedOn || l.endDate) >= today),
    upcoming: leases.filter((l) => l.startDate > today),
  };
}
