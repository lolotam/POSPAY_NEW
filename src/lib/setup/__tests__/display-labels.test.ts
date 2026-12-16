import { setupLabelKey } from '../display-labels'
import { restaurantCategories, supermarketCategories } from '../seed-data'
import { getChartOfAccountsForBusinessType, type AccountTemplate } from '@/lib/accounting/default-coa'
import en from '../../../../messages/en/onboarding.json'
import ar from '../../../../messages/ar/onboarding.json'

// QA of #298: the Arabic setup wizard showed the English default department and account names.
// The names stay as stored data; every one of them needs a word in both languages.
const BUSINESS_TYPES = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon', 'other']

function names(tree: AccountTemplate[], out = new Set<string>()): Set<string> {
  for (const account of tree) {
    out.add(account.name)
    if (account.children) names(account.children, out)
  }
  return out
}

describe('the default names the setup wizard shows', () => {
  it('turns a name into a key', () => {
    expect(setupLabelKey('Dairy & Eggs')).toBe('dairyEggs')
    expect(setupLabelKey("Owner's Capital")).toBe('ownerSCapital')
    expect(setupLabelKey('Cash Over/Short')).toBe('cashOverShort')
  })

  it.each([
    ['restaurant and supermarket categories', [...restaurantCategories, ...supermarketCategories].map((c) => c.name), 'categoryNames'],
    ['chart of accounts names of every business type', [...BUSINESS_TYPES.reduce((set, type) => names(getChartOfAccountsForBusinessType(type), set), new Set<string>())], 'coaNames'],
  ])('has an English and an Arabic word for the %s', (_label, list, group) => {
    const missing = list.filter((name) => {
      const key = setupLabelKey(name)
      const inEn = (en as unknown as Record<string, Record<string, string>>)[group]?.[key]
      const inAr = (ar as unknown as Record<string, Record<string, string>>)[group]?.[key]
      return !inEn || !inAr
    })
    expect(missing).toEqual([])
  })
})
