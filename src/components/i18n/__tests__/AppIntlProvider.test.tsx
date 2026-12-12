import React from 'react'
import { cookies } from 'next/headers'
import { getLocale, getMessages } from 'next-intl/server'
import { getSignedInAccountLanguage } from '@/i18n/account-language'
import { getServerFormatting } from '@/i18n/formatting-server'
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

/** Every element of a tree of elements, depth first. */
function elementsOf(node: React.ReactNode): React.ReactElement[] {
  const out: React.ReactElement[] = []
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement(child)) return
    out.push(child)
    out.push(...elementsOf((child.props as { children?: React.ReactNode }).children))
  })
  return out
}

/** The reference clock the provider hands to the screen. */
function clockOf(tree: React.ReactElement): Date | null {
  const clock = elementsOf(tree).find((child) => child.type === FormattingClockProvider) as
    | React.ReactElement<{ referenceTime: Date }>
    | undefined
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
    const clocks = elementsOf(tree).filter(
      (child) => child.type === FormattingClockProvider,
    ) as React.ReactElement<{ referenceTime: Date }>[]

    expect(clocks).toHaveLength(1)
    expect(clocks[0].props.referenceTime).toBe(clockOf(tree))
  })

  it('shares its clock with the server adapter of the same rendering', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-02T09:00:00Z'))
    try {
      const tree = await AppIntlProvider({ children: React.createElement('div') })
      const clock = clockOf(tree) as Date

      const server = await getServerFormatting({ dateFormat: 'DD/MM/YYYY', timeFormat: '24h' })

      expect(server.context.referenceTime.getTime()).toBe(clock.getTime())
      expect(server.context.referenceTime.getTime()).toBe(
        new Date('2026-01-02T09:00:00Z').getTime(),
      )
    } finally {
      jest.useRealTimers()
    }
  })

  it('measures two groups of settings from the same instant', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-02T09:00:00Z'))
    try {
      locale.mockResolvedValue('en')
      await AppIntlProvider({ children: React.createElement('div') })

      // The two groups of settings are read in the same rendering, and the
      // rendering has one clock. This suite runs outside a React request, so
      // the clock of the process is renewed when it is older than a second
      // (review round 4, finding P2-3); the two groups are read inside one
      // second and still measure from one instant.
      jest.setSystemTime(new Date('2026-01-02T09:05:00Z'))
      const threeMinutesAgo = new Date('2026-01-02T09:02:00Z').toISOString()

      const first = await getServerFormatting({ dateFormat: 'DD/MM/YYYY', timeFormat: '24h' })
      const second = await getServerFormatting({ dateFormat: 'YYYY-MM-DD', timeFormat: '12h' })

      expect(first.context.referenceTime.getTime()).toBe(second.context.referenceTime.getTime())
      expect(first.context.referenceTime.getTime()).toBe(
        new Date('2026-01-02T09:05:00Z').getTime(),
      )
      expect(first.formatRelativeTime(threeMinutesAgo)).toBe('3 minutes ago')
      expect(second.formatRelativeTime(threeMinutesAgo)).toBe('3 minutes ago')
    } finally {
      jest.useRealTimers()
    }
  })

  it('renews the clock of the request for every new rendering', async () => {
    const first = clockOf(await AppIntlProvider({ children: React.createElement('div') })) as Date
    const second = clockOf(await AppIntlProvider({ children: React.createElement('div') })) as Date

    expect(second.getTime()).toBeGreaterThanOrEqual(first.getTime())
    expect(second).not.toBe(first)
  })
})

describe('AppIntlProvider: language and direction in the server HTML', () => {
  beforeEach(() => {
    cookieStore.mockReset()
    accountLanguage.mockReset()
    locale.mockReset()
    messages.mockReset()
    withCookie(undefined)
    messages.mockResolvedValue({})
    accountLanguage.mockResolvedValue(null)
  })

  /** The element wrapping the page content, as it is in the HTML the server sends. */
  async function contentWrapper(): Promise<React.ReactElement<{ lang?: string; dir?: string; style?: React.CSSProperties }>> {
    const tree = await AppIntlProvider({ children: React.createElement('main') })
    if (!React.isValidElement(tree)) throw new Error('the provider returned no element')
    const children = React.Children.toArray((tree.props as { children?: React.ReactNode }).children)
    const wrapper = children.find(
      (child) => React.isValidElement(child) && (child.props as { lang?: string }).lang !== undefined,
    )
    if (!React.isValidElement(wrapper)) throw new Error('no element carries the language')
    return wrapper as React.ReactElement<{ lang?: string; dir?: string; style?: React.CSSProperties }>
  }

  it.each([
    ['ar', 'rtl'],
    ['en', 'ltr'],
  ])('marks the content %s with dir %s without a script', async (value, dir) => {
    locale.mockResolvedValue(value)
    const wrapper = await contentWrapper()
    expect(wrapper.props.lang).toBe(value)
    expect(wrapper.props.dir).toBe(dir)
  })

  it('puts the page content inside the element that carries the language', async () => {
    locale.mockResolvedValue('ar')
    const wrapper = await contentWrapper()
    const inside = elementsOf((wrapper.props as { children?: React.ReactNode }).children)
    expect(inside.some((child) => child.type === 'main')).toBe(true)
  })

  it('does not add a box of its own around the content', async () => {
    locale.mockResolvedValue('ar')
    const wrapper = await contentWrapper()
    expect(wrapper.props.style?.display).toBe('contents')
  })

  it('follows the language of each request, not the one before it', async () => {
    locale.mockResolvedValueOnce('en').mockResolvedValueOnce('ar')
    const first = await contentWrapper()
    const second = await contentWrapper()
    expect([first.props.lang, second.props.lang]).toEqual(['en', 'ar'])
  })
})
