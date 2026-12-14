/** @jest-environment node */
import { getModuleSidebar } from '../module-sidebar'

// The scope is passed explicitly: the navigation is read for a company person.
const COMPANY_SCOPE = { mode: 'company' } as const

function labels(moduleKey: string, businessType: string): string[] {
  return getModuleSidebar(moduleKey, businessType, undefined, undefined, COMPANY_SCOPE).flatMap(
    (section) => section.items.map((item) => item.label),
  )
}

describe('the self-service of the commissions in the sidebar', () => {
  it('is hidden from a salon and shown to the companies of the legacy engine', () => {
    // The self-service shows the commissions and the payouts of the legacy
    // engine: a salon runs the engine of the plans and the statements, so it
    // does not see the entry.
    expect(labels('my', 'salon')).not.toContain('My Commissions')

    expect(labels('my', 'auto_service')).toContain('My Commissions')
    expect(labels('my', 'retail')).toContain('My Commissions')
  })
})
