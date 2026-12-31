/** @jest-environment node */

/**
 * Station 1.9c, part C (R-C3, section 4.5): the navigation of a person who is
 * not known to be at company level.
 *
 * A sidebar item, a shortcut or a module tab whose screen is company-only is
 * offered only to a person known to be at company level: a branch-limited
 * person, a person whose scope is still being read and a person whose scope
 * could not be read get none of them. A module tab whose landing screen is
 * company-only leads to its first allowed item, or goes when it has none. A
 * company person keeps the navigation of the pinned baseline below, so losing
 * a link on both sides of a comparison can never pass.
 */

import {
  MODULE_TABS,
  getModuleFromPathname,
  getModuleSidebar,
  getModuleTabHref,
  isDetailPage,
  isModuleTabVisible,
  type EffectivePermissionResolver,
  type ModuleTab,
  type NavScope,
} from '@/lib/navigation/module-sidebar'
import { hasPermission } from '@/lib/auth/roles'
import { COMPANY_ONLY_SCREENS } from '@/lib/navigation/company-only'
import { buildShortcutCatalog } from '@/lib/workspace/shortcut-catalog'

const COMPANY: NavScope = { mode: 'company' }
const SCOPED: NavScope = { mode: 'scoped' }
/** The scope is still being read. */
const LOADING: NavScope = null
/** The scope could not be read. */
const FAILED: NavScope = undefined

const MODULE_KEYS = [...new Set(MODULE_TABS.map((tab) => tab.key))]

test('attendance keeps company HR landing and unrelated payroll permissions intact', () => {
  const scope = { mode: 'company' as const, attendance: { personal: true, display: true, correction: true } }
  expect(getModuleTabHref(tab('hr'), 'retail', 'owner', undefined, scope)).toBe('/hr')
  const noBranches = { ...scope, attendance: { personal: true, display: false, correction: false } }
  const links = hrefsOf(getModuleSidebar('hr', 'retail', 'owner', undefined, noBranches))
  expect(links).toContain('/hr/employees')
  expect(links).toContain('/hr/salary-slips')
  expect(links).not.toContain('/attendance/display')
  expect(links).not.toContain('/attendance/manager-correction')
})

test.each(['salon', 'restaurant', 'retail', 'auto_service', 'supermarket', 'dealership'])(
  'independent HR attendance entries in %s', type => {
    const hr = tab('hr')
    for (const entry of ['personal', 'display', 'correction'] as const) {
      const scope = { mode: 'scoped' as const, attendance: { personal: entry === 'personal', display: entry === 'display', correction: entry === 'correction' } }
      const expected = { personal: '/attendance', display: '/attendance/display', correction: '/attendance/manager-correction' }[entry]
      const effective = (permission: string) => entry === 'display' ? permission === 'displayAttendanceQr'
        : entry === 'correction' && permission === 'manageEmployees'
      expect(hrefsOf(getModuleSidebar('hr', type, 'cashier', undefined, scope, effective))).toEqual([expected])
      expect(isModuleTabVisible(hr, type, 'cashier', undefined, scope, effective)).toBe(true)
      expect(getModuleTabHref(hr, type, 'cashier', undefined, scope, effective)).toBe(expected)
    }
    expect(getModuleSidebar('hr', type, 'cashier', undefined, SCOPED, () => false)).toEqual([])
  })

test.each(['salon', 'restaurant', 'retail', 'auto_service', 'supermarket', 'dealership'])(
  'HR shares roster and results destinations without implying other capabilities in %s', type => {
    const views = ['/attendance/roster', '/attendance/results']
    const flags = { personal: false, display: false, correction: false }
    for (const [granted, expected] of [
      [{ personalRoster: true }, views],
      [{ management: true }, views],
      [{ personalRoster: true, management: true }, views],
      [{ past: true }, ['/attendance/past-corrections']],
      [{ settings: true }, ['/attendance/settings']],
    ] as const) {
      const scope = { mode: 'scoped' as const, attendance: { ...flags, ...granted } }
      const denyOtherPermissions = () => false
      expect(hrefsOf(getModuleSidebar('hr', type, 'cashier', undefined, scope, denyOtherPermissions)))
        .toEqual(expected)
      expect(getModuleTabHref(tab('hr'), type, 'cashier', undefined, scope, denyOtherPermissions))
        .toBe(expected[0])
    }
  })

