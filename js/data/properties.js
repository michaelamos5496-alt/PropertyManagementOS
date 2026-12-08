/**
 * DEMONSTRATION DATA — property portfolio specifications.
 *
 * Each property declares its physical hierarchy compactly:
 *   property → buildings → floors → units
 * js/data/generate.js expands these into concrete unit records, and derives
 * tenants, leases, rent charges and payments that are consistent with them.
 *
 * FIE runs a single organisation, the client G29 Property Consults; its
 * portfolio lives in ./clients/ and is taken from its public listings.
 */

import { g29Specs } from './clients/g29.js';

/** Helper: a floor with `count` units of one type. */
const floor = (level, count, unitType, extra = {}) => ({ level, count, unitType, ...extra });

export { UNIT_TYPES, PROPERTY_TYPES } from './catalog.js';

export const propertySpecs = [
  /* ---------------- G29 Property Consults (first client; see clients/g29.js) ---------------- */
  ...g29Specs,
];
