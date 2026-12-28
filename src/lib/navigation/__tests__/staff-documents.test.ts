/** @jest-environment node */

/**
 * Station 4.13, T024: the navigation of the staff file.
 *
 * The entry of the staff file belongs to the module of the staff of the
 * salon, and it is governed by the permission of the station:
 *
 *   - it shows to a company of the salon and to nobody else;
 *   - it shows to the person whose company granted the permission, even
 *     when the default of the system does not grant it;
 *   - it opens the module on its own, so a person who holds nothing else
 *     sees the file of the staff and nothing else;
 *   - it stays a company screen: a person who is limited to some branches
 *     never sees it, and a person whose scope is not known yet never sees
 *     it either;
 *   - it leaves every other entry of the product exactly as it was.
 *
 * Station 010, T033: the tab of the module follows the same effective
 * permissions. A grant the company takes away closes the entry again, a
 * person limited to some branches never sees the tab even with the grant,
 * and at company level the tab leads to the landing of the module.
 */

import {
  MODULE_TABS,
  getModuleSidebar,
  getModuleTabHref,
  isModuleTabVisible,
  type EffectivePermissionResolver,
} from '@/lib/navigation/module-sidebar'

const STAFF_FILE = '/hr/staff-documents'

function hrefsOf(sections: ReturnType<typeof getModuleSidebar>): string[] {
  return sections.flatMap((section) => section.items.map((item) => item.href))
}

function staffTab() {
  const tab = MODULE_TABS.find((candidate) => candidate.key === 'hr')
  expect(tab).toBeDefined()
  return tab!
}

describe('the navigation of the staff file (station 4.13)', () => {
  it('shows the file of the staff to the owner of a salon', () => {
    const sections = getModuleSidebar('hr', 'salon', 'owner', undefined, { mode: 'company' })

    expect(hrefsOf(sections)).toContain(STAFF_FILE)
    const entry = sections
      .flatMap((section) => section.items)
      .find((item) => item.href === STAFF_FILE)
    expect(entry?.permission).toBe('manageStaffDocuments')
  })

  it('hides the file of the staff from a company that is not a salon', () => {
    const sections = getModuleSidebar('hr', 'retail', 'owner', undefined, { mode: 'company' })

    expect(hrefsOf(sections)).not.toContain(STAFF_FILE)
    // The rest of the module of the staff is exactly as it was.
    expect(hrefsOf(sections)).toContain('/hr/employees')
  })

  it('hides the file of the staff from a person who does not hold the permission', () => {
    const sections = getModuleSidebar('hr', 'salon', 'manager', undefined, { mode: 'company' })

    expect(hrefsOf(sections)).not.toContain(STAFF_FILE)
    expect(hrefsOf(sections)).toContain('/hr/employees')
  })

  it('shows the file of the staff to a role whose company granted the permission', () => {
    const effective: EffectivePermissionResolver = (permission) =>
      permission === 'manageStaffDocuments'

    const sections = getModuleSidebar(
      'hr',
      'salon',
      'cashier',
      undefined,
      { mode: 'company' },
      effective,
    )

    expect(hrefsOf(sections)).toContain(STAFF_FILE)
  })

  it('opens the module of the staff on the file alone for a person who holds nothing else', () => {
    const effective: EffectivePermissionResolver = (permission) =>
      permission === 'manageStaffDocuments'

    const sections = getModuleSidebar(
      'hr',
      'salon',
      'cashier',
      undefined,
      { mode: 'company' },
      effective,
    )

    // The restricted view keeps the entries the opening permission governs.
    expect(hrefsOf(sections)).toEqual([STAFF_FILE])

    const tab = MODULE_TABS.find((candidate) => candidate.key === 'hr')
    expect(tab?.alternativePermissions).toContain('manageStaffDocuments')
    expect(
      isModuleTabVisible(tab!, 'salon', 'cashier', undefined, { mode: 'company' }, effective),
    ).toBe(true)
  })

  it('closes the module when the company closes it', () => {
    const sections = getModuleSidebar(
      'hr',
      'salon',
      'owner',
      () => false,
      { mode: 'company' },
    )

    expect(sections).toEqual([])
  })

  it('keeps the file of the staff away from a person who is limited to some branches', () => {
    const scoped = getModuleSidebar('hr', 'salon', 'owner', undefined, { mode: 'scoped' })
    expect(hrefsOf(scoped)).not.toContain(STAFF_FILE)

    const unknown = getModuleSidebar('hr', 'salon', 'owner', undefined, undefined)
    expect(hrefsOf(unknown)).not.toContain(STAFF_FILE)

    const company = getModuleSidebar('hr', 'salon', 'owner', undefined, { mode: 'company' })
    expect(hrefsOf(company)).toContain(STAFF_FILE)
  })

  it('leaves the other modules of the product exactly as they were', () => {
    const accounting = getModuleSidebar('accounting', 'salon', 'owner', undefined, { mode: 'company' })
    const stock = getModuleSidebar('stock', 'salon', 'owner', undefined, { mode: 'company' })

    expect(hrefsOf(accounting)).toContain('/accounting/journal-entries')
    expect(hrefsOf(stock)).toContain('/items')
    expect(hrefsOf(accounting)).not.toContain(STAFF_FILE)
    expect(hrefsOf(stock)).not.toContain(STAFF_FILE)
  })

  it('routes the screen of the file of the staff to the module of the staff', () => {
    const sections = getModuleSidebar('hr', 'salon', 'owner', undefined, { mode: 'company' })
    const entry = sections
      .flatMap((section) => section.items)
      .find((item) => item.href === STAFF_FILE)

    expect(entry).toBeDefined()
    expect(entry?.label).toBe('Staff File')
  })

  it('hides the file and the tab again when the company takes the permission away', () => {
    const never: EffectivePermissionResolver = () => false
    const tab = staffTab()

    expect(
      hrefsOf(getModuleSidebar('hr', 'salon', 'owner', undefined, { mode: 'company' }, never)),
    ).not.toContain(STAFF_FILE)
    expect(isModuleTabVisible(tab, 'salon', 'owner', undefined, { mode: 'company' }, never)).toBe(false)
  })

  it('keeps the tab away from a person limited to branches even when the permission is granted', () => {
    const granted: EffectivePermissionResolver = (permission) =>
      permission === 'manageStaffDocuments'
    const tab = staffTab()

    expect(isModuleTabVisible(tab, 'salon', 'owner', undefined, { mode: 'scoped' }, granted)).toBe(false)
    expect(isModuleTabVisible(tab, 'salon', 'owner', undefined, undefined, granted)).toBe(false)
    expect(isModuleTabVisible(tab, 'salon', 'owner', undefined, { mode: 'company' }, granted)).toBe(true)
  })

  it('leads the tab to the landing of the module at company level', () => {
    const granted: EffectivePermissionResolver = (permission) =>
      permission === 'manageStaffDocuments'
    const tab = staffTab()

    expect(getModuleTabHref(tab, 'salon', 'cashier', undefined, { mode: 'company' }, granted)).toBe('/hr')
  })
})
