/**
 * DEMONSTRATION DATA — the GHS demo company for pilot testers.
 *
 * “Sankofa Homes (Demo)” is FICTIONAL. Its eight properties are in Accra,
 * Kumasi, Takoradi, Tema and Cape Coast, priced in Ghana cedis, and and cover every structure FIE supports:
 * apartment blocks, a commercial plaza, a rooms residence, a standalone
 * villa, townhouse terraces, a mixed-use building, an estate of houses and a
 * student hostel. Tenants, leases, payments and expenses are generated from
 * these specs by js/data/generate.js (demoDataset() below).
 *
 * Pilot testers can create their own copy of this company (marked DEMO) to
 * explore FIE. It is never mixed into a tester's real workspace, and
 * resetting it never touches real records.
 */

const DEMO_ORG = 'org-demo';
const floor = (level, count, unitType, extra = {}) => ({ level, count, unitType, ...extra });

export const demoOrganisation = {
  id: DEMO_ORG,
  name: 'Sankofa Homes (Demo)',
  shortName: 'Sankofa Homes',
  plan: 'Pilot',
  city: 'Accra',
  currency: 'GHS',
  demo: true,
  avatarBg: 'linear-gradient(145deg, #7E9C8A, #3F5E4A)',
};

export const demoUser = {
  id: 'user-demo-owner',
  name: 'Demo manager',
  role: 'Owner',
  email: '',
  memberships: [{ organisationId: DEMO_ORG, role: 'Owner' }],
};

