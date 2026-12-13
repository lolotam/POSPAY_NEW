/** @jest-environment node */

import { config } from '@/middleware'

/**
 * Next applies `config.matcher` with path-to-regexp. The entry
 * `/((?!api|…).*)` compiles to `^\/((?!api|…).*)$`: the leading slash is a
 * literal and the group holds a negative lookahead followed by a greedy
 * match. The equivalent `^/(?!…).*$` form is used here, so the test reads the
 * real pattern out of the middleware instead of repeating it.
 */
const MATCHER_PATTERN = /^\/\(\(\?!([^)]*)\)\.\*\)$/

function matcherRegex(pattern: string): RegExp {
  const segments = MATCHER_PATTERN.exec(pattern)?.[1]
  if (!segments) {
    throw new Error(`Unsupported matcher pattern: ${pattern}`)
  }
  return new RegExp(`^/(?!${segments}).*$`)
}

/** The path segments the matcher keeps away from the middleware. */
function excludedSegments(pattern: string): string[] {
  const segments = MATCHER_PATTERN.exec(pattern)?.[1]
  if (!segments) {
    throw new Error(`Unsupported matcher pattern: ${pattern}`)
  }
  return segments.split('|')
}

describe('middleware matcher', () => {
  const pattern = config.matcher[0]
  const matches = matcherRegex(pattern)

  it('keeps the font files out of the middleware', () => {
    expect(
      matches.test('/fonts/ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-400.woff2'),
    ).toBe(false)
  })

  it('lists the fonts directory among the excluded segments', () => {
    expect(excludedSegments(pattern)).toContain('fonts')
  })

  it.each([
    '/brand/logo-mark.png',
    '/favicon-32x32.png',
    '/android-chrome-192x192.png',
    '/maskable-icon-512x512.png',
    '/apple-touch-icon.png',
    '/mstile-150x150.png',
    '/og-image.png',
    '/robots.txt',
    '/browserconfig.xml',
  ])('keeps the brand file %s out of the middleware', (path) => {
    expect(matches.test(path)).toBe(false)
  })

  // 2026-12-13: the image optimizer fetches /landing/*.webp through the
  // middleware, which redirected it (307) and the optimizer answered 500.
  it('keeps the landing images out of the middleware', () => {
    expect(matches.test('/landing/salon-room.webp')).toBe(false)
  })

  it('still matches the salon landing page', () => {
    expect(matches.test('/salon')).toBe(true)
  })

  it('still matches a product path', () => {
    expect(matches.test('/pos')).toBe(true)
  })

  it('still matches a tenant workspace path', () => {
    expect(matches.test('/c/acme/pos')).toBe(true)
  })
})
