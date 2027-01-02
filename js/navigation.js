/**
 * Primary navigation — single definition used by the sidebar, the router's
 * active state and the command palette.
 */

/** Items that depend on the server, switched on once it answers (services/messages.js). */
export const navFlags = { messages: false, notices: false };

export const NAV_SECTIONS = [
  {
    label: 'Workspace',
    items: [
      { id: 'overview', module: 'overview', label: 'Overview', href: '#/', icon: 'overview', match: /^\/$/ },
      { id: 'properties', module: 'properties', label: 'Properties', href: '#/properties', icon: 'building', match: /^\/properties/ },
      { id: 'tenants', module: 'tenants', label: 'Tenants', href: '#/tenants', icon: 'users', match: /^\/tenants/ },
      { id: 'leases', module: 'leases', label: 'Leases', href: '#/leases', icon: 'lease', match: /^\/leases/ },
      { id: 'maintenance', module: 'maintenance', label: 'Maintenance', href: '#/maintenance', icon: 'wrench', match: /^\/maintenance/ },
      { id: 'messages', flag: 'messages', label: 'Messages', href: '#/messages', icon: 'message', match: /^\/messages/ },
    ],
  },
  {
    label: 'Finance',
    items: [
      { id: 'finance', module: 'finance', label: 'Financial overview', href: '#/finance', icon: 'chart', match: /^\/finance/ },
      { id: 'charges', module: 'finance', label: 'Rent charges', href: '#/charges', icon: 'receipt', match: /^\/charges/ },
      { id: 'payments', module: 'finance', label: 'Payments', href: '#/payments', icon: 'wallet', match: /^\/(payments|receipts)/ },
      { id: 'notices', module: 'finance', flag: 'notices', label: 'To confirm', href: '#/confirm-payments', icon: 'checkCircle', match: /^\/confirm-payments/ },
      { id: 'arrears', module: 'finance', label: 'Arrears', href: '#/arrears', icon: 'alert', match: /^\/arrears/ },
      { id: 'deposits', module: 'finance', label: 'Deposits', href: '#/deposits', icon: 'key', match: /^\/deposits/ },
      { id: 'expenses', module: 'finance', label: 'Expenses', href: '#/expenses', icon: 'file', match: /^\/expenses/ },
    ],
  },
  {
    label: 'Insights',
    items: [
      { id: 'reports', module: 'reports', label: 'Reports', href: '#/reports', icon: 'layers', match: /^\/reports/ },
    ],
  },
  {
    label: 'Administration',
    items: [
      { id: 'team', module: 'team', label: 'Team & access', href: '#/team', icon: 'shield', match: /^\/team/ },
      { id: 'settings', label: 'Settings', href: '#/settings', icon: 'settings', match: /^\/settings/ },
    ],
  },
];

export const NAV_ITEMS = NAV_SECTIONS.flatMap((s) => s.items);

/** The sections and items a member can reach. can(module) comes from the repository. */
export function navFor(can) {
  return NAV_SECTIONS
    .map((section) => ({ ...section, items: section.items.filter((item) => (!item.module || can(item.module)) && (!item.flag || navFlags[item.flag])) }))
    .filter((section) => section.items.length);
}

export function activeNavId(path) {
  return NAV_ITEMS.find((item) => item.match.test(path))?.id || null;
}
