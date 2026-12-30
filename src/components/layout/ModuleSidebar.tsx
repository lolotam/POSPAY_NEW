'use client'

import { useLayoutEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { canRequestServiceAppointmentNavigation, ServiceAppointmentNavigationEvents, useServiceAppointmentNavigation } from '@/components/appointments/navigation'
import { useAttendanceNavigation } from '@/components/attendance/navigation'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSidebar } from './Sidebar'
import { getModuleFromPathname, getModuleSidebar, isDetailPage } from '@/lib/navigation/module-sidebar'
import { applyCustomerDisplayNavigationGuard } from '@/lib/navigation/customer-display'
import { useModuleAccess } from '@/hooks/useModuleAccess'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { useMyScope } from '@/hooks/useMyScope'
import { ICON_MAP } from '@/components/workspace/icon-map'
import { translateNavLabel } from '@/i18n/nav-label'
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { X } from 'lucide-react'

interface ModuleSidebarProps {
  companySlug: string
}

export function ModuleSidebar({ companySlug }: ModuleSidebarProps) {
  const pathname = usePathname()
  const { data: session } = useSession()
  const company = useCompanyOptional()
  const { mobileOpen, setMobileOpen, registerMobileDrawer } = useSidebar()
  const { isModuleEnabled } = useModuleAccess()
  // The permissions of the company, when they are read: the map of the
  // company decides alone, so a role that the company granted a permission
  // opens its screen, and a role that the company took a permission away from
  // loses it. While the map is not read yet, the defaults of the role decide,
  // exactly as before.
  const { permissions, loading, hasPermission: hasEffectivePermission, stale, failed } = useEffectivePermissions()
  const { scope } = useMyScope({
    userId: session?.user?.id,
    tenantId: session?.user?.tenantId,
    tenantSlug: session?.user?.tenantSlug ?? companySlug,
  })

  const businessType = company?.businessType || session?.user?.businessType
  const userRole = session?.user?.role
  const basePath = `/c/${companySlug}`

  // The sidebar labels are drawn in the language of the user, through the
  // same `nav.labels` keys the phase 2 shell uses.
  const tNav = useTranslations('nav')
  const navLabel = (english: string) => translateNavLabel(tNav, english)

  // Determine which module we're in
  const currentModule = getModuleFromPathname(pathname, businessType)

  const sellingEnabled = isModuleEnabled('selling', userRole)
  const hasBookingPermission = Boolean(permissions && !stale && hasEffectivePermission('manageServiceAppointments'))
  const canOpenServiceAppointments = useServiceAppointmentNavigation(company, scope, sellingEnabled, hasBookingPermission)
  const bookingEvents = canRequestServiceAppointmentNavigation(company, scope, sellingEnabled, hasBookingPermission)
    ? <ServiceAppointmentNavigationEvents /> : null
  const detailPage = isDetailPage(pathname)
  const attendance = useAttendanceNavigation(company, !!scope && currentModule === 'hr' && !detailPage)
  const sidebarModule = currentModule && currentModule !== 'dashboard' && !detailPage ? currentModule : null

  // The customer display guard also removes sections it leaves empty (021 AC-081 / FR-072).
  const sections = sidebarModule ? applyCustomerDisplayNavigationGuard(
    getModuleSidebar(
      sidebarModule,
      businessType,
      userRole,
      isModuleEnabled,
      scope && { ...scope, attendance: attendance ?? undefined, canOpenServiceAppointments },
      permissions ? (permission) => hasEffectivePermission(permission) : undefined,
    ),
    permissions,
    loading,
    stale,
    failed,
  ) : []

  const hasSections = sections.length > 0
  useLayoutEffect(() => {
    return hasSections ? registerMobileDrawer?.(pathname) : undefined
  }, [hasSections, pathname, registerMobileDrawer])

  if (!sidebarModule) return bookingEvents
  if (!hasSections) return null

  const sidebarContent = (
    <nav className="sidebar-nav flex-1 overflow-y-auto py-3 px-3">
      {sections.map((section, sectionIdx) => (
        <div key={section.title} style={{ marginTop: sectionIdx > 0 ? '20px' : 0 }}>
          {/* Section header */}
          <div
            className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--sidebar-section-text)' }}
          >
            {navLabel(section.title)}
          </div>

          {/* Section items */}
          <ul>
            {section.items.map((item) => {
              const fullHref = `${basePath}${item.href}`
              const isActive = pathname === fullHref || (!item.attendance && pathname.startsWith(fullHref + '/'))
              // Handle query string matching (e.g., /items?filter=low-stock)
              const [itemPath, itemQuery] = item.href.split('?')
              const isActiveWithQuery = itemQuery
                ? pathname === `${basePath}${itemPath}` || pathname.startsWith(`${basePath}${itemPath}/`)
                : isActive

              const Icon = ICON_MAP[item.icon]

              return (
                <li key={item.href} className="mb-0.5">
                  <Link
                    href={fullHref}
                    aria-current={item.attendance && isActive ? 'page' : undefined}
                    className={`flex items-center gap-2.5 rounded transition-colors duration-100 max-lg:min-h-[44px] max-lg:min-w-[44px]${item.attendance ? ' max-xl:min-h-[44px] max-xl:min-w-[44px]' : ''}${item.href === '/service-appointments' ? ' min-h-[44px] min-w-[44px]' : ''}`}
                    style={{
                      padding: '8px 12px',
                      fontSize: '14px',
                      fontWeight: isActiveWithQuery ? 500 : 400,
                      borderRadius: '4px',
                      backgroundColor: isActiveWithQuery ? 'var(--sidebar-active-bg)' : 'transparent',
                      color: isActiveWithQuery ? 'var(--sidebar-text-active)' : 'var(--sidebar-text)',
                    }}
                    onMouseEnter={(e) => {
                      if (!isActiveWithQuery) {
                        e.currentTarget.style.backgroundColor = 'var(--sidebar-hover-bg)'
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!isActiveWithQuery) {
                        e.currentTarget.style.backgroundColor = 'transparent'
                      }
                    }}
                    onClick={() => setMobileOpen(false)}
                  >
                    {Icon && (
                      <Icon
                        size={16}
                        style={{
                          color: isActiveWithQuery ? 'var(--sidebar-text-active)' : 'var(--sidebar-text-muted)',
                        }}
                      />
                    )}
                    <span>{navLabel(item.label)}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </nav>
  )

  return (
    <>
      {bookingEvents}
      {/* Mobile sidebar (SDK drawer bound to the shared sidebar state) */}
      <Drawer
        open={mobileOpen}
        onOpenChange={(open) => setMobileOpen(open)}
        side="start"
      >
        <DrawerBackdrop className="bg-black/50 lg:hidden" />
        <DrawerContent
          id="mobile-module-sidebar"
          finalFocus={() => document.getElementById('mobile-sidebar-toggle')}
          className="flex h-dvh max-h-none w-[220px] max-w-[85vw] flex-col gap-0 border-0 p-0 text-sm lg:hidden"
          style={{
            backgroundColor: 'var(--sidebar-bg)',
            borderInlineEnd: '1px solid var(--sidebar-border)',
          }}
        >
          <div className="flex min-h-[56px] shrink-0 items-center justify-end px-2">
            <DrawerTitle className="sr-only">{tNav('moduleNavigation')}</DrawerTitle>
            {/* Mobile close button */}
            <DrawerClose
              type="button"
              className="inline-flex min-h-[44px] min-w-[44px] h-auto w-auto items-center justify-center gap-0 rounded-md border-0 bg-transparent p-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring"
              style={{ color: 'var(--sidebar-text-muted)' }}
              aria-label={tNav('moduleSidebar.close')}
            >
              <X size={18} aria-hidden="true" />
            </DrawerClose>
          </div>
          {sidebarContent}
        </DrawerContent>
      </Drawer>

      {/* Desktop sidebar (below navbar, sticky) */}
      <aside
        className="hidden lg:flex flex-col text-sm shrink-0 w-[220px]"
        style={{
          position: 'sticky',
          top: '48px',
          height: 'calc(100vh - 48px)',
          backgroundColor: 'var(--sidebar-bg)',
          borderRight: '1px solid var(--sidebar-border)',
        }}
      >
        {sidebarContent}
      </aside>
    </>
  )
}
