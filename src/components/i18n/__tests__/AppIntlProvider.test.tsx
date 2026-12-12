import React from 'react'
import { cookies } from 'next/headers'
import { getLocale, getMessages } from 'next-intl/server'
import { getSignedInAccountLanguage } from '@/i18n/account-language'
import { AppIntlProvider } from '../AppIntlProvider'
import { AppLocale } from '../AppLocale'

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
    const inside = React.Children.toArray((wrapper.props as { children?: React.ReactNode }).children)
    expect(inside.some((child) => React.isValidElement(child) && child.type === 'main')).toBe(true)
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
