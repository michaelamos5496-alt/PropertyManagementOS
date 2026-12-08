/**
 * DEMONSTRATION DATA — standard documents held for each property.
 * Files are not real; in production these live in Supabase Storage.
 */

export const documentTemplates = [
  { key: 'title', name: 'Land title certificate', category: 'Legal', ext: 'PDF', sizeKb: [1800, 3200], ageDays: [1400, 3000] },
  { key: 'permit', name: 'Building permit', category: 'Legal', ext: 'PDF', sizeKb: [600, 1400], ageDays: [1500, 3200] },
  { key: 'fire', name: 'Fire safety certificate (GNFS)', category: 'Compliance', ext: 'PDF', sizeKb: [300, 700], ageDays: [30, 300] },
  { key: 'insurance', name: 'Property insurance policy', category: 'Insurance', ext: 'PDF', sizeKb: [900, 2100], ageDays: [10, 200] },
  { key: 'siteplan', name: 'Site plan', category: 'Plans', ext: 'PDF', sizeKb: [2500, 6800], ageDays: [1500, 3000] },
  { key: 'valuation', name: 'Valuation report', category: 'Finance', ext: 'PDF', sizeKb: [1200, 2600], ageDays: [90, 500] },
  { key: 'inventory', name: 'Fixtures & fittings inventory', category: 'Operations', ext: 'XLSX', sizeKb: [80, 240], ageDays: [20, 400] },
];
