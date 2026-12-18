/** @jest-environment node */

/**
 * The language of one request (src/i18n/request.ts): the `pp_locale` cookie,
 * then the signed-in account's preference, then the product default (Arabic).
 *
 * The account lookup is mocked here; `account-language.test.ts` covers the
 * lookup itself. `next-intl/server` is reduced to the plain callback so the
 * test asserts this module's resolution, not the library's wrapper.
 */
import { cookies } from 'next/headers'
import { getSignedInAccountLanguage } from '../account-language'
import requestConfig from '../request'

jest.mock('next/headers', () => ({ cookies: jest.fn() }))
jest.mock('next-intl/server', () => ({
  getRequestConfig: (callback: (params: unknown) => unknown) => callback,
}))
jest.mock('../account-language', () => ({ getSignedInAccountLanguage: jest.fn() }))

const cookieStore = cookies as unknown as jest.Mock
const accountLanguage = getSignedInAccountLanguage as jest.Mock

/** The request carries this `pp_locale` cookie value, or none at all. */
function withCookie(value?: string) {
  cookieStore.mockImplementation(async () => ({
    get: (name: string) => (value !== undefined && name === 'pp_locale' ? { value } : undefined),
  }))
}

/** The Arabic and English dictionaries differ, so a loaded message shows the locale. */
const LOCALE_MARKERS: Record<string, string> = {
  ar: 'حفظ',
  en: 'Save',
}

describe('request locale: cookie, then the signed-in account, then Arabic', () => {
  beforeEach(() => {
    cookieStore.mockReset()
    accountLanguage.mockReset()
    withCookie(undefined)
  })

  it.each([
    ['en', 'ar'],
    ['ar', 'en'],
  ] as const)('valid %s cookie wins and skips the account lookup when the account prefers %s', async (cookie, account) => {
    withCookie(cookie)
    accountLanguage.mockResolvedValue(account)
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(config.locale).toBe(cookie)
    expect(accountLanguage).not.toHaveBeenCalled()
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS[cookie])
  })

  it('uses the account preference when there is no valid cookie', async () => {
    accountLanguage.mockResolvedValue('en')
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(accountLanguage).toHaveBeenCalledTimes(1)
    expect(config.locale).toBe('en')
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS.en)
  })

  it('ignores an unsupported cookie value and reads the account preference', async () => {
    withCookie('fr')
    accountLanguage.mockResolvedValue('en')
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(accountLanguage).toHaveBeenCalledTimes(1)
    expect(config.locale).toBe('en')
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS.en)
  })

  it('falls back to Arabic when the lookup finds no account', async () => {
    // Nobody is signed in, so the lookup answers with no account at all.
    accountLanguage.mockResolvedValue(null)
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(config.locale).toBe('ar')
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS.ar)
  })

  it('falls back to Arabic when the account lookup fails', async () => {
    accountLanguage.mockRejectedValue(new Error('database is down'))
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(config.locale).toBe('ar')
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS.ar)
  })

  it('falls back to Arabic when an invalid cookie is combined with a failed account lookup', async () => {
    withCookie('fr')
    accountLanguage.mockRejectedValue(new Error('database is down'))
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(accountLanguage).toHaveBeenCalledTimes(1)
    expect(config.locale).toBe('ar')
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS.ar)
  })

  it('falls back to Arabic when the saved account language is not supported', async () => {
    accountLanguage.mockResolvedValue('fr')
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(config.locale).toBe('ar')
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS.ar)
  })

  it('loads the Arabic messages of every namespace', async () => {
    accountLanguage.mockResolvedValue(null)
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(config.locale).toBe('ar')
    expect(Object.keys(config.messages ?? {}).sort()).toEqual(
      ['account', 'accounting', 'accountingDocs', 'auditChecks', 'auth', 'autoService', 'catalog', 'commissions', 'common', 'communications', 'dealership', 'errors', 'importExport', 'inventory', 'layout', 'nav', 'notificationSettings', 'onboarding', 'pos', 'posCheckout', 'print', 'purchasing', 'reports', 'restaurant', 'sales', 'serviceAppointments', 'settings', 'staff', 'sysControl', 'ui', 'workspace'],
    )
    expect(config.messages?.nav?.labels?.layaways).toBe('الحجز بالدفعات')
  })
})

describe('request locale: two requests at the same time', () => {
  beforeEach(() => {
    cookieStore.mockReset()
    accountLanguage.mockReset()
    accountLanguage.mockResolvedValue(null)
  })

  it('keeps the language of each request apart', async () => {
    // The two requests read the cookie store one after the other, each with
    // its own language.
    const cookiesInOrder = ['en', 'ar']
    let call = 0
    cookieStore.mockImplementation(async () => {
      const value = cookiesInOrder[call]
      call += 1
      return {
        get: (name: string) =>
          value !== undefined && name === 'pp_locale' ? { value } : undefined,
      }
    })

    const [english, arabic] = await Promise.all([
      requestConfig({ requestLocale: Promise.resolve(undefined) }),
      requestConfig({ requestLocale: Promise.resolve(undefined) }),
    ])

    expect(english.locale).toBe('en')
    expect(arabic.locale).toBe('ar')
    expect(english.messages?.common?.save).toBe(LOCALE_MARKERS.en)
    expect(arabic.messages?.common?.save).toBe(LOCALE_MARKERS.ar)
  })

  it('never reads the account of another request', async () => {
    cookieStore.mockImplementation(async () => ({
      get: (name: string) => (name === 'pp_locale' ? { value: 'en' } : undefined),
    }))

    const [first, second] = await Promise.all([
      requestConfig({ requestLocale: Promise.resolve(undefined) }),
      requestConfig({ requestLocale: Promise.resolve(undefined) }),
    ])

    expect(first.locale).toBe('en')
    expect(second.locale).toBe('en')
    expect(accountLanguage).not.toHaveBeenCalled()
  })
})
