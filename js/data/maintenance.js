/**
 * DEMONSTRATION DATA — maintenance tickets.
 *
 * `unitLabel` is resolved to a unit id by the generator (null = common area).
 * `blocksOccupancy: true` marks a unit as "Under maintenance" (not lettable).
 * Times are relative to "now" so the demo always looks current.
 */

export const maintenanceSpecs = [
  /* ---- G29 Property Consults (demonstration tickets; costs in US$) ---- */
  {
    id: 'mnt-g29-2011', propertyId: 'prop-g29-acacia-court', unitLabel: 'A-101',
    title: 'Split AC unit leaking water indoors', category: 'HVAC', priority: 'high', status: 'open',
    hoursAgo: 7, vendor: null, costEstimate: 120,
    description: 'Condensate dripping from the bedroom split unit. Drain line likely blocked; facilities team to inspect.',
  },
  {
    id: 'mnt-g29-2008', propertyId: 'prop-g29-palm-court', unitLabel: null,
    title: 'Pool pump service', category: 'Other', priority: 'medium', status: 'in_progress',
    hoursAgo: 52, vendor: 'Aqua Clear Pools', costEstimate: 260,
    description: 'Quarterly service of the shared pool pump and filter. Pool closed for one afternoon.',
  },
  {
    id: 'mnt-g29-2005', propertyId: 'prop-g29-novo-westlands', unitLabel: 'A-G02', blocksOccupancy: true,
    title: 'Repaint and deep clean before re-letting', category: 'Renovation', priority: 'medium', status: 'in_progress',
    hoursAgo: 180, vendor: 'G29 Refurbishment Works', costEstimate: 850,
    description: 'End-of-tenancy refresh: walls, fittings and a deep clean. Unit off the market until it is complete.',
  },
  {
    id: 'mnt-g29-2002', propertyId: 'prop-g29-bay-tree-gardens', unitLabel: 'TH-03',
    title: 'Generator changeover switch fault', category: 'Generator', priority: 'urgent', status: 'open',
    hoursAgo: 3, vendor: null, costEstimate: 180,
    description: 'Backup power did not take over during the outage this morning. Electrician requested.',
  },
  {
    id: 'mnt-g29-1998', propertyId: 'prop-g29-danziger', unitLabel: 'A-302',
    title: 'Replace kitchen tap cartridge', category: 'Plumbing', priority: 'low', status: 'resolved',
    hoursAgo: 120, resolvedHoursAgo: 96, vendor: null, costEstimate: 40, actualCost: 35,
    description: 'Dripping mixer tap. Cartridge replaced by the facilities team.',
  },
];
