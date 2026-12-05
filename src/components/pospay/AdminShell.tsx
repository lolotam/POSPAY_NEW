'use client'

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from '@ui-sdk/react/drawer'
import { LogOut, Menu as MenuIcon, PanelLeft, X } from 'lucide-react'
import { AdminSessionTimer } from '@/components/admin/AdminSessionTimer'
import {
  AppSidebar,
  SidebarSections,
  type NavSection,
} from '@/components/pospay/shell/AppSidebar'
import { IconRail, railIconClass } from '@/components/pospay/shell/IconRail'
import { TopBar, type TopBarCrumb } from '@/components/pospay/shell/TopBar'
import { useBreakpoint } from '@/hooks/useResponsive'
import {
  ADMIN_NAV_GROUPS,
  getAdminNavGroup,
  getAdminNavItem,
  isAdminHrefActive,
} from '@/lib/navigation/admin-sidebar'
import { cn } from '@/lib/utils'
import { translateNavLabel } from '@/i18n/nav-label'
import { LanguageSwitch } from '@/components/i18n/LanguageSwitch'

export interface AdminShellProps {
  adminEmail: string
  children: ReactNode
}

/** The key that remembers the collapsed sidebar on the desktop. */
const SIDEBAR_COLLAPSED_KEY = 'pospay.admin.sidebar.collapsed'

/**
 * The breadcrumb of the admin area: Admin, the group and the screen.
 *
 * A group whose only screen carries the same name would repeat itself, so
 * the second copy is dropped.
 */
function adminBreadcrumbs(adminLabel: string, groupLabel?: string, itemLabel?: string): TopBarCrumb[] {
  const crumbs: TopBarCrumb[] = [{ label: adminLabel, href: '/sys-control' }]
  if (groupLabel) crumbs.push({ label: groupLabel })
  if (itemLabel) crumbs.push({ label: itemLabel })
  return crumbs.filter(
    (crumb, index) => index === 0 || crumb.label !== crumbs[index - 1].label,
  )
}

/** The logout action of the admin area. It is a real form, so it posts. */
function AdminLogoutForm({ buttonClassName }: { buttonClassName?: string }) {
  const tNav = useTranslations('nav')
  return (
    <form action="/api/sys-control/auth/logout" method="POST">
      <Button
        type="submit"
        data-variant="ghost"
        data-size="sm"
        className={cn('min-h-[44px] xl:min-h-0', buttonClassName)}
      >
        <LogOut aria-hidden="true" className="size-[14px]" />
        {tNav('logout')}
      </Button>
    </form>
  )
}

