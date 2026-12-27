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
import Link from 'next/link'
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
import { Menu as MenuIcon, PanelLeft, X } from 'lucide-react'
import { AccountTopNav } from '@/components/account/AccountTopNav'
import { AccountUserMenu } from '@/components/account/AccountUserMenu'
import { AccountWalletBalance } from '@/components/account/AccountWalletBalance'
import { MessageDropdown } from '@/components/account/MessageDropdown'
import { NotificationDropdown } from '@/components/account/NotificationDropdown'
import {
  AppSidebar,
  SidebarSections,
  type NavSection,
} from '@/components/pospay/shell/AppSidebar'
import { IconRail, railIconClass } from '@/components/pospay/shell/IconRail'
import { TopBar, type TopBarCrumb } from '@/components/pospay/shell/TopBar'
import { Logo } from '@/components/ui/logo'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { useAccountDesign } from '@/app/account/AccountDesignProvider'
import { useBreakpoint } from '@/hooks/useResponsive'
import {
  ACCOUNT_NAV_GROUPS,
  getAccountNav,
  isAccountHrefActive,
  type AccountNavGroup,
  type AccountNavItem,
} from '@/lib/navigation/account-nav'
import { cn } from '@/lib/utils'
import { LanguageSwitch } from '@/components/i18n/LanguageSwitch'

export interface AccountShellProps {
  children: ReactNode
  /** The platform announcement; it sits inside the shell so the overlay can inert it. */
  announcement?: ReactNode
}

/** The key that remembers the collapsed sidebar on the desktop. */
const SIDEBAR_COLLAPSED_KEY = 'pospay.account.sidebar.collapsed'

/** The breadcrumb of the account area: Account and the screen. */
function accountBreadcrumbs(accountLabel: string, itemLabel?: string): TopBarCrumb[] {
  const crumbs: TopBarCrumb[] = [{ label: accountLabel, href: '/account' }]
  if (itemLabel && itemLabel !== accountLabel) crumbs.push({ label: itemLabel })
  return crumbs
}

