'use client'

import { useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { toast } from '@ui-sdk/react/toast'
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  Boxes,
  Calculator,
  ClipboardCheck,
  ClipboardList,
  Circle,
  LifeBuoy,
  Monitor,
  Package,
  PanelLeft,
  Receipt,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Users,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Card, CardBody, CardTitle } from '@/components/pospay/Card'
import { PageTabs } from '@/components/pospay/PageTabs'
import { StatCard } from '@/components/pospay/StatCard'
import { AppShell } from '@/components/pospay/shell/AppShell'
import { AppSidebar, type NavSection } from '@/components/pospay/shell/AppSidebar'
import { DetailPanel } from '@/components/pospay/shell/DetailPanel'
import { IconRail } from '@/components/pospay/shell/IconRail'
import { TopBar } from '@/components/pospay/shell/TopBar'
import type { PreviewStrings } from '../strings'
import { InvoiceTable } from './05-data'

type Invoice = PreviewStrings['sample']['invoices'][number]

const NAV_ICONS: Record<string, LucideIcon> = {
  '/dashboard': Circle,
  '/selling': ShoppingCart,
  '/selling/pos': Monitor,
  '/selling/invoices': Receipt,
  '/selling/orders': ClipboardList,
  '/buying': ShoppingBag,
  '/stock': Boxes,
  '/stock/items': Package,
  '/stock/transfers': ArrowLeftRight,
  '/stock/takes': ClipboardCheck,
  '/accounting': Calculator,
  '/hr': Users,
  '/reports': BarChart3,
  '/settings': Settings,
}

const RAIL_ICONS: Record<string, LucideIcon> = {
  selling: ShoppingCart,
  stock: Boxes,
  accounting: Calculator,
  hr: Users,
  reports: BarChart3,
  help: LifeBuoy,
  notifications: Bell,
}

const SIDEBAR_ID = 'design-system-shell-sidebar'