/**
 * The sidebar of a company person (retail, owner, every module enabled):
 * the href of every item, section by section.
 */
const COMPANY_SECTIONS: Record<string, Record<string, string[]>> = {
  dashboard: {},
  stock: {
    Masters: ['/items', '/categories', '/settings/warehouses'],
    Transactions: ['/stock-transfers', '/stock-takes', '/serial-numbers'],
    Reports: ['/stock-movements', '/items?filter=low-stock', '/stock/reorder-dashboard'],
    'Bulk Operations': ['/items/bulk-price-update', '/stock/bulk-adjustment'],
  },
  selling: {
    Masters: ['/customers', '/settings/pos-profiles', '/settings/loyalty'],
    Transactions: ['/pos', '/pos/daily-summary', '/sales-orders', '/sales', '/layaways'],
  },
  barcode: {
    Print: ['/barcode/print'],
    Setup: ['/barcode/label-templates', '/barcode/settings'],
  },
  buying: {
    Masters: ['/suppliers'],
    Transactions: ['/purchase-requisitions', '/supplier-quotations', '/purchase-orders', '/purchases'],
    Reports: ['/reports/aged-payables', '/reports/supplier-performance'],
  },
  'auto-service': {
    Masters: ['/vehicles', '/service-types', '/settings/labor-guides', '/insurance-companies'],
    // The appointments belong to the module of the service center: the auto
    // service and the dealership own it, a retail company does not, so the
    // entry is not offered to it (QA-021).
    Transactions: ['/work-orders', '/insurance-estimates'],
  },
  dealership: {
    'Vehicle Inventory': ['/dealership/inventory', '/dealership/imports'],
    Sales: ['/dealership/sales'],
    'Dealer Network': ['/dealership/dealers', '/dealership/allocations', '/dealership/payments'],
    'Leads & Test Drives': ['/dealership/test-drives'],
    'Financing & Trade-Ins': ['/dealership/financing', '/dealership/trade-ins'],
    'After-Sale': ['/dealership/warranties'],
    // The appointments belong to the module of the service center: a retail
    // company does not own it, so the entry is not offered to it (QA-021).
    'Service Center': ['/work-orders', '/service-types', '/vehicles', '/insurance-estimates'],
    'Parts & Accessories': ['/pos', '/sales'],
    Reports: ['/dealership/reports'],
  },
  restaurant: {
    Operations: [
      '/restaurant/orders',
      '/restaurant/kitchen',
      '/restaurant/kitchen-stations',
      '/restaurant/customer-display',
      '/restaurant/deliveries',
      '/restaurant/delivery-settings',
      '/restaurant/reservations',
      '/restaurant/waitstaff',
    ],
    'Menu Management': ['/restaurant/recipes', '/restaurant/modifiers', '/restaurant/waste-log'],
    Masters: ['/restaurant/tables', '/restaurant/floor-plan'],
  },
  hr: {
    Masters: ['/hr/employees', '/hr/salary-components', '/hr/salary-structures'],
    Payroll: ['/hr/salary-slips', '/hr/payroll-runs'],
    Advances: ['/hr/employee-advances'],
  },
  accounting: {
    Masters: ['/accounting/chart-of-accounts', '/accounting/fiscal-years', '/accounting/cost-centers', '/accounting/tax-templates'],
    // The settlement queue of the salon commission statements belongs to a
    // salon company only (station 4.6): a retail company does not own it, so
    // the entry is not offered to it.
    Payments: ['/accounting/payment-entries', '/accounting/payment-reconciliation', '/accounting/payment-requests', '/accounting/dunning'],
    Transactions: ['/accounting/journal-entries', '/accounting/recurring-entries', '/accounting/general-ledger'],
    Banking: ['/accounting/bank-accounts'],
    Budgets: ['/accounting/budgets'],
    'Financial Reports': ['/accounting/reports/trial-balance', '/accounting/reports/profit-and-loss', '/accounting/reports/balance-sheet', '/accounting/reports/accounts-receivable', '/accounting/reports/accounts-payable', '/accounting/reports/cash-flow', '/accounting/reports/general-ledger', '/accounting/reports/day-book', '/accounting/reports/expense-report'],
    'Sales Reports': ['/accounting/reports/sales-summary', '/accounting/reports/sales-by-item', '/accounting/reports/sales-by-customer', '/accounting/reports/sales-by-staff', '/accounting/reports/daily-sales', '/accounting/reports/payment-collection', '/accounting/reports/tax-report'],
    'Inventory Reports': ['/accounting/reports/stock-balance', '/accounting/reports/stock-movement', '/accounting/reports/purchase-summary', '/accounting/reports/purchase-by-supplier', '/accounting/reports/item-profitability', '/accounting/reports/shrinkage-report', '/accounting/reports/margin-analysis'],
    Saved: ['/accounting/reports/saved'],
    'Period Closing': ['/accounting/period-closing', '/accounting/opening-balances'],
    Settings: ['/accounting/modes-of-payment', '/accounting/payment-terms', '/accounting/dunning-types', '/accounting/settings'],
  },
  reports: {
    'Financial Reports': ['/accounting/reports/trial-balance', '/accounting/reports/profit-and-loss', '/accounting/reports/balance-sheet', '/accounting/reports/cash-flow', '/accounting/reports/general-ledger', '/accounting/reports/day-book', '/accounting/reports/expense-report', '/accounting/reports/accounts-receivable', '/accounting/reports/accounts-payable'],
    'Sales Reports': ['/accounting/reports/sales-summary', '/accounting/reports/sales-by-item', '/accounting/reports/sales-by-customer', '/accounting/reports/sales-by-staff', '/accounting/reports/daily-sales', '/accounting/reports/payment-collection', '/accounting/reports/tax-report'],
    'Inventory Reports': ['/accounting/reports/stock-balance', '/accounting/reports/stock-movement', '/accounting/reports/purchase-summary', '/accounting/reports/purchase-by-supplier', '/accounting/reports/item-profitability', '/accounting/reports/shrinkage-report', '/accounting/reports/margin-analysis'],
    Other: ['/activity-log', '/accounting/reports/saved', '/reports/aged-payables', '/reports/supplier-performance'],
  },
  my: {
    'Self Service': ['/my', '/my/salary-slips', '/my/commissions', '/my/advances'],
  },
  settings: {
    General: [
      '/settings/staff',
      '/settings/commissions',
      // The entries of a salon are not offered to this company: it is a
      // retail company (QA-020). The plans are the engine of the salon, so
      // the retail company does not see them either.
      '/settings/notifications',
      '/files',
      '/settings/ai-logs',
    ],
    Configuration: ['/settings/activities', '/settings/branches', '/settings/warehouses', '/settings/pos-profiles', '/settings/loyalty', '/settings/gift-cards'],
    'Print & Branding': ['/settings/letter-heads', '/settings/print-templates', '/settings/label-templates'],
    System: ['/settings/module-access', '/settings/system-audit'],
  },
}

