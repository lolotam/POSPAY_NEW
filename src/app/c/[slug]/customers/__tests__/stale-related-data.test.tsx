/**
 * SAL-P02 · the detail panel of the customers page after a partial failure.
 *
 * Selecting customer B must never show the related records of customer A:
 * the four reads of the panel are per customer, and a failed (HTTP 500)
 * answer for one of them must leave that group empty — never filled with the
 * rows of the previously selected customer.
 */
import '@/test-utils/fetch-globals'
import { act, isInaccessible, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { role: 'owner' } }, status: 'authenticated' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
  ToastContainer: () => null,
  useToastStore: jest.fn(),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: jest.fn(() => ({ isRealtime: false })),
}))

jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
}))

jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
}))

jest.mock('@/components/import-export/ImportWizard', () => ({
  ImportWizard: () => null,
}))

jest.mock('@/components/appointments/NoShowAttention', () => ({
  NoShowAttention: () => null,
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import CustomersPage from '@/app/c/[slug]/customers/page'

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

const CUSTOMER_A = {
  id: '11111111-1111-4111-8111-1111111111aa',
  name: 'Alpha One',
  firstName: null,
  lastName: null,
  companyName: null,
  email: 'alpha@example.com',
  phone: '+96550000001',
  mobilePhone: null,
  alternatePhone: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  postalCode: null,
  country: null,
  useSameBillingAddress: true,
  billingAddressLine1: null,
  billingAddressLine2: null,
  billingCity: null,
  billingState: null,
  billingPostalCode: null,
  billingCountry: null,
  taxId: null,
  taxExempt: false,
  businessType: 'individual',
  creditLimit: null,
  paymentTerms: null,
  defaultPaymentMethod: null,
  customerType: 'retail',
  referralSource: null,
  marketingOptIn: false,
  birthday: null,
  notes: null,
  specialInstructions: null,
  driverLicenseNumber: null,
  paymentTermsTemplateId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
}

const CUSTOMER_B = {
  ...CUSTOMER_A,
  id: '22222222-2222-4222-8222-2222222222bb',
  name: 'Beta Two',
  email: 'beta@example.com',
  phone: '+96550000002',
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

// jsdom lacks the Web Animations API, the CSS query API, the observer of the
// size and the paint entries that the dialog of ui-sdk asks for.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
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
      value: jest.fn(() => []),
    })
  }
})

