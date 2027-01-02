/**
 * Reference vocabularies shared by the demo data, the service layer and the
 * forms. Changing a label here changes it everywhere.
 *
 * In the Supabase phase these become Postgres enums or lookup tables
 * (see database/schema.sql).
 */

export const PROPERTY_TYPES = {
  house: { label: 'Standalone house', category: 'residential', defaultUnit: 'house', hint: 'One house, let as a home.' },
  apartments: { label: 'Apartment complex', category: 'residential', defaultUnit: 'apartment' },
  commercial: { label: 'Commercial building', category: 'commercial', defaultUnit: 'office' },
  rooms: { label: 'Rooms for rent', category: 'rooms', defaultUnit: 'room' },
  // Rooms shared by several tenants: each bed is let as its own unit.
  hostel: { label: 'Hostel', category: 'rooms', defaultUnit: 'room', byBed: true, defaultRentFrequency: 'academic' },
  // Key kept from when it was called "Townhouse estate"; spreadsheets may still say that.
  townhouses: { label: 'Gated estate', category: 'residential', defaultUnit: 'house', alias: 'Townhouse estate', hint: 'Several houses in one estate, each with its own number.' },
  mixed: { label: 'Mixed-use building', category: 'commercial', defaultUnit: 'apartment' },
};

export const PROPERTY_CATEGORIES = {
  residential: 'Residential',
  commercial: 'Commercial',
  rooms: 'Rooms',
};

/** Rentable spaces. "Category" groups them for reporting. */
export const UNIT_TYPES = {
  apartment: { label: 'Apartment', plural: 'Apartments', category: 'residential' },
  room: { label: 'Room', plural: 'Rooms', category: 'residential' },
  selfContained: { label: 'Self-contained room', plural: 'Self-contained rooms', category: 'residential' },
  chamberHall: { label: 'Chamber & hall', plural: 'Chamber & halls', category: 'residential' },
  house: { label: 'House', plural: 'Houses', category: 'residential' },
  office: { label: 'Office', plural: 'Offices', category: 'commercial' },
  shop: { label: 'Shop', plural: 'Shops', category: 'commercial' },
  storage: { label: 'Storage', plural: 'Storage units', category: 'commercial' },
};

/** Rent is stored per period. `months` lets us normalise to a monthly figure. */
export const RENT_FREQUENCIES = {
  monthly: { label: 'Monthly', per: 'month', months: 1 },
  quarterly: { label: 'Quarterly', per: 'quarter', months: 3 },
  biannual: { label: 'Every 6 months', per: '6 months', months: 6 },
  annual: { label: 'Yearly', per: 'year', months: 12 },
  daily: { label: 'Daily (short stay)', per: 'day', months: 12 / 365 },
  // Hostels: one payment per bed for the academic year (about 9 months),
  // charged once a year; counted as yearly rent in monthly figures.
  academic: { label: 'Per academic year', per: 'academic year', months: 12 },
};

/** "a month", "an academic year" */
export const perPeriod = (per) => `${/^[aeiou]/i.test(per) ? 'an' : 'a'} ${per}`;

/** Occupancy states a user may set directly. "Occupied" comes from a lease. */
export const SETTABLE_UNIT_STATUSES = ['vacant', 'reserved', 'maintenance'];

/**
 * Who a hostel, or one of its rooms, is for. Rooms are colour coded by it:
 * pink for girls, blue for boys, grey for mixed.
 */
export const HOSTEL_GENDERS = {
  female: { label: 'Girls', room: 'Girls’ room', color: '#E06C9F' },
  male: { label: 'Boys', room: 'Boys’ room', color: '#4F86D9' },
  mixed: { label: 'Mixed', room: 'Mixed room', color: '#9AA0A6' },
};

export const FURNISHING = {
  unfurnished: 'Unfurnished',
  semi: 'Semi-furnished',
  furnished: 'Furnished',
};

export const OWNERSHIP_TYPES = {
  company: 'Owned by the company',
  landlord: 'Managed for a landlord',
  joint: 'Joint venture',
};

export const PROPERTY_AMENITIES = [
  '24h security', 'Standby generator', 'Borehole', 'Water storage tank', 'Parking',
  'CCTV', 'Swimming pool', 'Gym', 'Lift', 'Gated compound', 'Solar backup', 'Fibre internet',
  'Clubhouse', 'Front desk', 'Electric fence', 'Tennis court', 'Gardens', 'Facilities team on site',
  'Fire alarm system', 'DStv connection',
];

