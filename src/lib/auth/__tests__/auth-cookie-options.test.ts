/** @jest-environment node */
/**
 * The scope the NextAuth cookies take from the configured base domain.
 *
 * NextAuth reads the cookies config once at module load, so the scope is
 * decided from the environment. It follows the base domain, not NODE_ENV
 * alone: a production build served on localhost (the local E2E run) must
 * get cookies the browser keeps, or the sign-in fails with MissingCSRF.
 */

import { authCookieScope } from '@/lib/auth/auth-cookie-options'

type CookieScopeCase = {
  name: string
  nodeEnv: NodeJS.ProcessEnv['NODE_ENV']
  baseDomain: string | undefined
  expectedDomain: string | undefined
  expectedSecure: boolean
}

describe('authCookieScope', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each<CookieScopeCase>([
    { name: 'development scopes the cookies to the host without Secure', nodeEnv: 'development', baseDomain: undefined, expectedDomain: undefined, expectedSecure: false },
    { name: 'production on the default base domain shares the cookies with Secure', nodeEnv: 'production', baseDomain: undefined, expectedDomain: '.pospay.systems', expectedSecure: true },
    { name: 'production on localhost scopes the cookies to the host without Secure', nodeEnv: 'production', baseDomain: 'localhost', expectedDomain: undefined, expectedSecure: false },
    { name: 'production on localhost with a port scopes the cookies to the host without Secure', nodeEnv: 'production', baseDomain: 'localhost:3000', expectedDomain: undefined, expectedSecure: false },
    { name: 'production on the loopback address scopes the cookies to the host without Secure', nodeEnv: 'production', baseDomain: '127.0.0.1', expectedDomain: undefined, expectedSecure: false },
    { name: 'production on a configured base domain shares the cookies with Secure', nodeEnv: 'production', baseDomain: 'pospay.test', expectedDomain: '.pospay.test', expectedSecure: true },
    { name: 'production on a base domain written with its scheme shares the cookies with Secure', nodeEnv: 'production', baseDomain: 'https://pospay.systems', expectedDomain: '.pospay.systems', expectedSecure: true },
    { name: 'production on a localhost with a scheme and a port scopes the cookies to the host without Secure', nodeEnv: 'production', baseDomain: 'http://localhost:3000', expectedDomain: undefined, expectedSecure: false },
    { name: 'production on a base domain with a trailing dot shares the cookies with Secure', nodeEnv: 'production', baseDomain: 'pospay.systems.', expectedDomain: '.pospay.systems', expectedSecure: true },
    { name: 'production on localhost with a trailing dot scopes the cookies to the host without Secure', nodeEnv: 'production', baseDomain: 'localhost.', expectedDomain: undefined, expectedSecure: false },
    { name: 'production on a base domain written with spaces and capitals shares the cookies with Secure', nodeEnv: 'production', baseDomain: ' Pospay.Systems ', expectedDomain: '.pospay.systems', expectedSecure: true },
    { name: 'production on a base domain written with a leading dot shares the cookies with Secure', nodeEnv: 'production', baseDomain: '.pospay.systems', expectedDomain: '.pospay.systems', expectedSecure: true },
    { name: 'production on an empty base domain falls back to the default base domain', nodeEnv: 'production', baseDomain: '', expectedDomain: '.pospay.systems', expectedSecure: true },
    { name: 'production on a blank base domain falls back to the default base domain', nodeEnv: 'production', baseDomain: '   ', expectedDomain: '.pospay.systems', expectedSecure: true },
    { name: 'development keeps its host-only scope whatever the base domain says', nodeEnv: 'development', baseDomain: 'pospay.test', expectedDomain: undefined, expectedSecure: false },
  ])('$name', ({ nodeEnv, baseDomain, expectedDomain, expectedSecure }) => {
    jest.replaceProperty(process, 'env', {
      NODE_ENV: nodeEnv,
      NEXT_PUBLIC_BASE_DOMAIN: baseDomain,
    })

    const scope = authCookieScope()

    expect(scope.domain).toBe(expectedDomain)
    expect(scope.secure).toBe(expectedSecure)
  })
})
