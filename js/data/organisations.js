/**
 * Organisations and the signed-in user.
 *
 * G29 Property Consults Limited is the first client. Its company details
 * come from its public website (g29.vercel.app). The other two
 * organisations are FICTIONAL sample companies kept for demonstration.
 * The user is a demonstration account.
 *
 * Replaced by Supabase `organisations`, `organisation_members` and auth user.
 */

export const organisations = [
  {
    id: 'org-g29',
    name: 'G29 Property Consults Limited',
    shortName: 'G29 Property Consults',
    plan: 'Business',
    city: 'Accra',
    // G29 publishes its rents in US dollars, so its figures are kept in USD.
    currency: 'USD',
    client: true,
    tagline: 'The Team That Cares',
    address: '50 Mango Tree Avenue, P.O. Box 1237, Accra',
    phone: '+233 54 993 3727',
    email: 'info@g29consults.com',
    website: 'https://g29.vercel.app',
    logo: 'assets/images/clients/g29/g29-icon.png',
    avatarBg: 'linear-gradient(145deg, #2F3A33, #11161A)',
  },
  {
    id: 'org-meridian',
    name: 'Meridian Estates Ltd',
    shortName: 'Meridian Estates',
    plan: 'Business',
    city: 'Accra',
    currency: 'GHS',
    sample: true,
    avatarBg: 'linear-gradient(145deg, #7E9C8A, #3F5E4A)',
  },
  {
    id: 'org-coastline',
    name: 'Coastline Homes & Hostels',
    shortName: 'Coastline Homes',
    plan: 'Starter',
    city: 'Cape Coast',
    currency: 'GHS',
    sample: true,
    avatarBg: 'linear-gradient(145deg, #C9A27A, #8C6440)',
  },
];

export const currentUser = {
  id: 'user-demo',
  name: 'Ama Owusu',
  role: 'Portfolio Manager',
  email: 'ama.owusu@example.com',
  memberships: [
    { organisationId: 'org-g29', role: 'Manager' },
    { organisationId: 'org-meridian', role: 'Owner' },
    { organisationId: 'org-coastline', role: 'Manager' },
  ],
};