export function AdminShell({ adminEmail, children }: AdminShellProps) {
  const pathname = usePathname()
  const tNav = useTranslations('nav')
  const navLabel = (english: string) => translateNavLabel(tNav, english)
  const isMdUp = useBreakpoint('md', 'up')
  const isXlUp = useBreakpoint('xl', 'up')
  const isTablet = isMdUp && !isXlUp

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [tabletOverlayOpen, setTabletOverlayOpen] = useState(false)
  /** The location the panels opened at, so a move closes them. */
  const [lastMove, setLastMove] = useState({ pathname, isMdUp, isTablet })

  const tabletToggleRef = useRef<HTMLButtonElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  /** The control that opened the overlay, so the focus can go back to it. */
  const overlayOpenerRef = useRef<HTMLElement | null>(null)

  const activeGroup = getAdminNavGroup(pathname)
  const activeItem = getAdminNavItem(pathname)

  /** Every group with its pages, for the phone drawer. */
  const translateItems = (items: (typeof ADMIN_NAV_GROUPS)[number]['items']) =>
    items.map((item) => ({ ...item, label: navLabel(item.label) }))
  const groupSections: NavSection[] = ADMIN_NAV_GROUPS.map((group) => ({
    id: group.id,
    title: navLabel(group.label),
    items: translateItems(group.items),
  }))

  /** Only the pages of the active group, for the desktop and tablet sidebar. */
  const activeSections: NavSection[] = activeGroup
    ? [{ id: activeGroup.id, title: navLabel(activeGroup.label), items: translateItems(activeGroup.items) }]
    : []

  const isSidebarHrefActive = useCallback(
    (href: string) => isAdminHrefActive(href, pathname),
    [pathname],
  )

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

  // The navigation closes on every move: a new path and a breakpoint crossing.
  // The state follows the location, so React closes the panels in the same
  // render.
  const locationMoved = lastMove.pathname !== pathname
  const mdMoved = lastMove.isMdUp !== isMdUp
  const tabletMoved = lastMove.isTablet !== isTablet
  if (locationMoved || mdMoved || tabletMoved) {
    setLastMove({ pathname, isMdUp, isTablet })
    if (locationMoved || mdMoved) setDrawerOpen(false)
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
      setTabletOverlayOpen(false)
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [tabletOverlayOpen])

  // Closing the overlay returns the focus to its opener.
  useEffect(() => {
    if (tabletOverlayOpen) return
    const opener = overlayOpenerRef.current
    overlayOpenerRef.current = null
    if (opener?.isConnected) opener.focus()
  }, [tabletOverlayOpen])

  function handleOverlayKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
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

  // On a tablet the rail stays: choosing the active group opens its pages
  // over the content, and choosing another group follows its link.
  function handleRailSelect(id: string, event?: MouseEvent) {
    if (!isTablet) return
    if (id !== activeGroup?.id) return
    event?.preventDefault()
    if (tabletOverlayOpen) {
      setTabletOverlayOpen(false)
      return
    }
    // The rail entry that opens the overlay takes the focus back on close.
    overlayOpenerRef.current = (event?.currentTarget as HTMLElement | undefined) ?? null
    setTabletOverlayOpen(true)
  }

  // The overlay is a modal, so the background leaves the focus while it is open.
  const backgroundInert = isTablet && tabletOverlayOpen ? true : undefined
  const hasSidebar = activeSections.length > 0

  // ── Top bar ──────────────────────────────────────────────────────────────
  const startSlot = (
    <>
      <DrawerTrigger
        aria-label={tNav('openNavigation')}
        title={tNav('openNavigation')}
        className={cn(railIconClass, 'md:hidden')}
        onClick={() => setDrawerOpen(true)}
      >
        <MenuIcon aria-hidden="true" className="size-[18px]" />
      </DrawerTrigger>

      {hasSidebar ? (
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
      ) : null}

      {hasSidebar ? (
        <Button
          data-variant="ghost"
          aria-label={tNav('toggleSidebar')}
          title={tNav('toggleSidebar')}
          className="hidden size-[44px] xl:inline-flex xl:size-[36px]"
          onClick={() => setCollapsed(!sidebarCollapsed)}
        >
          <PanelLeft aria-hidden="true" className="size-[18px] rtl:-scale-x-100" />
        </Button>
      ) : null}
    </>
  )

  const actionsSlot = (
    <>
      <LanguageSwitch className="hidden md:inline-flex" />
      <AdminSessionTimer />
      {/* The email is a hint here; the phone drawer always shows it. */}
      <span className="hidden max-w-[200px] truncate text-pp-sm text-pp-fg-muted xl:inline">
        <bdi dir="ltr">{adminEmail}</bdi>
      </span>
      <div className="hidden md:block" title={adminEmail}>
        <AdminLogoutForm />
      </div>
    </>
  )

  const topBar = (
    <TopBar
      breadcrumbs={adminBreadcrumbs(
        tNav('admin'),
        activeGroup ? navLabel(activeGroup.label) : undefined,
        activeItem ? navLabel(activeItem.label) : undefined,
      )}
      breadcrumbLabel={tNav('breadcrumb')}
      searchLabel={tNav('search')}
      start={startSlot}
      search={<></>}
      actions={actionsSlot}
      className="sticky top-0 z-30"
    />
  )

  // ── Phone drawer ─────────────────────────────────────────────────────────
  const drawerContent = (
    <div className="flex h-full flex-col bg-pp-surface">
      <div className="flex items-center gap-[8px] border-b border-pp-border px-[12px] py-[10px]">
        <span className="truncate text-pp-md font-semibold text-pp-fg">{tNav('admin')}</span>
        <DrawerClose
          aria-label={tNav('closeNavigation')}
          className="ms-auto flex size-[44px] shrink-0 items-center justify-center rounded-pp-md text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg"
        >
          <X aria-hidden="true" className="size-[18px]" />
        </DrawerClose>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-[8px] py-[8px]">
        <SidebarSections
          sections={groupSections}
          isActive={isSidebarHrefActive}
          onLinkClick={() => setDrawerOpen(false)}
        />
      </div>

      <div className="border-t border-pp-border px-[8px] py-[8px]">
        <p className="px-[8px] py-[6px] text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
          {tNav('account')}
        </p>
        <div className="px-[8px] pb-[8px]">
          <LanguageSwitch className="w-full" />
        </div>
        <p className="truncate px-[8px] pb-[8px] text-pp-sm text-pp-fg-soft">
          <bdi dir="ltr">{adminEmail}</bdi>
        </p>
        <div className="px-[8px]">
          <AdminLogoutForm buttonClassName="w-full justify-start" />
        </div>
      </div>
    </div>
  )

  return (
    <Drawer open={drawerOpen} onOpenChange={(open) => setDrawerOpen(open)} side="start">
      <DrawerBackdrop className="bg-[color:var(--pp-overlay)]" />
      <DrawerContent className="h-full max-h-none w-[300px] max-w-[85vw] gap-0 border-0 border-e border-pp-border bg-pp-surface p-0">
        <DrawerTitle className="sr-only">{tNav('adminNavigation')}</DrawerTitle>
        {drawerContent}
      </DrawerContent>

      <div className="flex min-h-dvh bg-pp-bg">
        <div
          className="sticky top-0 z-20 hidden h-dvh shrink-0 md:block"
          inert={backgroundInert}
        >
          <IconRail
            modules={ADMIN_NAV_GROUPS.map((group) => ({
              id: group.id,
              label: navLabel(group.label),
              icon: group.icon,
              href: group.items[0].href,
            }))}
            activeId={activeGroup?.id ?? ''}
            onSelect={handleRailSelect}
            logoHref="/sys-control"
            logoLabel={navLabel('Dashboard')}
          />
        </div>

        {hasSidebar ? (
          <div className="sticky top-0 z-20 hidden h-dvh shrink-0 xl:block">
            <AppSidebar
              title={tNav('admin')}
              sections={activeSections}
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
              className="fixed inset-y-0 end-0 start-[var(--pp-rail-width)] z-[45] bg-[color:var(--pp-overlay)]"
              onClick={() => setTabletOverlayOpen(false)}
              aria-hidden="true"
            />
            <div
              ref={overlayRef}
              role="dialog"
              aria-modal="true"
              aria-label={tNav('adminNavigation')}
              onKeyDown={handleOverlayKeyDown}
              className="fixed inset-y-0 start-[var(--pp-rail-width)] z-[46] w-[var(--pp-sidebar-width)] shadow-pp-lg"
            >
              <AppSidebar
                title={tNav('admin')}
                sections={activeSections}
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
          <main className="flex-1">
            <div className="p-5">{children}</div>
          </main>
        </div>
      </div>
    </Drawer>
  )
}
