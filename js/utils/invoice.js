/**
 * A bill as an invoice: its number, its items and how to pay. Shared by the
 * dashboard and the tenant portal, so both always show the same invoice.
 * A bill is an ordinary charge with `bill: { lines, reference, note, sentAt }`;
 * bills written before items existed show one line.
 */
import { MOMO_NETWORKS } from '../data/catalog.js';

/** CHG-000123 → INV-000123: the charge's own number, so the two never disagree. */
export const invoiceNumber = (charge) => String(charge.reference || '').replace(/^CHG-/, 'INV-');

/** Items: [{ description, quantity, unitMinor, amountMinor }]. */
export const invoiceLines = (charge) => (charge.bill?.lines?.length ? charge.bill.lines
  : [{ description: charge.description, quantity: 1, unitMinor: charge.amountMinor, amountMinor: charge.amountMinor }]);

/** A typed quantity (up to three decimals, e.g. meter units) → number, or null. */
export const parseQuantity = (value) => {
  const s = String(value ?? '').trim().replace(/,/g, '');
  return /^\d{1,6}(\.\d{1,3})?$/.test(s) && Number(s) > 0 ? Number(s) : null;
};
/** Quantity × price in minor units, worked out in whole thousandths. */
export const lineAmount = (quantity, unitMinor) => Math.round((Math.round(quantity * 1000) * unitMinor) / 1000);

/** What the charge is called in lists. */
export const invoiceTitle = (lines) => (lines.length > 1 ? `${lines[0].description.slice(0, 105)} and ${lines.length - 1} more` : lines[0].description);

/** The company's payment details: [label, value]. */
export const payToLines = (p) => [
  p?.momo?.number && ['Mobile Money', [MOMO_NETWORKS[p.momo.network], p.momo.number, p.momo.name].filter(Boolean).join(' · ')],
  p?.bank?.account && ['Bank', [p.bank.bank, p.bank.branch, p.bank.account, p.bank.name].filter(Boolean).join(' · ')],
  p?.cash && ['Cash', p.cash],
].filter(Boolean);
