import {
  Banknote,
  Bell,
  Building2,
  CreditCard,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Mail,
  MessageSquare,
  ScrollText,
  Settings,
  Tag,
  TriangleAlert,
  Users,
  Wallet,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export interface AdminNavItem {
  href: string
  label: string
  icon: LucideIcon
}

export interface AdminNavGroup {
  id: string
  label: string
  icon: LucideIcon
  items: AdminNavItem[]
}

/**
 * The super-admin navigation, grouped the way the shell shows it: the rail
 * carries one entry per group and the sidebar carries the pages of the group
 * that is active.
 */
export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: LayoutDashboard,
    items: [{ href: '/sys-control', label: 'Dashboard', icon: LayoutDashboard }],
  },
  {
    id: 'companies',
    label: 'Companies',
    icon: Building2,
    items: [{ href: '/sys-control/companies', label: 'Companies', icon: Building2 }],
  },
  {
    id: 'accounts',
    label: 'Accounts',
    icon: Users,
    items: [{ href: '/sys-control/users', label: 'Users', icon: Users }],
  },
  {
    id: 'subscriptions',
    label: 'Subscriptions',
    icon: CreditCard,
    items: [{ href: '/sys-control/subscriptions', label: 'Subscriptions', icon: CreditCard }],
  },
  {
    id: 'support',
    label: 'Support',
    icon: LifeBuoy,
    items: [
      { href: '/sys-control/messages', label: 'Messages', icon: MessageSquare },
      { href: '/sys-control/notifications', label: 'Notifications', icon: Bell },
      { href: '/sys-control/send-email', label: 'Send Email', icon: Mail },
    ],
  },
  {
    id: 'system',
    label: 'System',
    icon: Settings,
    items: [
      { href: '/sys-control/settings', label: 'Settings', icon: Settings },
      { href: '/sys-control/audit-logs', label: 'Audit Logs', icon: ScrollText },
      { href: '/sys-control/error-logs', label: 'Error Logs', icon: TriangleAlert },
    ],
  },
  {
    id: 'billing',
    label: 'Billing',
    icon: Wallet,
    items: [
      { href: '/sys-control/payments', label: 'Payments', icon: Banknote },
      { href: '/sys-control/plan', label: 'Plan', icon: Layers },
      { href: '/sys-control/pricing', label: 'Pricing', icon: Tag },
    ],
  },
]

/** A path without its trailing slash, so `/sys-control` and `/sys-control/` match. */
function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
}

/**
 * True when the pathname is the destination or a screen below it.
 *
 * The root of the admin area matches only itself, so `/sys-control` never
 * swallows `/sys-control/messages`. Every other destination matches on a
 * segment boundary, so `/sys-control/messages/abc` is Messages and
 * `/sys-control/pricing-x` is not Pricing.
 */
export function isAdminHrefActive(href: string, pathname: string): boolean {
  const destination = withoutTrailingSlash(href)
  const current = withoutTrailingSlash(pathname)
  if (destination === '/sys-control') return current === '/sys-control'
  return current === destination || current.startsWith(`${destination}/`)
}

/** The group the pathname belongs to, or nothing when it belongs to none. */
export function getAdminNavGroup(pathname: string): AdminNavGroup | undefined {
  return ADMIN_NAV_GROUPS.find((group) =>
    group.items.some((item) => isAdminHrefActive(item.href, pathname)),
  )
}

/** The screen the pathname belongs to, or nothing when it belongs to none. */
export function getAdminNavItem(pathname: string): AdminNavItem | undefined {
  for (const group of ADMIN_NAV_GROUPS) {
    const item = group.items.find((entry) => isAdminHrefActive(entry.href, pathname))
    if (item) return item
  }
  return undefined
}
