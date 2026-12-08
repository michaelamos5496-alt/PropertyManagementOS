/**
 * DEMONSTRATION DATA — fictional organisations and user.
 * Replaced by Supabase `organisations`, `organisation_members` and auth user.
 */

export const organisations = [
  {
    id: 'org-meridian',
    name: 'Meridian Estates Ltd',
    shortName: 'Meridian Estates',
    plan: 'Business',
    city: 'Accra',
    currency: 'GHS',
    avatarBg: 'linear-gradient(145deg, #7E9C8A, #3F5E4A)',
  },
  {
    id: 'org-coastline',
    name: 'Coastline Homes & Hostels',
    shortName: 'Coastline Homes',
    plan: 'Starter',
    city: 'Cape Coast',
    currency: 'GHS',
    avatarBg: 'linear-gradient(145deg, #C9A27A, #8C6440)',
  },
];

export const currentUser = {
  id: 'user-demo',
  name: 'Ama Owusu',
  role: 'Portfolio Manager',
  email: 'ama.owusu@example.com',
  memberships: [
    { organisationId: 'org-meridian', role: 'Owner' },
    { organisationId: 'org-coastline', role: 'Manager' },
  ],
};
