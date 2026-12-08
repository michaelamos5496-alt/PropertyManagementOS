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

  {
    id: 'mnt-1041', propertyId: 'prop-cantonments-court', unitLabel: 'A-302',
    title: 'Water leak from bathroom ceiling', category: 'Plumbing', priority: 'urgent', status: 'open',
    hoursAgo: 5, vendor: null, costEstimate: 1200,
    description: 'Tenant reports water dripping from the bathroom ceiling, likely from the unit above. Isolation valve closed as a precaution.',
  },
  {
    id: 'mnt-1039', propertyId: 'prop-cantonments-court', unitLabel: 'B-G02',
    title: 'Air conditioner not cooling (living room)', category: 'HVAC', priority: 'high', status: 'in_progress',
    hoursAgo: 46, vendor: 'CoolBreeze AC Services', costEstimate: 1800,
    description: 'Split unit runs but does not cool. Technician suspects low refrigerant; gas top-up and leak test booked.',
  },
  {
    id: 'mnt-1036', propertyId: 'prop-cantonments-court', unitLabel: 'A-G03', blocksOccupancy: true,
    title: 'Kitchen refit before re-letting', category: 'Renovation', priority: 'medium', status: 'in_progress',
    hoursAgo: 240, vendor: 'Asanteman Joinery', costEstimate: 14500,
    description: 'Replace worktops and cabinets following end of tenancy. Unit off-market until completion.',
  },
  {
    id: 'mnt-1040', propertyId: 'prop-harbour-view', unitLabel: null,
    title: 'Generator service overdue (500-hour interval)', category: 'Generator', priority: 'high', status: 'open',
    hoursAgo: 140, vendor: null, costEstimate: 3200,
    description: 'Standby generator has exceeded its 500-hour service interval. Oil, filters and battery check required.',
  },
  {
    id: 'mnt-1033', propertyId: 'prop-harbour-view', unitLabel: 'M-203', blocksOccupancy: true,
    title: 'Full repaint and window seals before re-letting', category: 'Renovation', priority: 'medium', status: 'scheduled',
    hoursAgo: 310, vendor: 'Takoradi Finishing Works', costEstimate: 6800, scheduledInDays: 3,
    description: 'Interior repaint and replacement of perished window seals after rain ingress.',
  },
  {
    id: 'mnt-1038', propertyId: 'prop-oxford-plaza', unitLabel: 'P-G03',
    title: 'Roller shutter jammed', category: 'Structural', priority: 'medium', status: 'scheduled',
    hoursAgo: 96, vendor: 'Accra Shutters & Gates', costEstimate: 950, scheduledInDays: 2,
    description: 'Shop front shutter sticks half-way. Motor and guide rails to be inspected.',
  },
  {
    id: 'mnt-1037', propertyId: 'prop-east-legon-rooms', unitLabel: 'R-104',
    title: 'Faulty wall socket', category: 'Electrical', priority: 'medium', status: 'in_progress',
    hoursAgo: 28, vendor: 'Volta Electricals', costEstimate: 350,
    description: 'Socket by the desk sparks when used. Circuit isolated; replacement scheduled.',
  },
  {
    id: 'mnt-1032', propertyId: 'prop-ahodwo-gardens', unitLabel: 'T2-02',
    title: 'Estate gate motor intermittent', category: 'Security', priority: 'low', status: 'scheduled',
    hoursAgo: 216, vendor: 'SecureGate Kumasi', costEstimate: 1200, scheduledInDays: 5,
    description: 'Automatic gate occasionally fails to close. Reported by the resident at T2-02.',
  },
  {
    id: 'mnt-1029', propertyId: 'prop-cantonments-court', unitLabel: null,
    title: 'Swimming pool pump replacement', category: 'Plumbing', priority: 'high', status: 'resolved',
    hoursAgo: 300, resolvedHoursAgo: 20, vendor: 'AquaClear Pools', costEstimate: 4500, actualCost: 4380,
    description: 'Pump motor failed. Replaced with a new 1.5 HP unit.',
  },
  {
    id: 'mnt-1027', propertyId: 'prop-airport-villa', unitLabel: 'Villa',
    title: 'Garden irrigation timer reset', category: 'Grounds', priority: 'low', status: 'resolved',
    hoursAgo: 520, resolvedHoursAgo: 410, vendor: 'GreenLeaf Gardens', costEstimate: 250, actualCost: 250,
    description: 'Irrigation timer lost settings after a power outage.',
  },

  /* Coastline Homes & Hostels */
  {
    id: 'mnt-2011', propertyId: 'prop-tema-c25', unitLabel: 'E-03',
    title: 'Septic tank evacuation', category: 'Plumbing', priority: 'high', status: 'open',
    hoursAgo: 20, vendor: null, costEstimate: 900,
    description: 'Slow drainage reported. Septic tank due for evacuation.',
  },
  {
    id: 'mnt-2009', propertyId: 'prop-cape-coast-hostel', unitLabel: 'H-G07', blocksOccupancy: true,
    title: 'Ceiling board replacement', category: 'Structural', priority: 'medium', status: 'in_progress',
    hoursAgo: 120, vendor: 'Central Builders', costEstimate: 1400,
    description: 'Water-damaged ceiling boards to be replaced before the room is re-let.',
  },
  {
    id: 'mnt-2008', propertyId: 'prop-cape-coast-hostel', unitLabel: null,
    title: 'Overhead water tank cleaning', category: 'Water supply', priority: 'low', status: 'scheduled',
    hoursAgo: 72, vendor: 'Coastal Hygiene Services', costEstimate: 600, scheduledInDays: 6,
    description: 'Quarterly cleaning of the 5,000 L overhead tank.',
  },
];
