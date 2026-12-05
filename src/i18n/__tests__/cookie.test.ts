import { clearLocaleCookie, readLocaleCookie, writeLocaleCookie } from '../cookie'
import { broadcastAuthEvent } from '@/lib/auth/events'

/** Captures what the code assigns to document.cookie (jsdom drops foreign domains). */
function captureCookieWrites() {
  const writes: string[] = []
  const spy = jest.spyOn(document, 'cookie', 'set').mockImplementation((value: string) => {
    writes.push(value)
  })
  return { writes, restore: () => spy.mockRestore() }
}

describe('locale cookie', () => {
  it('is shared across pospay.systems subdomains, secure, for a year', () => {
    const { writes, restore } = captureCookieWrites()
    writeLocaleCookie('ar', 'acme.pospay.systems')
    restore()
    expect(writes[0]).toContain('pp_locale=ar')
    expect(writes[0]).toContain('domain=.pospay.systems')
    expect(writes[0]).toContain('secure')
    expect(writes[0]).toContain(`max-age=${60 * 60 * 24 * 365}`)
  })

  it('stays host-only in development', () => {
    const { writes, restore } = captureCookieWrites()
    writeLocaleCookie('en', 'localhost')
    restore()
    expect(writes[0]).not.toContain('domain=')
  })

  it('clears on the same domain it was set on', () => {
    const { writes, restore } = captureCookieWrites()
    clearLocaleCookie('app.pospay.systems')
    restore()
    expect(writes[0]).toMatch(/^pp_locale=;/)
    expect(writes[0]).toContain('max-age=0')
    expect(writes[0]).toContain('domain=.pospay.systems')
  })

  it('reads the value among other cookies', () => {
    expect(readLocaleCookie('theme=dark; pp_locale=en; x=1')).toBe('en')
    expect(readLocaleCookie('theme=dark')).toBeNull()
  })

  it('is cleared by every company sign-out, and kept by an account sign-out', () => {
    document.cookie = 'pp_locale=ar; path=/'
    broadcastAuthEvent('logout', 'account')
    expect(readLocaleCookie()).toBe('ar')
    broadcastAuthEvent('logout', 'company')
    expect(readLocaleCookie()).not.toBe('ar')
  })
})
