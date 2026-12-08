/**
 * DEMONSTRATION DATA — operational events that are not derived from other
 * records. Payment, lease and maintenance activity is derived automatically
 * by the generator so it always matches the underlying data.
 */

export const extraActivitySpecs = [
  {
    id: 'act-insp-arv', type: 'inspection', propertyId: 'prop-airport-villa', hoursAgo: 26,
    title: 'Routine inspection completed', detail: 'No issues noted. Next inspection due in 90 days.',
  },
  {
    id: 'act-doc-oxf', type: 'document', propertyId: 'prop-oxford-plaza', hoursAgo: 52,
    title: 'Insurance policy renewed', detail: 'Policy schedule uploaded to property documents.',
  },
  {
    id: 'act-insp-ahg', type: 'inspection', propertyId: 'prop-ahodwo-gardens', hoursAgo: 75,
    title: 'Quarterly estate walk-through', detail: 'Landscaping and drainage checked. Gate motor issue logged.',
  },
  {
    id: 'act-doc-c25', type: 'document', propertyId: 'prop-tema-c25', hoursAgo: 30,
    title: 'Fire safety certificate uploaded', detail: 'GNFS certificate valid for 12 months.',
  },
];
