import React from 'react'
import { cookies } from 'next/headers'
import { getLocale, getMessages } from 'next-intl/server'
import { getSignedInAccountLanguage } from '@/i18n/account-language'
import { AppIntlProvider } from '../AppIntlProvider'
import { AppLocale } from '../AppLocale'
import { FormattingClockProvider } from '../FormattingClockProvider'

jest.mock('next/headers', () => ({ cookies: jest.fn() }))
jest.mock('next-intl/server', () => ({
  getLocale: jest.fn(),
  getMessages: jest.fn(),
}))
jest.mock('@/i18n/account-language', () => ({ getSignedInAccountLanguage: jest.fn() }))

const cookieStore = cookies as unknown as jest.Mock
const locale = getLocale as unknown as jest.Mock
const messages = getMessages as unknown as jest.Mock
const accountLanguage = getSignedInAccountLanguage as jest.Mock

/** The request carries this `pp_locale` cookie value, or none at all. */
function withCookie(value?: string) {
  cookieStore.mockImplementation(async () => ({
    get: (name: string) => (value !== undefined && name === 'pp_locale' ? { value } : undefined),
  }))
}

/** The reference clock the provider hands to the screen. */
function clockOf(tree: React.ReactElement): Date | null {
  const children = React.Children.toArray((tree.props as { children?: React.ReactNode }).children)
  const clock = children.find(
    (child) => React.isValidElement(child) && child.type === FormattingClockProvider,
  ) as React.ReactElement<{ referenceTime: Date }> | undefined
  return clock?.props.referenceTime ?? null
}

/** Whether the provider asks the client to cache the language. */
async function persistFlag(): Promise<boolean | undefined> {
  const tree = await AppIntlProvider({ children: React.createElement('div') })
  if (!React.isValidElement(tree)) throw new Error('the provider returned no element')
  const children = React.Children.toArray((tree.props as { children?: React.ReactNode }).children)
  const appLocale = children.find(
    (child) => React.isValidElement(child) && child.type === AppLocale,
  ) as React.ReactElement<{ persist?: boolean }> | undefined
  return appLocale?.props.persist
}

describe('AppIntlProvider: what reaches the cookie', () => {
  beforeEach(() => {
    cookieStore.mockReset()
    accountLanguage.mockReset()
    locale.mockReset()
    messages.mockReset()
    withCookie(undefined)
    locale.mockResolvedValue('ar')
    messages.mockResolvedValue({})
    accountLanguage.mockResolvedValue(null)
  })

  it('never caches the product default alone', async () => {
    await expect(persistFlag()).resolves.toBe(false)
  })

  it('caches a language that came from the signed-in account', async () => {
    accountLanguage.mockResolvedValue('en')
    locale.mockResolvedValue('en')

    await expect(persistFlag()).resolves.toBe(true)
  })

  it('caches an account that saved Arabic as well', async () => {
    accountLanguage.mockResolvedValue('ar')
    locale.mockResolvedValue('ar')

    await expect(persistFlag()).resolves.toBe(true)
  })

  it('never caches when the request already carries a language', async () => {
    withCookie('en')
    locale.mockResolvedValue('en')

    await expect(persistFlag()).resolves.toBe(false)
  })

  it('never caches an unsupported account language', async () => {
    accountLanguage.mockResolvedValue('fr')
    locale.mockResolvedValue('ar')

    await expect(persistFlag()).resolves.toBe(false)
  })
})

describe('AppIntlProvider: the locale and the clock of the request', () => {
  beforeEach(() => {
    cookieStore.mockReset()
    accountLanguage.mockReset()
    locale.mockReset()
    messages.mockReset()
    withCookie(undefined)
    locale.mockResolvedValue('ar')
    messages.mockResolvedValue({})
    accountLanguage.mockResolvedValue(null)
  })

  it('keeps the locale of the request', async () => {
    locale.mockResolvedValue('en')
    const tree = await AppIntlProvider({ children: React.createElement('div') })
    expect((tree.props as { locale?: unknown }).locale).toBe('en')
  })

  it('supplies one reference clock to the screen', async () => {
    const tree = await AppIntlProvider({ children: React.createElement('div') })
    const clock = clockOf(tree)

    expect(clock).toBeInstanceOf(Date)
    expect(Number.isFinite((clock as Date).getTime())).toBe(true)
    expect(Math.abs(Date.now() - (clock as Date).getTime())).toBeLessThan(60_000)
  })

  it('keeps the same clock for every consumer of the request', async () => {
    const tree = await AppIntlProvider({ children: React.createElement('div') })
    const children = React.Children.toArray((tree.props as { children?: React.ReactNode }).children)
    const clocks = children.filter(
      (child) => React.isValidElement(child) && child.type === FormattingClockProvider,
    ) as React.ReactElement<{ referenceTime: Date }>[]

    expect(clocks).toHaveLength(1)
    expect(clocks[0].props.referenceTime).toBe(clockOf(tree))
  })
})
