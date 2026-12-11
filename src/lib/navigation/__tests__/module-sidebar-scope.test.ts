/** @jest-environment node */

/**
 * Station 1.9c, part C (R-C3, section 4.5): the navigation of a branch-limited
 * person.
 *
 * A sidebar item whose screen is company-only is dropped for a scoped person,
 * and a module tab goes only when every item of its sidebar is dropped. A
 * company person keeps today's sections, item for item.
 */

import {
  MODULE_TABS,
  getModuleSidebar,
  isModuleTabVisible,
} from '@/lib/navigation/module-sidebar'
import { COMPANY_ONLY_SCREENS } from '@/lib/navigation/company-only'

const COMPANY = { mode: 'company' } as const
const SCOPED = { mode: 'scoped' } as const

const MODULE_KEYS = [...new Set(MODULE_TABS.map((tab) => tab.key))]

function hrefsOf(sections: ReturnType<typeof getModuleSidebar>): string[] {
  return sections.flatMap((section) => section.items.map((item) => item.href.split('?')[0]))
}

describe('Station 1.9c part C: the navigation hides the company-only screens of a scoped person', () => {
  it('a scoped person gets no item whose screen is company-only', () => {
    const leaked: string[] = []
    for (const key of MODULE_KEYS) {
      for (const href of hrefsOf(getModuleSidebar(key, 'retail', 'owner', undefined, SCOPED))) {
        if (COMPANY_ONLY_SCREENS.includes(href)) leaked.push(`${key} ${href}`)
      }
    }
    expect(leaked).toEqual([])
  })

  it('a company person gets exactly the sections of today', () => {
    for (const key of MODULE_KEYS) {
      expect(getModuleSidebar(key, 'retail', 'owner', undefined, COMPANY)).toEqual(
        getModuleSidebar(key, 'retail', 'owner')
      )
    }
  })

  it('a scoped person loses the company-only items and keeps the others', () => {
    const accounting = hrefsOf(getModuleSidebar('accounting', 'retail', 'owner', undefined, SCOPED))

    expect(accounting).not.toContain('/accounting/chart-of-accounts')
    expect(accounting).not.toContain('/accounting/journal-entries')
    // Payment reconciliation and dunning also call a route the person may use:
    // they stay visible and the refused action keeps its 403 (R-C7).
    expect(accounting).toContain('/accounting/payment-reconciliation')
    expect(accounting).toContain('/accounting/dunning')
  })

  it('a module tab goes only when every item of its sidebar is dropped', () => {
    const dropped: string[] = []
    const kept: string[] = []

    for (const tab of MODULE_TABS) {
      // A tab the business type, the role or the module access already hides
      // today says nothing about the scope: skip it.
      if (!isModuleTabVisible(tab, 'retail', 'owner')) continue

      const today = getModuleSidebar(tab.key, 'retail', 'owner')
      if (today.length === 0) continue

      const scoped = getModuleSidebar(tab.key, 'retail', 'owner', undefined, SCOPED)
      const visible = isModuleTabVisible(tab, 'retail', 'owner', undefined, SCOPED)
      if (scoped.length === 0) {
        dropped.push(tab.key)
        expect(visible).toBe(false)
      } else {
        kept.push(tab.key)
        expect(visible).toBe(true)
      }
    }

    expect(kept.length).toBeGreaterThan(0)
    expect(dropped).toEqual([])
  })

  it('a company person keeps every module tab', () => {
    for (const tab of MODULE_TABS) {
      expect(isModuleTabVisible(tab, 'retail', 'owner', undefined, COMPANY)).toBe(
        isModuleTabVisible(tab, 'retail', 'owner')
      )
    }
  })

  it('an unknown scope hides nothing', () => {
    for (const key of MODULE_KEYS) {
      expect(getModuleSidebar(key, 'retail', 'owner', undefined, null)).toEqual(
        getModuleSidebar(key, 'retail', 'owner')
      )
    }
  })
})
