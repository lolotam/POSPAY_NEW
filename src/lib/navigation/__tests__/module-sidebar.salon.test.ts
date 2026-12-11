/** @jest-environment node */
import {
  MODULE_TABS,
  getModuleSidebar,
  isModuleTabVisible,
  isServiceCapable,
} from '../module-sidebar'

const SALON = 'salon'

// The scope is passed explicitly: the navigation is read for a company person.
const COMPANY_SCOPE = { mode: 'company' } as const

function visibleTabKeys(businessType: string): string[] {
  return MODULE_TABS.filter((tab) =>
    isModuleTabVisible(tab, businessType, undefined, undefined, COMPANY_SCOPE),
  ).map((tab) => tab.key)
}

function sidebarLabels(moduleKey: string, businessType: string): string[] {
  return getModuleSidebar(moduleKey, businessType, undefined, undefined, COMPANY_SCOPE).flatMap(
    (section) => section.items.map((item) => item.label),
  )
}

describe('salon module visibility', () => {
  it('is not a service-capable business type', () => {
    expect(isServiceCapable(SALON)).toBe(false)
  })

  it('shows the generic module tabs only', () => {
    expect(visibleTabKeys(SALON)).toEqual([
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
    ])
  })

  it('hides the business-type module tabs', () => {
    const keys = visibleTabKeys(SALON)
    expect(keys).not.toContain('auto-service')
    expect(keys).not.toContain('dealership')
    expect(keys).not.toContain('restaurant')
  })

  it('labels the generic modules with the salon terms', () => {
    expect(sidebarLabels('stock', SALON)).toEqual(
      expect.arrayContaining(['Services', 'Service Categories'])
    )
    expect(sidebarLabels('selling', SALON)).toEqual(expect.arrayContaining(['Clients', 'Visits']))
  })

  it('keeps the type-specific screens away from salon', () => {
    const stock = sidebarLabels('stock', SALON)
    expect(stock).not.toContain('Temperature Zones')
    expect(stock).not.toContain('Departments')

    const selling = sidebarLabels('selling', SALON)
    expect(selling).not.toContain('Appointments')
    expect(selling).not.toContain('Work Orders')
    expect(selling).not.toContain('Insurance Estimates')
    expect(selling).not.toContain('Vehicle Sales')
    expect(selling).not.toContain('Orders')
    expect(selling).not.toContain('Deliveries')
    expect(selling).not.toContain('Reservations')
  })

  it('still shows the appointments screen to auto service (control)', () => {
    expect(visibleTabKeys('auto_service')).toContain('auto-service')
    expect(sidebarLabels('selling', 'auto_service')).toContain('Appointments')
  })
})
