/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { PATHNAME_REQUEST_HEADER, resolveServerThemeAttribute } from '../product-theme'

jest.mock('@/lib/edge-db', () => ({
  edgeDb: { getTenantBySlug: jest.fn(async () => null) },
}))

// UI-FONT-SHELL: the font and the link reset hang on `html[data-theme="pospay"]`.
// When only client JavaScript set it, a slow hydration painted the first frame
// with the wrong font and underlined links.
describe('server-rendered product scope', () => {
  it.each([
    ['demo.pospay.systems', '/inventory', 'pospay'],
    ['app.pospay.systems', '/account', 'pospay'],
    ['app.pospay.systems', '/account/sites', 'pospay'],
    ['app.pospay.systems', '/sys-control/tenants', 'pospay'],
    ['www.pospay.systems', '/', 'pospay'],
    ['app.pospay.systems', '/login', undefined],
    ['app.pospay.systems', '/', 'pospay'],
    ['app.pospay.systems', '/accounts', undefined],
  ])('%s %s renders data-theme=%s', (host, pathname, expected) => {
    expect(resolveServerThemeAttribute({ host, pathname })).toBe(expected)
  })

  it('leaves the decision to the browser when the request carries no path', () => {
    expect(resolveServerThemeAttribute({ host: 'demo.pospay.systems', pathname: '' })).toBeUndefined()
  })

  it('reads the first host of a forwarded list and drops the port', () => {
    expect(
      resolveServerThemeAttribute({ host: 'demo.pospay.systems:443, proxy.internal', pathname: '/pos' }),
    ).toBe('pospay')
  })
})

describe('every <html> ships the product scope', () => {
  function htmlFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return entry.name === '__tests__' ? [] : htmlFiles(full)
      return /\.tsx$/.test(entry.name) && /<html[\s>]/.test(fs.readFileSync(full, 'utf8')) ? [full] : []
    })
  }

  it('renders data-theme on every <html> element under src/app', () => {
    const files = htmlFiles(path.join(__dirname, '../../../app'))
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8')
      const tag = source.match(/<html[\s\S]*?>/)?.[0] ?? ''
      expect({ file: path.basename(file), hasDataTheme: tag.includes('data-theme') }).toEqual({
        file: path.basename(file),
        hasDataTheme: true,
      })
    }
  })
})

describe('middleware forwards the path to the server components', () => {
  it('sets the override headers for a product page', async () => {
    const { middleware } = await import('@/middleware')
    const response = await middleware(
      new NextRequest('https://app.pospay.systems/account/sites', { headers: { host: 'app.pospay.systems' } }),
    )
    expect(response.headers.get(`x-middleware-request-${PATHNAME_REQUEST_HEADER}`)).toBe('/account/sites')
    expect(response.headers.get('x-middleware-override-headers')).toContain(PATHNAME_REQUEST_HEADER)
  })
})
