/** @jest-environment node */

import { appHref, resolveAppOrigin } from '@/components/landing/shell/app'

const originalAppDomain = process.env.NEXT_PUBLIC_APP_DOMAIN

function setAppDomain(value: string | undefined) {
  if (value === undefined) {
    delete process.env.NEXT_PUBLIC_APP_DOMAIN
    return
  }
  process.env.NEXT_PUBLIC_APP_DOMAIN = value
}

describe('appHref', () => {
  afterEach(() => setAppDomain(originalAppDomain))

  it.each([
    // A bare host gets https.
    ['app.pospay.systems', 'https://app.pospay.systems'],
    [' app.pospay.systems ', 'https://app.pospay.systems'],
    // A scheme the deployment wrote is kept, and never doubled.
    ['https://app.pospay.systems', 'https://app.pospay.systems'],
    ['http://app.pospay.systems', 'http://app.pospay.systems'],
    // A trailing slash, a path and a port never reach the link.
    ['app.pospay.systems/', 'https://app.pospay.systems'],
    ['https://app.pospay.systems/', 'https://app.pospay.systems'],
    ['https://app.pospay.systems/register', 'https://app.pospay.systems'],
    // A local host speaks http, whatever NODE_ENV says.
    ['localhost:3000', 'http://localhost:3000'],
    ['127.0.0.1:3000', 'http://127.0.0.1:3000'],
    ['http://localhost:3000', 'http://localhost:3000'],
  ])('reads NEXT_PUBLIC_APP_DOMAIN=%p as %p', (configured, expected) => {
    setAppDomain(configured)

    expect(resolveAppOrigin()).toBe(expected)
    expect(appHref('/register')).toBe(`${expected}/register`)
  })

  it.each([undefined, '', '   '])('names no origin when NEXT_PUBLIC_APP_DOMAIN is %p', (configured) => {
    setAppDomain(configured)

    expect(resolveAppOrigin()).toBe('')
    // The link stays relative, so it points at the host the visitor is on.
    expect(appHref('/register')).toBe('/register')
  })

  it('never builds a double scheme or a double slash', () => {
    for (const configured of [
      'https://app.pospay.systems',
      'https://app.pospay.systems/',
      'app.pospay.systems/',
      '//app.pospay.systems',
      'localhost:3000',
    ]) {
      setAppDomain(configured)
      const href = appHref('/register')

      expect(href).not.toMatch(/https?:\/\/https?:/i)
      expect(href).not.toContain('//register')
    }
  })

  it('keeps the origin even when the build runs in production mode', () => {
    const originalNodeEnv = process.env.NODE_ENV
    setAppDomain('localhost:3000')
    Object.defineProperty(process.env, 'NODE_ENV', { value: 'production', configurable: true })

    try {
      expect(appHref('/login')).toBe('http://localhost:3000/login')
    } finally {
      Object.defineProperty(process.env, 'NODE_ENV', { value: originalNodeEnv, configurable: true })
    }
  })
})