/** The module tabs of the same company person, in order. */
const COMPANY_TABS: readonly string[] = [
  'dashboard',
  'stock',
  'selling',
  'barcode',
  'buying',
  'hr',
  'accounting',
  'reports',
  'my',
  'settings',
]

type Sections = ReturnType<typeof getModuleSidebar>

function sectionsOf(sections: Sections): Record<string, string[]> {
  return Object.fromEntries(
    sections.map((section) => [section.title, section.items.map((item) => item.href)]),
  )
}

function hrefsOf(sections: Sections): string[] {
  return sections.flatMap((section) => section.items.map((item) => item.href.split('?')[0]))
}

function tab(key: string): ModuleTab {
  const found = MODULE_TABS.find((candidate) => candidate.key === key)
  if (!found) throw new Error(`no module tab ${key}`)
  return found
}

function isCompanyOnly(href: string): boolean {
  return COMPANY_ONLY_SCREENS.includes(href.split('?')[0])
}

function visibleTabs(scope: NavScope): ModuleTab[] {
  return MODULE_TABS.filter((candidate) =>
    isModuleTabVisible(candidate, 'retail', 'owner', undefined, scope),
  )
}

describe.each([
  {
    id: 'S111', moduleKey: 'settings', href: '/settings/module-access',
    permission: 'manageModuleAccess', deniedRole: 'system_manager', allowedRole: 'owner',
    siblingHref: '/settings/system-audit',
  },
  {
    id: 'S094', moduleKey: 'reports', href: '/activity-log',
    permission: 'viewActivityLogs', deniedRole: 'report_user', allowedRole: 'manager',
    siblingHref: '/accounting/reports/saved',
  },
] as const)('$id: salon navigation to $href', ({ moduleKey, href, permission, deniedRole, allowedRole, siblingHref }) => {
  const links = (role: string, scope: NavScope, effective?: EffectivePermissionResolver) =>
    hrefsOf(getModuleSidebar(moduleKey, 'salon', role, undefined, scope, effective))

  it('hides the destination for a role without the required permission and after effective revocation', () => {
    expect(hasPermission(deniedRole, permission)).toBe(false)
    const deniedLinks = links(deniedRole, COMPANY)
    expect(deniedLinks).toContain(siblingHref)

    let granted = true
    const effective: EffectivePermissionResolver = (key) =>
      key === permission ? granted : hasPermission(allowedRole, key)

    const before = links(allowedRole, COMPANY, effective)
    granted = false
    const afterRevocation = links(allowedRole, COMPANY, effective)
    granted = true
    const afterRestoration = links(allowedRole, COMPANY, effective)
    expect(afterRevocation).toContain(siblingHref)

    expect({
      deniedRole: deniedLinks.includes(href),
      before: before.includes(href),
      afterRevocation: afterRevocation.includes(href),
      afterRestoration: afterRestoration.includes(href),
    }).toEqual({ deniedRole: false, before: true, afterRevocation: false, afterRestoration: true })
  })

  it('keeps the link for the authorized company role but not for its scoped assignment', () => {
    expect(hasPermission(allowedRole, permission)).toBe(true)
    expect(links(allowedRole, COMPANY)).toContain(href)
    expect(links(allowedRole, SCOPED)).not.toContain(href)
  })
})

