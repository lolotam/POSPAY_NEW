/** @jest-environment node */

import { ar } from '@/components/landing/i18n/ar'
import { en } from '@/components/landing/i18n/en'
import {
  dirOf,
  localeFromPathname,
  localizedHref,
  otherLocaleHref,
  stripLocale,
} from '@/components/landing/i18n/locale'

/** Every leaf of a dictionary, as a flat list of paths and values. */
function leaves(value: unknown, path = ''): { path: string; value: unknown }[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => leaves(item, `${path}[${index}]`))
  }

  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) =>
      leaves(item, path ? `${path}.${key}` : key),
    )
  }

  return [{ path, value }]
}

describe('the two dictionaries', () => {
  it('hold the same keys', () => {
    const arabic = leaves(ar).map((leaf) => leaf.path)
    const english = leaves(en).map((leaf) => leaf.path)

    expect(arabic.sort()).toEqual(english.sort())
  })

  it('hold no empty text', () => {
    for (const dictionary of [ar, en]) {
      for (const leaf of leaves(dictionary)) {
        if (typeof leaf.value !== 'string') continue
        expect(leaf.value.trim().length).toBeGreaterThan(0)
      }
    }
  })

  it('keep the money of the receipt the same in both languages', () => {
    expect(ar.money.receipt.map((line) => [line.qty, line.unitFils])).toEqual(
      en.money.receipt.map((line) => [line.qty, line.unitFils]),
    )
  })

  it('write the same currencies in both languages', () => {
    expect(ar.money.currencies.map((currency) => currency.code)).toEqual(
      en.money.currencies.map((currency) => currency.code),
    )
  })
})

describe('localeFromPathname', () => {
  it.each([
    ['/', 'ar'],
    ['/features', 'ar'],
    ['/en', 'en'],
    ['/en/', 'en'],
    ['/en/features', 'en'],
    ['/en/auto-service', 'en'],
    ['/enx', 'ar'],
    ['/english', 'ar'],
  ])('reads %p as %p', (pathname, expected) => {
    expect(localeFromPathname(pathname)).toBe(expected)
  })
})

describe('stripLocale', () => {
  it.each([
    ['/', '/'],
    ['/features', '/features'],
    ['/en', '/'],
    ['/en/features', '/features'],
    ['/en/features/', '/features'],
  ])('strips %p to %p', (pathname, expected) => {
    expect(stripLocale(pathname)).toBe(expected)
  })
})

describe('localizedHref', () => {
  it('adds the English prefix', () => {
    expect(localizedHref('/features', 'en')).toBe('/en/features')
    expect(localizedHref('/', 'en')).toBe('/en')
  })

  it('keeps the plain path in Arabic', () => {
    expect(localizedHref('/features', 'ar')).toBe('/features')
    expect(localizedHref('/', 'ar')).toBe('/')
  })

  it('does not double the prefix', () => {
    expect(localizedHref('/en/features', 'en')).toBe('/en/features')
    expect(localizedHref('/en/features', 'ar')).toBe('/features')
  })

  it('leaves links that leave the site alone', () => {
    expect(localizedHref('https://example.com/x', 'en')).toBe('https://example.com/x')
    expect(localizedHref('#faq', 'en')).toBe('#faq')
    expect(localizedHref('mailto:hello@pospay.systems', 'en')).toBe(
      'mailto:hello@pospay.systems',
    )
  })
})

describe('otherLocaleHref', () => {
  it('leads to the other language of the same page', () => {
    expect(otherLocaleHref('/')).toBe('/en')
    expect(otherLocaleHref('/en')).toBe('/')
    expect(otherLocaleHref('/features')).toBe('/en/features')
    expect(otherLocaleHref('/en/features')).toBe('/features')
  })
})

describe('dirOf', () => {
  it('reads Arabic as right to left', () => {
    expect(dirOf('ar')).toBe('rtl')
    expect(dirOf('en')).toBe('ltr')
  })
})
