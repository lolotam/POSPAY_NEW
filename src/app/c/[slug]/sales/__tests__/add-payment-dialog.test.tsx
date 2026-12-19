/**
 * The collection of a payment on the list of the sales (fix round 2, browser
 * QA).
 *
 * It was a plain div: it had no role, it never took the focus and Escape did
 * nothing. It is a dialog of ui-sdk now, like the other dialogs of the screen,
 * and nothing dismisses it while the payment is being sent. Every control of
 * the dialog is a target of 44 by 44 px on the phone and on the tablet.
 */

import * as React from 'react'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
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

const PENDING_SALE = {
  id: 'sale-2',
  invoiceNo: 'INV-000016',
  customerId: 'cust-1',
  customerName: 'Customer One',
  customer: { id: 'cust-1', name: 'Customer One' },
  user: { fullName: 'Cashier' },
  subtotal: '12.000',
  discountAmount: '0',
  taxAmount: '0',
  total: '12.000',
  paidAmount: '0',
  balanceDue: '12.000',
  status: 'pending',
  isReturn: false,
  paymentMethod: 'cash',
  paymentMethods: ['cash'],
  createdAt: '2026-12-01T09:00:00.000Z',
  returnStatus: 'none',
  linkedReturns: [],
  items: [],
}

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [PENDING_SALE],
    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    loading: false,
    error: null,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    setAdditionalParams: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
    isConnected: false,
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
  CancellationReasonModal: () => null,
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

function answer(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response
}

/** The answers of the reads the collection does when it opens. */
function readsOf(url: string) {
  if (url.includes('/credit')) return Promise.resolve(answer({ balance: '5.000' }))
  return Promise.resolve(answer({
    payments: [],
    totalPaid: '0',
    balanceDue: '12.000',
    scope: { partial: false },
  }))
}

async function openTheCollection(user: ReturnType<typeof userEvent.setup>) {
  const opener = await screen.findByRole('button', { name: 'Add payment to sale INV-000016' })
  await user.click(opener)
  return await screen.findByRole('dialog')
}

/**
 * The smallest height and width a control asks for at a width of the screen.
 * jsdom has no layout, so the class contract is read: a class without a prefix
 * always applies, `xl:` applies from 1280px and `max-xl:` below it.
 */
function minimumAt(element: HTMLElement, width: number) {
  let height = 0
  let minWidth = 0
  for (const name of (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)) {
    const colon = name.indexOf(':')
    const prefix = colon === -1 ? '' : name.slice(0, colon)
    const base = colon === -1 ? name : name.slice(colon + 1)
    const applies =
      prefix === '' ||
      (prefix === 'xl' && width >= 1280) ||
      (prefix === 'max-xl' && width < 1280)
    if (!applies) continue
    const h = /^min-h-\[(\d+(?:\.\d+)?)px\]$/.exec(base)
    if (h) height = Math.max(height, Number(h[1]))
    const w = /^min-w-\[(\d+(?:\.\d+)?)px\]$/.exec(base)
    if (w) minWidth = Math.max(minWidth, Number(w[1]))
  }
  return { height, minWidth }
}

describe('the collection of a payment on the list of the sales', () => {
  it('is a dialog and takes the focus when it opens', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    const dialog = await openTheCollection(user)

    expect(dialog).toBeInTheDocument()
    // The focus sits inside the dialog, not on the page behind it.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
  })

  it('closes when Escape is pressed', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    await openTheCollection(user)

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('never closes while the payment is being sent', async () => {
    const user = userEvent.setup()
    let release!: () => void
    const sent = new Promise<void>((resolve) => { release = resolve })
    let posted = false
    global.fetch = jest.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posted = true
        return sent.then(() => answer({}))
      }
      return readsOf(url)
    }) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    const dialog = await openTheCollection(user)

    await user.click(screen.getByRole('button', { name: /^Add Payment - / }))
    await waitFor(() => expect(posted).toBe(true))

    // Escape, a press outside and the buttons that close: none of them
    // dismisses a payment that is in flight.
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    const backdrop = document.querySelector('[data-slot="dialog-backdrop"]')
    await user.click(backdrop ?? document.body)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()

    await act(async () => { release() })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(dialog).not.toBeInTheDocument()
  })

  it('rounds the payment amount up to the next note of the currency', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    await openTheCollection(user)

    // The balance is 12.000 KWD: already a multiple of 1, and rounds up to 15 with step 5.
    await user.click(screen.getByRole('button', { name: 'Round to 1 KWD' }))
    expect(screen.getByRole('spinbutton')).toHaveValue(12)

    await user.click(screen.getByRole('button', { name: 'Round to 5 KWD' }))
    expect(screen.getByRole('spinbutton')).toHaveValue(15)
  })

  it('rounds only the cash remaining after using customer credit', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    await openTheCollection(user)
    const cash = screen.getByRole('spinbutton')
    await user.click(await screen.findByRole('button', { name: 'Use Credit' }))

    await user.click(screen.getByRole('button', { name: 'Round to 5 KWD' }))
    expect(cash).toHaveValue(10)
    await user.click(screen.getByRole('button', { name: 'Round to 1 KWD' }))
    expect(cash).toHaveValue(7)
  })

  it('gives every control a target of 44 by 44 px on a phone and on a tablet', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    const dialog = await openTheCollection(user)

    // The controls that only appear with a credit and with an overpayment are
    // part of the sweep too.
    await user.click(screen.getByRole('button', { name: 'Use Credit' }))
    await user.click(screen.getByRole('button', { name: 'Round to 5 KWD' }))
    expect(screen.getByRole('button', { name: 'Add to Credit' })).toBeInTheDocument()

    for (const width of [390, 820, 1024]) {
      const tooSmall = Array.from(dialog.querySelectorAll('button'))
        .map((control) => ({ control, ...minimumAt(control as HTMLElement, width) }))
        .filter(({ height, minWidth }) => height < 44 || minWidth < 44)
        .map(({ control, height, minWidth }) => `${control.textContent?.trim() || control.getAttribute('aria-label')}: ${height} x ${minWidth} at ${width}px`)
      expect(tooSmall).toEqual([])
    }
  })

  it('tells the cashier to open a shift when the collection is refused for want of one', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return Promise.resolve({
          ok: false,
          status: 400,
          json: async () => ({
            error: 'A cash collection needs an open shift: open a shift before you collect',
            code: 'OPEN_SHIFT_REQUIRED',
          }),
        } as unknown as Response)
      }
      return readsOf(url)
    }) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    await openTheCollection(user)
    await user.click(screen.getByRole('button', { name: /^Add Payment - / }))

    expect(
      await screen.findByText(
        'This operation needs an open shift. Open a shift, then try again.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText('Failed to add payment')).not.toBeInTheDocument()
  })
})