export const demoPropertySpecs = [
  /* ---- Accra, Kumasi and Tema ---- */
  {
    id: 'prop-cantonments-court',
    organisationId: DEMO_ORG,
    code: 'CNT',
    name: 'Cantonments Court',
    type: 'apartments',
    address: '14 Switchback Road',
    area: 'Cantonments',
    city: 'Accra',
    region: 'Greater Accra',
    gps: 'GA-063-1294',
    image: 'assets/images/properties/cantonments-court.jpg',
    yearBuilt: 2016,
    owner: 'Sankofa Homes (Demo)',
    manager: 'Ama Owusu',
    landSizeAcres: 1.2,
    occupancyTarget: 0.88,
    rentRange: { apartment: [6500, 9800] },
    amenities: ['24h security', 'Standby generator', 'Borehole', 'Swimming pool', 'Gym'],
    buildings: [
      { code: 'A', name: 'Block A', floors: [floor(0, 4, 'apartment'), floor(1, 4, 'apartment'), floor(2, 4, 'apartment'), floor(3, 4, 'apartment')] },
      { code: 'B', name: 'Block B', floors: [floor(0, 4, 'apartment'), floor(1, 4, 'apartment'), floor(2, 4, 'apartment'), floor(3, 4, 'apartment')] },
    ],
  },
  {
    id: 'prop-oxford-plaza',
    organisationId: DEMO_ORG,
    code: 'OXF',
    name: 'Oxford Street Plaza',
    type: 'commercial',
    address: '62 Oxford Street',
    area: 'Osu',
    city: 'Accra',
    region: 'Greater Accra',
    gps: 'GA-016-4471',
    image: 'assets/images/properties/oxford-street-plaza.jpg',
    yearBuilt: 2012,
    owner: 'Sankofa Homes (Demo)',
    manager: 'Kwesi Ankrah',
    landSizeAcres: 0.4,
    occupancyTarget: 0.86,
    rentRange: { shop: [7500, 14000], office: [11000, 24000] },
    amenities: ['Lift', 'Customer parking', 'Standby generator', 'CCTV'],
    buildings: [
      { code: 'P', name: 'Main Building', floors: [floor(0, 6, 'shop'), floor(1, 4, 'office'), floor(2, 4, 'office')] },
    ],
  },
  {
    id: 'prop-east-legon-rooms',
    organisationId: DEMO_ORG,
    code: 'ELR',
    name: 'East Legon Residence',
    type: 'rooms',
    address: '9 Lagos Avenue',
    area: 'East Legon',
    city: 'Accra',
    region: 'Greater Accra',
    gps: 'GA-415-8820',
    image: 'assets/images/properties/east-legon-residence.jpg',
    yearBuilt: 2019,
    owner: 'Dr. Kwabena Asante (managed)',
    manager: 'Efua Sackey',
    landSizeAcres: 0.3,
    occupancyTarget: 0.92,
    rentRange: { room: [1100, 1800] },
    amenities: ['Shared kitchen', 'Wi-Fi', 'Laundry', 'Security'],
    buildings: [
      { code: 'R', name: 'Residence', floors: [floor(0, 6, 'room'), floor(1, 6, 'room')] },
    ],
  },
  {
    id: 'prop-airport-villa',
    organisationId: DEMO_ORG,
    code: 'ARV',
    name: 'Airport Residential Villa',
    type: 'house',
    address: '5 Ninth Lane',
    area: 'Airport Residential Area',
    city: 'Accra',
    region: 'Greater Accra',
    gps: 'GA-145-3367',
    image: 'assets/images/properties/airport-residential-villa.jpg',
    yearBuilt: 2014,
    owner: 'Sankofa Homes (Demo)',
    manager: 'Ama Owusu',
    landSizeAcres: 0.5,
    occupancyTarget: 1,
    rentRange: { house: [26000, 26000] },
    amenities: ['5 bedrooms', 'Boys’ quarters', 'Garden', 'Pool'],
    buildings: [
      { code: 'H', name: 'Main House', floors: [floor(0, 1, 'house', { labels: ['Whole house'] })] },
    ],
  },
  {
    id: 'prop-ahodwo-gardens',
    organisationId: DEMO_ORG,
    code: 'AHG',
    name: 'Ahodwo Gardens',
    type: 'townhouses',
    address: 'Plot 22, Daban Road',
    area: 'Ahodwo',
    city: 'Kumasi',
    region: 'Ashanti',
    gps: 'AK-039-5521',
    image: 'assets/images/properties/ahodwo-gardens.jpg',
    yearBuilt: 2021,
    owner: 'Sankofa Homes (Demo)',
    manager: 'Yaw Boateng',
    landSizeAcres: 1.8,
    occupancyTarget: 0.75,
    rentRange: { house: [9500, 12500] },
    amenities: ['Gated community', 'Children’s play area', 'Borehole'],
    buildings: [
      { code: 'T1', name: 'Terrace 1', floors: [floor(0, 4, 'house')] },
      { code: 'T2', name: 'Terrace 2', floors: [floor(0, 4, 'house')] },
    ],
  },
  {
    id: 'prop-harbour-view',
    organisationId: DEMO_ORG,
    code: 'HBV',
    name: 'Harbour View House',
    type: 'mixed',
    address: '18 Liberation Road',
    area: 'Market Circle',
    city: 'Takoradi',
    region: 'Western',
    gps: 'WS-090-2214',
    image: 'assets/images/properties/harbour-view-house.jpg',
    yearBuilt: 2009,
    owner: 'Sankofa Homes (Demo)',
    manager: 'Kwesi Ankrah',
    landSizeAcres: 0.35,
    occupancyTarget: 0.83,
    rentRange: { shop: [5000, 9000], apartment: [3800, 5600] },
    amenities: ['Sea view', 'Ground-floor retail', 'Water storage'],
    buildings: [
      { code: 'M', name: 'Main Building', floors: [floor(0, 3, 'shop'), floor(1, 3, 'apartment'), floor(2, 3, 'apartment'), floor(3, 3, 'apartment')] },
    ],
  },

  /* ---- Tema and Cape Coast ---- */
  {
    id: 'prop-tema-c25',
    organisationId: DEMO_ORG,
    code: 'T25',
    name: 'Community 25 Homes',
    type: 'townhouses',
    address: 'Block 7, Community 25',
    area: 'Community 25',
    city: 'Tema',
    region: 'Greater Accra',
    gps: 'GT-311-0098',
    image: 'assets/images/properties/community-25-homes.jpg',
    yearBuilt: 2020,
    owner: 'Sankofa Homes (Demo)',
    manager: 'Ama Owusu',
    landSizeAcres: 1.1,
    occupancyTarget: 0.84,
    rentRange: { house: [4200, 5600] },
    amenities: ['Estate security', 'Paved roads'],
    buildings: [
      { code: 'E', name: 'Estate', floors: [floor(0, 6, 'house')] },
    ],
  },
  {
    id: 'prop-cape-coast-hostel',
    organisationId: DEMO_ORG,
    code: 'CCH',
    name: 'Abura Student Hostel',
    type: 'hostel',
    address: 'Abura Junction',
    area: 'Abura',
    city: 'Cape Coast',
    region: 'Central',
    gps: 'CC-102-7741',
    image: 'assets/images/properties/abura-student-hostel.jpg',
    yearBuilt: 2017,
    owner: 'Sankofa Homes (Demo)',
    manager: 'Fiifi Acquah',
    landSizeAcres: 0.25,
    occupancyTarget: 0.9,
    rentRange: { room: [2400, 3600] }, // per bed, for the academic year
    rentFrequency: 'academic',
    gender: 'mixed',
    amenities: ['Study room', 'Wi-Fi', 'Water tank'],
    buildings: [
      // Shared rooms, let by the bed: 4 to a room downstairs (girls), 2 upstairs (boys); the last two on each floor mixed.
      { code: 'H', name: 'Hostel Block', floors: [floor(0, 10, 'room', { beds: 4, gender: 'female', mixedLast: 2 }), floor(1, 10, 'room', { beds: 2, gender: 'male', mixedLast: 2 })] },
    ],
  },
];

export const demoMaintenanceSpecs = [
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

export const demoActivitySpecs = [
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

/** Dataset for generateDemoDatabase(now, demoDataset()). */
export function demoDataset() {
  return {
    organisations: [demoOrganisation],
    user: demoUser,
    propertySpecs: demoPropertySpecs,
    maintenanceSpecs: demoMaintenanceSpecs,
    activitySpecs: demoActivitySpecs,
  };
}
