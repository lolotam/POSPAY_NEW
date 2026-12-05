import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { LanguageSwitch } from '../LanguageSwitch'
import { AppLocale } from '../AppLocale'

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

  it('mirrors the page language onto <html> and caches it in the cookie', () => {
    renderWithIntl(<AppLocale />, { locale: 'ar' })
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.cookie).toContain('pp_locale=ar')
  })
})
