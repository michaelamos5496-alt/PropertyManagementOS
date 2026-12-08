/**
 * DEMONSTRATION DATA — property portfolio specifications.
 *
 * Each property declares its physical hierarchy compactly:
 *   property → buildings → floors → units
 * js/data/generate.js expands these into concrete unit records, and derives
 * tenants, leases, rent charges and payments that are consistent with them.
 *
 * Sample organisations (Meridian, Coastline): names and addresses are
 * fictional, using real Ghanaian localities. The first client's portfolio
 * lives in ./clients/ and is mostly taken from its public listings.
 */

import { g29Specs } from './clients/g29.js';

/** Helper: a floor with `count` units of one type. */
const floor = (level, count, unitType, extra = {}) => ({ level, count, unitType, ...extra });

export { UNIT_TYPES, PROPERTY_TYPES } from './catalog.js';

export const propertySpecs = [
  /* ---------------- G29 Property Consults (first client; see clients/g29.js) ---------------- */
  ...g29Specs,

  /* ---------------- Meridian Estates Ltd ---------------- */
  {
    id: 'prop-cantonments-court',
    organisationId: 'org-meridian',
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
    owner: 'Meridian Estates Ltd',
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
    organisationId: 'org-meridian',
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
    owner: 'Meridian Estates Ltd',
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
    organisationId: 'org-meridian',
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
    organisationId: 'org-meridian',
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
    owner: 'Meridian Estates Ltd',
    manager: 'Ama Owusu',
    landSizeAcres: 0.5,
    occupancyTarget: 1,
    rentRange: { house: [26000, 26000] },
    amenities: ['5 bedrooms', 'Boys’ quarters', 'Garden', 'Pool'],
    buildings: [
      { code: 'H', name: 'Main House', floors: [floor(0, 1, 'house', { labels: ['Villa'] })] },
    ],
  },
  {
    id: 'prop-ahodwo-gardens',
    organisationId: 'org-meridian',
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
    owner: 'Meridian Estates Ltd',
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
    organisationId: 'org-meridian',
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
    owner: 'Meridian Estates Ltd',
    manager: 'Kwesi Ankrah',
    landSizeAcres: 0.35,
    occupancyTarget: 0.83,
    rentRange: { shop: [5000, 9000], apartment: [3800, 5600] },
    amenities: ['Sea view', 'Ground-floor retail', 'Water storage'],
    buildings: [
      { code: 'M', name: 'Main Building', floors: [floor(0, 3, 'shop'), floor(1, 3, 'apartment'), floor(2, 3, 'apartment'), floor(3, 3, 'apartment')] },
    ],
  },

  /* ---------------- Coastline Homes & Hostels ---------------- */
  {
    id: 'prop-tema-c25',
    organisationId: 'org-coastline',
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
    owner: 'Coastline Homes',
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
    organisationId: 'org-coastline',
    code: 'CCH',
    name: 'Abura Student Hostel',
    type: 'rooms',
    address: 'Abura Junction',
    area: 'Abura',
    city: 'Cape Coast',
    region: 'Central',
    gps: 'CC-102-7741',
    image: 'assets/images/properties/abura-student-hostel.jpg',
    yearBuilt: 2017,
    owner: 'Coastline Homes',
    manager: 'Fiifi Acquah',
    landSizeAcres: 0.25,
    occupancyTarget: 0.9,
    rentRange: { room: [650, 950] },
    amenities: ['Study room', 'Wi-Fi', 'Water tank'],
    buildings: [
      { code: 'H', name: 'Hostel Block', floors: [floor(0, 10, 'room'), floor(1, 10, 'room')] },
    ],
  },
];
