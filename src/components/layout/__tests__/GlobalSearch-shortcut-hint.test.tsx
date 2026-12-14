import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { GlobalSearch } from '@/components/layout/GlobalSearch'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/dashboard',
  useParams: () => ({ slug: 'test-shop' }),
  useSearchParams: () => new URLSearchParams(),
}))

/** A device whose pointer answers the media query of a keyboard device. */
function setDevice({ keyboard, userAgent }: { keyboard: boolean; userAgent: string }) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: keyboard,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })) as unknown as typeof window.matchMedia
  Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true })
}

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15'

describe('the shortcut hint of the search (touch devices)', () => {
  it.each([
    ['en', ANDROID, 'Search...'],
    ['ar', ANDROID, 'بحث...'],
    ['en', IPHONE, 'Search...'],
  ] as const)('shows no shortcut on a touch device (%s)', (locale, userAgent, placeholder) => {
    setDevice({ keyboard: false, userAgent })
    renderWithIntl(<GlobalSearch />, { locale })
    expect(screen.getByPlaceholderText(placeholder)).toBeInTheDocument()
  })

  it.each([
    ['en', WINDOWS, 'Search... (Ctrl+K)'],
    ['ar', WINDOWS, 'بحث... (Ctrl+K)'],
    ['en', MAC, 'Search... (⌘K)'],
  ] as const)('shows the shortcut of the platform on a keyboard device (%s)', (locale, userAgent, placeholder) => {
    setDevice({ keyboard: true, userAgent })
    renderWithIntl(<GlobalSearch />, { locale })
    expect(screen.getByPlaceholderText(placeholder)).toBeInTheDocument()
  })

  it('removes its media listener when it leaves the page', () => {
    const add = jest.fn()
    const remove = jest.fn()
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: true, media: query, addEventListener: add, removeEventListener: remove,
    })) as unknown as typeof window.matchMedia
    const { unmount } = renderWithIntl(<GlobalSearch />, { locale: 'en' })
    expect(add).toHaveBeenCalledWith('change', expect.any(Function))
    unmount()
    expect(remove).toHaveBeenCalledWith('change', add.mock.calls[0][1])
  })
})
