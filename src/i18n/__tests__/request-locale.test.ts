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

  it('reads a valid cookie and skips the account lookup even when the account has another preference', async () => {
    withCookie('en')
    accountLanguage.mockResolvedValue('ar')
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(config.locale).toBe('en')
    expect(accountLanguage).not.toHaveBeenCalled()
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS.en)
  })

  it('reads a valid Arabic cookie and skips the account lookup even when the account prefers English', async () => {
    withCookie('ar')
    accountLanguage.mockResolvedValue('en')
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(config.locale).toBe('ar')
    expect(accountLanguage).not.toHaveBeenCalled()
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS.ar)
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

  it('falls back to Arabic when nobody is signed in', async () => {
    accountLanguage.mockResolvedValue(null)
    const config = await requestConfig({ requestLocale: Promise.resolve(undefined) })

    expect(config.locale).toBe('ar')
    expect(config.messages?.common?.save).toBe(LOCALE_MARKERS.ar)
  })

  it('falls back to Arabic when the account has no linked account', async () => {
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
      ['common', 'importExport', 'layout', 'nav', 'pos', 'posCheckout', 'restaurant', 'sales', 'ui', 'workspace'],
    )
    expect(config.messages?.nav?.labels?.layaways).toBe('الحجز بالدفعات')
  })
})
