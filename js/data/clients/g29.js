/**
 * CLIENT PORTFOLIO — G29 Property Consults Limited (first client).
 *
 * Source: G29's website (g29.vercel.app), listing data "DESCRIPTION OF
 * COMPLEXES UNDER MANAGEMENT" / "PROPERTY DETAILS - G29 PROPERTY MANAGEMENT"
 * (Nov 2026). Taken from the source as published:
 *   property names, areas, types, descriptions, amenities, storeys, photos,
 *   bedroom / bathroom / size figures and USD prices.
 *
 * How published ranges become variants:
 *   "3 – 5 bed, 2.5 – 5.5 bath, 150 – 319 m², $2,500 – $3,500" gives two
 *   variants, the smallest and the largest, each with its end of the range.
 *   Variants named in a description but without a published price have
 *   rent: null ("price on request"). Intermediate sizes are not invented.
 *   One layout with a price range keeps the range (rent → rentMax).
 *
 * DEMONSTRATION ONLY (not from G29): the number of units, how they are laid
 * out on floors, unit numbers, tenants, leases, payments, maintenance and
 * documents. Street addresses and digital addresses are not published, so
 * they are left empty for the team to fill in.
 *
 * Listing content: description, amenities, details, status (for rent / for
 * sale), availability, price label and photo gallery come from
 * g29-listings.js, generated from the website source by
 * scripts/import-g29.mjs. Re-run it when the website changes.
 */
import { g29Listings } from './g29-listings.js';

const PHOTOS = 'assets/images/clients/g29';
const photos = (slug, n = 3) => Array.from({ length: n }, (_v, i) => `${PHOTOS}/${slug}/photo-${i + 1}.jpg`);
const cover = (slug) => `${PHOTOS}/${slug}/cover.jpg`;

/** Shared across G29's portfolio ("come standard across our portfolio"). */
const BASE_AMENITIES = ['24h security', 'CCTV', 'Gated compound', 'Standby generator', 'Fibre internet', 'Water storage tank', 'Parking', 'Facilities team on site', 'DStv connection'];
const UNIT_BASE = ['Air conditioning', 'Fitted kitchen', 'Water heater', 'Washing machine', 'Wardrobe'];

/** A floor whose units cycle through the given variant keys. */
const floor = (level, variants) => ({ level, count: variants.length, unitType: 'apartment', variants });

/** Floors 0…storeys-1, each with the same pattern of variants. */
const storeys = (n, pattern) => Array.from({ length: n }, (_v, level) => floor(level, pattern));

const common = {
  organisationId: 'org-g29',
  city: 'Accra',
  region: 'Greater Accra',
  address: '',
  gps: '',
  yearBuilt: null,
  landSizeAcres: null,
  ownershipType: 'landlord',
  owner: 'Private landlord (managed by G29)',
  source: 'g29.vercel.app',
};

