/**
 * The caption of the OK button of the alert of the list of the sales
 * (fix round 2, P3-5).
 *
 * The background of every variant of the alert is a FIXED colour
 * (`bg-red-600`, `bg-green-600`, `bg-yellow-600`, `bg-blue-600`) that does
 * not follow the theme, while `--pp-primary-fg` flips from white to the dark
 * navy `#111b2e` in dark mode. The caption of the OK button was written with
 * that token, so in dark mode it sat on red at about 3.4:1 — under the 4.5:1 a
 * caption needs. It is white, as the alert it replaced was.
 */

import * as React from 'react'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import SalesPage from '../page'

jest.mock('next/navigation', () => {
  const router = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }
  return {
    useRouter: () => router,
    usePathname: () => '/c/test-shop/sales',
    useSearchParams: () => new URLSearchParams(),
    useParams: () => ({ slug: 'test-shop' }),
  }
})

const PLAIN_SALE = {
  id: 'sale-2',
  invoiceNo: 'INV-000016',
  customerId: 'cust-1',
  customerName: 'Customer One',
  customer: { id: 'cust-1', name: 'Customer One' },
  user: { fullName: 'Cashier' },
  total: '12.000',
  paidAmount: '12.000',
  status: 'completed',
  isReturn: false,
  paymentMethod: 'cash',
  createdAt: '2026-12-01T09:00:00.000Z',
  returnStatus: 'none',
  linkedReturns: [],
  items: [],
}

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [PLAIN_SALE],
    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
  }),
  useDateFormat: () => ({
    fDate: (value: string) => value,
    fDateTime: (value: string) => value,
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

jest.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
}))

jest.mock('@/hooks/useExport', () => ({
  useExport: () => ({ exportData: jest.fn(), isExporting: false }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'test-shop', businessType: 'retail', currency: 'KWD' }),
  useCompanyOptional: () => ({ tenantSlug: 'test-shop', businessType: 'retail', currency: 'KWD' }),
}))

jest.mock('@/components/modals', () => ({
  // The reason of the void is asked by a dialog of its own; the test confirms
  // it, so the void runs and the alert of the result opens.
  CancellationReasonModal: ({ isOpen, onConfirm }: { isOpen?: boolean; onConfirm?: (reason: string) => void }) =>
    isOpen
      ? React.createElement('button', { type: 'button', onClick: () => onConfirm?.('mistake') }, 'Confirm the void')
      : null,
}))

jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
}))

jest.mock('@/components/pos', () => ({
  SalesDashboard: () => null,
}))

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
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

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

it('writes the caption of the OK button of the alert in white', async () => {
  const user = userEvent.setup()
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ warningCode: undefined }),
  }) as unknown as typeof fetch

  renderWithIntl(<SalesPage />)

  const voidButton = await waitFor(() => {
    const button = screen
      .getAllByRole('button')
      .find((candidate) => (candidate.getAttribute('aria-label') ?? '').includes('INV-000016'))
    if (!button) throw new Error('no void action for INV-000016')
    return button
  })
  await user.click(voidButton)

  await user.click(await screen.findByRole('button', { name: 'Confirm the void' }))

  const ok = await screen.findByRole('button', { name: 'OK' })
  // The background of the variant is a fixed colour, so the caption is white
  // and never the foreground of the primary token, which flips in dark mode.
  expect(ok).toHaveClass('text-white')
  expect(ok).not.toHaveClass('text-pp-primary-fg')
  expect(ok).toHaveClass('bg-green-600')
})