export function ShellSection({ t }: { t: PreviewStrings }) {
  const [collapsed, setCollapsed] = useState(false)
  const [activeModule, setActiveModule] = useState('selling')
  const [activeHref, setActiveHref] = useState('/selling/pos')
  const [panelOpen, setPanelOpen] = useState(true)
  const panelButtonRef = useRef<HTMLButtonElement>(null)
  const [customerIndex, setCustomerIndex] = useState(0)
  const sidebarToggleRef = useRef<HTMLButtonElement>(null)

  const moduleLabel =
    t.sample.railModules.find((module) => module.id === activeModule)?.label ?? t.shell.module
  const customer = t.sample.customers[customerIndex] ?? t.sample.customers[0]

  const sections: NavSection[] = t.sample.sections.map((section) => ({
    id: section.id,
    title: section.title,
    items: section.items.map((item) => ({
      href: item.href,
      label: item.label,
      icon: NAV_ICONS[item.href] ?? Circle,
      count: item.count,
      children: item.children?.map((child) => ({
        href: child.href,
        label: child.label,
        icon: NAV_ICONS[child.href] ?? Circle,
      })),
    })),
  }))

  const tabs = [
    { value: 'overview', label: t.shell.tabOverview, icon: Circle },
    { value: 'invoices', label: t.shell.tabInvoices, icon: Receipt },
    { value: 'stock', label: t.shell.tabStock, icon: Boxes },
    { value: 'customers', label: t.shell.tabCustomers, icon: Users },
  ]

  const panels = {
    overview: (
      <div className="@container flex flex-col gap-[16px]">
        <div className="grid gap-[12px] @[640px]:grid-cols-3">
          <StatCard
            label={t.data.revenue}
            value={t.data.revenueValue}
            delta={{ value: t.data.revenueDelta, direction: 'up' }}
          />
          <StatCard
            label={t.data.invoicesStat}
            value={t.data.invoicesStatValue}
            delta={{ value: t.data.invoicesStatDelta, direction: 'up' }}
          />
          <StatCard
            label={t.data.stockValue}
            value={t.data.stockValueAmount}
            delta={{ value: t.data.stockValueDelta, direction: 'down' }}
          />
        </div>

        <InvoiceTable t={t} invoices={t.sample.invoices.slice(0, 4)} onRowSelect={selectInvoice} />
      </div>
    ),
    invoices: (
      <Card>
        <CardTitle>{t.shell.tabInvoices}</CardTitle>
        <CardBody>{t.shell.tabPanelBody}</CardBody>
      </Card>
    ),
    stock: (
      <Card>
        <CardTitle>{t.shell.tabStock}</CardTitle>
        <CardBody>{t.shell.tabPanelBody}</CardBody>
      </Card>
    ),
    customers: (
      <Card>
        <CardTitle>{t.shell.tabCustomers}</CardTitle>
        <CardBody>{t.shell.tabPanelBody}</CardBody>
      </Card>
    ),
  }

  function selectInvoice(invoice: Invoice) {
    const index = t.sample.customers.findIndex((entry) => entry.name === invoice.customer)
    if (index >= 0) setCustomerIndex(index)
    setPanelOpen(true)
  }

  return (
    <section className="flex flex-col gap-[20px]">
      <h2 className="text-pp-2xl font-semibold text-pp-fg">{t.sections.shell}</h2>
      <p className="text-pp-sm text-pp-fg-muted">{t.shell.frame}</p>

      <div className="overflow-x-auto rounded-pp-xl border border-pp-border bg-pp-bg shadow-pp-md">
        <div className="h-[640px] min-w-[1180px] overflow-hidden">
          <AppShell
            rail={
              <IconRail
                activeId={activeModule}
                onSelect={setActiveModule}
                onUtilitySelect={(id) => {
                  const entry = t.sample.railUtilities.find((utility) => utility.id === id)
                  toast.info(entry?.label ?? id)
                }}
                modules={t.sample.railModules.map((module) => ({
                  id: module.id,
                  label: module.label,
                  icon: RAIL_ICONS[module.id] ?? Circle,
                }))}
                utilities={t.sample.railUtilities.map((entry) => ({
                  id: entry.id,
                  label: entry.label,
                  icon: RAIL_ICONS[entry.id] ?? Circle,
                }))}
                user={t.sample.user}
              />
            }
            sidebar={
              <AppSidebar
                id={SIDEBAR_ID}
                title={moduleLabel}
                sections={sections}
                activeHref={activeHref}
                collapsed={collapsed}
                onCollapsedChange={(next) => {
                  setCollapsed(next)
                  if (next) sidebarToggleRef.current?.focus()
                }}
                newSaleLabel={t.shell.newSale}
                onNewSale={() => setActiveHref('/selling/pos')}
                collapseLabel={t.shell.toggleSidebar}
                onNavigate={setActiveHref}
              />
            }
            topbar={
              <TopBar
                breadcrumbLabel={t.shell.breadcrumbLabel}
                breadcrumbs={[{ label: moduleLabel }, ...t.shell.breadcrumbs.slice(1).map((label) => ({ label }))]}
                searchLabel={t.shell.search}
                searchShortcut={t.shell.searchShortcut}
                actions={
                  <>
                    <Button
                      ref={sidebarToggleRef}
                      data-variant="ghost"
                      aria-label={t.shell.toggleSidebar}
                      aria-controls={SIDEBAR_ID}
                      aria-expanded={!collapsed}
                      onClick={() => setCollapsed((value) => !value)}
                    >
                      <PanelLeft aria-hidden="true" className="size-[16px] rtl:-scale-x-100" />
                    </Button>
                    <Button
                      ref={panelButtonRef}
                      data-variant="ghost"
                      aria-label={t.shell.panelLabel}
                      onClick={() => setPanelOpen(true)}
                    >
                      <Users aria-hidden="true" className="size-[16px]" />
                    </Button>
                    <Button data-variant="primary" data-size="sm" onClick={() => setActiveHref('/selling/pos')}>
                      {t.shell.newSale}
                    </Button>
                  </>
                }
              />
            }
            panel={
              panelOpen ? (
                <DetailPanel
                  title={t.shell.customer}
                  scrollLabel={t.shell.panelScrollLabel}
                  footer={
                    <Button
                      data-variant="ghost"
                      data-size="sm"
                      className="w-full justify-center"
                      onClick={() => {
                        setPanelOpen(false)
                        panelButtonRef.current?.focus()
                      }}
                    >
                      {t.shell.closePanel}
                    </Button>
                  }
                >
                  <div className="flex flex-col gap-[16px]">
                    <div className="flex flex-col gap-[2px]">
                      <p className="text-pp-lg font-semibold text-pp-fg">{customer.name}</p>
                      <p className="text-pp-sm text-pp-fg-muted">{customer.company}</p>
                    </div>
                    <dl className="flex flex-col gap-[8px] text-pp-sm">
                      <div className="flex items-start justify-between gap-[12px]">
                        <dt className="text-pp-fg-muted">{t.shell.email}</dt>
                        <dd className="text-end text-pp-fg"><bdi dir="ltr">{customer.email}</bdi></dd>
                      </div>
                      <div className="flex items-start justify-between gap-[12px]">
                        <dt className="text-pp-fg-muted">{t.shell.phone}</dt>
                        <dd className="text-end text-pp-fg"><bdi dir="ltr">{customer.phone}</bdi></dd>
                      </div>
                      <div className="flex items-start justify-between gap-[12px]">
                        <dt className="text-pp-fg-muted">{t.shell.since}</dt>
                        <dd className="text-end text-pp-fg">{customer.since}</dd>
                      </div>
                      <div className="flex items-start justify-between gap-[12px]">
                        <dt className="text-pp-fg-muted">{t.shell.balance}</dt>
                        <dd className="text-end font-semibold tabular-nums text-pp-fg">
                          {customer.balance}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </DetailPanel>
              ) : null
            }
          >
            <div className="p-[16px]">
              <PageTabs
                ariaLabel={t.shell.tabsLabel}
                defaultValue="overview"
                tabs={tabs}
                panels={panels}
              />
            </div>
          </AppShell>
        </div>
      </div>
    </section>
  )
}