export const UNIT_AMENITIES = [
  'Air conditioning', 'En-suite bathroom', 'Fitted kitchen', 'Balcony', 'Wardrobe',
  'Water heater', 'Prepaid meter', 'Dedicated parking', 'Wi-Fi ready', 'Ceiling fan', 'Store room',
  'Washing machine', 'Smart TV', 'Walk-in closet', 'Guest washroom', "Maid's quarters", 'Private pool',
];

export const REGIONS = [
  'Greater Accra', 'Ashanti', 'Western', 'Central', 'Eastern', 'Volta', 'Northern', 'Bono',
  'Bono East', 'Ahafo', 'Upper East', 'Upper West', 'Oti', 'Savannah', 'North East', 'Western North',
];

export const DOCUMENT_CATEGORIES = ['Title & land', 'Legal', 'Compliance', 'Insurance', 'Plans & drawings', 'Lease template', 'Other'];

/**
 * Photo library (Pexels, free licence; see assets/images/CREDITS.md).
 * Users can also attach their own photo; it is resized in the browser.
 */
export const PHOTO_LIBRARY = {
  property: [
    { id: 'cantonments-court', src: 'assets/images/properties/cantonments-court.jpg', label: 'Apartment block with balconies' },
    { id: 'oxford-street-plaza', src: 'assets/images/properties/oxford-street-plaza.jpg', label: 'Glass office building' },
    { id: 'east-legon-residence', src: 'assets/images/properties/east-legon-residence.jpg', label: 'Modern residence at dusk' },
    { id: 'airport-residential-villa', src: 'assets/images/properties/airport-residential-villa.jpg', label: 'Villa with palms' },
    { id: 'ahodwo-gardens', src: 'assets/images/properties/ahodwo-gardens.jpg', label: 'Brick townhouses' },
    { id: 'harbour-view-house', src: 'assets/images/properties/harbour-view-house.jpg', label: 'Low-rise block' },
    { id: 'community-25-homes', src: 'assets/images/properties/community-25-homes.jpg', label: 'Contemporary family home' },
    { id: 'abura-student-hostel', src: 'assets/images/properties/abura-student-hostel.jpg', label: 'Residence with balconies' },
  ],
  unit: [
    { id: 'bedroom-bright', src: 'assets/images/interiors/bedroom-bright.jpg', label: 'Bright bedroom' },
    { id: 'bedroom-warm', src: 'assets/images/interiors/bedroom-warm.jpg', label: 'Warm bedroom' },
    { id: 'living-grey', src: 'assets/images/interiors/living-grey.jpg', label: 'Living room' },
    { id: 'living-studio', src: 'assets/images/interiors/living-studio.jpg', label: 'Studio living area' },
    { id: 'living-luxury', src: 'assets/images/interiors/living-luxury.jpg', label: 'Large lounge' },
    { id: 'room-plain', src: 'assets/images/interiors/room-plain.jpg', label: 'Plain room' },
    { id: 'office-open', src: 'assets/images/interiors/office-open.jpg', label: 'Open-plan office shell' },
    { id: 'office-desks', src: 'assets/images/interiors/office-desks.jpg', label: 'Fitted office' },
  ],
};

/** Default photos per type, so new records never look broken. */
export const DEFAULT_PROPERTY_PHOTO = {
  house: PHOTO_LIBRARY.property[3].src,
  apartments: PHOTO_LIBRARY.property[0].src,
  commercial: PHOTO_LIBRARY.property[1].src,
  rooms: PHOTO_LIBRARY.property[7].src,
  hostel: PHOTO_LIBRARY.property[7].src,
  townhouses: PHOTO_LIBRARY.property[4].src,
  mixed: PHOTO_LIBRARY.property[5].src,
};

export const DEFAULT_UNIT_PHOTOS = {
  apartment: ['living-grey', 'bedroom-bright'],
  room: ['bedroom-warm'],
  selfContained: ['bedroom-bright'],
  chamberHall: ['living-studio', 'bedroom-warm'],
  house: ['living-luxury', 'bedroom-bright'],
  office: ['office-open', 'office-desks'],
  shop: ['room-plain'],
  storage: ['room-plain'],
};

export const unitPhoto = (id) => PHOTO_LIBRARY.unit.find((p) => p.id === id)?.src;

/* ---- Tenancy (Phase 3) ---- */

