/**
 * The dashboard links are the small text links under the tiles and in the card
 * headers. On a phone they must offer a 44px target, and the seasonal offer
 * tile changes what it shows, so the test renders both states.
 */
import { render, screen } from '@testing-library/react'

jest.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations: async () => {
    const { createTranslator } = jest.requireActual('next-intl')
    const sysControl = jest.requireActual('../../../../../messages/en/sysControl.json')
    return createTranslator({ locale: 'en', messages: { sysControl }, namespace: 'sysControl' })
  },
}))
jest.mock('@/i18n/formatting-clock', () => ({ getRequestClock: async () => new Date('2026-12-18T00:00:00Z') }))

const mockRequireAdminPage = jest.fn(async () => undefined)

/** The seasonal offer setting, which decides what the seasonal tile shows. */
let mockSeasonalOffer: { enabled?: boolean; discountPercent?: number } | null = null

jest.mock('@/lib/admin/page-guard', () => ({
  requireAdminPage: () => mockRequireAdminPage(),
  ADMIN_LOGIN_PATH: '/sys-control/login',
}))

jest.mock('@/lib/billing/plan', () => ({
  getCurrentPlan: async () => ({ priceYearly: 120, fileStorageCapBytes: 0 }),
  STANDARD_PLAN_CODE: 'standard',
}))

// The dashboard reads the platform numbers from the database. The test only
// needs the links, so every read answers with a harmless row.
jest.mock('@/lib/db', () => {
  const row = { count: 2, status: 'active', total: 0, tenantName: 'Test Co', tenantSlug: 'test-co', fileStorageBytes: 0, fileStorageCapOverrideBytes: null }
  const chain = () => {
    const query: Record<string, unknown> = {}
    for (const method of ['from', 'where', 'groupBy', 'innerJoin', 'limit', 'orderBy', 'with']) {
      query[method] = () => query
    }
    query.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve([row]).then(resolve, reject)
    return query
  }
  return {
    db: {
      select: () => chain(),
      query: {
        couponCodes: { findMany: async () => [] },
        systemSettings: {
          findFirst: async () => (mockSeasonalOffer ? { value: mockSeasonalOffer } : null),
        },
        paymentDeposits: { findMany: async () => [] },
        accounts: { findMany: async () => [] },
      },
    },
  }
})

// The page links to the other admin pages, which are not what this test is about.
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, className, ...rest }: { href: string; children: React.ReactNode; className?: string }) => (
    <a href={href} className={className} {...rest}>
      {children}
    </a>
  ),
}))

import AdminDashboard from '../page'

const TOUCH_CLASSES = [
  'max-xl:inline-flex',
  'max-xl:items-center',
  'max-xl:min-h-[44px]',
  'max-xl:min-w-[44px]',
]

async function renderDashboard() {
  const Page = AdminDashboard as unknown as () => Promise<React.ReactElement>
  return render(await Page())
}

/** Every link of the page that carries the shared dashboard link class. */
function dashboardLinks(container: HTMLElement) {
  return Array.from(container.querySelectorAll('a')).filter((anchor) =>
    anchor.className.includes('max-xl:min-h-[44px]'),
  )
}

describe('sys-control dashboard links', () => {
  beforeEach(() => {
    mockRequireAdminPage.mockClear()
    mockSeasonalOffer = null
  })

  it('gives every dashboard link a 44px target below xl', async () => {
    const { container } = await renderDashboard()

    const links = dashboardLinks(container)
    expect(links).toHaveLength(7)

    for (const anchor of links) {
      expect(anchor).toHaveClass(...TOUCH_CLASSES)
    }

    const pairs = links.map((anchor) => ({
      text: anchor.textContent?.trim(),
      href: anchor.getAttribute('href'),
    }))

    expect(pairs).toEqual(
      expect.arrayContaining([
        { text: expect.stringContaining('bank deposits to review'), href: '/sys-control/payments' },
        { text: expect.stringContaining('Successful payments'), href: '/sys-control/payments' },
        { text: expect.stringContaining('View all'), href: '/sys-control/users' },
        { text: expect.stringContaining('Manage'), href: '/sys-control/subscriptions' },
        { text: expect.stringContaining('Configure'), href: '/sys-control/settings' },
        { text: expect.stringContaining('View all'), href: '/sys-control/payments' },
        { text: expect.stringContaining('View all'), href: '/sys-control/users' },
      ]),
    )
  })

  it('keeps the conditional seasonal link when the offer is off', async () => {
    mockSeasonalOffer = { enabled: false }
    const { container } = await renderDashboard()

    const seasonal = dashboardLinks(container).filter(
      (anchor) => anchor.getAttribute('href') === '/sys-control/settings',
    )
    expect(seasonal).toHaveLength(1)
    expect(seasonal[0].textContent).toContain('Configure')
  })

  it('shows the offer instead of the link when the seasonal offer runs', async () => {
    mockSeasonalOffer = { enabled: true, discountPercent: 25 }
    const { container } = await renderDashboard()

    const seasonal = dashboardLinks(container).filter(
      (anchor) => anchor.getAttribute('href') === '/sys-control/settings',
    )
    expect(seasonal).toHaveLength(0)
    expect(screen.getByText(/25% off/)).toBeInTheDocument()
  })

  it('keeps the quick action cards on their own 44px target', async () => {
    await renderDashboard()

    const card = screen.getByRole('link', { name: /Send Notification/ })
    expect(card).toHaveClass('min-h-[44px]')
  })
})
