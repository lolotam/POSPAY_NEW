'use strict'

// Next.js (`NEXT_FONT_GOOGLE_MOCKED_RESPONSES`) does:
//   const mockFile = require(process.env.NEXT_FONT_GOOGLE_MOCKED_RESPONSES)
//   const mockedResponse = mockFile[url]
// `findFontFilesInCss` scans /src: url\((.+?)\)/, so every CSS payload here uses
// only `local(...)` sources and never contains a remote url token. This keeps the
// closure transport guard 100% zero-egress.

const INTER_CSS_URL =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap'
const INTER_WEIGHTS = ['400', '500', '600', '700']
const UNSUPPORTED_GOOGLE_FONT_ERROR =
  'CLOSURE_UNSUPPORTED_GOOGLE_FONT_MOCK: unsupported Google Fonts URL; add an explicit offline mock entry in e2e/scripts/closure-google-fonts-mock.cjs'

function buildFontFaceCss(family, weights, localSources) {
  return weights
    .map(function (weight) {
      return [
        '/* latin */',
        '@font-face {',
        `  font-family: '${family}';`,
        '  font-style: normal;',
        `  font-weight: ${weight};`,
        '  font-display: swap;',
        `  src: ${localSources};`,
        '}',
        '',
      ].join('\n')
    })
    .join('\n')
}

const ACCOUNT_FACES = [
  {
    url: 'https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&display=swap',
    family: 'Cairo',
    weights: ['400', '500', '600', '700', '800'],
  },
  {
    url: 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap',
    family: 'Plus Jakarta Sans',
    weights: ['400', '500', '600', '700'],
  },
  {
    url: 'https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap',
    family: 'Tajawal',
    weights: ['400', '500', '700', '800'],
  },
  {
    url: 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&display=swap',
    family: 'Outfit',
    weights: ['400', '500', '600', '700'],
  },
  {
    url: 'https://fonts.googleapis.com/css2?family=Alexandria:wght@400;500;600;700;800&display=swap',
    family: 'Alexandria',
    weights: ['400', '500', '600', '700', '800'],
  },
  {
    url: 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&display=swap',
    family: 'Space Grotesk',
    weights: ['500', '600', '700'],
  },
  {
    url: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&display=swap',
    family: 'IBM Plex Mono',
    weights: ['400', '500', '600'],
  },
]

const target = Object.create(null)
target[INTER_CSS_URL] = buildFontFaceCss(
  'Inter',
  INTER_WEIGHTS,
  "local('Inter'), local('Arial')",
)
for (const face of ACCOUNT_FACES) {
  target[face.url] = buildFontFaceCss(
    face.family,
    face.weights,
    `local('${face.family}'), local('Arial')`,
  )
}

const googleFontsMock = new Proxy(target, {
  get(t, prop, receiver) {
    if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(t, prop)) {
      return t[prop]
    }
    if (typeof prop === 'string' && prop.startsWith('https://fonts.googleapis.com/')) {
      throw new Error(UNSUPPORTED_GOOGLE_FONT_ERROR)
    }
    return Reflect.get(t, prop, receiver)
  },
  has(t, prop) {
    return Reflect.has(t, prop)
  },
})

module.exports = googleFontsMock
