/** @jest-environment node */

import vm from 'node:vm'
import { RESERVED_SUBDOMAINS, buildThemeBootScript } from '@/lib/navigation/product-theme'
import { DEFAULT_LOCALE, dirOf } from '../config'

const LANDING_HOST = 'pospay.systems'

function runBoot({ hostname, pathname, cookie = '', lang }: { hostname: string; pathname: string; cookie?: string; lang?: string }) {
  const documentElement: { lang?: string; dir?: string; dataset: Record<string, string>; classList: { add: () => void } } = {
    lang,
    dataset: {},
    classList: { add: () => undefined },
  }
  const script = buildThemeBootScript({
    enabled: true,
    baseDomain: 'pospay.systems',
    reservedSubdomains: RESERVED_SUBDOMAINS,
    landingHost: LANDING_HOST,
  })
  vm.runInNewContext(script, {
    window: { location: { hostname, pathname }, matchMedia: () => ({ matches: false }) },
    document: { documentElement, cookie },
    localStorage: { getItem: () => null },
  })
  return documentElement
}

describe('boot script: language and direction before the first paint', () => {
  it('sets the default language on a company page without a cookie', () => {
    const root = runBoot({ hostname: 'acme.pospay.systems', pathname: '/dashboard' })
    expect(root.lang).toBe(DEFAULT_LOCALE)
    expect(root.dir).toBe(dirOf(DEFAULT_LOCALE))
    // The product default is Arabic, right to left.
    expect(root.lang).toBe('ar')
    expect(root.dir).toBe('rtl')
  })

  it('sets Arabic right to left from the cookie', () => {
    const root = runBoot({ hostname: 'acme.pospay.systems', pathname: '/dashboard', cookie: 'pp_locale=ar' })
    expect(root.lang).toBe('ar')
    expect(root.dir).toBe('rtl')
  })

  it('follows the pp_locale cookie', () => {
    const root = runBoot({ hostname: 'acme.pospay.systems', pathname: '/dashboard', cookie: 'theme=x; pp_locale=en' })
    expect(root.lang).toBe('en')
    expect(root.dir).toBe('ltr')
  })

  it('keeps an explicit English choice in English, left to right', () => {
    const root = runBoot({ hostname: 'app.pospay.systems', pathname: '/account', cookie: 'pp_locale=en' })
    expect(root.lang).toBe('en')
    expect(root.dir).toBe('ltr')
  })

  it('ignores an unknown cookie value', () => {
    const root = runBoot({ hostname: 'app.pospay.systems', pathname: '/account', cookie: 'pp_locale=fr' })
    expect(root.lang).toBe(DEFAULT_LOCALE)
    // An unusable cookie falls back to Arabic, right to left.
    expect(root.lang).toBe('ar')
    expect(root.dir).toBe('rtl')
  })

  it('leaves the landing site and the design-system preview alone', () => {
    expect(runBoot({ hostname: LANDING_HOST, pathname: '/', cookie: 'pp_locale=en' }).lang).toBeUndefined()
    expect(runBoot({ hostname: LANDING_HOST, pathname: '/en/pricing' }).dir).toBeUndefined()
    expect(runBoot({ hostname: 'app.pospay.systems', pathname: '/design-system' }).lang).toBeUndefined()
  })

  it('treats a landing path on a company subdomain as an app page', () => {
    const root = runBoot({ hostname: 'acme.pospay.systems', pathname: '/pricing', cookie: 'pp_locale=en' })
    expect(root.lang).toBe('en')
  })
})

it.each(['', 'pp_locale=invalid'])('keeps the account language in the document for %s', cookie => {
  expect(runBoot({hostname:'acme.pospay.systems', pathname:'/dashboard', lang:'en', cookie}))
    .toMatchObject({lang:'en', dir:'ltr'})
})
