/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { THEME_REQUEST_HEADER, resolveServerThemeAttribute } from '../product-theme'

const mockHeaders = jest.fn()
jest.mock('next/headers', () => ({
  headers: async () => mockHeaders(),
  cookies: async () => ({ get: () => undefined }),
}))
jest.mock('next/font/google', () => ({ Inter: () => ({ variable: 'inter-var' }) }))
jest.mock('@/lib/edge-db', () => ({
  edgeDb: { getTenantBySlug: jest.fn(async () => ({ slug: 'demo' })) },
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
      expect({ file: path.basename(file), hasDataTheme: /data-theme=[{"]/.test(tag) }).toEqual({
        file: path.basename(file),
        hasDataTheme: true,
      })
    }
  })
})

describe('middleware forwards the theme decision to the server components', () => {
  async function decide(url: string): Promise<{ value: string | null; listed: boolean }> {
    const { middleware } = await import('@/middleware')
    const host = new URL(url).host
    const response = await middleware(new NextRequest(url, { headers: { host } }))
    return {
      value: response.headers.get(`x-middleware-request-${THEME_REQUEST_HEADER}`),
      listed: (response.headers.get('x-middleware-override-headers') ?? '').includes(THEME_REQUEST_HEADER),
    }
  }

  it.each([
    ['https://app.pospay.systems/account/sites', 'pospay'],
    ['https://app.pospay.systems/login', ''],
  ])('%s forwards "%s"', async (url, expected) => {
    expect(await decide(url)).toEqual({ value: expected, listed: true })
  })

  it('forwards it through the tenant rewrite too', async () => {
    const { middleware } = await import('@/middleware')
    const response = await middleware(
      new NextRequest('https://demo.pospay.systems/inventory', { headers: { host: 'demo.pospay.systems' } }),
    )
    expect(response.headers.get('x-middleware-rewrite')).toContain('/c/demo/inventory')
    expect(response.headers.get(`x-middleware-request-${THEME_REQUEST_HEADER}`)).toBe('pospay')
  })
})

describe('middleware routes and themes on the same host', () => {
  it('uses the forwarded public host when the server hands Next an internal URL', async () => {
    const { middleware } = await import('@/middleware')
    const response = await middleware(
      new NextRequest('http://0.0.0.0:3000/inventory', { headers: { 'x-forwarded-host': 'demo.pospay.systems' } }),
    )
    expect(response.headers.get('x-middleware-rewrite')).toContain('/c/demo/inventory')
    expect(response.headers.get(`x-middleware-request-${THEME_REQUEST_HEADER}`)).toBe('pospay')
  })
})

describe('the root layout renders what the middleware decided', () => {
  async function renderedDataTheme(value: string | null): Promise<unknown> {
    mockHeaders.mockReturnValue({ get: (name: string) => (name === THEME_REQUEST_HEADER ? value : null) })
    const { default: RootLayout } = await import('@/app/layout')
    const html = (await RootLayout({ children: null })) as { props: Record<string, unknown> }
    return html.props['data-theme']
  }

  it('ships data-theme="pospay" for a product request', async () => {
    expect(await renderedDataTheme('pospay')).toBe('pospay')
  })

  it.each([[''], [null]])('ships no data-theme when the decision is %p', async (value) => {
    expect(await renderedDataTheme(value)).toBeUndefined()
  })
})
