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

/**
 * Key paths whose Arabic string value is legitimately byte-identical to its
 * English counterpart (brand name, currency codes, subdomains, route paths,
 * internal IDs, placeholder email, image names, and mock identifiers).
 */
const IDENTICAL_STRING_ALLOWLIST: ReadonlySet<string> = new Set([
  // Brand name
  'nav.wordmark',
  'common.productName',
  // Business type IDs and module/form identifiers
  // The same master, language names and chapter IDs are used in both players.
  'film.duration',
  'film.captionsArabic',
  'film.captionsEnglish',
  'film.chapters[0].id',
  'film.chapters[1].id',
  'film.chapters[2].id',
  'film.chapters[3].id',
  'film.chapters[4].id',
  'film.chapters[5].id',
  'film.chapters[6].id',
  'nav.solutions_items[0].id',
  'nav.solutions_items[1].id',
  'nav.solutions_items[2].id',
  'nav.solutions_items[3].id',
  'nav.solutions_items[4].id',
  'nav.solutions_items[5].id',
  'types.items[0].id',
  'types.items[1].id',
  'types.items[2].id',
  'types.items[3].id',
  'types.items[4].id',
  'types.more.items[0].id',
  'types.more.items[1].id',
  'types.more.items[0].image.name',
  'types.more.items[1].image.name',
  'types.more.items[1].linkPath',
  'modules.tabs[0].id',
  'modules.tabs[1].id',
  'modules.tabs[2].id',
  'modules.tabs[3].id',
  'modules.tabs[4].id',
  'modules.tabs[5].id',
  'modules.tabs[6].id',
  'contact.businessTypes[0].value',
  'contact.businessTypes[1].value',
  'contact.businessTypes[2].value',
  'contact.businessTypes[3].value',
  'contact.businessTypes[4].value',
  'contact.businessTypes[5].value',
  // Currency codes
  'companies.companies[0].currency',
  'companies.companies[1].currency',
  'companies.companies[2].currency',
  'companies.companies[3].currency',
  'money.currencies[0].code',
  'money.currencies[1].code',
  'money.currencies[2].code',
  'money.currencies[3].code',
  'money.currencies[4].code',
  'money.currencies[5].code',
  // The kind of business a company of the account runs
  'companies.companies[0].kind',
  'companies.companies[1].kind',
  'companies.companies[2].kind',
  'companies.companies[3].kind',
  // Example company subdomains
  'companies.companies[0].address',
  'companies.companies[1].address',
  'companies.companies[2].address',
  'companies.companies[3].address',
  // Route paths in the footer
  'footer.productLinks[0].path',
  'footer.productLinks[1].path',
  'footer.companyLinks[0].path',
  'footer.companyLinks[1].path',
  'footer.legalLinks[0].path',
  'footer.legalLinks[1].path',
  // Placeholder email
  'contact.placeholders.email',
  // Image file names and mock screen identifiers
  'businessTypes.retail.image.name',
  'businessTypes.retail.mock',
  'businessTypes.restaurant.image.name',
  'businessTypes.restaurant.mock',
  'businessTypes.supermarket.image.name',
  'businessTypes.supermarket.mock',
  'businessTypes.auto-service.image.name',
  'businessTypes.auto-service.mock',
  'businessTypes.dealership.image.name',
  'businessTypes.dealership.mock',
])

/**
 * Arabic dictionary strings that legitimately contain no Arabic letters:
 * all identical technical/brand entries above plus the language switcher label
 * that invites an Arabic reader to switch to English.
 */
const NON_ARABIC_ALLOWLIST: ReadonlySet<string> = new Set([
  ...IDENTICAL_STRING_ALLOWLIST,
  'nav.otherLanguage',
])

const ARABIC_LETTER = /[\u0600-\u06FF]/

