import {
  Banknote,
  BarChart3,
  Bell,
  Building2,
  CreditCard,
  FileText,
  HelpCircle,
  MessageSquare,
  Settings,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

/** The name of every account row, as a key of `account.sidebar.nav`. */
export type AccountNavLabelKey =
  | 'overview'
  | 'sites'
  | 'billing'
  | 'payments'
  | 'wallet'
  | 'team'
  | 'activity'
  | 'settings'
  | 'messages'
  | 'notifications'
  | 'support'

export interface AccountNavItem {
  labelKey: AccountNavLabelKey
  href: string
  icon: LucideIcon
  /** The row is active only on its own path, not on the paths under it. */
  exact?: boolean
}

export interface AccountNavGroup {
  id: 'account' | 'support'
  icon: LucideIcon
  items: AccountNavItem[]
}

/**
 * The account area, in two groups like the tenant app: the account itself and
 * the support rows. The rail shows the groups and the sidebar the rows of the
 * active one.
 */
export const ACCOUNT_NAV_GROUPS: AccountNavGroup[] = [
  {
    id: 'account',
    icon: BarChart3,
    items: [
      { labelKey: 'overview', href: '/account', icon: BarChart3, exact: true },
      { labelKey: 'sites', href: '/account/sites', icon: Building2 },
      { labelKey: 'billing', href: '/account/billing', icon: CreditCard },
      { labelKey: 'payments', href: '/account/payments', icon: Banknote },
      { labelKey: 'wallet', href: '/account/wallet', icon: Wallet },
      { labelKey: 'team', href: '/account/team', icon: Users },
      { labelKey: 'activity', href: '/account/activity', icon: FileText },
      { labelKey: 'settings', href: '/account/settings', icon: Settings },
    ],
  },
  {
    id: 'support',
    icon: HelpCircle,
    items: [
      { labelKey: 'messages', href: '/account/messages', icon: MessageSquare },
      { labelKey: 'notifications', href: '/account/notifications', icon: Bell },
      { labelKey: 'support', href: '/account/support', icon: HelpCircle },
    ],
  },
]

/** Whether a row is the page the user is on. */
export function isAccountHrefActive(item: AccountNavItem, pathname: string | null): boolean {
  if (!pathname) return false
  if (item.exact) return pathname === item.href
  return pathname === item.href || pathname.startsWith(`${item.href}/`)
}

/** The group and row for a path; the first group when nothing matches. */
export function getAccountNav(pathname: string | null): {
  group: AccountNavGroup
  item: AccountNavItem | undefined
} {
  for (const group of ACCOUNT_NAV_GROUPS) {
    const item = group.items.find((candidate) => isAccountHrefActive(candidate, pathname))
    if (item) return { group, item }
  }
  return { group: ACCOUNT_NAV_GROUPS[0], item: undefined }
}