describe('the related records of the customers detail panel', () => {
  const originalFetch = global.fetch
  let errorSpy: jest.SpyInstance

  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    global.fetch = originalFetch
    errorSpy.mockRestore()
  })

  it('never shows the sales of customer A under customer B after a partial HTTP 500', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()

      if (url.startsWith('/api/customers?')) {
        return jsonResponse({
          data: [CUSTOMER_A, CUSTOMER_B],
          pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
        })
      }

      const forCustomer = (id: string) => url.includes(`customerId=${id}`)

      if (url.startsWith('/api/vehicles?')) {
        if (forCustomer(CUSTOMER_A.id)) {
          return jsonResponse([{
            id: 'veh-a', make: 'Toyota', model: 'Camry', year: 2020,
            licensePlate: 'A-PLATE', vin: null, color: null,
          }])
        }
        if (forCustomer(CUSTOMER_B.id)) return jsonResponse([])
        return jsonResponse({ error: `Unexpected vehicles URL: ${url}` }, 404)
      }

      if (url.startsWith('/api/sales?')) {
        if (forCustomer(CUSTOMER_A.id)) {
          return jsonResponse([{
            id: 'sale-a', invoiceNo: 'INV-A-001', total: '10.000',
            status: 'completed', createdAt: '2026-01-02T00:00:00.000Z',
          }])
        }
        if (forCustomer(CUSTOMER_B.id)) {
          // The partial failure: the sales read of customer B is HTTP 500.
          return jsonResponse({ error: 'Partial failure' }, 500)
        }
        return jsonResponse({ error: `Unexpected sales URL: ${url}` }, 404)
      }

      if (url.startsWith('/api/work-orders?')) return jsonResponse([])
      if (url.startsWith('/api/insurance-estimates?')) return jsonResponse([])
      return jsonResponse({ error: `Unexpected URL: ${url}` }, 404)
    }) as unknown as typeof global.fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <CustomersPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row')
    // The list is ordered by name: Alpha One, then Beta Two. The header row
    // comes first.
    await userEvent.click(rows[1])
    expect(await screen.findByText('INV-A-001')).toBeInTheDocument()
    expect(await screen.findByText('A-PLATE')).toBeInTheDocument()

    await userEvent.click(rows[2])
    // Customer B answers: its vehicles arrived, its sales read failed with 500.
    expect(await screen.findByRole('heading', { name: 'Beta Two' })).toBeInTheDocument()
    expect(screen.queryByText('A-PLATE')).toBeNull()

    // THE CONTRACT: the failed sales read of customer B must leave the sales
    // card empty — never filled with the invoices of customer A.
    expect(screen.queryByText('INV-A-001')).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  type RelatedEndpoint = keyof typeof RELATED_ENDPOINTS

  const RELATED_ENDPOINTS = {
    vehicles: '/api/vehicles?',
    sales: '/api/sales?',
    'work orders': '/api/work-orders?',
    estimates: '/api/insurance-estimates?',
  }

  const A_MARKERS: Record<RelatedEndpoint, string> = {
    vehicles: 'A-PLATE',
    sales: 'INV-A-001',
    'work orders': 'WO-A-001',
    estimates: 'EST-A-001',
  }

  const B_MARKERS: Record<RelatedEndpoint, string> = {
    vehicles: 'B-PLATE',
    sales: 'INV-B-001',
    'work orders': 'WO-B-001',
    estimates: 'EST-B-001',
  }

  function relatedRow(endpoint: RelatedEndpoint, marker: string, letter: 'a' | 'b' | 'old-b'): Record<string, unknown> {
    if (endpoint === 'vehicles') {
      return { id: `veh-${letter}`, make: 'Toyota', model: 'Camry', year: 2020, licensePlate: marker, vin: null, color: null }
    }
    if (endpoint === 'sales') {
      return { id: `sale-${letter}`, invoiceNo: marker, total: '10.000', status: 'completed', createdAt: '2026-01-02T00:00:00.000Z' }
    }
    if (endpoint === 'work orders') {
      return { id: `wo-${letter}`, orderNo: marker, status: 'in_progress', grandTotal: '5.000', createdAt: '2026-01-02T00:00:00.000Z', vehiclePlate: null }
    }
    return { id: `est-${letter}`, estimateNo: marker, status: 'draft', grandTotal: '7.000', createdAt: '2026-01-02T00:00:00.000Z' }
  }

  const RELATED_KEYS = Object.keys(RELATED_ENDPOINTS) as RelatedEndpoint[]

  it.each(RELATED_KEYS)(
    'shows no rows of customer A under customer B when the %s read of B fails with HTTP 500',
    async (failing) => {
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString()
        if (url.startsWith('/api/customers?')) {
          return jsonResponse({
            data: [CUSTOMER_A, CUSTOMER_B],
            pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
          })
        }
        const forCustomer = (id: string) => url.includes(`customerId=${id}`)
        for (const key of RELATED_KEYS) {
          if (url.startsWith(RELATED_ENDPOINTS[key])) {
            if (forCustomer(CUSTOMER_A.id)) return jsonResponse([relatedRow(key, A_MARKERS[key], 'a')])
            if (forCustomer(CUSTOMER_B.id)) {
              return key === failing
                ? jsonResponse({ error: 'Partial failure' }, 500)
                : jsonResponse([relatedRow(key, B_MARKERS[key], 'b')])
            }
            return jsonResponse({ error: `Unexpected ${key} URL: ${url}` }, 404)
          }
        }
        return jsonResponse({ error: `Unexpected URL: ${url}` }, 404)
      }) as unknown as typeof global.fetch

      renderWithIntl(
        <CompanyContextProvider value={COMPANY}>
          <CustomersPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )

      const table = await screen.findByRole('table')
      const rows = within(table).getAllByRole('row')
      await userEvent.click(rows[1])
      // Customer A answers on every group.
      for (const key of RELATED_KEYS) {
        expect(await screen.findByText(A_MARKERS[key])).toBeInTheDocument()
      }

      await userEvent.click(rows[2])
      expect(await screen.findByRole('heading', { name: 'Beta Two' })).toBeInTheDocument()

      // Customer B keeps its own successful groups; the failed group is empty.
      for (const key of RELATED_KEYS) {
        if (key === failing) continue
        expect(await screen.findByText(B_MARKERS[key])).toBeInTheDocument()
      }

      // Nothing of customer A survives the selection, in any group.
      for (const key of RELATED_KEYS) {
        expect(screen.queryByText(A_MARKERS[key])).toBeNull()
      }
      expect(screen.queryByText(B_MARKERS[failing])).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    },
  )

  it.each(['transport', 'JSON body'] as const)(
    'publishes current sibling collections while the estimates %s hangs and ignores its late result after a switch',
    async (mode) => {
      jest.useFakeTimers({ doNotFake: ['performance'] })
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      let releaseEstimate!: () => void
      const estimateGate = new Promise<void>((resolve) => { releaseEstimate = resolve })
      const siblingsDecoded = new Set<RelatedEndpoint>()
      const startedEstimate = jest.fn()
      let estimateSignal: AbortSignal | null | undefined

      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.startsWith('/api/customers?')) {
          return jsonResponse({
            data: [CUSTOMER_A, CUSTOMER_B],
            pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
          })
        }
        for (const key of RELATED_KEYS) {
          if (!url.startsWith(RELATED_ENDPOINTS[key])) continue
          if (url.includes('customerId=' + CUSTOMER_A.id)) {
            return jsonResponse([relatedRow(key, A_MARKERS[key], 'a')])
          }
          if (!url.includes('customerId=' + CUSTOMER_B.id)) break
          const rows = [relatedRow(key, B_MARKERS[key], 'b')]
          if (key === 'estimates') {
            estimateSignal = init?.signal
            if (mode === 'transport') {
              startedEstimate()
              await estimateGate
              return jsonResponse(rows)
            }
            return {
              ...jsonResponse(rows),
              json: async () => {
                startedEstimate()
                await estimateGate
                return rows
              },
            }
          }
          return {
            ...jsonResponse(rows),
            json: async () => {
              siblingsDecoded.add(key)
              return rows
            },
          }
        }
        return jsonResponse({ error: 'Unexpected URL: ' + url }, 404)
      })

      try {
        renderWithIntl(
          <CompanyContextProvider value={COMPANY}><CustomersPage /></CompanyContextProvider>,
          { locale: 'en' },
        )
        const rows = within(await screen.findByRole('table')).getAllByRole('row')
        await user.click(rows[1])
        for (const key of RELATED_KEYS) expect(await screen.findByText(A_MARKERS[key])).toBeInTheDocument()

        await user.click(rows[2])
        expect(screen.getByRole('heading', { name: 'Beta Two' })).toBeInTheDocument()
        expect(startedEstimate).toHaveBeenCalledTimes(1)
        expect(estimateSignal?.aborted).toBe(false)
        const siblings = RELATED_KEYS.filter((key) => key !== 'estimates')
        for (const key of siblings) expect(await screen.findByText(B_MARKERS[key])).toBeInTheDocument()
        expect(siblingsDecoded).toEqual(new Set(siblings))
        expect(screen.queryByText(B_MARKERS.estimates)).not.toBeInTheDocument()
        for (const key of RELATED_KEYS) expect(screen.queryByText(A_MARKERS[key])).not.toBeInTheDocument()

        await user.click(rows[1])
        expect(estimateSignal?.aborted).toBe(true)
        for (const key of RELATED_KEYS) expect(await screen.findByText(A_MARKERS[key])).toBeInTheDocument()
        await act(async () => { releaseEstimate() })
        for (const key of RELATED_KEYS) {
          expect(screen.queryByText(B_MARKERS[key])).not.toBeInTheDocument()
          expect(screen.getByText(A_MARKERS[key])).toBeInTheDocument()
        }
        expect(errorSpy).not.toHaveBeenCalled()
      } finally {
        jest.useRealTimers()
      }
    },
  )

  it.each(['transport', 'JSON body', 'successful read'] as const)(
    'keeps the current customer usable when estimates has a %s',
    async (mode) => {
      jest.useFakeTimers({ doNotFake: ['performance'] })
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      let releaseEstimate!: () => void
      const estimateGate = new Promise<void>((resolve) => { releaseEstimate = resolve })
      const startedEstimate = jest.fn()

      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith('/api/customers?')) {
          return jsonResponse({
            data: [CUSTOMER_A, CUSTOMER_B],
            pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
          })
        }
        for (const key of RELATED_KEYS) {
          if (!url.startsWith(RELATED_ENDPOINTS[key])) continue
          if (url.includes('customerId=' + CUSTOMER_A.id)) {
            return jsonResponse([relatedRow(key, A_MARKERS[key], 'a')])
          }
          if (!url.includes('customerId=' + CUSTOMER_B.id)) break
          const rows = [relatedRow(key, B_MARKERS[key], 'b')]
          if (key !== 'estimates') return jsonResponse(rows)

          startedEstimate()
          if (mode !== 'JSON body') {
            await estimateGate
            return jsonResponse(rows)
          }
          return {
            ...jsonResponse(rows),
            json: async () => {
              await estimateGate
              return rows
            },
          }
        }
        return jsonResponse({ error: 'Unexpected URL: ' + url }, 404)
      })

      try {
        renderWithIntl(
          <CompanyContextProvider value={COMPANY}><CustomersPage /></CompanyContextProvider>,
          { locale: 'en' },
        )
        const rows = within(await screen.findByRole('table')).getAllByRole('row')
        await user.click(rows[1])
        for (const key of RELATED_KEYS) expect(await screen.findByText(A_MARKERS[key])).toBeInTheDocument()

        await user.click(rows[2])
        const heading = screen.getByRole('heading', { name: 'Insurance Estimates' })
        const card = heading.closest<HTMLElement>('.rounded-pp-lg')!
        expect(startedEstimate).toHaveBeenCalledTimes(1)
        expect(card.querySelector('.animate-spin')).toBeInTheDocument()

        if (mode === 'successful read') {
          await act(async () => { releaseEstimate() })
          expect(within(card).getByText(B_MARKERS.estimates)).toBeInTheDocument()
        } else {
          // Give a stopped request time to surface recovery without switching customers.
          await act(async () => { await jest.advanceTimersByTimeAsync(120_000) })
          expect(within(card).queryByText(B_MARKERS.estimates)).not.toBeInTheDocument()
        }

        expect(screen.getByRole('heading', { name: 'Beta Two' })).toBeInTheDocument()
        for (const key of RELATED_KEYS) {
          expect(screen.queryByText(A_MARKERS[key])).not.toBeInTheDocument()
          if (key !== 'estimates') expect(screen.getByText(B_MARKERS[key])).toBeInTheDocument()
        }

        const retry = within(card).queryByRole('button', { name: /retry|try again/i })
        const stillLoading = card.querySelector('.animate-spin') !== null
        expect(stillLoading && !retry?.matches(':enabled')).toBe(false)
      } finally {
        jest.useRealTimers()
      }
    },
  )

  it.each(['rejected fetch', 'stalled transport', 'stalled JSON body'] as const)(
    'retries only the estimates section after a %s and keeps its fresh result',
    async (failure) => {
      jest.useFakeTimers({ doNotFake: ['performance'] })
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      const reads: Record<RelatedEndpoint, number> = { vehicles: 0, sales: 0, 'work orders': 0, estimates: 0 }
      let releaseStale!: () => void
      const staleGate = new Promise<void>((resolve) => { releaseStale = resolve })
      let releaseRetry!: () => void
      const retryGate = new Promise<void>((resolve) => { releaseRetry = resolve })
      const staleBodyRead = jest.fn()
      const staleMarker = 'OLD-B-ESTIMATE'
      const networkError = new TypeError('Synthetic estimate rejection')
      let firstEstimateSignal: AbortSignal | null | undefined

      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.startsWith('/api/customers?')) {
          return jsonResponse({
            data: [CUSTOMER_A, CUSTOMER_B],
            pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
          })
        }
        for (const key of RELATED_KEYS) {
          if (!url.startsWith(RELATED_ENDPOINTS[key])) continue
          if (url.includes('customerId=' + CUSTOMER_A.id)) {
            return jsonResponse([relatedRow(key, A_MARKERS[key], 'a')])
          }
          if (!url.includes('customerId=' + CUSTOMER_B.id)) break

          reads[key] += 1
          const fresh = [relatedRow(key, B_MARKERS[key], 'b')]
          if (key !== 'estimates') return jsonResponse(fresh)
          if (reads.estimates > 1) {
            await retryGate
            return jsonResponse(fresh)
          }

          firstEstimateSignal = init?.signal
          if (failure === 'rejected fetch') throw networkError
          const stale = [relatedRow(key, staleMarker, 'old-b')]
          if (failure === 'stalled transport') {
            await staleGate
            return jsonResponse(stale)
          }
          return {
            ...jsonResponse(stale),
            json: async () => {
              staleBodyRead()
              await staleGate
              return stale
            },
          }
        }
        return jsonResponse({ error: 'Unexpected URL: ' + url }, 404)
      })

      try {
        renderWithIntl(
          <CompanyContextProvider value={COMPANY}><CustomersPage /></CompanyContextProvider>,
          { locale: 'en' },
        )
        const rows = within(await screen.findByRole('table')).getAllByRole('row')
        await user.click(rows[1])
        for (const key of RELATED_KEYS) expect(await screen.findByText(A_MARKERS[key])).toBeInTheDocument()
        await user.click(rows[2])

        const card = screen.getByRole('heading', { name: 'Insurance Estimates' }).closest<HTMLElement>('.rounded-pp-lg')!
        const estimates = within(card)
        if (failure === 'rejected fetch') {
          expect(errorSpy).toHaveBeenCalledWith('Error fetching related data:', networkError)
        } else {
          if (failure === 'stalled JSON body') expect(staleBodyRead).toHaveBeenCalledTimes(1)
          expect(firstEstimateSignal?.aborted).toBe(false)
          await act(async () => { await jest.advanceTimersByTimeAsync(120_000) })
          expect(firstEstimateSignal?.aborted).toBe(true)
        }

        expect(reads).toEqual({ vehicles: 1, sales: 1, 'work orders': 1, estimates: 1 })
        const retry = await estimates.findByRole('button', { name: /retry|try again/i })
        expect(retry).toBeEnabled()
        expect(estimates.queryByText(B_MARKERS.estimates)).not.toBeInTheDocument()
        await user.click(retry)
        expect(reads).toEqual({ vehicles: 1, sales: 1, 'work orders': 1, estimates: 2 })
        expect(screen.getByRole('heading', { name: 'Beta Two' })).toBeInTheDocument()
        for (const key of RELATED_KEYS) {
          if (key !== 'estimates') expect(screen.getByText(B_MARKERS[key])).toBeInTheDocument()
        }

        await act(async () => { releaseRetry() })
        expect(estimates.getByText(B_MARKERS.estimates)).toBeInTheDocument()
        await act(async () => { releaseStale() })
        expect(estimates.getByText(B_MARKERS.estimates)).toBeInTheDocument()
        expect(estimates.queryByText(staleMarker)).not.toBeInTheDocument()
        expect(estimates.queryByRole('button', { name: /retry|try again/i })).not.toBeInTheDocument()
        for (const key of RELATED_KEYS) {
          expect(screen.getByText(B_MARKERS[key])).toBeInTheDocument()
          expect(screen.queryByText(A_MARKERS[key])).not.toBeInTheDocument()
        }
      } finally {
        jest.useRealTimers()
      }
    },
  )

  it.each([
    {
      locale: 'en',
      heading: 'Insurance Estimates',
      errorMessage: 'An unexpected error occurred. Please try again.',
      retryLabel: 'Try again',
    },
    {
      locale: 'ar',
      heading: 'تقديرات التأمين',
      errorMessage: 'حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى.',
      retryLabel: 'أعد المحاولة',
    },
  ] as const)('announces a localized estimates failure for the selected customer ($locale)', async ({
    locale, heading, errorMessage, retryLabel,
  }) => {
    let releaseFailure!: () => void
    const failureGate = new Promise<void>((resolve) => { releaseFailure = resolve })
    const estimatesRead = jest.fn()

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/customers?')) {
        return jsonResponse({
          data: [CUSTOMER_B],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        })
      }
      for (const key of RELATED_KEYS) {
        if (!url.startsWith(RELATED_ENDPOINTS[key]) || !url.includes('customerId=' + CUSTOMER_B.id)) continue
        if (key === 'estimates') {
          estimatesRead()
          if (estimatesRead.mock.calls.length === 1) {
            await failureGate
            return jsonResponse({ error: 'Synthetic estimates failure' }, 500)
          }
        }
        return jsonResponse([relatedRow(key, B_MARKERS[key], 'b')])
      }
      return jsonResponse({ error: 'Unexpected fixture URL: ' + url }, 404)
    })

    const user = userEvent.setup()
    const { container } = renderWithIntl(
      <CompanyContextProvider value={COMPANY}><CustomersPage /></CompanyContextProvider>,
      { locale },
    )
    const rows = within(await screen.findByRole('table')).getAllByRole('row')
    await user.click(rows[1])
    const card = screen.getByRole('heading', { name: heading }).closest<HTMLElement>('.rounded-pp-lg')!
    const estimates = within(card)
    expect(estimatesRead).toHaveBeenCalledTimes(1)
    expect(estimates.queryByText(errorMessage)).not.toBeInTheDocument()

    await act(async () => { releaseFailure() })
    expect(await estimates.findByText(errorMessage)).toBeVisible()
    expect(screen.getByRole('heading', { name: CUSTOMER_B.name })).toBeVisible()
    expect(screen.getByText(B_MARKERS.sales)).toBeVisible()

    const announcement = Array.from(container.querySelectorAll(
      '[role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"]',
    )).find((node) => !isInaccessible(node) && node.getAttribute('aria-live') !== 'off'
      && node.textContent?.includes(errorMessage))

    const retry = estimates.getByRole('button', { name: retryLabel })
    expect(retry).toBeEnabled()
    retry.focus()
    expect(retry).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(await estimates.findByText(B_MARKERS.estimates)).toBeVisible()
    expect(estimatesRead).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: CUSTOMER_B.name })).toBeVisible()

    expect(announcement).toBeDefined()
  })

  const failureModes = ['malformed HTTP 200', 'rejected fetch'] as const
  type FailureMode = (typeof failureModes)[number]
  const failureCases = RELATED_KEYS.flatMap((section) =>
    failureModes.map((mode) => ({ section, mode })),
  )

  function failRelatedRead(mode: FailureMode, networkError: TypeError): Response {
    if (mode === 'rejected fetch') throw networkError
    return {
      ...jsonResponse(null),
      json: async () => JSON.parse('{"data":'),
    }
  }

  it.each(failureCases)(
    'keeps the other three B collections when the $section read fails with $mode',
    async ({ section, mode }) => {
      let releaseFailure!: () => void
      let releaseSiblings!: () => void
      const failureGate = new Promise<void>((resolve) => { releaseFailure = resolve })
      const siblingGate = new Promise<void>((resolve) => { releaseSiblings = resolve })
      const networkError = new TypeError('Synthetic related GET rejection')
      const fetchRelated = jest.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString()
        if (url.startsWith('/api/customers?')) {
          return jsonResponse({
            data: [CUSTOMER_A, CUSTOMER_B],
            pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
          })
        }
        for (const key of RELATED_KEYS) {
          if (!url.startsWith(RELATED_ENDPOINTS[key])) continue
          if (url.includes('customerId=' + CUSTOMER_A.id)) {
            return jsonResponse([relatedRow(key, A_MARKERS[key], 'a')])
          }
          if (url.includes('customerId=' + CUSTOMER_B.id)) {
            if (key === section) {
              await failureGate
              return failRelatedRead(mode, networkError)
            }
            await siblingGate
            return jsonResponse([relatedRow(key, B_MARKERS[key], 'b')])
          }
        }
        return jsonResponse({ error: 'Unexpected URL: ' + url }, 404)
      })
      global.fetch = fetchRelated

      renderWithIntl(
        <CompanyContextProvider value={COMPANY}>
          <CustomersPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )

      const table = await screen.findByRole('table')
      const rows = within(table).getAllByRole('row')
      await userEvent.click(rows[1])
      for (const key of RELATED_KEYS) {
        expect(await screen.findByText(A_MARKERS[key])).toBeInTheDocument()
      }

      await userEvent.click(rows[2])
      expect(screen.getByRole('heading', { name: 'Beta Two' })).toBeInTheDocument()
      for (const key of RELATED_KEYS) {
        expect(screen.queryByText(A_MARKERS[key])).not.toBeInTheDocument()
        expect(fetchRelated).toHaveBeenCalledWith(
          RELATED_ENDPOINTS[key] + 'customerId=' + CUSTOMER_B.id + '&all=true',
          expect.objectContaining({ signal: expect.any(AbortSignal) }),
        )
      }

      await act(async () => { releaseFailure() })
      await act(async () => { releaseSiblings() })

      expect(RELATED_KEYS.filter((key) => screen.queryByText(B_MARKERS[key]))).toEqual(
        RELATED_KEYS.filter((key) => key !== section),
      )
      for (const key of RELATED_KEYS) {
        expect(screen.queryByText(A_MARKERS[key])).not.toBeInTheDocument()
      }
      const expectedError = mode === 'rejected fetch' ? networkError : expect.any(SyntaxError)
      expect(errorSpy.mock.calls.flat()).toContainEqual(expectedError)
    },
  )

  it.each(failureModes)(
    'ignores a late %s from customer A after the four B collections load',
    async (mode) => {
      let releaseStale!: () => void
      const staleGate = new Promise<void>((resolve) => { releaseStale = resolve })
      const networkError = new TypeError('Synthetic stale related GET rejection')
      const startFailure = jest.fn()
      let staleSignal: AbortSignal | null | undefined

      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString()
        if (url.startsWith('/api/customers?')) {
          return jsonResponse({
            data: [CUSTOMER_A, CUSTOMER_B],
            pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
          })
        }
        for (const key of RELATED_KEYS) {
          if (!url.startsWith(RELATED_ENDPOINTS[key])) continue
          if (url.includes('customerId=' + CUSTOMER_B.id)) {
            return jsonResponse([relatedRow(key, B_MARKERS[key], 'b')])
          }
          if (url.includes('customerId=' + CUSTOMER_A.id)) {
            if (key !== 'estimates') return jsonResponse([relatedRow(key, A_MARKERS[key], 'a')])
            staleSignal = init?.signal
            if (mode === 'rejected fetch') {
              startFailure()
              await staleGate
              return failRelatedRead(mode, networkError)
            }
            const malformed = failRelatedRead(mode, networkError)
            return {
              ...malformed,
              json: async () => {
                startFailure()
                await staleGate
                return malformed.json()
              },
            }
          }
        }
        return jsonResponse({ error: 'Unexpected URL: ' + url }, 404)
      })

      renderWithIntl(
        <CompanyContextProvider value={COMPANY}>
          <CustomersPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )

      const table = await screen.findByRole('table')
      const rows = within(table).getAllByRole('row')
      await userEvent.click(rows[1])
      expect(startFailure).toHaveBeenCalledTimes(1)
      expect(staleSignal?.aborted).toBe(false)

      await userEvent.click(rows[2])
      expect(staleSignal?.aborted).toBe(true)
      expect(screen.getByRole('heading', { name: 'Beta Two' })).toBeInTheDocument()
      for (const key of RELATED_KEYS) {
        expect(await screen.findByText(B_MARKERS[key])).toBeInTheDocument()
      }

      await act(async () => { releaseStale() })
      for (const key of RELATED_KEYS) {
        expect(screen.queryByText(A_MARKERS[key])).not.toBeInTheDocument()
        expect(screen.getByText(B_MARKERS[key])).toBeInTheDocument()
      }
      expect(errorSpy).not.toHaveBeenCalled()
    },
  )

  it('never lets the delayed answers of a superseded selection overwrite customer B', async () => {
    const unhandled: Array<unknown> = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    try {
      let releaseA!: () => void
      const gateA = new Promise<void>((resolve) => { releaseA = resolve })

      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString()
        if (url.startsWith('/api/customers?')) {
          return jsonResponse({
            data: [CUSTOMER_A, CUSTOMER_B],
            pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
          })
        }
        const forCustomer = (id: string) => url.includes(`customerId=${id}`)
        for (const key of RELATED_KEYS) {
          if (url.startsWith(RELATED_ENDPOINTS[key])) {
            if (forCustomer(CUSTOMER_A.id)) {
              // Customer A answers late: the response was already buffered when
              // the selection changed, so the abort cannot stop its body.
              return gateA.then(() => jsonResponse([relatedRow(key, A_MARKERS[key], 'a')])) as unknown as Response
            }
            if (forCustomer(CUSTOMER_B.id)) return jsonResponse([relatedRow(key, B_MARKERS[key], 'b')])
            return jsonResponse({ error: `Unexpected ${key} URL: ${url}` }, 404)
          }
        }
        return jsonResponse({ error: `Unexpected URL: ${url}` }, 404)
      }) as unknown as typeof global.fetch

      renderWithIntl(
        <CompanyContextProvider value={COMPANY}>
          <CustomersPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )

      const table = await screen.findByRole('table')
      const rows = within(table).getAllByRole('row')
      await userEvent.click(rows[1])
      await userEvent.click(rows[2])

      expect(await screen.findByRole('heading', { name: 'Beta Two' })).toBeInTheDocument()
      for (const key of RELATED_KEYS) {
        expect(await screen.findByText(B_MARKERS[key])).toBeInTheDocument()
      }

      // Customer A answers after the selection moved on: its rows must never
      // reach the screen, and the abort must stay silent.
      await act(async () => { releaseA() })
      await act(async () => {})
      await act(async () => {})

      for (const key of RELATED_KEYS) {
        expect(screen.queryByText(A_MARKERS[key])).toBeNull()
        expect(screen.queryByText(B_MARKERS[key])).toBeInTheDocument()
      }
      expect(errorSpy).not.toHaveBeenCalled()
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})
