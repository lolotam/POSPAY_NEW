'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useSession, signOut } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { translateNavLabel } from '@/i18n/nav-label'
import { LanguageMenuGroup, LanguageSwitch } from '@/components/i18n/LanguageSwitch'
import { Button } from '@ui-sdk/react/button'
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from '@ui-sdk/react/drawer'
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import {
  Bug,
  Circle,
  HelpCircle,
  Keyboard,
  LogOut,
  Menu as MenuIcon,
  MessageCircle,
  MonitorX,
  MoreVertical,
  PanelLeft,
  Check,
  Search,
  Settings,
  User,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { ICON_MAP } from '@/components/workspace/icon-map'
import {
  MODULE_TABS,
  getModuleFromPathname,
  getModuleSidebar,
  getModuleTabHref,
  isDetailPage,
  isModuleTabVisible,
  type ModuleTab,
} from '@/lib/navigation/module-sidebar'
import { applyCustomerDisplayNavigationGuard } from '@/lib/navigation/customer-display'
import { useModuleAccess } from '@/hooks/useModuleAccess'
import { useMyScope } from '@/hooks/useMyScope'
import { canRequestServiceAppointmentNavigation, ServiceAppointmentNavigationEvents, useServiceAppointmentNavigation } from '@/components/appointments/navigation'
import { useAttendanceNavigation } from '@/components/attendance/navigation'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { useTheme } from '@/components/providers/ThemeProvider'
import { useChatStore } from '@/lib/stores/chat-store'
import { useBreakpoint } from '@/hooks/useResponsive'
import { getTerms } from '@/lib/terminology'
import { broadcastAuthEvent } from '@/lib/auth/events'
import { GlobalSearch } from '@/components/layout/GlobalSearch'
import { CompanySwitcher } from '@/components/layout/CompanySwitcher'
import { BranchSwitcher } from '@/components/layout/BranchSwitcher'
import { AlertBell } from '@/components/layout/AlertBell'
import { ConnectionDot } from '@/components/ui/connection-status'
import { toast } from '@/components/ui/toast'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { BugReportModal } from '@/components/modals/BugReportModal'
import { SystemAnnouncement } from '@/components/layout/SystemAnnouncement'
import { TrialBanner } from '@/components/layout/TrialBanner'
import { StorageBanner } from '@/components/layout/StorageBanner'
import {
  AppSidebar,
  SidebarSections,
  type NavSection,
} from '@/components/pospay/shell/AppSidebar'
import { IconRail, railIconClass } from '@/components/pospay/shell/IconRail'
import { LinkPendingIndicator } from '@/components/layout/LinkPendingIndicator'
import { TopBar, type TopBarCrumb } from '@/components/pospay/shell/TopBar'
import { findActiveSidebarItem, tenantRelativePath } from '@/components/pospay/tenant-nav'
import { cn } from '@/lib/utils'

export interface TenantShellProps {
  tenantName: string
  userEmail: string
  appVersion?: string
  companySlug: string
  children: ReactNode
  /** An optional detail panel beside the content. */
  panel?: ReactNode
}

/** The key that remembers the collapsed sidebar on the desktop. */
const SIDEBAR_COLLAPSED_KEY = 'pospay.sidebar.collapsed'

type ThemeChoice = 'light' | 'dark' | 'system'

type ShellPanelId =
  | 'drawer'
  | 'overflow'
  | 'help'
  | 'account'
  | 'rail-alert'
  | 'drawer-alert'
  | 'topbar-company'
  | 'drawer-company'
  | 'theme'
  | 'search'

export function TenantShell({
  tenantName,
  userEmail,
  appVersion,
  companySlug,
  children,
  panel,
}: TenantShellProps) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const search = searchParams.toString()
  const { data: session } = useSession()
  const company = useCompanyOptional()
  const { permissions, loading, hasPermission, stale, failed } = useEffectivePermissions()
  const hasEffectivePermission = permissions ? hasPermission : undefined
  const { theme, setTheme } = useTheme()
  const chatStore = useChatStore()
  const tNav = useTranslations('nav')
  const tRoles = useTranslations('settings.staff.roles')
  const navLabel = (english: string) => translateNavLabel(tNav, english)

  // One module-access lookup feeds every navigation surface.
  const { isModuleEnabled } = useModuleAccess()

  // The branch scope of the person: a branch-limited person is not offered
  // the company-only screens (station 1.9c, part C, R-C3).
  const { scope: resolvedScope } = useMyScope({
    userId: session?.user?.id,
    tenantId: session?.user?.tenantId,
    tenantSlug: session?.user?.tenantSlug ?? companySlug,
  })

  // The AI alerts are a company-only read: the bell is mounted only for a
  // person known to be at company level, so nobody starts a request the server
  // refuses (station 1.9c, part C, R-C3).
  const isCompanyScope = resolvedScope?.mode === 'company'

  const canSeeActivityLog = isCompanyScope
    && !!permissions && !loading && !stale && !failed
    && hasPermission('viewActivityLogs')

  const isMdUp = useBreakpoint('md', 'up')
  const isXlUp = useBreakpoint('xl', 'up')
  const isTablet = isMdUp && !isXlUp

  const [openPanels, setOpenPanels] = useState<Record<ShellPanelId, boolean>>({
    drawer: false,
    overflow: false,
    help: false,
    account: false,
    'rail-alert': false,
    'drawer-alert': false,
    'topbar-company': false,
    'drawer-company': false,
    theme: false,
    search: false,
  })
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [tabletOverlayOpen, setTabletOverlayOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [bugReportOpen, setBugReportOpen] = useState(false)
  const [searchFocusTick, setSearchFocusTick] = useState(0)
  /** The location the panels opened at, so a move closes them. */
  const [lastMove, setLastMove] = useState({ pathname, search, isMdUp, isTablet })

  const searchFieldRef = useRef<HTMLInputElement>(null)
  const searchTriggerRef = useRef<HTMLButtonElement>(null)
  const tabletToggleRef = useRef<HTMLButtonElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  /** The control that opened the overlay, so the focus can go back to it. */
  const overlayOpenerRef = useRef<HTMLElement | null>(null)
  /** Why the tablet overlay closed: only a user dismissal restores opener focus. */
  const overlayCloseReasonRef = useRef<'dismiss' | 'search' | 'bug'>('dismiss')
  /** Panels currently mounted in the top layer, waiting to settle before a modal. */
  const mountedPanelsRef = useRef<Set<ShellPanelId>>(new Set())
  const pendingActionRef = useRef<'search' | 'bug' | null>(null)
  const pendingSearchFocusRef = useRef(false)
  const restoreSearchTriggerRef = useRef(false)

  const basePath = `/c/${companySlug}`
  const businessType = company?.businessType || session?.user?.businessType
  const userRole = session?.user?.role
  const roleKey = userRole?.toLowerCase() as Parameters<typeof tRoles>[0] | undefined
  const relativePath = tenantRelativePath(pathname, companySlug)

  // The register takes the whole screen: no rail, no sidebar, no page scroll.
  const isFocusMode = relativePath === '/pos'

  const t = getTerms(businessType)
  const moduleTabLabelOverrides: Record<string, string> = {
    stock: t.stockModule,
    selling: t.sellingModule,
  }

  const currentModule = getModuleFromPathname(pathname, businessType)
  const sellingEnabled = isModuleEnabled('selling', userRole)
  const hasBookingPermission = Boolean(permissions && !stale && hasPermission('manageServiceAppointments'))
  const canOpenServiceAppointments = useServiceAppointmentNavigation(company, resolvedScope, sellingEnabled, hasBookingPermission)
  const attendance = useAttendanceNavigation(company, !!resolvedScope && currentModule === 'hr')
  const scope = resolvedScope && { ...resolvedScope, attendance: attendance ?? undefined, canOpenServiceAppointments }

  // The visible modules, in the order the rail and the drawer show them. A tab
  // whose landing screen is company-only leads to its first allowed item, and
  // is dropped when it has none (station 1.9c, part C, R-C3).
  const visibleTabs = MODULE_TABS.map((tab): (ModuleTab & { label: string }) | null => {
    if (!isModuleTabVisible(tab, businessType, userRole, isModuleEnabled, scope, hasEffectivePermission)) return null
    const href = getModuleTabHref(tab, businessType, userRole, isModuleEnabled, scope, hasEffectivePermission)
    if (href === null) return null
    return { ...tab, href, label: navLabel(moduleTabLabelOverrides[tab.key] ?? tab.label) }
  }).filter((tab): tab is ModuleTab & { label: string } => tab !== null)


  // The sidebar only exists where the old one existed.
  const showsModuleSidebar =
    Boolean(currentModule) && currentModule !== 'dashboard' && !isDetailPage(pathname)

  // The customer display entry opens only from a present, resolved and fresh
  // map of the effective permissions (021 AC-081 / FR-072).
  const rawSections =
    showsModuleSidebar && currentModule
      ? applyCustomerDisplayNavigationGuard(
          getModuleSidebar(currentModule, businessType, userRole, isModuleEnabled, scope, hasEffectivePermission),
          permissions,
          loading,
          stale,
          failed,
        )
      : []

  const navSections: NavSection[] = rawSections.map((section) => ({
    id: section.title,
    title: navLabel(section.title),
    items: section.items.map((item) => ({
      href: `${basePath}${item.href}`,
      label: navLabel(item.label),
      icon: ICON_MAP[item.icon] ?? Circle,
    })),
  }))

  const rawItems = rawSections.flatMap((section) => section.items)

  // One match decides the active row, so the sidebar and the breadcrumb name
  // the same screen.
  const activeItem = findActiveSidebarItem(rawItems, relativePath, search)
  const activeHref = activeItem ? `${basePath}${activeItem.href}` : null

  const isSidebarHrefActive = useCallback(
    (href: string) => href === activeHref,
    [activeHref],
  )

  const warehouseRoute = relativePath === '/settings/warehouses' || relativePath.startsWith('/settings/warehouses/')
  const breadcrumbModule = warehouseRoute ? 'stock' : currentModule
  const currentModuleTab = visibleTabs.find((tab) => tab.key === breadcrumbModule)
  const currentModuleLabel =
    currentModuleTab?.label ??
    navLabel(MODULE_TABS.find((tab) => tab.key === breadcrumbModule)?.label ?? 'Dashboard')

  const breadcrumbs: TopBarCrumb[] = [
    // A module crumb is a link only when that module is in the visible tabs.
    currentModuleTab
      ? { label: warehouseRoute ? tNav('labels.stock') : currentModuleTab.label, href: `${basePath}${currentModuleTab.href}` }
      : { label: currentModuleLabel },
  ]
  if (activeItem) breadcrumbs.push({ label: navLabel(activeItem.label) })

  const userName = session?.user?.name || ''
  const userInitials =
    userName
      .split(' ')
      .map((part) => part[0])
      .join('')
      .toUpperCase()
      .slice(0, 2) || '?'

  // ── Theme ────────────────────────────────────────────────────────────────
  const handleThemeChange = useCallback((next: ThemeChoice) => {
    fetch('/api/account/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: next }),
    }).catch(() => {})
  }, [])

  function changeTheme(next: ThemeChoice) {
    setTheme(next)
    handleThemeChange(next)
  }

  // ── Search: one field, one shortcut owner ───────────────────────────────
  const openSearch = useCallback(() => {
    pendingSearchFocusRef.current = true
    setSearchOpen(true)
    setSearchFocusTick((tick) => tick + 1)
  }, [setSearchOpen, setSearchFocusTick])

  const closeAllShellPanels = useCallback((except?: ShellPanelId) => {
    setOpenPanels((prev) => {
      let changed = false
      const next = { ...prev }
      for (const key of Object.keys(next) as ShellPanelId[]) {
        if (key !== except && next[key]) {
          next[key] = false
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [setOpenPanels])

  const flushPendingAction = useCallback(() => {
    if (mountedPanelsRef.current.size > 0) return
    const action = pendingActionRef.current
    if (!action) return
    pendingActionRef.current = null
    if (action === 'search') openSearch()
    else setBugReportOpen(true)
  }, [openSearch, setBugReportOpen])

  const setPanelOpen = useCallback(
    (id: ShellPanelId, open: boolean) => {
      if (open) mountedPanelsRef.current.add(id)
      setOpenPanels((prev) => (prev[id] === open ? prev : { ...prev, [id]: open }))
    },
    [setOpenPanels],
  )

  const handlePanelOpenChange = useCallback(
    (id: ShellPanelId) => (open: boolean) => {
      setPanelOpen(id, open)
    },
    [setPanelOpen],
  )

  const handlePanelSettled = useCallback(
    (id: ShellPanelId) => (open: boolean) => {
      if (open) {
        mountedPanelsRef.current.add(id)
        return
      }
      mountedPanelsRef.current.delete(id)
      if (id === 'drawer') {
        mountedPanelsRef.current.delete('drawer-alert')
        mountedPanelsRef.current.delete('drawer-company')
      }
      flushPendingAction()
    },
    [flushPendingAction],
  )

  const handleSearchPopupOpenChange = useCallback((open: boolean) => {
    if (open) mountedPanelsRef.current.add('search')
  }, [])

  const pruneUnmountedPanels = useCallback(() => {
    // The top-bar company menu is mounted on tablet (inline start) and on
    // desktop (beside the breadcrumb); only the phone moves it into the drawer.
    if (!isMdUp) mountedPanelsRef.current.delete('topbar-company')
    if (isMdUp) mountedPanelsRef.current.delete('overflow')
    if (!isMdUp) mountedPanelsRef.current.delete('theme')
    if (isFocusMode) {
      mountedPanelsRef.current.delete('rail-alert')
      mountedPanelsRef.current.delete('help')
      mountedPanelsRef.current.delete('account')
    }
  }, [isFocusMode, isMdUp])

  // A panel that unmounts while it is closing (a breakpoint or focus-mode
  // change) never reports that it settled, so a waiting action is re-checked
  // here once the unmounted panels are dropped from the tracking set.
  useEffect(() => {
    if (!pendingActionRef.current) return
    pruneUnmountedPanels()
    // Deferred so the action runs after this commit, like the settle callback.
    queueMicrotask(flushPendingAction)
  }, [flushPendingAction, pruneUnmountedPanels])

  // A legacy modal never opens over an open top-layer panel or drawer: every
  // open shell panel closes first, and the modal opens only once they settle.
  const requestSearch = useCallback(() => {
    overlayCloseReasonRef.current = 'search'
    setTabletOverlayOpen(false)
    pruneUnmountedPanels()
    const hasOtherOpenPanel = Array.from(mountedPanelsRef.current).some(
      (id) => id !== 'search',
    )
    if (hasOtherOpenPanel) {
      pendingActionRef.current = 'search'
      closeAllShellPanels('search')
      return
    }
    closeAllShellPanels('search')
    openSearch()
  }, [closeAllShellPanels, openSearch, pruneUnmountedPanels, setTabletOverlayOpen])

  const requestBugReport = useCallback(() => {
    overlayCloseReasonRef.current = 'bug'
    setTabletOverlayOpen(false)
    pruneUnmountedPanels()
    if (mountedPanelsRef.current.size > 0) {
      pendingActionRef.current = 'bug'
      closeAllShellPanels()
      return
    }
    closeAllShellPanels()
    setBugReportOpen(true)
  }, [closeAllShellPanels, pruneUnmountedPanels, setBugReportOpen, setTabletOverlayOpen])

  // Focus the search field only after inert is lifted from the background and
  // any settling drawer has closed.
  useEffect(() => {
    if (!pendingSearchFocusRef.current) return
    if (tabletOverlayOpen || openPanels.drawer) return
    pendingSearchFocusRef.current = false
    searchFieldRef.current?.focus()
  }, [searchFocusTick, tabletOverlayOpen, openPanels.drawer])

  // On phone, Escape hides the expanded search field and returns focus to its
  // Search trigger button.
  useEffect(() => {
    if (searchOpen || !restoreSearchTriggerRef.current) return
    restoreSearchTriggerRef.current = false
    if (searchTriggerRef.current?.isConnected) {
      searchTriggerRef.current.focus()
    }
  }, [searchOpen])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        requestSearch()
        return
      }
      if (event.key === 'Escape' && searchOpen) {
        restoreSearchTriggerRef.current = !isMdUp
        setSearchOpen(false)
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isMdUp, searchOpen, requestSearch])

  // ── Bug report ───────────────────────────────────────────────────────────
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey && event.shiftKey && event.key.toUpperCase() === 'B') {
        event.preventDefault()
        requestBugReport()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [requestBugReport])

  // ── Logout ───────────────────────────────────────────────────────────────
  async function handleLogout() {
    broadcastAuthEvent('logout', 'company')
    await signOut({ redirect: false })
    window.location.href = `${basePath}/login?logout=true`
  }

  // ── Logout from every device ─────────────────────────────────────────────
  // The server raises the version of the sessions of this person, so every
  // token of theirs dies at its next refresh; this device then signs out.
  async function handleLogoutAllDevices() {
    try {
      const res = await fetch('/api/auth/logout-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (!res.ok) {
        toast.error(tNav('logoutAllFailed'))
        return
      }
    } catch {
      toast.error(tNav('logoutAllFailed'))
      return
    }
    await handleLogout()
  }

  // ── Sidebar state ────────────────────────────────────────────────────────
  useEffect(() => {
    // Read the saved state after hydration, and never write it on mount.
    try {
      if (window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true') {
        // The browser storage is an external system, so the shell reads it
        // after the mount and applies it once.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSidebarCollapsed(true)
      }
    } catch {
      // A blocked storage keeps the sidebar expanded.
    }
  }, [])

  function setCollapsed(next: boolean) {
    setSidebarCollapsed(next)
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next))
    } catch {
      // A blocked storage only costs the remembered state.
    }
  }

  // The navigation closes on every move: a new path, a new query, a back or
  // a forward step, and a breakpoint crossing. The state follows the
  // location, so React closes the panels in the same render.
  const locationMoved = lastMove.pathname !== pathname || lastMove.search !== search
  const mdMoved = lastMove.isMdUp !== isMdUp
  const tabletMoved = lastMove.isTablet !== isTablet
  if (locationMoved || mdMoved || tabletMoved) {
    setLastMove({ pathname, search, isMdUp, isTablet })
    if (locationMoved || mdMoved) {
      setOpenPanels((prev) => ({
        ...prev,
        drawer: false,
        overflow: false,
        theme: false,
        'topbar-company': false,
      }))
    }
    if (locationMoved || tabletMoved) setTabletOverlayOpen(false)
  }

  // The overlay holds the focus while it is open.
  useEffect(() => {
    if (!tabletOverlayOpen) return
    const node = overlayRef.current
    const first = node?.querySelector<HTMLElement>('a[href], button:not([disabled])')
    first?.focus()

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      overlayCloseReasonRef.current = 'dismiss'
      setTabletOverlayOpen(false)
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [tabletOverlayOpen])

  // Closing the overlay restores focus to its opener only when dismissed
  // directly (Escape, backdrop, toggle, link), not when opening search or a modal.
  useEffect(() => {
    if (tabletOverlayOpen) return
    const opener = overlayOpenerRef.current
    const reason = overlayCloseReasonRef.current
    overlayOpenerRef.current = null
    overlayCloseReasonRef.current = 'dismiss'
    if (reason === 'dismiss' && opener?.isConnected) opener.focus()
  }, [tabletOverlayOpen])

  function handleOverlayKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return
    const node = overlayRef.current
    if (!node) return
    const focusable = Array.from(
      node.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    )
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = document.activeElement
    if (event.shiftKey && active === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  // On a tablet the rail stays: choosing the active module opens its sections.
  function handleModuleSelect(id: string, event?: React.MouseEvent) {
    if (!isTablet) return
    if (id !== currentModule) return
    if (navSections.length === 0) return
    event?.preventDefault()
    if (tabletOverlayOpen) {
      setTabletOverlayOpen(false)
      return
    }
    // The rail entry that opens the overlay takes the focus back on close.
    overlayOpenerRef.current = (event?.currentTarget as HTMLElement | undefined) ?? null
    setTabletOverlayOpen(true)
  }

  function openDrawer() {
    setPanelOpen('overflow', false)
    setPanelOpen('drawer', true)
  }

  const hasSidebar = navSections.length > 0 && !isFocusMode

  // The overlay is a modal, so the background leaves the focus while it is open.
  const backgroundInert = isTablet && tabletOverlayOpen ? true : undefined

  // ── Rail ─────────────────────────────────────────────────────────────────
  const railModules = visibleTabs.map((tab) => ({
    id: tab.key,
    label: tab.label,
    icon: (ICON_MAP[tab.icon] ?? Circle) as LucideIcon,
    href: `${basePath}${tab.href}`,
  }))

  const railFooter = (
    <>
      {isCompanyScope ? (
        <AlertBell
          label={tNav('aiAlerts')}
          variant="shell"
          panelSide="up"
          className="size-[44px] p-0 xl:size-[36px]"
          open={openPanels['rail-alert']}
          onOpenChange={handlePanelOpenChange('rail-alert')}
          onOpenChangeComplete={handlePanelSettled('rail-alert')}
        />
      ) : null}

      <Menu
        open={openPanels.help}
        onOpenChange={handlePanelOpenChange('help')}
        onOpenChangeComplete={handlePanelSettled('help')}
      >
        <MenuTrigger aria-label={tNav('help')} title={`${tNav('help')} · V1`} className={railIconClass}>
          <HelpCircle aria-hidden="true" className="size-[18px]" />
        </MenuTrigger>
        <MenuContent side="end" align="end" sideOffset={8} className="w-[220px]">
          <MenuGroup>
            <MenuGroupLabel className="text-pp-xs font-medium text-pp-fg-muted">
              <span className="block">PosPay System</span>
              {appVersion ? <span className="block">V1</span> : null}
            </MenuGroupLabel>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem className="min-h-[44px]" onSelect={() => requestSearch()}>
            <Keyboard aria-hidden="true" className="size-[14px]" />
            {tNav('search')}
            <MenuShortcut>Ctrl+K</MenuShortcut>
          </MenuItem>
        </MenuContent>
      </Menu>

      <Menu
        open={openPanels.account}
        onOpenChange={handlePanelOpenChange('account')}
        onOpenChangeComplete={handlePanelSettled('account')}
      >
        <MenuTrigger aria-label={tNav('account')} title={userName} className={railIconClass}>
          {session?.user?.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={session.user.avatarUrl} alt="" className="size-[28px] rounded-full object-cover" />
          ) : (
            <span className="flex size-[28px] items-center justify-center rounded-full bg-pp-accent-soft text-pp-xs font-semibold text-pp-accent-soft-fg">
              {userInitials}
            </span>
          )}
        </MenuTrigger>
        <MenuContent side="end" align="end" sideOffset={8} className="w-[260px]">
          <MenuGroup>
            <MenuGroupLabel className="text-pp-sm">
              <span className="block truncate font-medium text-pp-fg">{userName}</span>
              <span className="block truncate text-pp-xs text-pp-fg-muted">
                <bdi dir="ltr">{userEmail}</bdi>
              </span>
              {userRole ? (
                <span className="mt-[4px] inline-block rounded-pp-sm bg-pp-accent-soft px-[8px] py-[2px] text-pp-2xs capitalize text-pp-accent-soft-fg">
                  {roleKey && tRoles.has(roleKey) ? tRoles(roleKey) : userRole}
                </span>
              ) : null}
              <span className="mt-[4px] block truncate text-pp-xs text-pp-fg-muted">{tenantName}</span>
            </MenuGroupLabel>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem className="min-h-[44px]" render={<Link href={`${basePath}/settings`} />}>
            <Settings aria-hidden="true" className="size-[14px]" />
            {tNav('settings')}
          </MenuItem>
          {canSeeActivityLog ? (
          <MenuItem className="min-h-[44px]" render={<Link href={`${basePath}/activity-log`} />}>
            <User aria-hidden="true" className="size-[14px]" />
            {tNav('activityLog')}
          </MenuItem>
          ) : null}
          <MenuSeparator />
          <LanguageMenuGroup />
          <MenuSeparator />
          <MenuItem className="min-h-[44px]" onSelect={() => handleLogoutAllDevices()}>
            <MonitorX aria-hidden="true" className="size-[14px]" />
            {tNav('logoutAllDevices')}
          </MenuItem>
          <MenuItem className="min-h-[44px]" destructive onSelect={() => { void handleLogout() }}>
            <LogOut aria-hidden="true" className="size-[14px]" />
            {tNav('logout')}
          </MenuItem>
        </MenuContent>
      </Menu>
    </>
  )

  // ── Top bar ──────────────────────────────────────────────────────────────
  const companySwitcher = (
    <CompanySwitcher
      currentSlug={companySlug}
      variant="shell"
      className="md:min-h-[44px] xl:min-h-0"
      open={openPanels['topbar-company']}
      onOpenChange={handlePanelOpenChange('topbar-company')}
      onOpenChangeComplete={handlePanelSettled('topbar-company')}
    />
  )

  const startSlot = isFocusMode ? (
    // The register has no rail, so the menu button stays at every width.
    <DrawerTrigger
      aria-label={tNav('openNavigation')}
      title={tNav('openNavigation')}
      className={railIconClass}
      onClick={() => openDrawer()}
    >
      <MenuIcon aria-hidden="true" className="size-[18px]" />
    </DrawerTrigger>
  ) : (
    <>
      <DrawerTrigger
        aria-label={tNav('openNavigation')}
        title={tNav('openNavigation')}
        className={cn(railIconClass, 'md:hidden')}
        onClick={() => openDrawer()}
      >
        <MenuIcon aria-hidden="true" className="size-[18px]" />
      </DrawerTrigger>
      {/* A tablet keeps the company switcher at the inline start of the bar. */}
      {isMdUp && !isXlUp ? companySwitcher : null}
      {hasSidebar ? (
        <>
          <Button
            ref={tabletToggleRef}
            data-variant="ghost"
            aria-label={tNav('toggleNavigation')}
            title={tNav('toggleNavigation')}
            className="hidden size-[44px] md:inline-flex xl:hidden"
            onClick={() => {
              if (tabletOverlayOpen) {
                setTabletOverlayOpen(false)
                return
              }
              // The toggle that opens the overlay takes the focus back on close.
              overlayOpenerRef.current = tabletToggleRef.current
              setTabletOverlayOpen(true)
            }}
          >
            <PanelLeft aria-hidden="true" className="size-[18px] rtl:-scale-x-100" />
          </Button>
          <Button
            data-variant="ghost"
            aria-label={tNav('toggleNavigation')}
            title={tNav('toggleNavigation')}
            className="hidden size-[32px] xl:inline-flex"
            onClick={() => setCollapsed(!sidebarCollapsed)}
          >
            <PanelLeft aria-hidden="true" className="size-[18px] rtl:-scale-x-100" />
          </Button>
        </>
      ) : null}
    </>
  )

  const searchSlot = (
    <div
      className={cn(
        'min-w-0',
        searchOpen
          ? 'absolute inset-x-0 top-full z-30 block border-b border-pp-border bg-pp-surface p-[12px] shadow-pp-md md:static md:w-[280px] md:border-0 md:bg-transparent md:p-0 md:shadow-none xl:w-[320px]'
          : 'hidden md:static md:block md:w-[280px] xl:w-[320px]',
      )}
    >
      <GlobalSearch
        labels={{ search: tNav('search'), clear: tNav('clearSearch') }}
        inputRef={searchFieldRef}
        autoFocus={searchOpen}
        disableShortcut
        variant="shell"
        className="md:min-h-[44px]"
        open={openPanels.search}
        onOpenChange={(open) => setOpenPanels((prev) => (prev.search === open ? prev : { ...prev, search: open }))}
        onPopupOpenChange={handleSearchPopupOpenChange}
        onOpenChangeComplete={handlePanelSettled('search')}
      />
    </div>
  )

  const actionsSlot = (
    <>
      {/* The branch switcher of the reports (station 1.8). The register screen
          keeps the whole width for the till, so it has no switcher. */}
      {!isFocusMode ? <BranchSwitcher /> : null}

      {/* The phone keeps the secondary actions in one overflow menu. */}
      <div className="flex items-center gap-[4px] md:hidden">
        <Button
          ref={searchTriggerRef}
          data-variant="ghost"
          aria-label={tNav('search')}
          title={tNav('search')}
          onClick={() => openSearch()}
          className="relative size-[44px] xl:size-[32px]"
        >
          <Search aria-hidden="true" className="size-[18px]" />
        </Button>

        <Menu
          open={openPanels.overflow}
          onOpenChange={handlePanelOpenChange('overflow')}
          onOpenChangeComplete={handlePanelSettled('overflow')}
        >
          <MenuTrigger aria-label={tNav('moreActions')} title={tNav('moreActions')} className={railIconClass}>
            <MoreVertical aria-hidden="true" className="size-[18px]" />
          </MenuTrigger>
          <MenuContent side="bottom" align="end" sideOffset={8} className="w-[240px]">
            <MenuItem className="min-h-[44px]" onSelect={() => chatStore.toggleWidget()}>
              <MessageCircle aria-hidden="true" className="size-[14px]" />
              {tNav('staffChat')}
              {chatStore.totalUnreadCount > 0 ? (
                <span className="ms-auto rounded-pp-sm bg-pp-danger px-[6px] py-[1px] text-pp-2xs font-semibold text-pp-surface">
                  {chatStore.totalUnreadCount > 9 ? '9+' : chatStore.totalUnreadCount}
                </span>
              ) : null}
            </MenuItem>
            <MenuItem className="min-h-[44px]" onSelect={() => requestBugReport()}>
              <Bug aria-hidden="true" className="size-[14px]" />
              {tNav('reportBug')}
            </MenuItem>
            <MenuSeparator />
            <MenuRadioGroup value={theme} onValueChange={(value) => changeTheme(value as ThemeChoice)}>
              <MenuRadioItem className="min-h-[44px]" value="light">
                <MenuItemIndicator keepMounted>
                  <Check aria-hidden="true" className="size-[14px]" />
                </MenuItemIndicator>
                {tNav('themeLight')}
              </MenuRadioItem>
              <MenuRadioItem className="min-h-[44px]" value="dark">
                <MenuItemIndicator keepMounted>
                  <Check aria-hidden="true" className="size-[14px]" />
                </MenuItemIndicator>
                {tNav('themeDark')}
              </MenuRadioItem>
              <MenuRadioItem className="min-h-[44px]" value="system">
                <MenuItemIndicator keepMounted>
                  <Check aria-hidden="true" className="size-[14px]" />
                </MenuItemIndicator>
                {tNav('themeSystem')}
              </MenuRadioItem>
            </MenuRadioGroup>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel className="flex items-center justify-between gap-[8px] text-pp-xs text-pp-fg-muted">
                <span>{tNav('connection')}</span>
                <ConnectionDot />
              </MenuGroupLabel>
            </MenuGroup>
          </MenuContent>
        </Menu>
      </div>

      {/* A tablet and a desktop show the actions directly. */}
      <div className="hidden items-center gap-[8px] md:flex">
        <ConnectionDot />
        <Button
          data-variant="ghost"
          aria-label={tNav('staffChat')}
          title={tNav('staffChat')}
          onClick={() => chatStore.toggleWidget()}
          className="relative size-[44px] xl:size-[32px]"
        >
          <MessageCircle aria-hidden="true" className="size-[18px]" />
          {chatStore.totalUnreadCount > 0 ? (
            <span className="absolute -top-[2px] -end-[2px] flex size-[16px] items-center justify-center rounded-full bg-pp-danger text-[9px] font-bold text-pp-surface">
              {chatStore.totalUnreadCount > 9 ? '9+' : chatStore.totalUnreadCount}
            </span>
          ) : null}
        </Button>
        <Button
          data-variant="ghost"
          aria-label={tNav('reportBug')}
          title={tNav('reportBugShortcut')}
          onClick={() => requestBugReport()}
          className="size-[44px] xl:size-[32px]"
        >
          <Bug aria-hidden="true" className="size-[18px]" />
        </Button>
        <ThemeToggle
          onThemeChange={handleThemeChange}
          labels={{ toggle: tNav('theme'), light: tNav('themeLight'), dark: tNav('themeDark'), system: tNav('themeSystem') }}
          variant="shell"
          className="size-[44px] p-0 xl:size-[36px]"
          open={openPanels.theme}
          onOpenChange={handlePanelOpenChange('theme')}
          onOpenChangeComplete={handlePanelSettled('theme')}
        />
      </div>
    </>
  )

  // ── Drawer ───────────────────────────────────────────────────────────────
  const drawerContent = (
    <div className="flex h-full flex-col bg-pp-surface">
      <div className="flex items-center gap-[8px] border-b border-pp-border px-[12px] py-[10px]">
        <CompanySwitcher
          currentSlug={companySlug}
          variant="shell"
          className="min-h-[44px]"
          open={openPanels['drawer-company']}
          onOpenChange={handlePanelOpenChange('drawer-company')}
          onOpenChangeComplete={handlePanelSettled('drawer-company')}
        />
        <DrawerClose
          aria-label={tNav('closeNavigation')}
          className="ms-auto flex size-[44px] shrink-0 items-center justify-center rounded-pp-md text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg"
        >
          <X aria-hidden="true" className="size-[18px]" />
        </DrawerClose>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-[8px] py-[8px]">
        <p className="px-[8px] py-[6px] text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
          {tNav('modules')}
        </p>
        <ul className="flex flex-col gap-[2px]">
          {visibleTabs.map((tab) => {
            const Icon = ICON_MAP[tab.icon] ?? Circle
            const active = tab.key === currentModule
            return (
              <li key={tab.key}>
                <Link
                  href={`${basePath}${tab.href}`}
                  onClick={() => setPanelOpen('drawer', false)}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-[44px] items-center gap-[8px] rounded-pp-md px-[8px] text-pp-sm transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)]',
                    active
                      ? 'bg-pp-accent-soft font-semibold text-pp-accent-soft-fg'
                      : 'text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg',
                  )}
                >
                  <Icon aria-hidden="true" className="size-[16px] shrink-0" />
                  <span className="truncate">{tab.label}</span>
                  <LinkPendingIndicator />
                </Link>
              </li>
            )
          })}
        </ul>

        {navSections.length > 0 ? (
          <div className="mt-[12px]">
            <SidebarSections
              sections={navSections}
              isActive={isSidebarHrefActive}
              onLinkClick={() => setPanelOpen('drawer', false)}
            />
          </div>
        ) : null}
      </div>

      <div className="border-t border-pp-border px-[8px] py-[8px]">
        {isCompanyScope ? (
          <>
            <p className="px-[8px] py-[6px] text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
              {tNav('alerts')}
            </p>
            {/* The real bell keeps the count, the list and its actions on a phone. */}
            <div className="flex min-h-[44px] items-center gap-[8px] px-[8px]">
              <AlertBell
                label={tNav('aiAlerts')}
                variant="shell"
                panelSide="up"
                panelClassName="w-[280px]"
                open={openPanels['drawer-alert']}
                onOpenChange={handlePanelOpenChange('drawer-alert')}
                onOpenChangeComplete={handlePanelSettled('drawer-alert')}
              />
              <span className="text-pp-sm text-pp-fg-soft">{tNav('aiAlerts')}</span>
            </div>
          </>
        ) : null}

        <p className="px-[8px] py-[6px] text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
          {tNav('help')}
        </p>
        <div className="px-[8px] pb-[4px] text-pp-xs text-pp-fg-muted">
          <p>PosPay System</p>
          {appVersion ? <p>V1</p> : null}
        </div>
        <button
          type="button"
          onClick={() => requestSearch()}
          className="flex min-h-[44px] w-full items-center gap-[8px] rounded-pp-md px-[8px] text-pp-sm text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 hover:text-pp-fg"
        >
          <Keyboard aria-hidden="true" className="size-[16px] shrink-0" />
          {tNav('search')}
          <span className="ms-auto text-pp-2xs">Ctrl+K</span>
        </button>

        <p className="px-[8px] py-[6px] text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
          {tNav('account')}
        </p>
        <div className="px-[8px] py-[4px]">
          <LanguageSwitch className="w-full" />
        </div>
        <Link
          href={`${basePath}/settings`}
          onClick={() => setPanelOpen('drawer', false)}
          className="flex min-h-[44px] items-center gap-[8px] rounded-pp-md px-[8px] text-pp-sm text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 hover:text-pp-fg"
        >
          <Settings aria-hidden="true" className="size-[16px] shrink-0" />
          {tNav('settings')}
        </Link>
        {canSeeActivityLog ? (
        <Link
          href={`${basePath}/activity-log`}
          onClick={() => setPanelOpen('drawer', false)}
          className="flex min-h-[44px] items-center gap-[8px] rounded-pp-md px-[8px] text-pp-sm text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 hover:text-pp-fg"
        >
          <User aria-hidden="true" className="size-[16px] shrink-0" />
          {tNav('activityLog')}
        </Link>
        ) : null}
        <Button
          type="button"
          pendingAnnouncement=""
          onClick={() => { void handleLogoutAllDevices() }}
          className="flex min-h-[44px] w-full items-center gap-[8px] rounded-pp-md px-[8px] text-pp-sm text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 hover:text-pp-fg"
        >
          <MonitorX aria-hidden="true" className="size-[16px] shrink-0" />
          {tNav('logoutAllDevices')}
        </Button>
        <button
          type="button"
          onClick={() => { void handleLogout() }}
          className="flex min-h-[44px] w-full items-center gap-[8px] rounded-pp-md px-[8px] text-pp-sm text-pp-danger transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-danger-soft"
        >
          <LogOut aria-hidden="true" className="size-[16px] shrink-0" />
          {tNav('logout')}
        </button>
      </div>
    </div>
  )

  const topBar = (
    <TopBar
      breadcrumbs={breadcrumbs}
      breadcrumbLabel={tNav('breadcrumb')}
      searchLabel={tNav('search')}
      start={startSlot}
      beside={isXlUp ? companySwitcher : undefined}
      search={searchSlot}
      actions={actionsSlot}
      className="sticky top-0 z-30"
    />
  )

  const banners = (
    <>
      <SystemAnnouncement />
      <TrialBanner companySlug={companySlug} />
      <StorageBanner companySlug={companySlug} />
    </>
  )

  return (
    <>
      {canRequestServiceAppointmentNavigation(company, resolvedScope, sellingEnabled, hasBookingPermission) && <ServiceAppointmentNavigationEvents />}
      <Drawer
        open={openPanels.drawer}
        onOpenChange={handlePanelOpenChange('drawer')}
        onOpenChangeComplete={handlePanelSettled('drawer')}
        side="start"
      >
        <DrawerBackdrop className="bg-black/40" />
        <DrawerContent className="h-full max-h-none w-[300px] max-w-[85vw] gap-0 border-0 border-e border-pp-border bg-pp-surface p-0">
          <DrawerTitle className="sr-only">{tNav('moduleNavigation')}</DrawerTitle>
          {drawerContent}
        </DrawerContent>

        {isFocusMode ? (
          <div className="flex h-dvh flex-col bg-pp-bg">
            {topBar}
            {banners}
            <div data-content-mode="focus" className="flex min-h-0 flex-1 flex-col">
              {children}
            </div>
          </div>
        ) : (
          <div className="flex min-h-screen bg-pp-bg">
            <div
              className="sticky top-0 z-20 hidden h-dvh shrink-0 md:block"
              inert={backgroundInert}
            >
              <IconRail
                modules={railModules}
                activeId={currentModule ?? ''}
                onSelect={handleModuleSelect}
                logoHref={`${basePath}/dashboard`}
                logoLabel={navLabel('Dashboard')}
                footer={railFooter}
              />
            </div>

            {hasSidebar ? (
              <div className="sticky top-0 z-20 hidden h-dvh shrink-0 xl:block">
                <AppSidebar
                  title={currentModuleLabel}
                  sections={navSections}
                  isActive={isSidebarHrefActive}
                  collapsed={sidebarCollapsed}
                  onCollapsedChange={setCollapsed}
                  collapseLabel={tNav('collapseSidebar')}
                />
              </div>
            ) : null}

            {isTablet && tabletOverlayOpen ? (
              <>
                <div
                  className="fixed inset-y-0 end-0 start-[var(--pp-rail-width)] z-[45] bg-black/50"
                  onClick={() => setTabletOverlayOpen(false)}
                  aria-hidden="true"
                />
                <div
                  ref={overlayRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label={tNav('moduleNavigation')}
                  onKeyDown={handleOverlayKeyDown}
                  className="fixed inset-y-0 start-[var(--pp-rail-width)] z-[46] w-[var(--pp-sidebar-width)] shadow-pp-lg"
                >
                  <AppSidebar
                    title={currentModuleLabel}
                    sections={navSections}
                    isActive={isSidebarHrefActive}
                    collapsed={false}
                    onCollapsedChange={() => setTabletOverlayOpen(false)}
                    collapseLabel={tNav('closeNavigation')}
                    overlay
                    onLinkClick={() => setTabletOverlayOpen(false)}
                  />
                </div>
              </>
            ) : null}

            <div className="flex min-w-0 flex-1 flex-col" inert={backgroundInert}>
              {topBar}
              {banners}
              <main className="flex-1">
                <div className="p-5">{children}</div>
              </main>
            </div>

            {panel ? (
              // One panel: a column on the desktop, an overlay on the tablet and
              // a full-width sheet on the phone.
              <div
                className={cn(
                  'fixed top-0 bottom-0 start-0 end-0 z-[45]',
                  'md:start-auto md:end-0 md:w-[var(--pp-panel-width)]',
                  'xl:sticky xl:inset-auto xl:top-0 xl:bottom-auto xl:z-auto xl:h-dvh xl:w-[var(--pp-panel-width)] xl:shrink-0',
                )}
                inert={backgroundInert}
              >
                {panel}
              </div>
            ) : null}
          </div>
        )}
      </Drawer>

      {/* The modal lives outside the sticky chrome, so it always sits on top. */}
      <BugReportModal isOpen={bugReportOpen} onClose={() => setBugReportOpen(false)} />
    </>
  )
}
