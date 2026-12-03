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

  it('still matches a product path', () => {
    expect(matches.test('/pos')).toBe(true)
  })

  it('still matches a tenant workspace path', () => {
    expect(matches.test('/c/acme/pos')).toBe(true)
  })
})
