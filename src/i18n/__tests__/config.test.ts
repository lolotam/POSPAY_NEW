/** @jest-environment node */

import { DEFAULT_LOCALE, dirOf, intlLocaleOf, isAppLocale, resolveLocale, toAppLocale } from '../config'

describe('app locale config', () => {
  it('defaults to English until station 2.3 lands (owner, 2026-12-05)', () => {
    expect(DEFAULT_LOCALE).toBe('en')
  })

  it('accepts only Arabic and English', () => {
    expect(isAppLocale('ar')).toBe(true)
    expect(isAppLocale('en')).toBe(true)
    for (const other of ['es', 'fr', 'AR', '', undefined, null, 1]) {
      expect(isAppLocale(other)).toBe(false)
      expect(toAppLocale(other)).toBeNull()
    }
  })

  it('reads Arabic right to left and English left to right', () => {
    expect(dirOf('ar')).toBe('rtl')
    expect(dirOf('en')).toBe('ltr')
  })

  it('formats Arabic with Latin digits (owner decision D1)', () => {
    expect(new Intl.NumberFormat(intlLocaleOf('ar')).format(1234.5)).toBe('1,234.5')
    expect(new Intl.NumberFormat(intlLocaleOf('en')).format(1234.5)).toBe('1,234.5')
  })

  describe('resolveLocale: cookie, then account, then the default (decision B2)', () => {
    it('prefers a valid cookie over the account preference', () => {
      expect(resolveLocale('en', 'ar')).toBe('en')
    })

    it('falls back to the account preference when the cookie is missing or unknown', () => {
      expect(resolveLocale(undefined, 'ar')).toBe('ar')
      expect(resolveLocale('fr', 'ar')).toBe('ar')
    })

    it('falls back to the product default when neither is usable', () => {
      expect(resolveLocale(undefined, undefined)).toBe(DEFAULT_LOCALE)
      expect(resolveLocale('de', 'es')).toBe(DEFAULT_LOCALE)
    })
  })
})