/** Identification a tenant can provide. */
export const TENANT_ID_TYPES = {
  ghana_card: 'Ghana Card',
  passport: 'Passport',
  voter_id: 'Voter ID',
  drivers_licence: 'Driver’s licence',
  nhis: 'NHIS card',
  ssnit: 'SSNIT card',
  non_citizen_card: 'Non-citizen Ghana Card',
  residence_permit: 'Residence permit',
  ecowas_card: 'ECOWAS ID card',
  student_id: 'Student ID',
  staff_id: 'Staff / work ID',
  business_registration: 'Business registration',
  other: 'Other ID',
};

export const TENANT_TYPES = { individual: 'Individual', company: 'Company' };

export const TERMINATION_REASONS = [
  'Moved out early by agreement',
  'Relocated for work',
  'Rent arrears',
  'Breach of lease terms',
  'Bought a home',
  'Property needed by the owner',
  'Other',
];

/* ---------------------------------------------------------------------- */
/* Finance (Phase 4)                                                       */
/* ---------------------------------------------------------------------- */

/** How money changed hands. Keys are stored; labels are shown. */
export const PAYMENT_METHODS = {
  cash: { label: 'Cash' },
  bank_transfer: { label: 'Bank transfer' },
  mobile_money: { label: 'Mobile Money' },
  cheque: { label: 'Cheque' },
  card: { label: 'Card' },
  other: { label: 'Other' },
};

export const MOMO_NETWORKS = {
  mtn: 'MTN MoMo',
  telecel: 'Telecel Cash',
  airteltigo: 'AirtelTigo Money',
};

export const EXPENSE_CATEGORIES = {
  maintenance: 'Maintenance and repairs',
  utilities: 'Utilities',
  cleaning: 'Cleaning',
  security: 'Security',
  management: 'Property management',
  insurance: 'Insurance',
  taxes: 'Taxes and statutory charges',
  staff: 'Staff costs',
  supplies: 'Supplies',
  other: 'Other',
};

/** Movements on a security deposit. */
export const DEPOSIT_TXN_TYPES = {
  receipt: { label: 'Deposit received', sign: 1 },
  deduction: { label: 'Deduction', sign: -1 },
  refund: { label: 'Refund paid', sign: -1 },
  forfeiture: { label: 'Forfeited', sign: -1 },
};

export const DEPOSIT_DEDUCTION_REASONS = [
  'Damage beyond fair wear and tear',
  'Unpaid rent at move-out',
  'Unpaid utility bills',
  'Cleaning at move-out',
  'Lost keys or access cards',
  'Other',
];

export const CHARGE_CANCEL_REASONS = [
  'Charged in error',
  'Duplicate charge',
  'Wrong amount — replaced by a new charge',
  'Lease ended early',
  'Lease cancelled',
  'Other',
];

export const ADJUSTMENT_REASONS = [
  'Rent discount agreed with the landlord',
  'Waiver approved by management',
  'Credit for repairs paid by the tenant',
  'Rent increase under the lease terms',
  'Late fee under the lease terms',
  'Correction of a billing error',
  'Other',
];

export const FOLLOW_UP_TYPES = {
  note: 'Internal note',
  call: 'Phone call',
  sms: 'SMS / WhatsApp reminder',
  visit: 'Site visit',
  letter: 'Demand letter',
  promise: 'Promise to pay',
};

/* Maintenance requests: the categories and priorities the form offers and
   the service accepts (one list, so both always agree). */
export const MAINTENANCE_CATEGORIES = ['Plumbing', 'Electrical', 'HVAC', 'Structural', 'Generator', 'Water supply', 'Security', 'Grounds', 'Renovation', 'Other'];
export const MAINTENANCE_PRIORITIES = ['low', 'medium', 'high', 'urgent'];

/**
 * A property's security deposit: `percent` of the rent for the whole lease.
 * rent is per rentFrequency; months is the lease's length. Whole cedis.
 * null when no percentage is set or there's no rent to go on.
 */
export function depositFromPercent({ percent, rent, rentFrequency = 'monthly', months }) {
  if (percent == null || percent === '' || !(Number(rent) > 0) || !(Number(months) > 0)) return null;
  const per = RENT_FREQUENCIES[rentFrequency]?.months || 1;
  const total = Number(rent) * Math.max(1, Number(months) / per);
  return Math.round((total * Number(percent)) / 100);
}

/** Whole months from the first day to the last day of a lease (rounded; at least 1). */
export function leaseMonths(startDate, endDate) {
  if (!startDate || !endDate) return null;
  const days = (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000 + 1;
  return days > 0 ? Math.max(1, Math.round(days / 30.44)) : null;
}
