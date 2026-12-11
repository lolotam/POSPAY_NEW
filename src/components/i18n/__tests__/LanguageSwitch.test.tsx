import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { LanguageSwitch } from '../LanguageSwitch'
import { AppLocale } from '../AppLocale'
import { clearLocaleCookie } from '@/i18n/cookie'

const mockRefresh = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}))

function clearCookie() {
  document.cookie = 'pp_locale=; max-age=0; path=/'
}

describe('LanguageSwitch', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    mockRefresh.mockReset()
    clearCookie()
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('names each language in its own language', () => {
    renderWithIntl(<LanguageSwitch />)
    expect(screen.getByText('العربية')).toHaveAttribute('lang', 'ar')
    expect(screen.getByText('English')).toHaveAttribute('lang', 'en')
  })

  // The switch sits in the header of the admin shell and in its phone drawer,
  // so each option needs a 44px target of its own below xl.
  it('gives every language option a 44px target below xl', () => {
    renderWithIntl(<LanguageSwitch />)

    const options = screen.getAllByRole('radio')
    expect(options).toHaveLength(2)

    for (const option of options) {
      expect(option).toHaveClass('max-xl:min-h-[44px]', 'max-xl:min-w-[44px]')
    }
  })

  it('writes the cookie, flips <html> and refreshes without saving to the account', async () => {
    renderWithIntl(<LanguageSwitch />)
    await act(async () => {
      fireEvent.click(screen.getByText('العربية'))
    })
    expect(document.cookie).toContain('pp_locale=ar')
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.documentElement.lang).toBe('ar')
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled())
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('also saves the choice on the account when asked', async () => {
    renderWithIntl(<LanguageSwitch saveToAccount />)
    await act(async () => {
      fireEvent.click(screen.getByText('العربية'))
    })
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/account/preferences',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ language: 'ar' }) }),
      ),
    )
  })

  it('does nothing when the current language is picked again', async () => {
    renderWithIntl(<LanguageSwitch saveToAccount />)
    await act(async () => {
      fireEvent.click(screen.getByText('English'))
    })
    expect(mockRefresh).not.toHaveBeenCalled()
    expect(global.fetch).not.toHaveBeenCalled()
  })
})

describe('AppLocale', () => {
  beforeEach(clearCookie)

  it('mirrors the page language onto <html> without caching the default', () => {
    renderWithIntl(<AppLocale />, { locale: 'ar' })
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.cookie).not.toContain('pp_locale')
  })

  it('caches a language that came from the account', () => {
    renderWithIntl(<AppLocale persist />, { locale: 'en' })
    expect(document.documentElement.dir).toBe('ltr')
    expect(document.cookie).toContain('pp_locale=en')
  })
})

describe('clearLocaleCookie', () => {
  it('forgets the language', () => {
    document.cookie = 'pp_locale=en; path=/'
    clearLocaleCookie()
    expect(document.cookie).not.toContain('pp_locale=en')
  })
})

describe('LanguageMenuGroup', () => {
  // ui-sdk positions an open menu with browser APIs jsdom lacks.
  beforeAll(() => {
    const perf = performance as unknown as { getEntriesByType?: () => unknown[] }
    perf.getEntriesByType ??= () => []
    const proto = Element.prototype as unknown as Record<string, unknown>
    proto.getAnimations ??= () => []
    proto.checkVisibility ??= () => true
    const g = globalThis as unknown as Record<string, unknown>
    g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
    const css = (g.CSS ??= {}) as Record<string, unknown>
    css.supports ??= () => false
  })

  it('marks the current language as checked inside an open menu', async () => {
    const { Menu, MenuContent, MenuTrigger } = await import('@ui-sdk/react/menu')
    const { LanguageMenuGroup } = await import('../LanguageSwitch')
    renderWithIntl(
      <Menu defaultOpen>
        <MenuTrigger>open</MenuTrigger>
        <MenuContent>
          <LanguageMenuGroup />
        </MenuContent>
      </Menu>,
      { locale: 'ar' },
    )
    const arabic = await screen.findByRole('menuitemradio', { name: 'العربية' })
    expect(arabic).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute('aria-checked', 'false')
  })
})
