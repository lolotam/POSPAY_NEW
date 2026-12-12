/** @jest-environment node */

import vm from 'node:vm'
import {
  isPhase2Enabled,
  DEFAULT_BASE_DOMAIN,
  LANDING_PATHS,
  RESERVED_SUBDOMAINS,
  buildThemeBootScript,
  isLandingPath,
  isPospayThemeRoute,
  normalizeLandingHost,
  resolveBaseDomain,
  resolveLandingHost,
} from '@/lib/navigation/product-theme'

interface RouteCase {
  label: string
  host: string
  pathname: string
  enabled: boolean
  baseDomain: string
  expected: boolean
}

const ROUTE_CASES: RouteCase[] = [
  // Preview routes are always scoped regardless of the Phase 2 flag
  {
    label: '/design-system with flag off',
    host: 'localhost:3000',
    pathname: '/design-system',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: '/design-system with flag on',
    host: 'localhost:3000',
    pathname: '/design-system',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: '/design-system/x with flag off',
    host: 'localhost:3000',
    pathname: '/design-system/x',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: '/design-system/x with flag on',
    host: 'localhost:3000',
    pathname: '/design-system/x',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },

  // Flag disabled blocks product paths and tenant subdomains
  {
    label: '/c/acme/pos with flag off',
    host: 'localhost:3000',
    pathname: '/c/acme/pos',
    enabled: false,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: '/sys-control with flag off',
    host: 'localhost:3000',
    pathname: '/sys-control',
    enabled: false,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: 'tenant host acme.localhost with flag off',
    host: 'acme.localhost',
    pathname: '/',
    enabled: false,
    baseDomain: 'localhost',
    expected: false,
  },

  // Flag enabled allows product paths
  {
    label: '/c/acme with flag on',
    host: 'localhost:3000',
    pathname: '/c/acme',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: '/c/acme/pos with flag on',
    host: 'localhost:3000',
    pathname: '/c/acme/pos',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: '/c/a with flag on',
    host: 'localhost:3000',
    pathname: '/c/a',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: '/c/ without a slug with flag on',
    host: 'localhost:3000',
    pathname: '/c/',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: '/c//pos without a slug with flag on',
    host: 'localhost:3000',
    pathname: '/c//pos',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: '/sys-control with flag on',
    host: 'localhost:3000',
    pathname: '/sys-control',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: '/sys-control/users with flag on',
    host: 'localhost:3000',
    pathname: '/sys-control/users',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },

  // Segment boundaries must not match prefix lookalikes
  {
    label: '/cars with flag on',
    host: 'localhost:3000',
    pathname: '/cars',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: '/c with flag on',
    host: 'localhost:3000',
    pathname: '/c',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: '/account/companies/new with flag on',
    host: 'localhost:3000',
    pathname: '/account/companies/new',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: '/account with flag off',
    host: 'localhost:3000',
    pathname: '/account',
    enabled: false,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: '/accounts with flag on',
    host: 'localhost:3000',
    pathname: '/accounts',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: '/sys-controller with flag on',
    host: 'localhost:3000',
    pathname: '/sys-controller',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: '/design-systems with flag on',
    host: 'localhost:3000',
    pathname: '/design-systems',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },

  // Hosts with flag enabled and baseDomain pospay.systems
  {
    label: 'acme.pospay.systems on a landing path',
    host: 'acme.pospay.systems',
    pathname: '/',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'ACME.POSPAY.SYSTEMS:443 on a landing path',
    host: 'ACME.POSPAY.SYSTEMS:443',
    pathname: '/',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'www.pospay.systems (reserved) on a landing path',
    host: 'www.pospay.systems',
    pathname: '/',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'www.pospay.systems (reserved) on a product path',
    host: 'www.pospay.systems',
    pathname: '/pos',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: false,
  },
  {
    label: 'app.pospay.systems (reserved) on a landing path',
    host: 'app.pospay.systems',
    pathname: '/',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'app.pospay.systems (reserved) on the login page',
    host: 'app.pospay.systems',
    pathname: '/login',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: false,
  },
  {
    label: 'api.pospay.systems (reserved) on a landing path',
    host: 'api.pospay.systems',
    pathname: '/',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'pospay.systems (apex domain) on a landing path',
    host: 'pospay.systems',
    pathname: '/',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'pospay.systems (apex domain) on a product path',
    host: 'pospay.systems',
    pathname: '/pos',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: false,
  },
  {
    label: 'evil-pospay.systems on a landing path',
    host: 'evil-pospay.systems',
    pathname: '/',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'evil-pospay.systems on a product path',
    host: 'evil-pospay.systems',
    pathname: '/pos',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: false,
  },
  {
    label: 'acme.pospay.systems.evil.com on a landing path',
    host: 'acme.pospay.systems.evil.com',
    pathname: '/',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'acme.pospay.systems.evil.com on a product path',
    host: 'acme.pospay.systems.evil.com',
    pathname: '/pos',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: false,
  },

  // The landing paths carry the scope whatever the Phase 2 flag says
  {
    label: 'landing root with flag on',
    host: 'localhost:3000',
    pathname: '/',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'landing root with flag off',
    host: 'localhost:3000',
    pathname: '/',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'landing features page with flag off',
    host: 'localhost:3000',
    pathname: '/features',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'landing pricing page with a trailing slash',
    host: 'localhost:3000',
    pathname: '/pricing/',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'English landing root with flag off',
    host: 'localhost:3000',
    pathname: '/en',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'English landing page with flag off',
    host: 'localhost:3000',
    pathname: '/en/features',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'English landing pricing with flag off',
    host: 'localhost:3000',
    pathname: '/en/pricing',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'English landing dealership with flag off',
    host: 'localhost:3000',
    pathname: '/en/dealership',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'Arabic landing retail with flag off',
    host: 'localhost:3000',
    pathname: '/retail',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'Arabic landing privacy with flag off',
    host: 'localhost:3000',
    pathname: '/privacy',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'English landing terms with flag off',
    host: 'localhost:3000',
    pathname: '/en/terms',
    enabled: false,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'a landing path below a landing path is not a landing path',
    host: 'localhost:3000',
    pathname: '/features/x',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: 'a path that only looks like the English prefix is not a landing path',
    host: 'localhost:3000',
    pathname: '/enx',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: 'the English prefix with an unknown page is not a landing path',
    host: 'localhost:3000',
    pathname: '/en/unknown',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: 'near-miss /features-old is not a landing path',
    host: 'localhost:3000',
    pathname: '/features-old',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: 'near-miss /retailer is not a landing path',
    host: 'localhost:3000',
    pathname: '/retailer',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: 'app /login is not a landing path',
    host: 'localhost:3000',
    pathname: '/login',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
  {
    label: 'app /account is a product path, not a landing path',
    host: 'localhost:3000',
    pathname: '/account',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },

  // Hosts with flag enabled and baseDomain localhost
  {
    label: 'acme.localhost:3000',
    host: 'acme.localhost:3000',
    pathname: '/',
    enabled: true,
    baseDomain: 'localhost',
    expected: true,
  },
  {
    label: 'localhost:3000 on a product path',
    host: 'localhost:3000',
    pathname: '/pos',
    enabled: true,
    baseDomain: 'localhost',
    expected: false,
  },
]

interface SandboxOptions {
  hostname: string
  pathname: string
  storedTheme?: string | null
  prefersDark?: boolean
  throwOnStorage?: boolean
}

function runBootScript(script: string, options: SandboxOptions) {
  const classes = new Set<string>()
  const dataset: Record<string, string | undefined> = {}

  const documentElement = {
    classList: {
      add: (...tokens: string[]) => {
        for (const token of tokens) {
          classes.add(token)
        }
      },
    },
    dataset,
  }

  const localStorageStub = {
    getItem: () => {
      if (options.throwOnStorage) {
        throw new Error('SecurityError: storage blocked')
      }
      return options.storedTheme ?? null
    },
  }

  const windowStub = {
    location: {
      hostname: options.hostname,
      pathname: options.pathname,
    },
    matchMedia: (query: string) => ({
      matches: Boolean(options.prefersDark),
      media: query,
    }),
  }

  vm.runInNewContext(script, {
    window: windowStub,
    document: { documentElement },
    localStorage: localStorageStub,
  })

  return { classes, dataset }
}

describe('isPhase2Enabled', () => {
  it.each([
    [undefined, true],
    ['', true],
    ['1', true],
    ['true', true],
    ['0', false],
    [' 0 ', false],
  ])('treats NEXT_PUBLIC_POSPAY_PHASE2=%p as enabled=%p', (value, expected) => {
    expect(isPhase2Enabled(value)).toBe(expected)
  })
})

describe('isPospayThemeRoute', () => {
  it.each(ROUTE_CASES)(
    '$label -> $expected',
    ({ host, pathname, enabled, baseDomain, expected }) => {
      expect(
        isPospayThemeRoute({
          host,
          pathname,
          enabled,
          baseDomain,
          reservedSubdomains: RESERVED_SUBDOMAINS,
          // The table describes every host, so it never reads the environment.
          landingHost: null,
        }),
      ).toBe(expected)
    },
  )
})

/** A landing host whose label in front of the base domain is not reserved. */
const CONFIGURED_LANDING_HOST = 'marketing.pospay.systems'

interface LandingHostCase {
  label: string
  /** The host as the browser reports it, without a port. */
  host: string
  pathname: string
  enabled: boolean
  baseDomain: string
  expected: boolean
}

const LANDING_HOST_CASES: LandingHostCase[] = [
  {
    label: 'the landing host on a landing path with the flag off',
    host: CONFIGURED_LANDING_HOST,
    pathname: '/en',
    enabled: false,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'the landing host on a landing path with the flag on',
    host: CONFIGURED_LANDING_HOST,
    pathname: '/en',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'the landing host on a path that is not a landing path',
    host: CONFIGURED_LANDING_HOST,
    pathname: '/pos',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: false,
  },
  {
    label: 'the landing host on a tenant workspace path',
    host: CONFIGURED_LANDING_HOST,
    pathname: '/c/acme',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'the landing host on the super admin path',
    host: CONFIGURED_LANDING_HOST,
    pathname: '/sys-control',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'a real tenant host on a landing path is still a tenant',
    host: 'acme.pospay.systems',
    pathname: '/',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'a real tenant host on a product path is still scoped',
    host: 'acme.pospay.systems',
    pathname: '/pos',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
  {
    label: 'a real tenant host is still unscoped with the flag off',
    host: 'acme.pospay.systems',
    pathname: '/pos',
    enabled: false,
    baseDomain: 'pospay.systems',
    expected: false,
  },
  {
    label: 'a host below the landing host is still a tenant',
    host: `x.${CONFIGURED_LANDING_HOST}`,
    pathname: '/pos',
    enabled: true,
    baseDomain: 'pospay.systems',
    expected: true,
  },
]

describe('the configured landing host', () => {
  it.each(LANDING_HOST_CASES)(
    'the function reads $label -> $expected',
    ({ host, pathname, enabled, baseDomain, expected }) => {
      expect(
        isPospayThemeRoute({
          host,
          pathname,
          enabled,
          baseDomain,
          reservedSubdomains: RESERVED_SUBDOMAINS,
          landingHost: CONFIGURED_LANDING_HOST,
        }),
      ).toBe(expected)
    },
  )

  it('reads the landing host with a port and in capitals as the landing host', () => {
    expect(
      isPospayThemeRoute({
        host: 'MARKETING.Pospay.Systems:3000',
        pathname: '/en',
        enabled: false,
        baseDomain: 'pospay.systems',
        reservedSubdomains: RESERVED_SUBDOMAINS,
        landingHost: CONFIGURED_LANDING_HOST,
      }),
    ).toBe(true)
  })

  it.each(LANDING_HOST_CASES)(
    'the boot script reads $label -> $expected',
    ({ host, pathname, enabled, baseDomain, expected }) => {
      const script = buildThemeBootScript({
        enabled,
        baseDomain,
        reservedSubdomains: RESERVED_SUBDOMAINS,
        landingHost: CONFIGURED_LANDING_HOST,
      })

      const { dataset } = runBootScript(script, { hostname: host, pathname })

      expect(dataset.theme === 'pospay').toBe(expected)
    },
  )
})

describe('resolveLandingHost', () => {
  const originalLandingDomain = process.env.NEXT_PUBLIC_LANDING_DOMAIN

  afterEach(() => {
    if (originalLandingDomain === undefined) {
      delete process.env.NEXT_PUBLIC_LANDING_DOMAIN
    } else {
      process.env.NEXT_PUBLIC_LANDING_DOMAIN = originalLandingDomain
    }
  })

  it('returns null when NEXT_PUBLIC_LANDING_DOMAIN is unset', () => {
    delete process.env.NEXT_PUBLIC_LANDING_DOMAIN
    expect(resolveLandingHost()).toBeNull()
  })

  it('returns null when NEXT_PUBLIC_LANDING_DOMAIN is blank', () => {
    process.env.NEXT_PUBLIC_LANDING_DOMAIN = '   '
    expect(resolveLandingHost()).toBeNull()
  })

  it.each([
    ['marketing.pospay.systems', 'marketing.pospay.systems'],
    [' Marketing.Pospay.Systems ', 'marketing.pospay.systems'],
    ['marketing.pospay.systems:3000', 'marketing.pospay.systems'],
    ['https://marketing.pospay.systems', 'marketing.pospay.systems'],
    ['http://marketing.pospay.systems/en', 'marketing.pospay.systems'],
  ])('reads %p as %p', (configured, expected) => {
    process.env.NEXT_PUBLIC_LANDING_DOMAIN = configured
    expect(resolveLandingHost()).toBe(expected)
  })
})

describe('normalizeLandingHost', () => {
  it.each([
    [null, null],
    [undefined, null],
    ['', null],
    ['   ', null],
    ['marketing.pospay.systems', 'marketing.pospay.systems'],
    [' Marketing.Pospay.Systems ', 'marketing.pospay.systems'],
    ['marketing.pospay.systems:3000', 'marketing.pospay.systems'],
    ['https://marketing.pospay.systems', 'marketing.pospay.systems'],
    ['http://marketing.pospay.systems/en', 'marketing.pospay.systems'],
    ['MARKETING.POSPAY.SYSTEMS', 'marketing.pospay.systems'],
  ])('reads %p as %p', (value, expected) => {
    expect(normalizeLandingHost(value)).toBe(expected)
  })
})

/**
 * An override that reaches either entry point unnormalised would make the two
 * disagree: the boot script lowercases it and applies the scope, while the
 * function compares the raw value and treats the host as a tenant.
 */
const LANDING_HOST_OVERRIDES: readonly string[] = [
  'Marketing.PosPay.Test',
  '  Marketing.PosPay.Test  ',
  'https://Marketing.PosPay.Test',
  'Marketing.PosPay.Test:3000',
  'https://Marketing.PosPay.Test:3000/en',
]

describe('an explicit landing-host override', () => {
  it.each(LANDING_HOST_OVERRIDES)(
    'the function and the boot script agree on %p',
    (override) => {
      const expected = isPospayThemeRoute({
        host: 'marketing.pospay.test',
        pathname: '/en',
        enabled: false,
        baseDomain: 'pospay.test',
        reservedSubdomains: RESERVED_SUBDOMAINS,
        landingHost: override,
      })

      // The host is the configured landing host, so it is never a tenant and
      // the landing path carries the scope even with the flag off.
      expect(expected).toBe(true)

      const script = buildThemeBootScript({
        enabled: false,
        baseDomain: 'pospay.test',
        reservedSubdomains: RESERVED_SUBDOMAINS,
        landingHost: override,
      })

      const { dataset } = runBootScript(script, {
        hostname: 'marketing.pospay.test',
        pathname: '/en',
      })

      expect(dataset.theme === 'pospay').toBe(expected)
    },
  )

  it.each(LANDING_HOST_OVERRIDES)(
    'a path that is not a landing path stays unscoped with the flag off for %p',
    (override) => {
      const expected = isPospayThemeRoute({
        host: 'marketing.pospay.test',
        pathname: '/pos',
        enabled: false,
        baseDomain: 'pospay.test',
        reservedSubdomains: RESERVED_SUBDOMAINS,
        landingHost: override,
      })

      expect(expected).toBe(false)

      const script = buildThemeBootScript({
        enabled: false,
        baseDomain: 'pospay.test',
        reservedSubdomains: RESERVED_SUBDOMAINS,
        landingHost: override,
      })

      const { dataset } = runBootScript(script, {
        hostname: 'marketing.pospay.test',
        pathname: '/pos',
      })

      expect(dataset.theme === 'pospay').toBe(expected)
    },
  )
})

describe('isLandingPath', () => {
  it.each([
    ['/', true],
    ['/features', true],
    ['/pricing', true],
    ['/about', true],
    ['/contact', true],
    ['/privacy', true],
    ['/terms', true],
    ['/retail', true],
    ['/restaurant', true],
    ['/supermarket', true],
    ['/auto-service', true],
    ['/dealership', true],
    ['/salon', true],
    ['/en/salon', true],
    ['/features/', true],
    ['/en', true],
    ['/en/', true],
    ['/en/features', true],
    ['/en/auto-service', true],
    ['/en/features/', true],
    ['/features/x', false],
    ['/features-old', false],
    ['/retailer', false],
    ['/enx', false],
    ['/english', false],
    ['/en/unknown', false],
    ['/en/retailer', false],
    ['/en/features-old', false],
    ['/en/login', false],
    ['/unknown', false],
    ['/en/features/x', false],
    ['/c/acme', false],
    ['/login', false],
    ['/account', false],
    ['/sys-control', false],
  ])('reads %p as %p', (pathname, expected) => {
    expect(isLandingPath(pathname)).toBe(expected)
  })

  it('covers every landing path of the shared list in both Arabic and English', () => {
    for (const path of LANDING_PATHS) {
      expect(isLandingPath(path)).toBe(true)
      const enPath = path === '/' ? '/en' : `/en${path}`
      expect(isLandingPath(enPath)).toBe(true)
    }
  })
})

describe('buildThemeBootScript', () => {
  it.each(ROUTE_CASES)(
    'matches isPospayThemeRoute parity for $label',
    ({ host, pathname, enabled, baseDomain }) => {
      const expected = isPospayThemeRoute({
        host,
        pathname,
        enabled,
        baseDomain,
        reservedSubdomains: RESERVED_SUBDOMAINS,
      })

      const script = buildThemeBootScript({
        enabled,
        baseDomain,
        reservedSubdomains: RESERVED_SUBDOMAINS,
      })

      // Browser window.location.hostname excludes the port.
      const hostname = host.split(':')[0]
      const { dataset } = runBootScript(script, { hostname, pathname })

      expect(dataset.theme === 'pospay').toBe(expected)
    },
  )

  it('applies dark class when localStorage.theme is dark', () => {
    const script = buildThemeBootScript({
      enabled: false,
      baseDomain: 'localhost',
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })

    const { classes } = runBootScript(script, {
      hostname: 'localhost',
      pathname: '/',
      storedTheme: 'dark',
      prefersDark: false,
    })

    expect(classes.has('dark')).toBe(true)
    expect(classes.has('light')).toBe(false)
  })

  it('applies dark class when localStorage.theme is system and matchMedia is true', () => {
    const script = buildThemeBootScript({
      enabled: false,
      baseDomain: 'localhost',
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })

    const { classes } = runBootScript(script, {
      hostname: 'localhost',
      pathname: '/',
      storedTheme: 'system',
      prefersDark: true,
    })

    expect(classes.has('dark')).toBe(true)
    expect(classes.has('light')).toBe(false)
  })

  it('follows matchMedia dark preference when localStorage.theme is missing', () => {
    const script = buildThemeBootScript({
      enabled: false,
      baseDomain: 'localhost',
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })

    const { classes } = runBootScript(script, {
      hostname: 'localhost',
      pathname: '/',
      storedTheme: null,
      prefersDark: true,
    })

    expect(classes.has('dark')).toBe(true)
    expect(classes.has('light')).toBe(false)
  })

  it('follows matchMedia light preference when localStorage.theme is missing', () => {
    const script = buildThemeBootScript({
      enabled: false,
      baseDomain: 'localhost',
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })

    const { classes } = runBootScript(script, {
      hostname: 'localhost',
      pathname: '/',
      storedTheme: null,
      prefersDark: false,
    })

    expect(classes.has('light')).toBe(true)
    expect(classes.has('dark')).toBe(false)
  })

  it('still applies dataset.theme when localStorage.getItem throws', () => {
    const script = buildThemeBootScript({
      enabled: true,
      baseDomain: 'pospay.systems',
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })

    const { classes, dataset } = runBootScript(script, {
      hostname: 'acme.pospay.systems',
      pathname: '/',
      throwOnStorage: true,
    })

    expect(classes.size).toBe(0)
    expect(dataset.theme).toBe('pospay')
  })

  it('safely embeds quotes in reservedSubdomains and runs without syntax error', () => {
    const script = buildThemeBootScript({
      enabled: true,
      baseDomain: 'pospay.systems',
      reservedSubdomains: ['bad"sub', "bad'sub", ...RESERVED_SUBDOMAINS],
    })

    const { dataset } = runBootScript(script, {
      hostname: 'acme.pospay.systems',
      pathname: '/',
    })

    expect(dataset.theme).toBe('pospay')
  })

  it('escapes </script> in embedded config so it cannot break out of an HTML script tag', () => {
    const script = buildThemeBootScript({
      enabled: true,
      baseDomain: 'pospay.systems',
      reservedSubdomains: ['evil</script><script>alert(1)</script>'],
    })

    expect(script).not.toMatch(/<\/script/i)

    const { dataset } = runBootScript(script, {
      hostname: 'acme.pospay.systems',
      pathname: '/',
    })
    expect(dataset.theme).toBe('pospay')
  })
})

describe('resolveBaseDomain', () => {
  const originalBaseDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN

  afterEach(() => {
    if (originalBaseDomain === undefined) {
      delete process.env.NEXT_PUBLIC_BASE_DOMAIN
    } else {
      process.env.NEXT_PUBLIC_BASE_DOMAIN = originalBaseDomain
    }
  })

  it('falls back to the shared default when NEXT_PUBLIC_BASE_DOMAIN is unset', () => {
    delete process.env.NEXT_PUBLIC_BASE_DOMAIN
    expect(DEFAULT_BASE_DOMAIN).toBe('pospay.systems')
    expect(resolveBaseDomain()).toBe('pospay.systems')
  })

  it('trims and lowercases configured NEXT_PUBLIC_BASE_DOMAIN', () => {
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'Pospay.Systems '
    expect(resolveBaseDomain()).toBe('pospay.systems')
  })

  it('drops the port from configured NEXT_PUBLIC_BASE_DOMAIN', () => {
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'pospay.systems:3000'
    expect(resolveBaseDomain()).toBe('pospay.systems')
  })

  it('returns localhost when NEXT_PUBLIC_BASE_DOMAIN is localhost', () => {
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'localhost'
    expect(resolveBaseDomain()).toBe('localhost')
  })
})

describe('tenant hosts on the default base domain', () => {
  const originalBaseDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN

  afterEach(() => {
    if (originalBaseDomain === undefined) {
      delete process.env.NEXT_PUBLIC_BASE_DOMAIN
    } else {
      process.env.NEXT_PUBLIC_BASE_DOMAIN = originalBaseDomain
    }
  })

  it('scopes a tenant host when NEXT_PUBLIC_BASE_DOMAIN is unset', () => {
    delete process.env.NEXT_PUBLIC_BASE_DOMAIN

    const baseDomain = resolveBaseDomain()
    expect(baseDomain).toBe('pospay.systems')

    const expected = isPospayThemeRoute({
      host: 'acme.pospay.systems',
      pathname: '/pos',
      enabled: true,
      baseDomain,
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })
    expect(expected).toBe(true)

    // The boot script has to reach the same verdict on the same host.
    const script = buildThemeBootScript({
      enabled: true,
      baseDomain,
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })
    const { dataset } = runBootScript(script, {
      hostname: 'acme.pospay.systems',
      pathname: '/pos',
    })
    expect(dataset.theme === 'pospay').toBe(expected)
  })
})
