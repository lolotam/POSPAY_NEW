'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import type { LucideIcon } from 'lucide-react'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import {
  Building2,
  CreditCard,
  Users,
  Settings,
  BarChart3,
  Bell,
  MessageSquare,
  HelpCircle,
  FileText,
  Wallet,
  Banknote,
} from 'lucide-react'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { cn } from '@/lib/utils'

/** The name of every navigation row, as a key of the `account` namespace. */
type NavLabelKey =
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

interface NavItem {
  labelKey: NavLabelKey
  href: string
  icon: LucideIcon
  exact?: boolean
}

const navigation: NavItem[] = [
  {
    labelKey: 'overview',
    href: '/account',
    icon: BarChart3,
    exact: true,
  },
  {
    labelKey: 'sites',
    href: '/account/sites',
    icon: Building2,
  },
  {
    labelKey: 'billing',
    href: '/account/billing',
    icon: CreditCard,
  },
  {
    labelKey: 'payments',
    href: '/account/payments',
    icon: Banknote,
  },
  {
    labelKey: 'wallet',
    href: '/account/wallet',
    icon: Wallet,
  },
  {
    labelKey: 'team',
    href: '/account/team',
    icon: Users,
  },
  {
    labelKey: 'activity',
    href: '/account/activity',
    icon: FileText,
  },
  {
    labelKey: 'settings',
    href: '/account/settings',
    icon: Settings,
  },
]

const secondaryNavigation: NavItem[] = [
  {
    labelKey: 'messages',
    href: '/account/messages',
    icon: MessageSquare,
  },
  {
    labelKey: 'notifications',
    href: '/account/notifications',
    icon: Bell,
  },
  {
    labelKey: 'support',
    href: '/account/support',
    icon: HelpCircle,
  },
]

interface AccountSidebarProps {
  mobileOpen?: boolean
  onMobileClose?: () => void
  /** The desktop sidebar shows the icons only, in a narrow rail. */
  collapsed?: boolean
}