export function AccountShell({ children, announcement }: AccountShellProps) {
  const pathname = usePathname()
  const tNav = useTranslations('nav')
  const tAccount = useTranslations('account')
  const { design } = useAccountDesign()
  const isMdUp = useBreakpoint('md', 'up')
  const isXlUp = useBreakpoint('xl', 'up')
  const isTablet = isMdUp && !isXlUp && design !== 'executive'

  // The executive design replaces the desktop sidebar with the horizontal
  // strip of every account page; the phone keeps the drawer.
  const isExecutive = design === 'executive'

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [tabletOverlayOpen, setTabletOverlayOpen] = useState(false)
  /** The location the panels opened at, so a move closes them. */
  const [lastMove, setLastMove] = useState({ pathname, isMdUp, isTablet })

  const tabletToggleRef = useRef<HTMLButtonElement>(null)
  const desktopToggleRef = useRef<HTMLButtonElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  /** The control that opened the overlay, so the focus can go back to it. */
  const overlayOpenerRef = useRef<HTMLElement | null>(null)

  const { group: activeGroup, item: activeItem } = getAccountNav(pathname)

  const groupTitle = (group: AccountNavGroup) =>
    group.id === 'support' ? tAccount('sidebar.supportSection') : tNav('account')
  const itemLabel = (key: AccountNavItem['labelKey']) => tAccount(`sidebar.nav.${key}`)
  const toSection = (group: AccountNavGroup): NavSection => ({
    id: group.id,
    title: groupTitle(group),
    items: group.items.map((item) => ({ href: item.href, icon: item.icon, label: itemLabel(item.labelKey) })),
  })

  /** Every group with its pages, for the phone drawer. */
  const groupSections: NavSection[] = ACCOUNT_NAV_GROUPS.map(toSection)

  /** Only the pages of the active group, for the desktop and tablet sidebar. */
  const activeSections: NavSection[] = [toSection(activeGroup)]

  /** Every page of every group, for the executive top strip. */
  const topNavItems = ACCOUNT_NAV_GROUPS.flatMap((group) =>
    group.items.map((item) => ({ href: item.href, label: itemLabel(item.labelKey), icon: item.icon })),
  )

  const isSidebarHrefActive = useCallback(
    (href: string) => {
      const item = ACCOUNT_NAV_GROUPS.flatMap((group) => group.items).find((candidate) => candidate.href === href)
      return item ? isAccountHrefActive(item, pathname) : false
    },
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
    // Nothing opened the overlay, so there is no focus to return (first render).
    if (!opener) return
    overlayOpenerRef.current = null
    // A hidden opener (the tablet toggle after a resize to xl) cannot take the
    // focus, so the focus goes to the page instead of getting lost.
    if (opener.isConnected && opener.offsetParent !== null) opener.focus()
    else document.getElementById('account-main')?.focus()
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
  const hasSidebar = !isExecutive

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
          ref={desktopToggleRef}
          data-variant="ghost"
          aria-label={tNav('toggleSidebar')}
          title={tNav('toggleSidebar')}
          aria-expanded={!sidebarCollapsed}
          aria-controls="account-sidebar"
          className="hidden size-[44px] xl:inline-flex xl:size-[36px]"
          onClick={() => setCollapsed(!sidebarCollapsed)}
        >
          <PanelLeft aria-hidden="true" className="size-[18px] rtl:-scale-x-100" />
        </Button>
      ) : null}

      {/* The executive shell has no sidebar, so the brand sits in the top bar
          ahead of the breadcrumb, the way the reference lays it out. */}
      {isExecutive ? (
        <>
          <Link
            href="/account"
            aria-label={tNav('account')}
            className="hidden md:inline-flex min-h-[36px] items-center no-underline"
          >
            <Logo variant="full" size={28} />
          </Link>
          <span aria-hidden="true" className="hidden text-pp-border-strong md:inline">/</span>
        </>
      ) : null}
    </>
  )

  const actionsSlot = (
    <>
      <div className="hidden lg:block">
        <AccountWalletBalance />
      </div>
      {/* A phone's top bar has room for the menu, the theme, the alerts and the user menu only: the language and the messages live in the drawer and the support group. */}
      <LanguageSwitch className="hidden shrink-0 sm:inline-flex" />
      <ThemeToggle
        variant="shell"
        labels={{ toggle: tNav('theme'), light: tNav('themeLight'), dark: tNav('themeDark'), system: tNav('themeSystem') }}
        className="size-[44px] p-0 xl:size-[36px]"
      />
      <div className="hidden sm:block">
        <MessageDropdown />
      </div>
      <NotificationDropdown />
      <AccountUserMenu />
    </>
  )

  const topBar = (
    <TopBar
      breadcrumbs={accountBreadcrumbs(tNav('account'), activeItem ? itemLabel(activeItem.labelKey) : undefined)}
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
        <span className="truncate text-pp-md font-semibold text-pp-fg">{tNav('account')}</span>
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
        <AccountWalletBalance onNavigate={() => setDrawerOpen(false)} />
        <div className="px-[8px] pt-[8px]">
          <LanguageSwitch className="w-full" />
        </div>
      </div>
    </div>
  )

  return (
    <Drawer open={drawerOpen} onOpenChange={(open) => setDrawerOpen(open)} side="start">
      <DrawerBackdrop className="bg-[color:var(--pp-overlay)]" />
      <DrawerContent className="account-sidebar-panel h-full max-h-none w-[300px] max-w-[85vw] gap-0 border-0 border-e border-pp-border bg-pp-surface p-0">
        <DrawerTitle className="sr-only">{tNav('account')}</DrawerTitle>
        {drawerContent}
      </DrawerContent>

      {announcement ? <div inert={backgroundInert}>{announcement}</div> : null}
      <div className="flex min-h-dvh bg-pp-bg">
        {!isExecutive ? (
          <div
            className="sticky top-0 z-20 hidden h-dvh shrink-0 md:block"
            inert={backgroundInert}
          >
            <IconRail
              modules={ACCOUNT_NAV_GROUPS.map((group) => ({
                id: group.id,
                label: groupTitle(group),
                icon: group.icon,
                href: group.items[0].href,
              }))}
              activeId={activeGroup.id}
              onSelect={handleRailSelect}
              logoHref="/account"
              logoLabel={tNav('account')}
            />
          </div>
        ) : null}

        {hasSidebar && isXlUp ? (
          <div className="account-sidebar-panel sticky top-0 z-20 hidden h-dvh shrink-0 xl:block" aria-hidden={sidebarCollapsed || undefined}>
            <AppSidebar
              id="account-sidebar"
              title={tNav('account')}
              sections={activeSections}
              isActive={sidebarCollapsed ? () => false : isSidebarHrefActive}
              collapsed={sidebarCollapsed}
              onCollapsedChange={(next) => {
                setCollapsed(next)
                // The collapsed sidebar is inert, so the focus moves to the top bar toggle.
                if (next) desktopToggleRef.current?.focus()
              }}
              collapseLabel={tNav('collapseSidebar')}
            />
          </div>
        ) : null}

        {isTablet && tabletOverlayOpen && hasSidebar ? (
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
              aria-label={tNav('account')}
              onKeyDown={handleOverlayKeyDown}
              className="account-sidebar-panel fixed inset-y-0 start-[var(--pp-rail-width)] z-[46] w-[var(--pp-sidebar-width)] shadow-pp-lg"
            >
              <AppSidebar
                title={tNav('account')}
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
          {isExecutive && isMdUp ? (
            <AccountTopNav label={tNav('account')} items={topNavItems} isActive={isSidebarHrefActive} />
          ) : !isExecutive && (isTablet || (isXlUp && sidebarCollapsed)) ? (
            <nav
              aria-label={groupTitle(activeGroup)}
              className="account-executive-topnav flex items-center gap-1 overflow-x-auto px-5"
            >
              {activeGroup.items.map((item) => {
                const active = isAccountHrefActive(item, pathname)
                const Icon = item.icon
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active && !backgroundInert ? 'page' : undefined}
                    className="account-executive-tab min-h-[44px] no-underline"
                  >
                    <Icon aria-hidden="true" className="size-[15px] shrink-0" />
                    <span>{itemLabel(item.labelKey)}</span>
                  </Link>
                )
              })}
            </nav>
          ) : null}
          <main id="account-main" tabIndex={-1} className="flex-1 outline-none">
            <div className="p-4 sm:p-5 lg:p-6">{children}</div>
          </main>
        </div>
      </div>
    </Drawer>
  )
}
