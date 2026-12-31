'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useRef, useCallback, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSession, signOut } from 'next-auth/react'
import {
  Menu, HelpCircle, ChevronDown, LogOut, Settings, User,
  Keyboard, Bug, Search, X, MoreVertical, Home, MessageCircle,
  Grid3X3,
} from 'lucide-react'
import { useBreakpoint } from '@/hooks/useResponsive'
import { BugReportModal } from '@/components/modals/BugReportModal'
import { useSidebar } from './Sidebar'
import { GlobalSearch } from './GlobalSearch'
import { ConnectionDot } from '@/components/ui/connection-status'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { CompanySwitcher } from './CompanySwitcher'
import { broadcastAuthEvent } from '@/lib/auth/events'
import { Logo } from '@/components/ui/logo'
import { AlertBell } from './AlertBell'
import { useChatStore } from '@/lib/stores/chat-store'
import { canRequestServiceAppointmentNavigation, ServiceAppointmentNavigationEvents, useServiceAppointmentNavigation } from '@/components/appointments/navigation'
import { useAttendanceNavigation } from '@/components/attendance/navigation'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import {
  MODULE_TABS,
  getModuleFromPathname,
  getModuleTabHref,
  isModuleTabVisible,
  type ModuleTab,
} from '@/lib/navigation/module-sidebar'
import { useModuleAccess } from '@/hooks/useModuleAccess'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { useMyScope } from '@/hooks/useMyScope'
import { getTerms } from '@/lib/terminology'
import { ICON_MAP } from '@/components/workspace/icon-map'
import { cn } from '@/lib/utils'
import { translateNavLabel } from '@/i18n/nav-label'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'

interface NavbarProps {
  tenantName: string
  userEmail: string
  appVersion?: string
  companySlug: string
}

