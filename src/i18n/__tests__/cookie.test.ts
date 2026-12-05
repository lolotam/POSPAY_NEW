import { clearLocaleCookie, markLocaleChosen, readLocaleCookie, writeLocaleCookie } from '../cookie'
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

  it.each(['company', 'account'] as const)('is cleared by a %s sign-out', (scope) => {
    document.cookie = 'pp_locale=ar; path=/'
    broadcastAuthEvent('logout', scope)
    expect(readLocaleCookie()).toBeNull()
  })

  it('drops a language left by the previous user on sign-in', () => {
    sessionStorage.clear()
    document.cookie = 'pp_locale=ar; path=/'
    broadcastAuthEvent('login', 'company')
    expect(readLocaleCookie()).toBeNull()
  })

  it('keeps a language picked on the sign-in page, once', () => {
    document.cookie = 'pp_locale=ar; path=/'
    markLocaleChosen()
    broadcastAuthEvent('login', 'company')
    expect(readLocaleCookie()).toBe('ar')
    expect(sessionStorage.getItem('pp_locale_chosen')).toBeNull()
  })

  it('still clears the cookie when local storage is blocked', () => {
    document.cookie = 'pp_locale=en; path=/'
    const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    expect(() => broadcastAuthEvent('logout', 'company')).not.toThrow()
    spy.mockRestore()
    expect(readLocaleCookie()).toBeNull()
  })
})