describe('Station 1.9c part C: a company person keeps the navigation of today', () => {
  it('gets the pinned sections, item for item', () => {
    expect(Object.keys(COMPANY_SECTIONS).sort()).toEqual([...MODULE_KEYS].sort())

    for (const key of MODULE_KEYS) {
      expect(sectionsOf(getModuleSidebar(key, 'retail', 'owner', undefined, COMPANY))).toEqual(
        COMPANY_SECTIONS[key],
      )
    }
  })

  it('keeps every module tab, each leading to its own landing screen', () => {
    expect(visibleTabs(COMPANY).map((candidate) => candidate.key)).toEqual(COMPANY_TABS)
    expect(
      MODULE_TABS.map((candidate) =>
        getModuleTabHref(candidate, 'retail', 'owner', undefined, COMPANY),
      ),
    ).toEqual(MODULE_TABS.map((candidate) => candidate.href))
  })
})

describe('the entries that belong to a business type', () => {
  it('offers the appointments to the companies that own the module of the service center', () => {
    // The auto service owns the module, and the dealership owns it as well, so
    // both of them see the entry of the module of the auto service.
    for (const businessType of ['auto_service', 'dealership']) {
      expect(
        hrefsOf(getModuleSidebar('auto-service', businessType, 'owner', undefined, COMPANY)),
      ).toContain('/appointments')
    }

    // The module of the dealership carries the entry of its own type only.
    expect(
      hrefsOf(getModuleSidebar('dealership', 'dealership', 'owner', undefined, COMPANY)),
    ).toContain('/appointments')
  })

  it('does not offer the appointments to a company of another business type', () => {
    for (const businessType of ['retail', 'restaurant', 'supermarket', 'salon']) {
      expect(
        hrefsOf(getModuleSidebar('auto-service', businessType, 'owner', undefined, COMPANY)),
      ).not.toContain('/appointments')
      expect(
        hrefsOf(getModuleSidebar('dealership', businessType, 'owner', undefined, COMPANY)),
      ).not.toContain('/appointments')
    }
  })

  it('offers the settlement queue of the salon to a salon company only', () => {
    expect(
      hrefsOf(getModuleSidebar('accounting', 'salon', 'owner', undefined, COMPANY)),
    ).toContain('/accounting/commission-settlements')

    for (const businessType of ['retail', 'auto_service', 'dealership', 'restaurant', 'supermarket']) {
      expect(
        hrefsOf(getModuleSidebar('accounting', businessType, 'owner', undefined, COMPANY)),
      ).not.toContain('/accounting/commission-settlements')
    }
  })
})

