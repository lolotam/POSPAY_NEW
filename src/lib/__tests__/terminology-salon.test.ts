import { getTerms } from '@/lib/terminology'
import enSettings from '../../../messages/en/settings.json'
import arSettings from '../../../messages/ar/settings.json'

const salonKeys = Object.keys(getTerms('salon')).sort()

describe('salon terms translations', () => {
  it.each([
    ['en', enSettings.salonTerms],
    ['ar', arSettings.salonTerms],
  ])('%s has a non-empty key for every salon term', (_locale, terms) => {
    expect(Object.keys(terms).sort()).toEqual(salonKeys)
    for (const value of Object.values(terms)) expect(value.trim()).not.toBe('')
  })

  it('keeps the English words of terminology.ts', () => {
    expect(enSettings.salonTerms).toEqual(getTerms('salon'))
  })

  it('translates the POS words into Arabic', () => {
    expect(arSettings.salonTerms.currentSale).not.toBe(getTerms('salon').currentSale)
    expect(arSettings.salonTerms.walkInCustomer).not.toBe(getTerms('salon').walkInCustomer)
  })
})
