import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Regression guard for the offline Google Fonts closure mock
 * (`e2e/scripts/closure-google-fonts-mock.cjs`, wired through
 * `NEXT_FONT_GOOGLE_MOCKED_RESPONSES` in `e2e/salon-closure.config.ts`).
 *
 * Next.js `require()`s that file at build time and looks up `mockFile[url]`
 * for every css2 URL `next/font/google` requests; an unknown URL must throw
 * `CLOSURE_UNSUPPORTED_GOOGLE_FONT_MOCK` so a closure build fails closed with
 * zero outbound traffic (033 OQ-07/T065 boundary).
 *
 * The configured faces are parsed from the `src/app/account/account-fonts.ts`
 * SOURCE instead of importing it: importing would invoke `next/font/google`
 * and try to fetch live font data, which this suite must never do.
 */

const ACCOUNT_FONTS_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/app/account/account-fonts.ts'),
  'utf8',
)

const CONFIGURED = [
  ...ACCOUNT_FONTS_SOURCE.matchAll(
    /=\s*([A-Za-z_]+)\(\{[\s\S]*?weight:\s*\[([^\]]*)\][\s\S]*?\}\)/g,
  ),
].map((match) => ({
  family: match[1].replaceAll('_', '+'),
  weights: [...match[2].matchAll(/'(\d{3})'/g)].map((weight) => weight[1]),
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the closure mock is a build-time CJS fixture without type declarations
const googleFontsMock = require('../../../e2e/scripts/closure-google-fonts-mock.cjs') as Record<string, string>

const INTER_URL = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap'
const INTER_WEIGHTS = ['400', '500', '600', '700']
const FAIL_CLOSED_MESSAGE = 'CLOSURE_UNSUPPORTED_GOOGLE_FONT_MOCK'

function css2Url(family: string, weights: string[]): string {
  return `https://fonts.googleapis.com/css2?family=${family}:wght@${weights.join(';')}&display=swap`
}

function expectServedFace(url: string, family: string, weights: string[]): void {
  const css = googleFontsMock[url]
  expect(typeof css).toBe('string')
  // Local only: the closure transport guard requires every `src:` to be a
  // local(...) lookup and forbids any remote url token in the payload.
  expect(css).not.toMatch(/url\s*\(/)
  expect(css).not.toMatch(/https?:\/\//)
  expect(css).toContain('local(')
  expect(css).toContain(`font-family: '${family}';`)
  const servedWeights = [...css.matchAll(/font-weight:\s*(\d{3});/g)].map((m) => m[1])
  expect(servedWeights.sort()).toEqual([...weights].sort())
}

describe('salon closure Google Fonts offline mock', () => {
  test('account-fonts.ts configures exactly seven non-Inter families', () => {
    expect(CONFIGURED.map((face) => face.family)).toEqual([
      'Cairo', 'Plus+Jakarta+Sans', 'Tajawal', 'Outfit', 'Alexandria', 'Space+Grotesk', 'IBM+Plex+Mono',
    ])
  })

  test('every configured account face and weight is served from the local mock', () => {
    expect(CONFIGURED).toHaveLength(7)
    for (const face of CONFIGURED) {
      expect(face.weights.length).toBeGreaterThan(0)
      expectServedFace(css2Url(face.family, face.weights), face.family.replace(/\+/g, ' '), face.weights)
    }
  })

  test('Inter stays served with its four configured weights', () => {
    expectServedFace(INTER_URL, 'Inter', INTER_WEIGHTS)
  })

  test('unknown Google Fonts URL fails closed', () => {
    expect(() => googleFontsMock['https://fonts.googleapis.com/css2?family=NotARealFont:wght@400&display=swap'])
      .toThrow(FAIL_CLOSED_MESSAGE)
    expect(() => googleFontsMock['https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap'])
      .toThrow(FAIL_CLOSED_MESSAGE)
  })

  test('unknown weight values fail closed for every served family', () => {
    const faces = [...CONFIGURED.map((f) => ({ family: f.family, weights: f.weights })), { family: 'Inter', weights: INTER_WEIGHTS }]
    for (const face of faces) {
      // An added weight and a dropped weight both miss the exact registered key.
      expect(() => googleFontsMock[css2Url(face.family, ['200', ...face.weights])]).toThrow(FAIL_CLOSED_MESSAGE)
      expect(() => googleFontsMock[css2Url(face.family, face.weights.slice(0, -1))]).toThrow(FAIL_CLOSED_MESSAGE)
    }
  })
})
