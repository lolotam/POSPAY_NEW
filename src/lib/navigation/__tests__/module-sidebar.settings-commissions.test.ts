/** @jest-environment node */
import {
  MODULE_TABS,
  getModuleFromPathname,
  getModuleSidebar,
  isModuleTabVisible,
  type NavScope,
} from '../module-sidebar'

const SETTINGS_TAB = MODULE_TABS.find((tab) => tab.key === 'settings')!

/**
 * The person of these tests is at company level (station 1.9c, part C): the
 * commission screens are company-only, so a person whose scope is not known to
 * be company is offered none of them and the navigation would say nothing about
 * the permissions these tests are about.
 */
const COMPANY: NavScope = { mode: 'company' }

function settingsHrefs(role?: string): string[] {
  return getModuleSidebar('settings', 'salon', role, undefined, COMPANY).flatMap((section) =>
    section.items.map((item) => item.href)
  )
}

describe('the settings module for a manager of the commissions', () => {
  it('opens the Settings tab for sales_manager who holds manageCommissions without manageSettings', () => {
    expect(isModuleTabVisible(SETTINGS_TAB, 'salon', 'sales_manager', undefined, COMPANY)).toBe(true)
  })

  it('shows sales_manager only the 3 manageCommissions entries and no other settings entry', () => {
    expect(settingsHrefs('sales_manager')).toEqual([
      '/settings/commissions',
      '/settings/commission-plans',
      '/settings/commission-service-overrides',
      '/settings/salon-statements',
    ])
  })

  it('shows manager the same 3 commission entries alone', () => {
    expect(isModuleTabVisible(SETTINGS_TAB, 'salon', 'manager', undefined, COMPANY)).toBe(true)
    expect(settingsHrefs('manager')).toEqual([
      '/settings/commissions',
      '/settings/commission-plans',
      '/settings/commission-service-overrides',
      '/settings/salon-statements',
    ])
  })

  it('hides the Settings tab from a role that holds neither manageSettings nor manageCommissions', () => {
    expect(isModuleTabVisible(SETTINGS_TAB, 'salon', 'cashier', undefined, COMPANY)).toBe(false)
  })

  it('shows owner all settings entries including the new commission entries', () => {
    expect(isModuleTabVisible(SETTINGS_TAB, 'salon', 'owner', undefined, COMPANY)).toBe(true)
    const hrefs = settingsHrefs('owner')
    expect(hrefs).toEqual(settingsHrefs())
    expect(hrefs).toEqual(
      expect.arrayContaining([
        '/settings/staff',
        '/settings/commissions',
        '/settings/commission-plans',
        '/settings/commission-service-overrides',
        '/settings/notifications',
        '/settings/warehouses',
        '/settings/module-access',
      ])
    )
  })

  it('keeps the full manageSettings entries visible for system_manager', () => {
    expect(isModuleTabVisible(SETTINGS_TAB, 'salon', 'system_manager', undefined, COMPANY)).toBe(true)
    const hrefs = settingsHrefs('system_manager')
    expect(hrefs).toEqual(
      expect.arrayContaining([
        '/settings/staff',
        '/settings/notifications',
        '/settings/warehouses',
        '/settings/module-access',
      ])
    )
  })

  it('maps the 2 new commission settings routes to the settings module', () => {
    expect(getModuleFromPathname('/settings/commission-plans')).toBe('settings')
    expect(getModuleFromPathname('/settings/commission-service-overrides')).toBe('settings')
    expect(getModuleFromPathname('/c/my-salon/settings/commission-plans')).toBe('settings')
    expect(getModuleFromPathname('/c/my-salon/settings/commission-service-overrides')).toBe('settings')
  })
})