export function Navbar({ tenantName, userEmail, appVersion, companySlug }: NavbarProps) {
  const t = useTranslations('layout')
  const tNav = useTranslations('nav')
  const tAccount = useTranslations('account')
  const tSettings = useTranslations('settings')
  const tCommon = useTranslations('common')
  const navLabel = useCallback((english: string) => translateNavLabel(tNav, english), [tNav])
  const roleLabel = useCallback((role: string) => {
    const accountKey = `common.roles.${role}` as Parameters<typeof tAccount.has>[0]
    if (tAccount.has(accountKey)) return tAccount(accountKey)
    const companyKey = `rolePermissions.roles.${role}` as Parameters<typeof tSettings.has>[0]
    if (tSettings.has(companyKey)) return tSettings(companyKey)
    const staffKey = `staff.roles.${role}` as Parameters<typeof tSettings.has>[0]
    if (tSettings.has(staffKey)) return tSettings(staffKey)
    return role
  }, [tAccount, tSettings])
  const pathname = usePathname()
  const { data: session } = useSession()
  const company = useCompanyOptional()
  const { mobileDrawerAvailable, mobileOpen, setMobileOpen } = useSidebar()
  const { isModuleEnabled } = useModuleAccess()
  const { scope: resolvedScope } = useMyScope({
    userId: session?.user?.id,
    tenantId: session?.user?.tenantId,
    tenantSlug: session?.user?.tenantSlug ?? companySlug,
  })
  // The AI alerts are a company-only read: the bell is mounted only for a
  // person known to be at company level (station 1.9c, part C, R-C3).
  const isCompanyScope = resolvedScope?.mode === 'company'
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [helpMenuOpen, setHelpMenuOpen] = useState(false)
  const [bugReportOpen, setBugReportOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [appSwitcherOpen, setAppSwitcherOpen] = useState(false)
  const [searchExpanded, setSearchExpanded] = useState(false)
  const chatStore = useChatStore()
  const userMenuRef = useRef<HTMLDivElement>(null)
  const helpMenuRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchToggleRef = useRef<HTMLButtonElement>(null)
  const searchRestoreFocusRef = useRef(false)
  const isDesktop = useBreakpoint('lg', 'up')
  const isCompact = !isDesktop

  const businessType = company?.businessType || session?.user?.businessType
  const terms = getTerms(businessType)
  const basePath = `/c/${companySlug}`

  const currentModule = getModuleFromPathname(pathname, businessType)
  const attendance = useAttendanceNavigation(company, !!resolvedScope && currentModule === 'hr')

  // Close menus on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false)
      }
      if (helpMenuRef.current && !helpMenuRef.current.contains(event.target as Node)) {
        setHelpMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Keyboard shortcut: Ctrl+Shift+B to open bug report
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey && e.shiftKey && e.key === 'B') {
        e.preventDefault()
        setBugReportOpen(true)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Focus search input when expanded on compact mode
  useEffect(() => {
    if (searchExpanded && searchInputRef.current && isCompact) {
      searchInputRef.current.focus()
    }
  }, [searchExpanded, isCompact])

  useEffect(() => {
    if (searchExpanded || !searchRestoreFocusRef.current) return
    searchRestoreFocusRef.current = false
    searchToggleRef.current?.focus()
  }, [searchExpanded])

  // Persist theme change to API
  const handleThemeChange = useCallback((theme: 'light' | 'dark' | 'system') => {
    fetch('/api/account/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme }),
    }).catch(() => {})
  }, [])

  function handleMobileToggle() {
    setMobileOpen(!mobileOpen)
  }

  function closeSearch(restoreFocus: boolean) {
    searchRestoreFocusRef.current = restoreFocus
    setSearchExpanded(false)
  }

  function handleSearchToggle() {
    if (!isCompact) return
    if (searchExpanded) {
      closeSearch(true)
      return
    }
    searchRestoreFocusRef.current = false
    setSearchExpanded(true)
  }

  function handleSearchBlur(event: ReactFocusEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    closeSearch(false)
  }

  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    closeSearch(true)
  }

  // User initials for avatar
  const userName = session?.user?.name || ''
  const userInitials = userName
    .split(' ')
    .map((n: string) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || '?'

  // Module tab label overrides based on business type
  const moduleTabLabelOverrides: Record<string, string> = {
    stock: terms.stockModule,
    selling: terms.sellingModule,
  }

  const userRole = session?.user?.role

  // Filter tabs based on business type, permissions, module access and the
  // scope; a tab whose landing screen is company-only leads to its first
  // allowed item, and is dropped when it has none (station 1.9c, part C, R-C3).
  // Station 4.13, P3-4: the tab is opened and its destination are decided
  // with the SAME effective permissions as the sidebar: a person that was
  // given the permission of the staff file through an override sees the
  // entry of the HR module, and a person that lost it does not.
  const { permissions, loading: permissionsLoading, hasPermission: hasEffectivePermission, stale, failed: permissionsFailed } = useEffectivePermissions()
  const effectivePermission = permissions
    ? (permission: Parameters<typeof hasEffectivePermission>[0]) => hasEffectivePermission(permission)
    : undefined

  const canSeeActivityLog = isCompanyScope
    && !!permissions && !permissionsLoading && !stale && !permissionsFailed
    && hasEffectivePermission('viewActivityLogs')

  const sellingEnabled = isModuleEnabled('selling', userRole)
  const hasBookingPermission = Boolean(permissions && !stale && hasEffectivePermission('manageServiceAppointments'))
  const canOpenServiceAppointments = useServiceAppointmentNavigation(company, resolvedScope, sellingEnabled, hasBookingPermission)
  const scope = resolvedScope && { ...resolvedScope, attendance: attendance ?? undefined, canOpenServiceAppointments }

  const visibleTabs = MODULE_TABS.map((tab): (ModuleTab & { label: string }) | null => {
    if (!isModuleTabVisible(tab, businessType, userRole, isModuleEnabled, scope, effectivePermission)) {
      return null
    }
    const href = getModuleTabHref(
      tab,
      businessType,
      userRole,
      isModuleEnabled,
      scope,
      effectivePermission,
    )
    if (href === null) return null
    return { ...tab, href, label: navLabel(moduleTabLabelOverrides[tab.key] ?? tab.label) }
  }).filter((tab): tab is ModuleTab & { label: string } => tab !== null)

  // Current module label for the navbar
  const currentModuleLabel = visibleTabs.find(t => t.key === currentModule)?.label || t('navbar.dashboard')

  // Mobile menu items
  interface MobileMenuItemBase {
    label: string
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    icon: any
    danger?: boolean
  }

  interface MobileMenuItemWithHref extends MobileMenuItemBase {
    href: string
    onClick?: () => void
  }

  interface MobileMenuItemWithOnClick extends MobileMenuItemBase {
    onClick: () => void
  }

  type MobileMenuItem = MobileMenuItemWithHref | MobileMenuItemWithOnClick

  const mobileMenuItems: MobileMenuItem[] = [
    { label: t('navbar.dashboard'), href: `${basePath}/dashboard`, icon: Home },
    { label: t('navbar.staffChat'), onClick: () => chatStore.toggleWidget(), icon: MessageCircle },
    { label: t('navbar.settings'), href: `${basePath}/settings`, icon: Settings },
    ...(canSeeActivityLog ? [{ label: t('navbar.activity'), href: `${basePath}/activity-log`, icon: User }] : []),
    { label: t('navbar.reportBug'), onClick: () => setBugReportOpen(true), icon: Bug },
    { label: t('navbar.help'), onClick: () => setHelpMenuOpen(true), icon: HelpCircle },
    { label: t('navbar.logout'), onClick: async () => {
      broadcastAuthEvent('logout', 'company')
      await signOut({ redirect: false })
      window.location.href = `${basePath}/login?logout=true`
    }, icon: LogOut, danger: true },
  ]

  return (
    <header
      className="sticky top-0 z-50 h-12 min-h-[46px] flex items-center shrink-0"
      style={{
        backgroundColor: 'var(--navbar-bg)',
        borderBottom: '1px solid rgba(255,255,255,0.1)',
      }}
    >
      {canRequestServiceAppointmentNavigation(company, resolvedScope, sellingEnabled, hasBookingPermission) && <ServiceAppointmentNavigationEvents />}
      {/* Left section: Hamburger + Logo + App Switcher + Company */}
      <div className="flex items-center gap-1 shrink-0 px-3">
        {mobileDrawerAvailable && (
          <Button
            id="mobile-sidebar-toggle"
            type="button"
            onClick={handleMobileToggle}
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] h-auto w-auto gap-0 border-0 bg-transparent p-0 shrink-0 rounded transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring lg:hidden"
            style={{ color: 'var(--navbar-text-muted)' }}
            aria-label={t('navbar.toggle')}
            aria-expanded={mobileOpen}
            aria-controls="mobile-module-sidebar"
            aria-haspopup="dialog"
          >
            <Menu size={18} aria-hidden="true" />
          </Button>
        )}

        {/* App Switcher Button (Odoo hamburger grid) */}
        <Popover open={appSwitcherOpen} onOpenChange={setAppSwitcherOpen}>
          <PopoverTrigger
            type="button"
            className="p-1.5 rounded transition-colors hidden lg:flex items-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 h-auto w-auto gap-0 border-0 bg-transparent"
            style={{ color: 'var(--navbar-text-muted)' }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
            aria-label={t('navbar.switcher')}
          >
            <Grid3X3 size={18} aria-hidden="true" />
          </PopoverTrigger>

          {/* App Switcher Dropdown */}
          <PopoverContent
            side="bottom"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            className="w-[min(320px,calc(100vw-2rem))] max-w-[var(--available-width)] max-h-[var(--available-height)] overflow-y-auto bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded shadow-lg z-50 p-4"
          >
            <PopoverTitle className="sr-only">{t('navbar.switcher')}</PopoverTitle>
            <div className="grid grid-cols-3 gap-1">
              {visibleTabs.map((tab) => {
                const isActive = currentModule === tab.key
                const TabIcon = ICON_MAP[tab.icon]
                return (
                  <Link
                    key={tab.key}
                    href={`${basePath}${tab.href}`}
                    onClick={() => setAppSwitcherOpen(false)}
                    className={cn(
                      "flex flex-col items-center gap-1.5 p-3 rounded transition-colors text-center",
                      isActive
                        ? "bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300"
                        : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
                    )}
                  >
                    {TabIcon && <TabIcon size={22} />}
                    <span className="text-xs font-medium leading-tight">{tab.label}</span>
                  </Link>
                )
              })}
            </div>
          </PopoverContent>
        </Popover>

        {/* Logo */}
        <Link href={`${basePath}/dashboard`} className="shrink-0" aria-label={t('navbar.dashboardAlt')}>
          <Logo variant="icon" size={28} onDark />
        </Link>

        {/* Company switcher (desktop only) */}
        <div className="hidden lg:flex items-center">
          <CompanySwitcher currentSlug={companySlug} />
        </div>

        {/* Divider */}
        <div className="h-5 w-px shrink-0 hidden lg:block" style={{ backgroundColor: 'rgba(255,255,255,0.15)' }} />

        {/* Current module name (desktop) */}
        <span className="hidden lg:inline text-[13px] font-medium ml-1" style={{ color: 'var(--navbar-text)' }}>
          {currentModuleLabel}
        </span>
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Right section */}
      <div className="flex items-center gap-0.5 shrink-0 ml-auto px-3">
        {/* Search - Expanded overlay on compact mode */}
        {isCompact && searchExpanded && (
          <div
            id="compact-search"
            className="absolute inset-x-0 top-0 h-12 min-h-[46px] flex items-center px-3 z-[60]"
            style={{ backgroundColor: 'var(--navbar-bg)' }}
            onBlur={handleSearchBlur}
            onKeyDown={handleSearchKeyDown}
          >
            <div className="relative flex-1">
              <Search
                className="absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none"
                size={18}
                style={{ color: 'var(--navbar-text-muted)' }}
                aria-hidden="true"
              />
              <Input
                ref={searchInputRef}
                type="text"
                aria-label={t('search.label')}
                placeholder={t('navbar.searchPlaceholder')}
                className="w-full h-auto min-h-[44px] ps-10 pe-16 py-2 text-sm bg-white/10 border border-white/20 rounded text-white placeholder-white/90! focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
              <Button
                type="button"
                onClick={() => closeSearch(true)}
                aria-label={tCommon('close')}
                className="absolute end-3 top-1/2 -translate-y-1/2 inline-flex items-center justify-center min-h-[44px] min-w-[44px] h-auto w-auto gap-0 p-0 border-0 bg-transparent rounded transition-colors hover:bg-white/10"
                style={{ color: 'var(--navbar-text-muted)' }}
              >
                <X size={18} aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {/* Desktop search */}
        <div className="hidden lg:block w-52 lg:w-64">
          <GlobalSearch />
        </div>

        {/* Compact search toggle */}
        {isCompact && (
          <Button
            ref={searchToggleRef}
            type="button"
            onClick={handleSearchToggle}
            aria-label={t('navbar.search')}
            aria-expanded={searchExpanded}
            aria-controls="compact-search"
            hidden={searchExpanded}
            className={cn(
              'inline-flex items-center justify-center min-h-[44px] min-w-[44px] h-auto w-auto gap-0 p-0 border-0 bg-transparent rounded transition-colors',
              searchExpanded && 'hidden',
            )}
            style={{ color: 'var(--navbar-text-muted)' }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
          >
            <Search size={18} aria-hidden="true" />
          </Button>
        )}

        {/* Connection status (desktop only) */}
        <div className="mx-1 hidden lg:block">
          <ConnectionDot />
        </div>

        {/* Staff Chat (desktop only) */}
        <button
          type="button"
          onClick={() => chatStore.toggleWidget()}
          className="relative p-1.5 rounded transition-colors hidden lg:flex"
          style={{ color: 'var(--navbar-text-muted)' }}
          onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)'}
          onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
          title={t('navbar.staffChat')}
        >
          <MessageCircle size={18} />
          {chatStore.totalUnreadCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-red-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
              {chatStore.totalUnreadCount > 9 ? '9+' : chatStore.totalUnreadCount}
            </span>
          )}
        </button>

        {/* AI Alerts (desktop only) */}
        {isCompanyScope ? (
          <div className="hidden lg:block">
            <AlertBell />
          </div>
        ) : null}

        {/* Divider */}
        <div className="h-5 w-px mx-1 hidden lg:block" style={{ backgroundColor: 'rgba(255,255,255,0.15)' }} />

        {/* Report Bug button (desktop only) */}
        <button
          type="button"
          onClick={() => setBugReportOpen(true)}
          className="items-center gap-1 px-2 py-1.5 rounded text-[13px] font-medium transition-colors hidden lg:flex"
          style={{ color: 'var(--navbar-text-muted)' }}
          onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)'}
          onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
          title={t('navbar.reportShortcut', { shortcut: 'Ctrl+Shift+B' })}
        >
          <Bug size={16} />
        </button>

        {/* Help dropdown (desktop only) */}
        <div ref={helpMenuRef} className="relative hidden lg:block">
          <button
            type="button"
            onClick={() => setHelpMenuOpen(!helpMenuOpen)}
            aria-label={t('navbar.help')}
            title={`${t('navbar.help')} · V1`}
            className="flex items-center gap-1 px-2 py-1.5 rounded text-[13px] font-medium transition-colors"
            style={{ color: 'var(--navbar-text-muted)' }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
          >
            <HelpCircle size={16} />
            <ChevronDown size={12} />
          </button>
          {helpMenuOpen && (
            <div className="absolute right-0 top-full mt-1 w-56 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded shadow-lg z-50 py-1 animate-dropdown">
              <div className="px-3 py-2 border-b border-gray-100 dark:border-gray-700">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('navbar.system')}</p>
                {appVersion && (
                  <p className="text-xs text-gray-400 dark:text-gray-500">V1</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setHelpMenuOpen(false)
                  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                <Keyboard size={14} className="text-gray-400" />
                {t('navbar.search')}
                <span className="ml-auto text-xs text-gray-400 font-mono">Ctrl+K</span>
              </button>
            </div>
          )}
        </div>

        {/* Theme toggle (desktop only) */}
        <div className="hidden lg:block">
          <ThemeToggle onThemeChange={handleThemeChange} />
        </div>

        {/* Divider */}
        <div className="h-5 w-px mx-1 hidden lg:block" style={{ backgroundColor: 'rgba(255,255,255,0.15)' }} />

        {/* User avatar dropdown (desktop only) */}
        <div ref={userMenuRef} className="relative hidden lg:block">
          <button
            type="button"
            onClick={() => setUserMenuOpen(!userMenuOpen)}
            className="flex items-center gap-2 p-1 rounded transition-colors"
            onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
          >
            {session?.user?.avatarUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={session.user.avatarUrl}
                alt={userName}
                className="w-7 h-7 rounded-full object-cover"
              />
            ) : (
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--sidebar-avatar-bg)',
                  color: 'var(--sidebar-avatar-text)',
                }}
              >
                {userInitials}
              </div>
            )}
          </button>
          {userMenuOpen && (
            <div className="absolute right-0 top-full mt-1 w-64 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded shadow-lg z-50 py-1 animate-dropdown">
              {/* User info */}
              <div className="px-3 py-2.5 border-b border-gray-100 dark:border-gray-700">
                <p className="text-sm font-medium text-gray-900 dark:text-white">{userName}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">{userEmail}</p>
                {session?.user?.role && (
                  <span className="inline-block mt-1 text-xs capitalize bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded">
                    {roleLabel(session.user.role)}
                  </span>
                )}
              </div>
              {/* Menu items */}
              <div className="py-1">
                <Link
                  href={`${basePath}/settings`}
                  onClick={() => setUserMenuOpen(false)}
                  className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                >
                  <Settings size={14} className="text-gray-400" />
                  {t('navbar.settings')}
                </Link>
                {canSeeActivityLog ? (
                <Link
                  href={`${basePath}/activity-log`}
                  onClick={() => setUserMenuOpen(false)}
                  className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                >
                  <User size={14} className="text-gray-400" />
                  {t('navbar.activity')}
                </Link>
                ) : null}
              </div>
              {/* Logout */}
              <div className="border-t border-gray-100 dark:border-gray-700 py-1">
                <button
                  type="button"
                  onClick={async () => {
                    setUserMenuOpen(false)
                    broadcastAuthEvent('logout', 'company')
                    await signOut({ redirect: false })
                    window.location.href = `${basePath}/login?logout=true`
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                >
                  <LogOut size={14} />
                  {t('navbar.logout')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Compact menu toggle (mobile + tablet, below lg) */}
        {isCompact && !searchExpanded && (
          <Popover open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <PopoverTrigger
              type="button"
              aria-label={tNav('moreActions')}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] h-auto w-auto gap-0 border-0 bg-transparent p-0 rounded transition-colors"
              style={{ color: 'var(--navbar-text-muted)' }}
              onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)'}
              onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
            >
              <MoreVertical size={20} aria-hidden="true" />
            </PopoverTrigger>

            {/* Mobile menu dropdown */}
            <PopoverContent
              side="bottom"
              align="end"
              sideOffset={4}
              collisionPadding={8}
              className="w-64 max-w-[calc(100vw-2rem)] max-h-[var(--available-height)] overflow-y-auto bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded shadow-lg z-50 py-1 px-0 gap-0"
            >
              <PopoverTitle className="sr-only">{tNav('moreActions')}</PopoverTitle>
              {/* User info */}
                <div className="px-3 py-2.5 border-b border-gray-100 dark:border-gray-700">
                  <div className="flex items-center gap-3">
                    {session?.user?.avatarUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={session.user.avatarUrl}
                        alt={userName}
                        className="w-8 h-8 rounded-full object-cover flex-shrink-0"
                      />
                    ) : (
                      <div
                        className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold flex-shrink-0"
                        style={{
                          backgroundColor: 'var(--sidebar-avatar-bg)',
                          color: 'var(--sidebar-avatar-text)',
                        }}
                      >
                        {userInitials}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{userName}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{userEmail}</p>
                    </div>
                  </div>
                  {session?.user?.role && (
                    <span className="inline-block mt-2 text-xs capitalize bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded">
                      {roleLabel(session.user.role)}
                    </span>
                  )}
                  <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{tenantName}</p>
                </div>

                {/* App Switcher grid for mobile */}
                <div className="px-3 py-2 border-b border-gray-100 dark:border-gray-700">
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">{t('navbar.modules')}</p>
                  <div className="grid grid-cols-4 gap-1">
                    {visibleTabs.slice(0, 8).map((tab) => {
                      const isActive = currentModule === tab.key
                      const TabIcon = ICON_MAP[tab.icon]
                      return (
                        <Link
                          key={tab.key}
                          href={`${basePath}${tab.href}`}
                          onClick={() => setMobileMenuOpen(false)}
                          className={cn(
                            "flex flex-col items-center gap-1 p-2 rounded text-center",
                            isActive
                              ? "bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300"
                              : "text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
                          )}
                        >
                          {TabIcon && <TabIcon size={18} />}
                          <span className="text-[10px] font-medium leading-tight truncate w-full">{tab.label}</span>
                        </Link>
                      )
                    })}
                  </div>
                </div>

                {/* Connection status and theme toggle for mobile */}
                <div className="px-3 py-2 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ConnectionDot />
                    <span className="text-xs text-gray-600 dark:text-gray-300">{t('navbar.connection')}</span>
                  </div>
                  <div>
                    <ThemeToggle onThemeChange={handleThemeChange} />
                  </div>
                </div>

                {/* Mobile menu items */}
                <div className="py-1">
                  {mobileMenuItems.map((item, index) => {
                    const Icon = item.icon
                    if ('href' in item) {
                      return (
                        <Link
                          key={index}
                          href={item.href}
                          onClick={() => {
                            setMobileMenuOpen(false)
                            if (item.onClick) item.onClick()
                          }}
                          className={cn(
                            "flex items-center gap-3 px-3 py-3 text-sm transition-colors",
                            item.danger
                              ? "text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                              : "text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
                          )}
                        >
                          <Icon size={16} className="text-gray-400" />
                          {item.label}
                        </Link>
                      )
                    } else {
                      return (
                        <button
                          key={index}
                          type="button"
                          onClick={() => {
                            setMobileMenuOpen(false)
                            if (item.onClick) item.onClick()
                          }}
                          className={cn(
                            "w-full flex items-center gap-3 px-3 py-3 text-sm transition-colors",
                            item.danger
                              ? "text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                              : "text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
                          )}
                        >
                          <Icon size={16} className="text-gray-400" />
                          {item.label}
                        </button>
                      )
                    }
                  })}
                </div>

                {/* App version */}
                {appVersion && (
                  <div className="px-3 py-2 border-t border-gray-100 dark:border-gray-700">
                    <p className="text-xs text-gray-500 dark:text-gray-400">V1</p>
                  </div>
                )}
            </PopoverContent>
          </Popover>
        )}
      </div>

      {/* Bug Report Modal */}
      <BugReportModal isOpen={bugReportOpen} onClose={() => setBugReportOpen(false)} />
    </header>
  )
}
