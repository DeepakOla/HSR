export type AdminWorkspace = 'network' | 'plant' | 'partner';

export type AdminNavKey =
  | 'bookings'
  | 'overview'
  | 'reception'
  | 'testing'
  | 'certificates'
  | 'payments'
  | 'search'
  | 'bays'
  | 'register'
  | 'records'
  | 'reminders'
  | 'vouchers'
  | 'fleet-intake'
  | 'enquiries'
  | 'partner'
  | 'finance'
  | 'stations'
  | 'controls'
  | 'owner'
  | 'cms'
  | 'seo';

export interface WorkspaceNavItem {
  key: AdminNavKey;
  label: string;
  href: string;
  icon: string;
  badge?: string;
}

export interface MobileDockTab {
  key: string;
  label: string;
  icon: string;
  href?: string;
  action?: 'drawer';
}

export const NETWORK_NAV_ITEMS: WorkspaceNavItem[] = [
  { key: 'overview', label: 'Network Overview', href: '/admin/', icon: '🌐' },
  { key: 'bookings', label: 'Network bookings', href: '/admin/bookings/', icon: '📅' },
  { key: 'enquiries', label: 'Enquiries CRM', href: '/admin/enquiries/', icon: '💬' },
  { key: 'fleet-intake', label: 'Fleet Intake', href: '/admin/fleet-intake/', icon: '🚚' },
  { key: 'stations', label: 'Partner Stations', href: '/admin/stations/', icon: '🏭' },
  { key: 'partner', label: 'Partner Schedule', href: '/partner/', icon: '📅' },
  { key: 'finance', label: 'Marketplace Finance', href: '/admin/finance/', icon: '💰' },
  { key: 'cms', label: 'CMS', href: '/admin/cms/', icon: '✍️' },
  { key: 'seo', label: 'SEO Tracker', href: '/admin/seo/', icon: '📈' },
  { key: 'controls', label: 'Platform Controls', href: '/admin/controls/', icon: '🛡️' },
  { key: 'owner', label: 'Owner Settings', href: '/admin/owner/', icon: '⚙️' },
];

const OPERATIONS_NAV = NETWORK_NAV_ITEMS.filter(item => item.key === 'enquiries' || item.key === 'fleet-intake');

export const PLANT_NAV_ITEMS: WorkspaceNavItem[] = [
  { key: 'overview', label: 'Plant Setup Status', href: '/admin/?workspace=plant', icon: '🏗️', badge: 'DRAFT' },
  { key: 'reception', label: 'Reception Desk', href: '/admin/reception/', icon: '📋' },
  { key: 'testing', label: 'Testing Bay', href: '/staff/testing/', icon: '🛢️' },
  { key: 'certificates', label: 'Staff Certificates', href: '/staff/certificates/', icon: '📜' },
  { key: 'payments', label: 'Staff Payments', href: '/staff/payments/', icon: '💳' },
  { key: 'search', label: 'Staff Search', href: '/staff/search/', icon: '🔎' },
  { key: 'bays', label: 'Bays & Rigs', href: '/admin/bays-equipment/', icon: '🔧' },
  { key: 'register', label: 'Cylinder Register', href: '/admin/cylinder-register/', icon: '🔍' },
  { key: 'records', label: 'Master Records', href: '/admin/records/', icon: '📁' },
  { key: 'reminders', label: 'Retest Reminders', href: '/admin/reminders/', icon: '🔔' },
  { key: 'vouchers', label: 'Vouchers', href: '/admin/vouchers/', icon: '🎟️' },
];

export const PARTNER_NAV_ITEMS: WorkspaceNavItem[] = [
  { key: 'partner', label: 'Today & Arrivals', href: '/partner/#partner-summary-heading', icon: '📊' },
  { key: 'partner', label: 'Scheduled Bookings', href: '/partner/#partner-bookings-section', icon: '📅' },
  { key: 'partner', label: 'Weekly Schedule', href: '/partner/#partner-schedule-section', icon: '🗓️' },
  { key: 'partner', label: 'Rate Card Request', href: '/partner/#partner-pricing-section', icon: '₹' },
];

const PLANT_ONLY_PREFIXES = [
  '/admin/reception',
  '/admin/bays-equipment',
  '/admin/cylinder-register',
  '/admin/register',
  '/admin/records',
  '/admin/reports',
  '/admin/reminders',
  '/admin/vouchers',
  '/admin/concierge-book',
  '/staff/testing',
  '/staff/certificates',
  '/staff/payments',
  '/staff/search',
  '/staff/reception',
];

const NETWORK_ONLY_PREFIXES = [
  '/admin/bookings',
  '/admin/enquiries',
  '/admin/fleet-intake',
  '/admin/stations',
  '/partner',
  '/admin/cms',
  '/admin/seo',
  '/admin/controls',
  '/admin/owner',
  '/admin/settings',
];