const specs = [
  {
    ...common,
    id: 'prop-g29-acacia-court', code: 'ACA', name: 'Acacia Court', type: 'apartments', area: 'North Ridge',
    image: cover('acacia-court'), manager: 'Ama Owusu', occupancyTarget: 0.83,
    description: "Spacious rooms and contemporary decor distinguish this three-bedroom apartment complex in North Ridge. The well-designed kitchen is a favourite, and the bedrooms' furnishings offer an ideal and safe environment.",
    amenities: [...BASE_AMENITIES, 'Swimming pool', 'Fire alarm system'],
    variants: [
      { key: '3bed', name: '3-bedroom apartment', bedrooms: 3, bathrooms: 2.5, sizeSqm: 150, rent: 2500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony', 'Guest washroom'], images: photos('acacia-court') },
      { key: '5bed', name: '5-bedroom apartment', bedrooms: 5, bathrooms: 5.5, sizeSqm: 319, rent: 3500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony', 'Guest washroom'], images: photos('acacia-court').reverse() },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(3, ['3bed', '5bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-palm-court', code: 'PLM', name: 'Palm Court', type: 'apartments', area: 'Airport Residential',
    image: cover('palm-court'), manager: 'Kojo Mensah', occupancyTarget: 0.83,
    description: 'Furnished and unfurnished three-bedroom apartments with beautiful decor, flooded with natural light from large windows. The kitchen is well equipped with high-end fitted appliances and granite countertops.',
    amenities: [...BASE_AMENITIES, 'Swimming pool', 'Electric fence', 'Fire alarm system'],
    variants: [
      { key: '3bed', name: '3-bedroom apartment', bedrooms: 3, bathrooms: 2.5, sizeSqm: 150, rent: 2500, rentMax: 3500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony', 'En-suite bathroom', 'Walk-in closet', 'Wi-Fi ready'], images: photos('palm-court') },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(3, ['3bed', '3bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-bay-tree-gardens', code: 'BTG', name: 'Bay Tree Gardens', type: 'townhouses', area: 'North Ridge',
    image: cover('bay-tree-gardens'), manager: 'Ama Owusu', occupancyTarget: 0.83,
    description: "A contemporary three-bedroom townhouse in North Ridge offering the ideal blend of comfort, convenience and elegance, in one of Accra's most convenient areas for long-term rentals.",
    amenities: [...BASE_AMENITIES, 'Clubhouse', 'Swimming pool', 'Fire alarm system'],
    variants: [
      { key: '3bed', name: '3-bedroom townhouse', unitType: 'house', bedrooms: 3, bathrooms: 2.5, sizeSqm: 200, rent: 3000, rentMax: 4000, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony', 'Smart TV', 'Guest washroom'], images: photos('bay-tree-gardens') },
    ],
    direct: [{ prefix: 'TH', count: 6, variant: '3bed' }],
  },
  {
    ...common,
    id: 'prop-g29-ninth-avenue-square', code: 'NAS', name: 'Ninth Avenue Square', type: 'townhouses', area: 'North Ridge',
    image: cover('ninth-avenue-square'), manager: 'Kojo Mensah', occupancyTarget: 0.75,
    description: "A contemporary townhouse with additional maid's quarters in North Ridge, offering the ideal blend of comfort, convenience and elegance for long-term living.",
    amenities: [...BASE_AMENITIES, 'Swimming pool', 'Fire alarm system'],
    variants: [
      { key: '4bed', name: '4-bedroom townhouse', unitType: 'house', bedrooms: 4, bathrooms: 4.5, sizeSqm: 256, rent: 3000, rentMax: 4000, furnishing: 'furnished', amenities: [...UNIT_BASE, "Maid's quarters", 'Balcony', 'Smart TV', 'Guest washroom'], images: photos('ninth-avenue-square') },
    ],
    direct: [{ prefix: 'TH', count: 4, variant: '4bed' }],
  },
  {
    ...common,
    id: 'prop-g29-novo-osu', code: 'NVO', name: 'Novo Residences, Osu', type: 'apartments', area: 'Osu',
    image: cover('novo-residences-osu'), manager: 'Akua Boateng', occupancyTarget: 0.88,
    description: 'A spacious, luxurious two-bedroom apartment complex, perfect for first-time guests and seasoned travellers alike. Enjoy a fully furnished kitchen, a spacious living area with floor-to-ceiling windows and a cosy bedroom with a queen-sized bed.',
    amenities: [...BASE_AMENITIES, 'Gym', 'Swimming pool', 'Lift', 'Front desk'],
    variants: [
      { key: '2bed', name: '2-bedroom apartment', bedrooms: 2, bathrooms: 2.5, sizeSqm: null, rent: 1850, rentMax: 2300, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: photos('novo-residences-osu') },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(4, ['2bed', '2bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-novo-westlands', code: 'NVW', name: 'Novo Residences, Westlands', type: 'apartments', area: 'North Legon (Westlands)',
    image: cover('novo-residences-westlands'), manager: 'Akua Boateng', occupancyTarget: 0.75,
    description: 'A spacious, luxurious two- and three-bedroom apartment complex in North Legon (Westlands). Savour the fully furnished kitchen, the spacious living area with floor-to-ceiling windows and the fantastic shower in the bathroom.',
    amenities: [...BASE_AMENITIES, 'Swimming pool', 'Front desk'],
    variants: [
      { key: '2bed', name: '2-bedroom apartment', bedrooms: 2, bathrooms: 2.5, sizeSqm: null, rent: 900, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: photos('novo-residences-westlands') },
      { key: '3bed', name: '3-bedroom apartment', bedrooms: 3, bathrooms: 3.5, sizeSqm: null, rent: 1500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: photos('novo-residences-westlands').reverse() },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(4, ['2bed', '3bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-allamanda-homes', code: 'ALM', name: 'Allamanda Homes', type: 'townhouses', area: 'Cantonments',
    image: cover('allamanda-homes'), manager: 'Kojo Mensah', occupancyTarget: 1, // "Currently unavailable": fully let
    description: "A contemporary townhouse with additional maid's quarters in Cantonments, offering the ideal blend of comfort, convenience and elegance for long-term living.",
    amenities: [...BASE_AMENITIES, 'Gym', 'Clubhouse', 'Swimming pool', 'Fire alarm system'],
    variants: [
      { key: '4bed', name: '4-bedroom townhouse', unitType: 'house', bedrooms: 4, bathrooms: 4.5, sizeSqm: null, rent: 3600, rentMax: 4600, furnishing: 'furnished', amenities: [...UNIT_BASE, "Maid's quarters", 'Balcony', 'Smart TV', 'Guest washroom'], images: photos('allamanda-homes') },
    ],
    direct: [{ prefix: 'TH', count: 6, variant: '4bed' }],
  },
  {
    ...common,
    id: 'prop-g29-imperial-grove', code: 'IMG', name: 'Imperial Grove', type: 'apartments', area: 'Cantonments',
    image: 'assets/images/properties/cantonments-court.jpg', imageIsStock: true, manager: 'Ama Owusu', occupancyTarget: 0.67,
    description: 'A breathtakingly beautiful complex in Cantonments that combines unparalleled convenience with comfort, with well-designed studio, one-, two- and three-bedroom apartments in different layouts that emanate coziness and warmth.',
    amenities: [...BASE_AMENITIES, 'Swimming pool', 'Gardens', 'Electric fence'],
    variants: [
      { key: 'studio', name: 'Studio apartment', bedrooms: 0, bathrooms: 1.5, sizeSqm: null, rent: 1500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony', 'Wi-Fi ready'], images: [] },
      { key: '1bed', name: '1-bedroom apartment', bedrooms: 1, bathrooms: null, sizeSqm: null, rent: null, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: [] },
      { key: '2bed', name: '2-bedroom apartment', bedrooms: 2, bathrooms: null, sizeSqm: null, rent: null, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: [] },
      { key: '3bed', name: '3-bedroom apartment', bedrooms: 3, bathrooms: 3.5, sizeSqm: null, rent: 3500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: [] },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(3, ['studio', '3bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-wentworth-place', code: 'WNT', name: 'Wentworth Place', type: 'apartments', area: 'Cantonments',
    image: cover('wentworth-place'), manager: 'Akua Boateng', occupancyTarget: 1, // "Currently unavailable": fully let
    description: 'A complex that defines contemporary luxury living — an understated combination of beauty, luxury, comfort and function. Every detail is crafted to heighten your sense of tranquillity and harmony.',
    amenities: [...BASE_AMENITIES, 'Gym', 'Swimming pool', 'Lift', 'Front desk'],
    variants: [
      { key: 'studio', name: 'Studio apartment', bedrooms: 0, bathrooms: 1.5, sizeSqm: null, rent: 2500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony', 'Walk-in closet'], images: photos('wentworth-place') },
      { key: '3bed', name: '3-bedroom apartment', bedrooms: 3, bathrooms: 3.5, sizeSqm: null, rent: 3500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony', 'Walk-in closet'], images: photos('wentworth-place').reverse() },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(3, ['studio', '3bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-danziger', code: 'DNZ', name: 'Danziger Apartments', type: 'apartments', area: 'Osu',
    image: cover('danziger-apartments'), manager: 'Akua Boateng', occupancyTarget: 0.8,
    description: 'A spacious, luxurious one- and two-bedroom apartment complex in Osu, perfect for first-time guests and seasoned travellers alike. Savour the fully furnished kitchen, the spacious living area with floor-to-ceiling windows and the fantastic shower in the bathroom.',
    amenities: [...BASE_AMENITIES, 'Lift', 'Front desk'],
    variants: [
      { key: 'studio', name: 'Studio apartment', bedrooms: 0, bathrooms: 1, sizeSqm: null, rent: 700, furnishing: 'furnished', amenities: [...UNIT_BASE], images: photos('danziger-apartments') },
      { key: '1bed', name: '1-bedroom apartment', bedrooms: 1, bathrooms: null, sizeSqm: null, rent: null, furnishing: 'furnished', amenities: [...UNIT_BASE], images: photos('danziger-apartments') },
      { key: '2bed', name: '2-bedroom apartment', bedrooms: 2, bathrooms: 2, sizeSqm: null, rent: 1800, furnishing: 'furnished', amenities: [...UNIT_BASE], images: photos('danziger-apartments').reverse() },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(5, ['studio', '2bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-imperial-oak', code: 'IMO', name: 'Imperial Oak', type: 'apartments', area: 'Abelempke',
    image: cover('imperial-oak'), manager: 'Kojo Mensah', occupancyTarget: 0.83,
    description: 'Furnished and unfurnished one- and two-bedroom apartments in Abelempke, offering bright, contemporary interiors with a practical layout that can be furnished and personalised to suit your lifestyle.',
    amenities: [...BASE_AMENITIES, 'Front desk'],
    variants: [
      { key: '1bed', name: '1-bedroom apartment', bedrooms: 1, bathrooms: 1.5, sizeSqm: null, rent: 1500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: photos('imperial-oak') },
      { key: '2bed', name: '2-bedroom apartment', bedrooms: 2, bathrooms: 2.5, sizeSqm: null, rent: 2000, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: photos('imperial-oak').reverse() },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(3, ['1bed', '2bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-toms-place', code: 'TOM', name: "Tom's Place", type: 'apartments', area: 'Airport Residential',
    image: cover('toms-place'), manager: 'Ama Owusu', occupancyTarget: 0.83,
    description: 'Furnished and unfurnished one- and two-bedroom apartments in Airport Residential, offering bright, contemporary interiors with a practical layout that can be furnished and personalised to suit your lifestyle.',
    amenities: [...BASE_AMENITIES, 'Tennis court', 'Swimming pool', 'Front desk'],
    variants: [
      { key: '1bed', name: '1-bedroom apartment', bedrooms: 1, bathrooms: 1.5, sizeSqm: null, rent: 2000, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: photos('toms-place') },
      { key: '2bed', name: '2-bedroom apartment', bedrooms: 2, bathrooms: 2.5, sizeSqm: null, rent: 2500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: photos('toms-place').reverse() },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(3, ['1bed', '2bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-capella-place', code: 'CAP', name: 'Capella Place', type: 'apartments', area: 'East Legon',
    image: 'assets/images/properties/east-legon-residence.jpg', imageIsStock: true, manager: 'Akua Boateng', occupancyTarget: 0.75,
    description: 'A complex that defines contemporary luxury living — an understated combination of beauty, luxury, comfort and function that delivers a refreshingly dynamic living experience.',
    amenities: [...BASE_AMENITIES, 'Swimming pool', 'Front desk'],
    variants: [
      { key: '2bed', name: '2-bedroom apartment', bedrooms: 2, bathrooms: 2.5, sizeSqm: null, rent: 1500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: [] },
      { key: '3bed', name: '3-bedroom apartment', bedrooms: 3, bathrooms: null, sizeSqm: null, rent: null, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: [] },
      { key: 'penthouse', name: 'Penthouse', bedrooms: null, bathrooms: 4.5, sizeSqm: null, rent: 2500, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Balcony'], images: [] },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: [floor(0, ['2bed', '2bed']), floor(1, ['2bed', '2bed']), floor(2, ['2bed', '2bed']), floor(3, ['penthouse'])] }],
  },
  {
    ...common,
    id: 'prop-g29-ayanda', code: 'AYD', name: 'Ayanda (The Urban Village)', type: 'townhouses', area: 'McCarthy Hill',
    image: cover('ayanda-urban-village'), manager: 'Kojo Mensah', occupancyTarget: 1, // "Currently unavailable": fully let
    description: 'Exquisite contemporary three- and four-bedroom townhouses in McCarthy Hill, offering the ideal blend of comfort, convenience and elegance.',
    amenities: [...BASE_AMENITIES, 'Clubhouse', 'Fire alarm system'],
    // "Price on Application": variants carry no price. The let units' rents
    // below are demonstration figures, labelled as such on each unit.
    variants: [
      { key: '3bed', name: '3-bedroom townhouse', unitType: 'house', bedrooms: 3, bathrooms: 3.5, sizeSqm: null, rent: null, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Walk-in closet', 'Smart TV', 'Balcony', 'Guest washroom'], images: photos('ayanda-urban-village') },
      { key: '5bed', name: '5-bedroom townhouse', unitType: 'house', bedrooms: 5, bathrooms: 5.5, sizeSqm: null, rent: null, furnishing: 'furnished', amenities: [...UNIT_BASE, 'Walk-in closet', 'Smart TV', 'Balcony', 'Guest washroom'], images: photos('ayanda-urban-village').reverse() },
    ],
    demoRent: { '3bed': 4000, '5bed': 5500 },
    direct: [{ prefix: 'TH', count: 4, variant: '3bed' }, { prefix: 'TH', count: 2, variant: '5bed' }],
  },
  {
    ...common,
    id: 'prop-g29-vida-villa', code: 'VDA', name: 'Vida Villa', type: 'house', area: 'Aburi', city: 'Aburi', region: 'Eastern',
    image: cover('vida-villa-aburi'), manager: 'Ama Owusu', occupancyTarget: 0, // short stays: bookings are not modelled yet
    description: 'Tucked away in the hills of Aburi, Vida Villa is where quiet mornings, fresh air and peaceful nights come together — a place to reset, breathe and unwind. The outdoor lounge is where mornings feel slower and sunsets last longer.',
    amenities: [...BASE_AMENITIES, 'Clubhouse', 'Fire alarm system'],
    variants: [
      { key: 'villa', name: 'Whole villa (short stay)', unitType: 'house', bedrooms: 5, bathrooms: 6.5, sizeSqm: null, rent: 500, rentFrequency: 'daily', furnishing: 'furnished', amenities: [...UNIT_BASE, 'Private pool', 'Walk-in closet', 'Smart TV', 'Balcony', 'Guest washroom'], images: photos('vida-villa-aburi') },
    ],
    direct: [{ prefix: 'V', count: 1, variant: 'villa', labels: ['Villa'] }],
  },
  {
    ...common,
    id: 'prop-g29-joels-place', code: 'JOL', name: "Joel's Place", type: 'apartments', area: 'East Legon',
    image: cover('joels-place'), manager: 'Akua Boateng', occupancyTarget: 0.67,
    description: 'Unfurnished one-, two- and three-bedroom apartments in East Legon, a 5-minute drive from UPSA, offering bright, contemporary interiors with a practical layout that can be furnished and personalised to suit your lifestyle.',
    amenities: [...BASE_AMENITIES],
    variants: [
      { key: '1bed', name: '1-bedroom apartment', bedrooms: 1, bathrooms: 1, sizeSqm: null, rent: 900, furnishing: 'unfurnished', amenities: ['Fitted kitchen', 'Balcony'], images: photos('joels-place', 2) },
      { key: '2bed', name: '2-bedroom apartment', bedrooms: 2, bathrooms: null, sizeSqm: null, rent: null, furnishing: 'unfurnished', amenities: ['Fitted kitchen', 'Balcony'], images: photos('joels-place', 2) },
      { key: '3bed', name: '3-bedroom apartment', bedrooms: 3, bathrooms: 2, sizeSqm: null, rent: 1500, furnishing: 'unfurnished', amenities: ['Fitted kitchen', 'Balcony'], images: photos('joels-place', 2).reverse() },
    ],
    buildings: [{ code: 'A', name: 'Main block', floors: storeys(3, ['1bed', '3bed']) }],
  },
  {
    ...common,
    id: 'prop-g29-the-rye', code: 'RYE', name: 'The Rye', type: 'apartments', area: 'Cantonments',
    image: 'assets/images/properties/oxford-street-plaza.jpg', imageIsStock: true, manager: 'Kojo Mensah', occupancyTarget: 0,
    description: '',
    amenities: [...BASE_AMENITIES],
    // A sale listing (US$2,000,000): no rental units are set up.
    variants: [
      { key: '3bed', name: '3-bedroom apartment', bedrooms: 3, bathrooms: 3.5, sizeSqm: null, rent: null, furnishing: 'furnished', amenities: [...UNIT_BASE], images: [] },
    ],
  },
];

/** Website listing slug for each property. */
const SLUG = {
  'prop-g29-acacia-court': 'acacia-court', 'prop-g29-palm-court': 'palm-court', 'prop-g29-bay-tree-gardens': 'bay-tree-gardens',
  'prop-g29-ninth-avenue-square': 'ninth-avenue-square', 'prop-g29-novo-osu': 'novo-residences-osu', 'prop-g29-novo-westlands': 'novo-residences-westlands',
  'prop-g29-allamanda-homes': 'allamanda-homes', 'prop-g29-imperial-grove': 'imperial-grove', 'prop-g29-wentworth-place': 'wentworth-place',
  'prop-g29-danziger': 'danziger-apartments', 'prop-g29-imperial-oak': 'imperial-oak', 'prop-g29-toms-place': 'toms-place',
  'prop-g29-capella-place': 'capella-place', 'prop-g29-ayanda': 'ayanda-urban-village', 'prop-g29-the-rye': 'the-rye',
  'prop-g29-vida-villa': 'vida-villa-aburi', 'prop-g29-joels-place': 'joels-place',
};
const listingBySlug = new Map(g29Listings.map((l) => [l.slug, l]));

/** Overlay the website listing's content on a property spec. */
function withListing(spec) {
  const l = listingBySlug.get(SLUG[spec.id]);
  if (!l) return spec;
  const { gallery, ...listing } = l;
  return {
    ...spec,
    description: l.description.length ? l.description.join('\n\n') : spec.description,
    amenities: l.amenities.length ? l.amenities : spec.amenities,
    gallery,
    listing,
  };
}

export const g29Specs = specs.map(withListing);
