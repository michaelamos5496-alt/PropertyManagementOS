/**
 * Primary navigation — single definition used by the sidebar, the router's
 * active state and the command palette.
 */

export const NAV_SECTIONS = [
  {
    label: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', href: '#/', icon: 'overview', match: /^\/$/ },
      { id: 'properties', label: 'Properties', href: '#/properties', icon: 'building', match: /^\/properties/ },
      { id: 'tenants', label: 'Tenants', href: '#/tenants', icon: 'users', match: /^\/tenants/ },
      { id: 'leases', label: 'Leases', href: '#/leases', icon: 'lease', match: /^\/leases/ },
      { id: 'maintenance', label: 'Maintenance', href: '#/maintenance', icon: 'wrench', match: /^\/maintenance/ },
    ],
  },
  {
    label: 'Finance',
    items: [
      { id: 'finance', label: 'Financial overview', href: '#/finance', icon: 'chart', match: /^\/finance/ },
      { id: 'charges', label: 'Rent charges', href: '#/charges', icon: 'receipt', match: /^\/charges/ },
      { id: 'payments', label: 'Payments', href: '#/payments', icon: 'wallet', match: /^\/(payments|receipts)/ },
      { id: 'arrears', label: 'Arrears', href: '#/arrears', icon: 'alert', match: /^\/arrears/ },
      { id: 'deposits', label: 'Deposits', href: '#/deposits', icon: 'key', match: /^\/deposits/ },
      { id: 'expenses', label: 'Expenses', href: '#/expenses', icon: 'file', match: /^\/expenses/ },
    ],
  },
  {
    label: 'Insights',
    items: [
      { id: 'reports', label: 'Reports', href: '#/reports', icon: 'layers', match: /^\/reports/ },
    ],
  },
  {
    label: 'Administration',
    items: [
      { id: 'settings', label: 'Settings', href: '#/settings', icon: 'settings', match: /^\/settings/ },
    ],
  },
];

export const NAV_ITEMS = NAV_SECTIONS.flatMap((s) => s.items);

export function activeNavId(path) {
  return NAV_ITEMS.find((item) => item.match.test(path))?.id || null;
}
