/**
 * DEMONSTRATION DATA — operational events that are not derived from other
 * records. Payment, lease and maintenance activity is derived automatically
 * by the generator so it always matches the underlying data.
 */

export const extraActivitySpecs = [
  {
    id: 'act-g29-insp-wnt', type: 'inspection', propertyId: 'prop-g29-wentworth-place', hoursAgo: 20,
    title: 'Routine inspection completed', detail: 'Common areas, lift and fire systems checked. No issues noted.',
  },
  {
    id: 'act-g29-doc-acc', type: 'document', propertyId: 'prop-g29-acacia-court', hoursAgo: 44,
    title: 'Management agreement renewed', detail: 'Landlord agreement recorded for another 12 months.',
  },
];