describe.each([
  ['a branch-limited person', SCOPED],
  ['a person whose scope is still loading', LOADING],
  ['a person whose scope could not be read', FAILED],
])('Station 1.9c part C: %s is offered nothing company-only', (_label, scope) => {
  it('gets no sidebar item whose screen is company-only', () => {
    const leaked: string[] = []
    for (const key of MODULE_KEYS) {
      for (const href of hrefsOf(getModuleSidebar(key, 'retail', 'owner', undefined, scope))) {
        if (isCompanyOnly(href)) leaked.push(`${key} ${href}`)
      }
    }
    expect(leaked).toEqual([])
  })

  it('gets no module tab that leads to a company-only screen', () => {
    const leaked: string[] = []
    for (const candidate of visibleTabs(scope)) {
      const href = getModuleTabHref(candidate, 'retail', 'owner', undefined, scope)
      if (href === null || isCompanyOnly(href)) leaked.push(`${candidate.key} ${href}`)
    }
    expect(leaked).toEqual([])
  })

  it('gets no shortcut whose screen is company-only', () => {
    const leaked = buildShortcutCatalog('retail', 'owner', undefined, scope)
      .flatMap((group) => group.items)
      .map((item) => item.href)
      .filter(isCompanyOnly)
    expect(leaked).toEqual([])
  })
})

describe('Station 1.9c part C: the module tabs of a person who is not at company level', () => {
  it('a tab whose landing is company-only leads to its first allowed item', () => {
    const accounting = tab('accounting')
    const kept = hrefsOf(getModuleSidebar('accounting', 'retail', 'owner', undefined, SCOPED))

    expect(kept[0]).toBe('/accounting/reports/sales-summary')
    expect(getModuleTabHref(accounting, 'retail', 'owner', undefined, COMPANY)).toBe('/accounting')
    expect(getModuleTabHref(accounting, 'retail', 'owner', undefined, SCOPED)).toBe(kept[0])
    expect(getModuleTabHref(accounting, 'retail', 'owner', undefined, LOADING)).toBe(kept[0])
    expect(isModuleTabVisible(accounting, 'retail', 'owner', undefined, SCOPED)).toBe(true)
  })

  it('a tab whose every item is company-only goes', () => {
    // Every HR screen is company-only, so the tab has nothing left to offer.
    const hr = tab('hr')

    expect(isModuleTabVisible(hr, 'retail', 'owner', undefined, COMPANY)).toBe(true)
    expect(isModuleTabVisible(hr, 'retail', 'owner', undefined, SCOPED)).toBe(false)
    expect(isModuleTabVisible(hr, 'retail', 'owner', undefined, LOADING)).toBe(false)
    expect(isModuleTabVisible(hr, 'retail', 'owner', undefined, FAILED)).toBe(false)
  })

  it('a tab whose landing is allowed keeps it', () => {
    const dashboard = tab('dashboard')

    for (const scope of [COMPANY, SCOPED, LOADING, FAILED]) {
      expect(isModuleTabVisible(dashboard, 'retail', 'owner', undefined, scope)).toBe(true)
      expect(getModuleTabHref(dashboard, 'retail', 'owner', undefined, scope)).toBe('/dashboard')
    }
  })

  it('a tab whose landing is company-only has no href when nothing is left', () => {
    // With every module switched off the accounting sidebar is empty, so the
    // tab has no item to lead to.
    const accounting = tab('accounting')
    const noModules = () => false

    expect(getModuleSidebar('accounting', 'retail', 'owner', noModules, SCOPED)).toEqual([])
    expect(getModuleTabHref(accounting, 'retail', 'owner', noModules, SCOPED)).toBeNull()
    expect(isModuleTabVisible(accounting, 'retail', 'owner', noModules, SCOPED)).toBe(false)
  })
})

describe('Station 1.9c part C: the shortcut catalog', () => {
  it('offers a company-only screen to a company person', () => {
    const hrefs = buildShortcutCatalog('retail', 'owner', undefined, COMPANY)
      .flatMap((group) => group.items)
      .map((item) => item.href)

    expect(hrefs).toContain('/accounting/chart-of-accounts')
    expect(hrefs).toContain('/hr/employees')
  })

  it('keeps the screens a branch-limited person may open', () => {
    const hrefs = buildShortcutCatalog('retail', 'owner', undefined, SCOPED)
      .flatMap((group) => group.items)
      .map((item) => item.href)

    expect(hrefs).toContain('/items')
    expect(hrefs).toContain('/accounting/reports/sales-summary')
    expect(hrefs).not.toContain('/accounting/chart-of-accounts')
  })
})

