/**
 * Station 1.9c, part C (R-C4, R-C5, section 4.5): the statement of the rule.
 *
 * The screen a branch-limited person gets instead of a company-only page: the
 * strings in both languages, a back link, markup that reads the same in Arabic
 * and in English, and no request at all while it is shown.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { CompanyOnlyScreen } from '@/components/pospay/CompanyOnlyScreen'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/accounting',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

// jsdom has no Web Animations API and no performance entries; the ui-sdk button
// asks for them.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** Every class of the tree that assumes a writing direction. */
function physicalClasses(root: HTMLElement): string[] {
  const offenders: string[] = []
  for (const element of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const token of (element.getAttribute('class') ?? '').split(/\s+/)) {
      if (!token) continue
      const base = token.slice(token.lastIndexOf(':') + 1)
      if (/^(ml|mr|pl|pr|left|right)-/.test(base)) offenders.push(token)
      else if (/^(border|rounded|inset)-(l|r)(-|$)/.test(base)) offenders.push(token)
      else if (/^text-(left|right)$/.test(base)) offenders.push(token)
    }
  }
  return offenders
}

describe('CompanyOnlyScreen', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock

  beforeEach(() => {
    fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('renders the English statement of the rule', () => {
    renderWithIntl(<CompanyOnlyScreen />)

    expect(screen.getByText('This screen is available at company level only')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Your account is limited to specific branches, and this screen shows the whole company.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Ask a company administrator if you need it.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to dashboard' })).toBeInTheDocument()
  })

  it('renders the Arabic statement of the rule', () => {
    renderWithIntl(<CompanyOnlyScreen />, { locale: 'ar' })

    expect(screen.getByText('هذه الشاشة متاحة على مستوى الشركة فقط')).toBeInTheDocument()
    expect(
      screen.getByText(
        'حسابك محدد بفروع معيّنة، وهذه الشاشة تعرض بيانات الشركة كاملة.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('تواصل مع مسؤول الشركة إذا كنت تحتاج إليها.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'العودة إلى لوحة التحكم' })).toBeInTheDocument()
    expect(screen.queryByText('This screen is available at company level only')).toBeNull()
  })

  it('sends a scoped person back to the dashboard of the company', () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <CompanyOnlyScreen />
      </CompanyContextProvider>,
    )

    expect(screen.getByRole('link', { name: 'Back to dashboard' })).toHaveAttribute(
      'href',
      '/c/test-shop/dashboard',
    )
  })

  it('honours an explicit back link', () => {
    renderWithIntl(<CompanyOnlyScreen dashboardHref="/c/other/dashboard" />)

    expect(screen.getByRole('link', { name: 'Back to dashboard' })).toHaveAttribute(
      'href',
      '/c/other/dashboard',
    )
  })

  it('is direction-safe and reachable on a phone', () => {
    const { container } = renderWithIntl(
      <div dir="rtl">
        <CompanyContextProvider value={COMPANY}>
          <CompanyOnlyScreen />
        </CompanyContextProvider>
      </div>,
      { locale: 'ar' },
    )

    // Only logical properties, and the arrow inside the back link mirrors in Arabic.
    expect(physicalClasses(container)).toEqual([])
    const backLink = screen.getByRole('link', { name: 'العودة إلى لوحة التحكم' })
    expect(backLink).toHaveAttribute('data-slot', 'button')
    expect(backLink).toHaveAttribute('data-variant', 'primary')
    const arrow = backLink.querySelector('svg')
    expect(arrow).not.toBeNull()
    expect(arrow).toHaveClass('rtl:-scale-x-100')

    // One column with a readable measure (390 -> w-full, 820/1024/1440 -> max-w-xl),
    // header stays grouped at inline-start, and touch target is at least 44px.
    const wrapper = container.firstElementChild?.firstElementChild
    expect(wrapper).toHaveClass('mx-auto', 'w-full', 'max-w-xl')
    expect(backLink).toHaveClass('min-h-[44px]', 'w-full', 'sm:w-auto', 'inline-flex', 'items-center')
    expect(screen.getByRole('heading', { level: 3 })).toHaveClass('min-w-0')
    expect(screen.getByRole('heading', { level: 3 }).parentElement).toHaveClass('justify-start')
  })

  it('makes no request while it is shown', () => {
    renderWithIntl(<CompanyOnlyScreen />)

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
