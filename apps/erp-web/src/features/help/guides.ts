// In-app help (P9-11): the guides in `content/help/<locale>/<slug>.md` and the screens each one
// explains. Isomorphic (no fs): the account menu uses `helpForPath` to link "Help for this
// screen" to the right guide section, and the help index hides guides for screens the user's
// menu doesn't have (a module that isn't licensed, or an admin area without the permission).

export type HelpPart = 'user' | 'admin';

export interface HelpGuide {
  slug: string;
  part: HelpPart;
  /** Shown when the user's menu has a path starting with one of these; none = always. */
  menuPrefixes?: readonly string[];
}

export const HELP_GUIDES: readonly HelpGuide[] = [
  { slug: 'getting-started', part: 'user' },
  { slug: 'lists-and-forms', part: 'user' },
  {
    slug: 'sales',
    part: 'user',
    menuPrefixes: ['/real-estate/', '/e/real_estate/'],
  },
  { slug: 'collections', part: 'user', menuPrefixes: ['/real-estate/collections'] },
  { slug: 'after-sale', part: 'user', menuPrefixes: ['/real-estate/sales'] },
  { slug: 'crm', part: 'user', menuPrefixes: ['/crm/'] },
  { slug: 'accounting', part: 'user', menuPrefixes: ['/accounting/', '/e/accounting/'] },
  { slug: 'reports', part: 'user', menuPrefixes: ['/reports', '/dashboards/'] },
  {
    slug: 'admin-setup',
    part: 'admin',
    menuPrefixes: ['/admin/setup', '/admin/company', '/admin/number-series'],
  },
  {
    slug: 'admin-users',
    part: 'admin',
    menuPrefixes: ['/admin/users', '/admin/roles', '/admin/sod', '/admin/approvals'],
  },
  {
    slug: 'admin-messaging',
    part: 'admin',
    menuPrefixes: ['/admin/integrations', '/admin/message-templates', '/admin/message-log'],
  },
  {
    slug: 'admin-settings',
    part: 'admin',
    menuPrefixes: ['/admin/settings', '/admin/number-series', '/admin/feedback'],
  },
  { slug: 'admin-server', part: 'admin', menuPrefixes: ['/admin/'] },
];

const SLUGS = new Set(HELP_GUIDES.map((g) => g.slug));

export function isGuideSlug(slug: string): boolean {
  return SLUGS.has(slug);
}

/**
 * Screen → guide section. The longest matching prefix wins; `exact` matches only that path.
 * Every anchor must exist in both languages (checked by the help unit test).
 */
const SCREEN_HELP: readonly { path: string; slug: string; anchor?: string; exact?: boolean }[] = [
  { path: '/', slug: 'getting-started', anchor: 'home', exact: true },
  { path: '/account/security', slug: 'getting-started', anchor: 'two-step' },
  { path: '/approvals', slug: 'getting-started', anchor: 'approvals' },
  { path: '/e/', slug: 'lists-and-forms' },
  { path: '/real-estate/availability', slug: 'sales', anchor: 'availability' },
  { path: '/real-estate/projects/', slug: 'sales', anchor: 'availability' },
  { path: '/e/real_estate/project', slug: 'sales', anchor: 'projects-units' },
  { path: '/e/real_estate/price_list', slug: 'sales', anchor: 'price-lists' },
  { path: '/e/real_estate/payment_plan', slug: 'sales', anchor: 'payment-plans' },
  { path: '/e/real_estate/hold', slug: 'sales', anchor: 'holds' },
  { path: '/real-estate/bookings', slug: 'sales', anchor: 'booking' },
  { path: '/real-estate/collections', slug: 'collections', anchor: 'receive-payment' },
  { path: '/real-estate/sales', slug: 'after-sale', anchor: 'sale-360' },
  { path: '/real-estate/cancellations', slug: 'after-sale', anchor: 'cancellation' },
  { path: '/real-estate/commissions', slug: 'after-sale', anchor: 'commissions' },
  { path: '/e/real_estate/commission_rule', slug: 'after-sale', anchor: 'commissions' },
  { path: '/real-estate/construction', slug: 'after-sale', anchor: 'construction' },
  { path: '/real-estate/leases', slug: 'after-sale', anchor: 'rental' },
  { path: '/crm/', slug: 'crm' },
  { path: '/crm/capture-keys', slug: 'crm', anchor: 'web-capture' },
  { path: '/e/crm/', slug: 'crm' },
  { path: '/accounting/', slug: 'accounting' },
  { path: '/e/accounting/voucher', slug: 'accounting', anchor: 'vouchers' },
  { path: '/e/accounting/bank_account', slug: 'accounting', anchor: 'banks-cheques' },
  { path: '/e/accounting/cheque_book', slug: 'accounting', anchor: 'banks-cheques' },
  { path: '/e/accounting/budget', slug: 'accounting', anchor: 'budgets' },
  { path: '/accounting/cheques', slug: 'accounting', anchor: 'banks-cheques' },
  { path: '/accounting/reconciliation', slug: 'accounting', anchor: 'reconciliation' },
  { path: '/accounting/periods', slug: 'accounting', anchor: 'year-end' },
  { path: '/accounting/mappings', slug: 'accounting', anchor: 'set-up-books' },
  { path: '/accounting/reports', slug: 'accounting', anchor: 'reports' },
  { path: '/accounting/ledger', slug: 'accounting', anchor: 'reports' },
  { path: '/reports', slug: 'reports' },
  { path: '/dashboards/', slug: 'reports', anchor: 'dashboards' },
  { path: '/admin/setup', slug: 'admin-setup', anchor: 'checklist' },
  { path: '/admin/company', slug: 'admin-setup', anchor: 'company' },
  { path: '/admin/number-series', slug: 'admin-setup', anchor: 'number-series' },
  { path: '/admin/users', slug: 'admin-users', anchor: 'users' },
  { path: '/admin/roles', slug: 'admin-users', anchor: 'roles' },
  { path: '/admin/sod', slug: 'admin-users', anchor: 'separation' },
  { path: '/admin/approvals', slug: 'admin-users', anchor: 'access-approvals' },
  { path: '/admin/integrations', slug: 'admin-messaging', anchor: 'providers' },
  { path: '/admin/message-templates', slug: 'admin-messaging', anchor: 'templates' },
  { path: '/admin/message-log', slug: 'admin-messaging', anchor: 'log' },
  { path: '/admin/settings', slug: 'admin-settings', anchor: 'settings' },
  { path: '/admin/feedback', slug: 'admin-settings', anchor: 'feedback' },
  { path: '/whats-new', slug: 'getting-started', anchor: 'help' },
];

export const SCREEN_HELP_TARGETS = SCREEN_HELP;

/** The help page for a screen: `/help/<slug>#<anchor>`, or null (then the help index). */
export function helpForPath(pathname: string): string | null {
  let best: (typeof SCREEN_HELP)[number] | null = null;
  for (const entry of SCREEN_HELP) {
    const hit = entry.exact ? pathname === entry.path : pathname.startsWith(entry.path);
    if (hit && (!best || entry.path.length > best.path.length)) best = entry;
  }
  if (!best) return null;
  return `/help/${best.slug}${best.anchor ? `#${best.anchor}` : ''}`;
}

/** Whether the guide belongs on this user's help index (their menu has its screens). */
export function guideVisible(guide: HelpGuide, menuPaths: readonly string[]): boolean {
  if (!guide.menuPrefixes?.length) return true;
  return guide.menuPrefixes.some((p) => menuPaths.some((m) => m.startsWith(p)));
}
