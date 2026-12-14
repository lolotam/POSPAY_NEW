/** @jest-environment node */
/**
 * QA-020: the settings of a company carry entries that belong to one
 * business type only.
 *
 * The commission engine of the salon (the plans, the service overrides and
 * the statements of the salon) belongs to a salon: a company of another
 * business type must not see its entries in the sidebar, the way it does not
 * see the entries of the supermarket or of the restaurant.
 *
 * The other side of the same rule: the old rates of the workshop (the screen
 * of the commissions and of the payouts) belong to the companies that do not
 * run the engine of the salon, so a salon does not see them. The salon runs
 * one commission system, and it is the one of the plans.
 */

import { getModuleSidebar } from '../module-sidebar'

const COMPANY_SCOPE = { mode: 'company' } as const

/** The entries of the settings that belong to a salon. */
const SALON_ENTRIES = [
  '/settings/commission-plans',
  '/settings/commission-service-overrides',
  '/settings/salon-statements',
]

/** The entry of the old system of the commissions (the rates of the workshop). */
const OLD_COMMISSIONS_ENTRY = '/settings/commissions'

/** The business types that are not a salon. */
const OTHER_BUSINESS_TYPES = [
  'retail',
  'restaurant',
  'supermarket',
  'auto_service',
  'dealership',
]

/** The addresses of the entries of the settings of a company. */
function settingsHrefs(businessType: string): string[] {
  return getModuleSidebar('settings', businessType, 'owner', undefined, COMPANY_SCOPE).flatMap(
    (section) => section.items.map((item) => item.href),
  )
}

describe('the settings of a company that is not a salon', () => {
  it.each(OTHER_BUSINESS_TYPES)('offer no salon entry to a %s company', (businessType) => {
    const hrefs = settingsHrefs(businessType)
    for (const entry of SALON_ENTRIES) {
      expect(hrefs).not.toContain(entry)
    }
  })

  it('offer no salon entry to an auto service company', () => {
    // The auto service runs the old system of the rates, and it does not run
    // the engine of the salon: none of its entries shows up in its menu.
    const hrefs = settingsHrefs('auto_service')
    for (const entry of SALON_ENTRIES) {
      expect(hrefs).not.toContain(entry)
    }
    expect(hrefs).toContain(OLD_COMMISSIONS_ENTRY)
  })

  it.each(['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership'])(
    'keep the old system of the commissions for a %s company',
    (businessType) => {
      // The old calculator has two branches (src/app/api/commissions/calculate/route.ts):
      // the sale, which takes the items of the sale and the rate of the
      // category (the retail store, the restaurant and the supermarket), and the
      // work order, which takes the services of the order and the rate of the
      // service type (the workshop of the auto service and of the dealership).
      // The old screen is therefore not the auto service's alone: it stays
      // open for every type but the salon, and the salon runs its own engine.
      expect(settingsHrefs(businessType)).toContain(OLD_COMMISSIONS_ENTRY)
    },
  )

  it('keep the entries of the other business types', () => {
    // The gate is narrow: it hides the entries of a salon and nothing else.
    const hrefs = settingsHrefs('retail')
    expect(hrefs).toContain(OLD_COMMISSIONS_ENTRY)
    expect(hrefs).toContain('/settings/staff')
    expect(hrefs).toContain('/settings/notifications')
  })
})

describe('the settings of a salon company', () => {
  it('offer the salon entries', () => {
    const hrefs = settingsHrefs('salon')
    for (const entry of SALON_ENTRIES) {
      expect(hrefs).toContain(entry)
    }
  })

  it('do not offer the old system of the commissions', () => {
    // Two commission systems on one menu is a defect: the salon runs the
    // engine of the plans, and the old rates of the workshop stay closed.
    const hrefs = settingsHrefs('salon')
    expect(hrefs).not.toContain(OLD_COMMISSIONS_ENTRY)
  })
})