test('restaurant company settings are independent of display and manual correction', () => {
  const attendance = {personal:false,display:false,correction:false,settings:true}
  const links = (settings:boolean) => hrefsOf(getModuleSidebar('hr','restaurant','manager',undefined,
    {mode:'company',attendance:{...attendance,settings}}))
  expect(links(true)).toContain('/attendance/settings')
  expect(links(false)).not.toContain('/attendance/settings')
  expect(links(true)).not.toContain('/attendance/display')
})

describe('Station 021: restaurant customer display navigation', () => {
  const CUSTOMER_DISPLAY_HREF = '/restaurant/customer-display'
  const GUEST_DISPLAY_HREF = '/customer-display'

  it('places /restaurant/customer-display in restaurant Operations right after /restaurant/kitchen without company-only restriction', () => {
    expect(COMPANY_ONLY_SCREENS).not.toContain(CUSTOMER_DISPLAY_HREF)

    const manageOnly: EffectivePermissionResolver = (permission) =>
      permission === 'manageRestaurantOrders'

    for (const scope of [COMPANY, SCOPED, LOADING, FAILED]) {
      const operations =
        getModuleSidebar('restaurant', 'restaurant', 'owner', undefined, scope, manageOnly).find(
          (section) => section.title === 'Operations',
        )?.items ?? []
      const kitchenIndex = operations.findIndex((item) => item.href === '/restaurant/kitchen')
      const displayIndex = operations.findIndex((item) => item.href === CUSTOMER_DISPLAY_HREF)

      expect(kitchenIndex).toBeGreaterThanOrEqual(0)
      expect(displayIndex).toBe(kitchenIndex + 1)
      expect(operations[displayIndex]?.permission).toBe('manageRestaurantOrders')
    }

    expect(
      hrefsOf(getModuleSidebar('selling', 'restaurant', 'owner', undefined, COMPANY)),
    ).not.toContain(CUSTOMER_DISPLAY_HREF)
    expect(
      getModuleSidebar('restaurant', 'restaurant', 'owner', () => false, COMPANY, () => true),
    ).toEqual([])
  })

  it('excludes default cashier and shows eligible restaurant employees across company and scoped views', () => {
    for (const scope of [COMPANY, SCOPED]) {
      for (const role of ['owner', 'manager', 'chef', 'waiter']) {
        expect(
          hrefsOf(getModuleSidebar('restaurant', 'restaurant', role, undefined, scope)),
        ).toContain(CUSTOMER_DISPLAY_HREF)
        expect(
          buildShortcutCatalog('restaurant', role, undefined, scope)
            .flatMap((group) => group.items)
            .map((item) => item.href),
        ).toContain(CUSTOMER_DISPLAY_HREF)
      }

      expect(
        hrefsOf(getModuleSidebar('restaurant', 'restaurant', 'cashier', undefined, scope)),
      ).not.toContain(CUSTOMER_DISPLAY_HREF)
      expect(
        buildShortcutCatalog('restaurant', 'cashier', undefined, scope)
          .flatMap((group) => group.items)
          .map((item) => item.href),
      ).not.toContain(CUSTOMER_DISPLAY_HREF)
    }
  })

  it('requires effective manageRestaurantOrders independently of generic branch administration or pickup', () => {
    const manageOnly: EffectivePermissionResolver = (permission) =>
      permission === 'manageRestaurantOrders'
    const branchAdminOnly: EffectivePermissionResolver = (permission) =>
      permission === 'manageTenant'
    const settingsOnly: EffectivePermissionResolver = (permission) =>
      permission === 'manageSettings'
    const pickupOnly: EffectivePermissionResolver = (permission) =>
      permission === 'takeRestaurantOrders'
    const adminAndPickupWithoutManage: EffectivePermissionResolver = (permission) =>
      permission === 'manageTenant' ||
      permission === 'manageSettings' ||
      permission === 'manageUsers' ||
      permission === 'takeRestaurantOrders' ||
      permission === 'createSales' ||
      permission === 'managePOS'

    for (const scope of [COMPANY, SCOPED]) {
      expect(
        hrefsOf(getModuleSidebar('restaurant', 'restaurant', 'cashier', undefined, scope, manageOnly)),
      ).toContain(CUSTOMER_DISPLAY_HREF)
      expect(
        isModuleTabVisible(tab('restaurant'), 'restaurant', 'cashier', undefined, scope, manageOnly),
      ).toBe(true)

      for (const resolver of [
        branchAdminOnly,
        settingsOnly,
        pickupOnly,
        adminAndPickupWithoutManage,
      ]) {
        for (const role of ['owner', 'manager', 'cashier']) {
          expect(
            hrefsOf(getModuleSidebar('restaurant', 'restaurant', role, undefined, scope, resolver)),
          ).not.toContain(CUSTOMER_DISPLAY_HREF)
        }
      }
    }
  })

  it('honours effective grant and revocation overrides and fails closed when effective denies all', () => {
    const grantManage: EffectivePermissionResolver = (permission) =>
      permission === 'manageRestaurantOrders'
    const revokeManage: EffectivePermissionResolver = (permission) =>
      permission !== 'manageRestaurantOrders'
    const denyAll: EffectivePermissionResolver = () => false

    for (const scope of [COMPANY, SCOPED]) {
      expect(
        hrefsOf(getModuleSidebar('restaurant', 'restaurant', 'cashier', undefined, scope, grantManage)),
      ).toContain(CUSTOMER_DISPLAY_HREF)

      for (const role of ['owner', 'manager', 'chef', 'waiter']) {
        expect(
          hrefsOf(getModuleSidebar('restaurant', 'restaurant', role, undefined, scope, revokeManage)),
        ).not.toContain(CUSTOMER_DISPLAY_HREF)
      }
    }

    for (const scope of [COMPANY, SCOPED, LOADING, FAILED]) {
      for (const role of ['owner', 'manager', 'chef', 'waiter', 'cashier']) {
        expect(
          hrefsOf(getModuleSidebar('restaurant', 'restaurant', role, undefined, scope, denyAll)),
        ).not.toContain(CUSTOMER_DISPLAY_HREF)
      }
    }
  })

  it('maps /restaurant/customer-display to restaurant and excludes guest /customer-display', () => {
    expect(getModuleFromPathname(CUSTOMER_DISPLAY_HREF, 'restaurant')).toBe('restaurant')
    expect(getModuleFromPathname('/c/my-restaurant' + CUSTOMER_DISPLAY_HREF, 'restaurant')).toBe(
      'restaurant',
    )
    expect(getModuleFromPathname(CUSTOMER_DISPLAY_HREF)).toBe('restaurant')
    expect(getModuleFromPathname('/c/my-restaurant' + CUSTOMER_DISPLAY_HREF)).toBe('restaurant')
    expect(isDetailPage(CUSTOMER_DISPLAY_HREF)).toBe(false)
    expect(isDetailPage('/c/my-restaurant' + CUSTOMER_DISPLAY_HREF)).toBe(false)

    expect(getModuleFromPathname(GUEST_DISPLAY_HREF, 'restaurant')).toBeNull()
    expect(getModuleFromPathname('/c/my-restaurant' + GUEST_DISPLAY_HREF, 'restaurant')).toBeNull()
    expect(getModuleFromPathname(GUEST_DISPLAY_HREF)).toBeNull()
    expect(getModuleFromPathname('/c/my-restaurant' + GUEST_DISPLAY_HREF)).toBeNull()
    expect(getModuleFromPathname(GUEST_DISPLAY_HREF + '/activate', 'restaurant')).toBeNull()

    expect(MODULE_TABS.map((candidate) => candidate.href)).not.toContain(GUEST_DISPLAY_HREF)
    for (const scope of [COMPANY, SCOPED]) {
      for (const key of MODULE_KEYS) {
        expect(
          hrefsOf(getModuleSidebar(key, 'restaurant', 'owner', undefined, scope)),
        ).not.toContain(GUEST_DISPLAY_HREF)
      }
      expect(
        hrefsOf(getModuleSidebar('restaurant', 'restaurant', 'cashier', undefined, scope)),
      ).not.toContain(GUEST_DISPLAY_HREF)
      expect(
        buildShortcutCatalog('restaurant', 'owner', undefined, scope)
          .flatMap((group) => group.items)
          .map((item) => item.href),
      ).not.toContain(GUEST_DISPLAY_HREF)
    }
  })
})
