/** @jest-environment node */

import { DEFAULT_LOCALE, dirOf, intlLocaleOf, isAppLocale, resolveLocale, toAppLocale } from '../config'

describe('app locale config', () => {
  it('defaults to Arabic, the product default (owner decision A1, 2026-12-05)', () => {
    expect(DEFAULT_LOCALE).toBe('ar')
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
      expect(resolveLocale('ar', 'en')).toBe('ar')
    })

    it('falls back to the account preference when the cookie is missing or unknown', () => {
      expect(resolveLocale(undefined, 'en')).toBe('en')
      expect(resolveLocale('fr', 'en')).toBe('en')
    })

    it('falls back to the product default, Arabic, when neither is usable', () => {
      expect(resolveLocale(undefined, undefined)).toBe(DEFAULT_LOCALE)
      expect(resolveLocale('de', 'es')).toBe(DEFAULT_LOCALE)
      expect(resolveLocale(undefined, undefined)).toBe('ar')
      expect(resolveLocale('fr', undefined)).toBe('ar')
      expect(resolveLocale(undefined, 'es')).toBe('ar')
    })
  })
})