export function AccountSidebar({
  mobileOpen = false,
  onMobileClose,
  collapsed = false,
}: AccountSidebarProps) {
  const moneyLocale = useMoneyLocale()
  const pathname = usePathname()
  const t = useTranslations('account')
  const [walletBalance, setWalletBalance] = useState(0)
  const [currency, setCurrency] = useState(PLATFORM_BILLING_CURRENCY)

  // The name of every row, in the language of the user.
  const navLabels: Record<NavLabelKey, string> = {
    overview: t('sidebar.nav.overview'),
    sites: t('sidebar.nav.sites'),
    billing: t('sidebar.nav.billing'),
    payments: t('sidebar.nav.payments'),
    wallet: t('sidebar.nav.wallet'),
    team: t('sidebar.nav.team'),
    activity: t('sidebar.nav.activity'),
    settings: t('sidebar.nav.settings'),
    messages: t('sidebar.nav.messages'),
    notifications: t('sidebar.nav.notifications'),
    support: t('sidebar.nav.support'),
  }

  // Close mobile sidebar on route change
  useEffect(() => {
    onMobileClose?.()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  useEffect(() => {
    async function fetchWallet() {
      try {
        const res = await fetch('/api/account/wallet')
        if (res.ok) {
          const data = await res.json()
          setWalletBalance(data.balance || 0)
          setCurrency(data.currency || PLATFORM_BILLING_CURRENCY)
        }
      } catch (error) {
        console.error('Failed to fetch wallet:', error)
      }
    }
    fetchWallet()
  }, [])

  const isActive = (href: string, exact?: boolean) => {
    if (exact) {
      return pathname === href
    }
    return pathname === href || pathname?.startsWith(href + '/')
  }

  /**
   * The content of the sidebar. The mobile drawer always shows the names,
   * while the collapsed desktop rail shows the icons only.
   */
  const sidebarContent = (isCollapsed: boolean) => (
    <>
      <nav className="flex-1 space-y-1 px-3 py-4">
        <div className="space-y-1">
          {navigation.map((item) => {
            const active = isActive(item.href, item.exact)
            const label = navLabels[item.labelKey]
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onMobileClose}
                title={isCollapsed ? label : undefined}
                aria-label={isCollapsed ? label : undefined}
                className={cn(
                  'group flex items-center rounded min-h-[44px] xl:min-h-0 text-sm font-medium transition-colors',
                  isCollapsed ? 'justify-center px-0' : 'gap-3 px-3',
                  active
                    ? 'bg-gray-900 dark:bg-gray-700 text-white'
                    : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700',
                )}
              >
                <item.icon
                  className={cn(
                    'h-5 w-5 flex-shrink-0',
                    active
                      ? 'text-white'
                      : 'text-gray-400 dark:text-gray-500 group-hover:text-gray-600 dark:group-hover:text-gray-400',
                  )}
                />
                {!isCollapsed && label}
              </Link>
            )
          })}
        </div>

        <div className="mt-8 pt-4 border-t border-gray-200 dark:border-gray-700">
          {!isCollapsed && (
            <p className="px-3 text-xs font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2">
              {t('sidebar.supportSection')}
            </p>
          )}
          {secondaryNavigation.map((item) => {
            const active = isActive(item.href)
            const label = navLabels[item.labelKey]
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onMobileClose}
                title={isCollapsed ? label : undefined}
                aria-label={isCollapsed ? label : undefined}
                className={cn(
                  'group flex items-center rounded min-h-[44px] xl:min-h-0 text-sm font-medium transition-colors',
                  isCollapsed ? 'justify-center px-0' : 'gap-3 px-3',
                  active
                    ? 'bg-gray-900 dark:bg-gray-700 text-white'
                    : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700',
                )}
              >
                <item.icon
                  className={cn(
                    'h-5 w-5 flex-shrink-0',
                    active
                      ? 'text-white'
                      : 'text-gray-400 dark:text-gray-500 group-hover:text-gray-600 dark:group-hover:text-gray-400',
                  )}
                />
                {!isCollapsed && label}
              </Link>
            )
          })}
        </div>
      </nav>

      {/* Wallet info.
          Wallet top-ups are paused, so the card only shows the balance and a
          link to the wallet page. There is no "Add" link here. */}
      <div
        className={cn(
          'border-t border-gray-200 dark:border-gray-700',
          isCollapsed ? 'p-2' : 'p-4',
        )}
      >
        {isCollapsed ? (
          <Link
            href="/account/wallet"
            onClick={onMobileClose}
            title={t('sidebar.walletBalance')}
            aria-label={t('sidebar.walletBalance')}
            className="flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 rounded text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            <Wallet className="h-5 w-5" />
          </Link>
        ) : (
          <div className="rounded bg-gray-50 dark:bg-gray-900/50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                {t('sidebar.walletBalance')}
              </span>
              <Link
                href="/account/wallet"
                onClick={onMobileClose}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
              >
                {t('sidebar.view')}
              </Link>
            </div>
            <p className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">
              {formatCurrencyWithSymbol(walletBalance, currency, moneyLocale)}
            </p>
          </div>
        )}
      </div>
    </>
  )

  return (
    <>
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          style={{ top: '64px' }}
          onClick={onMobileClose}
          aria-hidden="true"
        />
      )}

      {/* Mobile slide-out sidebar */}
      <aside
        className={cn(
          'fixed start-0 bottom-0 z-50 w-64 flex flex-col bg-white dark:bg-gray-800 border-e border-gray-200 dark:border-gray-700 transform transition-transform duration-200 ease-in-out lg:hidden',
          mobileOpen ? 'translate-x-0' : 'ltr:-translate-x-full rtl:translate-x-full',
        )}
        style={{ top: '64px' }}
      >
        {sidebarContent(false)}
      </aside>

      {/* Desktop sidebar */}
      <aside
        id="account-sidebar"
        className={cn(
          'hidden lg:fixed lg:inset-y-0 lg:flex lg:flex-col lg:pt-16 transition-[width] duration-200 ease-in-out',
          collapsed ? 'lg:w-16' : 'lg:w-64',
        )}
      >
        <div
          className={cn(
            'flex flex-1 flex-col overflow-y-auto border-e border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800',
            collapsed ? 'items-center' : '',
          )}
        >
          {sidebarContent(collapsed)}
        </div>
      </aside>

      {/* Mobile bottom navigation */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-50 bg-white dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700">
        <div className="flex justify-around py-2">
          {navigation.slice(0, 5).map((item) => {
            const active = isActive(item.href, item.exact)
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex flex-col items-center justify-center px-3 py-2 min-h-[44px] min-w-[44px] text-xs',
                  active
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-gray-600 dark:text-gray-400',
                )}
              >
                <item.icon className="h-5 w-5 mb-1" />
                {navLabels[item.labelKey]}
              </Link>
            )
          })}
        </div>
      </nav>
    </>
  )
}