describe('the two dictionaries', () => {
  it('hold the same keys', () => {
    const arabic = new Set(leaves(ar).map((leaf) => leaf.path))
    const english = new Set(leaves(en).map((leaf) => leaf.path))

    const onlyInArabic = [...arabic].filter((path) => !english.has(path))
    const onlyInEnglish = [...english].filter((path) => !arabic.has(path))

    expect({ onlyInArabic, onlyInEnglish }).toEqual({
      onlyInArabic: [],
      onlyInEnglish: [],
    })
  })

  it('hold no empty text', () => {
    for (const [locale, dictionary] of [
      ['ar', ar],
      ['en', en],
    ] as const) {
      for (const leaf of leaves(dictionary)) {
        if (typeof leaf.value !== 'string') continue
        expect({ path: `${locale}:${leaf.path}`, nonEmpty: leaf.value.trim().length > 0 }).toEqual({
          path: `${locale}:${leaf.path}`,
          nonEmpty: true,
        })
      }
    }
  })

  it('have no Arabic string byte-identical to English outside the allow-list', () => {
    const englishByPath = new Map(leaves(en).map((leaf) => [leaf.path, leaf.value]))
    const identical: string[] = []

    for (const leaf of leaves(ar)) {
      if (typeof leaf.value !== 'string') continue
      if (IDENTICAL_STRING_ALLOWLIST.has(leaf.path)) continue
      if (englishByPath.get(leaf.path) === leaf.value) {
        identical.push(leaf.path)
      }
    }

    expect(identical).toEqual([])
  })

  it('contain at least one Arabic letter in every non-allow-listed Arabic string', () => {
    const missingArabic: string[] = []

    for (const leaf of leaves(ar)) {
      if (typeof leaf.value !== 'string') continue
      if (NON_ARABIC_ALLOWLIST.has(leaf.path)) continue
      if (!ARABIC_LETTER.test(leaf.value)) {
        missingArabic.push(`${leaf.path}=${JSON.stringify(leaf.value)}`)
      }
    }

    expect(missingArabic).toEqual([])
  })

  it('shows one free month and the same annual price on the home and pricing pages', () => {
    expect(ar.offer.first).toContain('شهرك الأول مجاني')
    expect(en.offer.first).toMatch(/first month is free/i)
    for (const [dictionary, price] of [[ar, '50.000 د.ك'], [en, '50.000 KWD']] as const) {
      expect(dictionary.offer.second).toContain(price)
      expect(dictionary.pricing.lead).toContain(price)
      expect(dictionary.pricing.faq.some(item => item.answer.includes(price))).toBe(true)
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
    ['/features/', 'ar'],
    ['/en', 'en'],
    ['/en/', 'en'],
    ['/en/features', 'en'],
    ['/en/auto-service', 'en'],
    ['/en/dealership', 'en'],
    ['/enx', 'ar'],
    ['/en-us', 'ar'],
    ['/english', 'ar'],
    ['', 'ar'],
    [null, 'ar'],
    [undefined, 'ar'],
  ] as const)('reads %p as %p', (pathname, expected) => {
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

  it.each([
    // Root and nested paths
    ['/', 'ar', '/'],
    ['/', 'en', '/en'],
    ['/en', 'ar', '/'],
    ['/en', 'en', '/en'],
    ['/retail', 'ar', '/retail'],
    ['/retail', 'en', '/en/retail'],
    ['/en/dealership', 'ar', '/dealership'],
    ['/en/dealership', 'en', '/en/dealership'],
    // Paths with a hash
    ['/features#pos', 'ar', '/features#pos'],
    ['/features#pos', 'en', '/en/features#pos'],
    ['/en/features#pos', 'ar', '/features#pos'],
    ['/en/features#pos', 'en', '/en/features#pos'],
    ['/en#faq', 'ar', '/#faq'],
    ['/en#faq', 'en', '/en#faq'],
    // Paths with a query string
    ['/features?tab=pos', 'ar', '/features?tab=pos'],
    ['/features?tab=pos', 'en', '/en/features?tab=pos'],
    ['/en/features?tab=pos', 'ar', '/features?tab=pos'],
    ['/en/features?tab=pos', 'en', '/en/features?tab=pos'],
    ['/en?tab=pos', 'ar', '/?tab=pos'],
    ['/en?tab=pos', 'en', '/en?tab=pos'],
  ] as const)('localizes %p for %p to %p', (href, locale, expected) => {
    expect(localizedHref(href, locale)).toBe(expected)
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

  it.each([
    '/',
    '/features',
    '/pricing',
    '/about',
    '/contact',
    '/privacy',
    '/terms',
    '/retail',
    '/restaurant',
    '/supermarket',
    '/auto-service',
    '/dealership',
    '/salon',
    '/en/salon',
    '/en',
    '/en/features',
    '/en/pricing',
    '/en/dealership',
  ])('round-trips %p back to itself', (pathname) => {
    expect(otherLocaleHref(otherLocaleHref(pathname))).toBe(pathname)
  })
})

describe('dirOf', () => {
  it('reads Arabic as right to left', () => {
    expect(dirOf('ar')).toBe('rtl')
    expect(dirOf('en')).toBe('ltr')
  })
})
