/**
 * The rows of the Service Revenue report (review round 2, P3).
 *
 * A line without a service type is not a service type, even when it carries
 * the same name: the row of a free-text line carries a mark of its own, so
 * the person who reads the report tells the two apart.
 */

import * as React from 'react'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import enReports from '../../../../../../../../messages/en/reports.json'
import arReports from '../../../../../../../../messages/ar/reports.json'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}))

import ServiceRevenuePage from '@/app/c/[slug]/accounting/reports/service-revenue/page'

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'auto_service',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The report of a company that has a service type and a free-text line of the same name. */
const REPORT = {
  services: [
    { description: 'Oil Change', isCustom: false, jobCount: 1, totalHours: 2, totalRevenue: 15 },
    { description: 'Oil Change', isCustom: true, jobCount: 2, totalHours: 1.5, totalRevenue: 13 },
  ],
  totalServiceRevenue: 28,
  totalPartsRevenue: 0,
  grandTotal: 28,
}

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

beforeEach(() => {
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => REPORT,
  })) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
})

/** Renders the report and asks the server for it. */
async function renderReport(locale: 'en' | 'ar' = 'en'): Promise<void> {
  const reports = locale === 'ar' ? arReports : enReports
  const { container } = renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <ServiceRevenuePage />
    </CompanyContextProvider>,
    { locale },
  )

  const dates = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="date"]'))
  fireEvent.change(dates[0], { target: { value: '2026-01-01' } })
  fireEvent.change(dates[1], { target: { value: '2026-12-31' } })
  await userEvent.click(screen.getByRole('button', { name: reports.common.filters.generate }))
}

it('marks the row of a free-text line, and leaves the row of the service type alone', async () => {
  await renderReport('en')

  const rows = await screen.findAllByRole('row', { name: /Oil Change/ })
  expect(rows).toHaveLength(2)

  // The row of the service type carries no mark.
  const typed = rows.find((row) => !row.textContent?.includes('(custom)'))!
  expect(typed).toBeTruthy()
  expect(typed).toHaveTextContent('Oil Change')

  // The row of the free-text line carries the mark.
  const custom = rows.find((row) => row.textContent?.includes('(custom)'))!
  expect(custom).toBeTruthy()
  expect(custom).toHaveTextContent('Oil Change')
  expect(custom).toHaveTextContent('(custom)')
})

it('marks the row of a free-text line in the language of the screen', async () => {
  await renderReport('ar')

  const rows = await screen.findAllByRole('row', { name: /تغيير الزيت|Oil Change/ })
  const custom = rows.find((row) => row.textContent?.includes('(مخصص)'))!
  expect(custom).toBeTruthy()
  expect(custom).toHaveTextContent('(مخصص)')
})