export function resolveAdminWorkspace(
  pathname: string,
  search: string | URLSearchParams = '',
  staffRole: string = 'RECEPTIONIST',
  accountScope: string = 'INTERNAL'
): AdminWorkspace {
  if (String(accountScope).toUpperCase() === 'PARTNER') {
    return 'partner';
  }

  const normalizedPath = pathname.toLowerCase();
  if (/^\/admin\/(?:enquiries|fleet-intake)(?:\/|$)/.test(normalizedPath)) return 'network';
  if (PLANT_ONLY_PREFIXES.some((prefix) => normalizedPath.startsWith(prefix))) {
    return 'plant';
  }

  if (NETWORK_ONLY_PREFIXES.some((prefix) => normalizedPath.startsWith(prefix))) {
    return String(staffRole).toUpperCase() === 'OWNER' ? 'network' : 'plant';
  }

  // Shared routes (/admin/, /admin/finance/): Owners default to Network unless ?workspace=plant;
  // Internal non-owners always default to Plant.
  const isOwner = String(staffRole).toUpperCase() === 'OWNER';
  if (!isOwner) return 'plant';

  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const requested = (params.get('workspace') || '').trim().toLowerCase();
  if (requested === 'plant') return 'plant';
  return 'network';
}

export function getSidebarNavForRole(
  workspace: AdminWorkspace,
  staffRole: string = 'RECEPTIONIST',
  accountScope: string = 'INTERNAL'
): WorkspaceNavItem[] {
  if (String(accountScope).toUpperCase() === 'PARTNER' || workspace === 'partner') {
    return PARTNER_NAV_ITEMS;
  }
  const isOwner = String(staffRole).toUpperCase() === 'OWNER';
  if (workspace === 'network' && isOwner) {
    return NETWORK_NAV_ITEMS;
  }
  if (workspace === 'network') return OPERATIONS_NAV;
  // Owner in Plant workspace sees all 11 Plant links; non-owner internal staff also operate Plant routes cleanly
  return PLANT_NAV_ITEMS;
}

export function getMobileBottomTabs(
  workspace: AdminWorkspace,
  accountScope: string = 'INTERNAL',
  isOwner = false
): MobileDockTab[] {
  if (String(accountScope).toUpperCase() === 'PARTNER' || workspace === 'partner') {
    return [
      { key: 'partner-today', label: 'Today', icon: '📊', href: '/partner/#partner-summary-heading' },
      { key: 'partner-bookings', label: 'Bookings', icon: '📅', href: '/partner/#partner-bookings-section' },
      { key: 'partner-pricing', label: 'Rates', icon: '₹', href: '/partner/#partner-pricing-section' },
      { key: 'partner-schedule', label: 'Schedule', icon: '🗓️', href: '/partner/#partner-schedule-section' },
      { key: 'more', label: 'More', icon: '☰', action: 'drawer' },
    ];
  }

  if (workspace === 'network' && !isOwner) return OPERATIONS_NAV;
  if (workspace === 'network' && isOwner) {
    return [
      { key: 'overview', label: 'Overview', icon: '🌐', href: '/admin/' },
      { key: 'enquiries', label: 'Enquiries', icon: '💬', href: '/admin/enquiries/' },
      { key: 'bookings', label: 'Bookings', icon: '📅', href: '/admin/bookings/' },
      { key: 'stations', label: 'Stations', icon: '🏭', href: '/admin/stations/' },
      { key: 'more', label: 'More', icon: '☰', action: 'drawer' },
    ];
  }

  return [
    { key: 'overview', label: 'Overview', icon: '🏗️', href: '/admin/?workspace=plant' },
    { key: 'reception', label: 'Reception', icon: '📋', href: '/admin/reception/' },
    { key: 'register', label: 'Register', icon: '🔍', href: '/admin/cylinder-register/' },
    { key: 'records', label: 'Records', icon: '📁', href: '/admin/records/' },
    { key: 'more', label: 'More', icon: '☰', action: 'drawer' },
  ];
}

export function detectAdminNavKey(pathname: string): AdminNavKey {
  const p = pathname.toLowerCase();
  if (p.includes('/admin/bookings')) return 'bookings';
  if (p.includes('/admin/reception') || p.includes('/staff/reception')) return 'reception';
  if (p.includes('/staff/testing')) return 'testing';
  if (p.includes('/staff/certificates')) return 'certificates';
  if (p.includes('/staff/payments')) return 'payments';
  if (p.includes('/staff/search')) return 'search';
  if (p.includes('/admin/bays-equipment')) return 'bays';
  if (p.includes('/admin/cylinder-register') || p.includes('/admin/register')) return 'register';
  if (p.includes('/admin/records') || p.includes('/admin/reports')) return 'records';
  if (p.includes('/admin/reminders')) return 'reminders';
  if (p.includes('/admin/vouchers')) return 'vouchers';
  if (p.includes('/admin/fleet-intake')) return 'fleet-intake';
  if (p.includes('/admin/enquiries')) return 'enquiries';
  if (p.includes('/partner')) return 'partner';
  if (p.includes('/admin/finance')) return 'finance';
  if (p.includes('/admin/stations')) return 'stations';
  if (p.includes('/admin/controls')) return 'controls';
  if (p.includes('/admin/owner') || p.includes('/admin/settings')) return 'owner';
  if (p.includes('/admin/cms')) return 'cms';
  if (p.includes('/admin/seo')) return 'seo';
  return 'overview';
}
