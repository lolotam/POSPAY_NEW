/**
 * Station 2.7d (review round 1): the review of an insurance estimate.
 *
 * Two rules are pinned here.
 *
 * - P1-4: the discount of a line is a markdown in percent. Leaving the field
 *   at 0 must not change the approved amount: the routes of the labour and of
 *   the parts enforce the decimals of the currency, so an amount that was
 *   rounded at two decimals on the way out is a different amount on the way in
 *   (1.234 becomes 1.230).
 * - P2-9: the amounts of the estimate are written with the formatting layer, so
 *   a browser whose language writes Arabic-Indic digits cannot show them.
 */

import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { mulDivMoney } from '@/lib/money'

jest.setTimeout(30000)

const mockRouter = { push: jest.fn(), replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/insurance-estimates/est-1',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Owner',
        role: 'owner',
        businessType: 'auto_service',
        accountId: 'acct-1',
        tenantName: 'Acme Auto',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
  ServiceTypeModal: () => null,
  ItemModal: () => null,
  StockAdjustmentModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

jest.mock('@/components/print', () => ({
  PrintPreview: ({ children, isOpen, branchTimeZone, currencyCode }: { children: React.ReactNode; isOpen: boolean; branchTimeZone: string; currencyCode: string }) => isOpen && <>
    <output data-testid="print-document-context">{branchTimeZone} {currencyCode}</output>
    {children}
  </>,
  EstimateTemplate: ({ currencyCode }: { currencyCode?: string }) => <output data-testid="template-currency">{currencyCode}</output>,
}))

jest.mock('@/components/estimates', () => ({
  RevisionComparisonModal: () => null,
  AttachmentBrowserModal: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/ui/document-viewer-context', () => ({
  useDocumentViewer: () => ({ openViewer: jest.fn() }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeDataMultiple: () => ({ refreshAll: jest.fn(), isRealtime: false, isConnected: false }),
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

import InsuranceEstimateDetailPage from '@/app/c/[slug]/insurance-estimates/[id]/page'

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Auto',
  businessType: 'auto_service',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const ESTIMATE = {
  id: 'est-1',
  branchTimeZone: 'Asia/Dubai',
  currencyCode: 'BHD',
  estimateNo: 'EST-0001',
  estimateType: 'insurance' as const,
  status: 'under_review',
  revisionNumber: 1,
  policyNumber: null,
  claimNumber: null,
  assessorName: 'Assessor',
  assessorPhone: null,
  assessorEmail: null,
  incidentDate: null,
  incidentDescription: null,
  odometerIn: 45000,
  originalSubtotal: '3.734',
  originalTaxAmount: '0.000',
  originalTotal: '3.734',
  approvedSubtotal: '0.000',
  approvedTaxAmount: '0.000',
  approvedTotal: '0.000',
  insuranceRemarks: null,
  reviewedAt: null,
  workOrderId: null,
  cancellationReason: null,
  holdStock: false,
  createdAt: '2026-01-01T09:00:00.000Z',
  customer: null,
  vehicle: null,
  insuranceCompany: null,
  workOrder: null,
  assessorId: null,
  assessor: null,
  revisions: [],
  items: [
    {
      id: 'item-service',
      itemType: 'service' as const,
      serviceTypeId: null,
      description: 'Inspection',
      hours: '1.000',
      rate: '1.234',
      itemId: null,
      partName: null,
      quantity: null,
      unitPrice: null,
      originalAmount: '1.234',
      approvedAmount: null,
      status: 'price_adjusted' as const,
      rejectionReason: null,
      assessorNotes: null,
      convertedToWorkOrderId: null,
      conversionSkippedReason: null,
      serviceType: null,
      item: null,
    },
    {
      id: 'item-part',
      itemType: 'part' as const,
      serviceTypeId: null,
      description: null,
      hours: null,
      rate: null,
      itemId: 'item-1',
      partName: 'Brake pad',
      quantity: '1.000',
      unitPrice: '1.234',
      originalAmount: '1.234',
      approvedAmount: null,
      status: 'price_adjusted' as const,
      rejectionReason: null,
      assessorNotes: null,
      convertedToWorkOrderId: null,
      conversionSkippedReason: null,
      serviceType: null,
      item: { id: 'item-1', name: 'Brake pad', sku: 'BP-1', barcode: null, oemPartNumber: null, pluCode: null },
    },
    {
      id: 'item-approved',
      itemType: 'part' as const,
      serviceTypeId: null,
      description: null,
      hours: null,
      rate: null,
      itemId: 'item-2',
      partName: 'Oil filter',
      quantity: '1.000',
      unitPrice: '2.500',
      originalAmount: '2.500',
      approvedAmount: '2.500',
      status: 'approved' as const,
      rejectionReason: null,
      assessorNotes: null,
      convertedToWorkOrderId: null,
      conversionSkippedReason: null,
      serviceType: null,
      item: { id: 'item-2', name: 'Oil filter', sku: 'OF-1', barcode: null, oemPartNumber: null, pluCode: null },
    },
  ],
}

/**
 * An estimate whose lines carry a saved markdown (review round 2, P2-8).
 *
 * An original of 10.000 KWD and an approval of 8.765 KWD open the field of
 * the markdown at 12%, because the field shows whole percent. Leaving the
 * field without touching it must never change the approval: 12% of 10.000 is
 * 8.800, another amount.
 */
const ESTIMATE_WITH_APPROVAL = {
  ...ESTIMATE,
  id: 'est-2',
  estimateNo: 'EST-0002',
  items: [
    {
      id: 'item-service-approved',
      itemType: 'service' as const,
      serviceTypeId: null,
      description: 'Labour with a markdown',
      hours: '1.000',
      rate: '10.000',
      itemId: null,
      partName: null,
      quantity: null,
      unitPrice: null,
      originalAmount: '10.000',
      approvedAmount: '8.765',
      status: 'price_adjusted' as const,
      rejectionReason: null,
      assessorNotes: null,
      convertedToWorkOrderId: null,
      conversionSkippedReason: null,
      serviceType: null,
      item: null,
    },
    {
      id: 'item-part-approved',
      itemType: 'part' as const,
      serviceTypeId: null,
      description: null,
      hours: null,
      rate: null,
      itemId: 'item-3',
      partName: 'Brake disc',
      quantity: '3.000',
      unitPrice: '3.333',
      originalAmount: '10.000',
      approvedAmount: '8.765',
      status: 'price_adjusted' as const,
      rejectionReason: null,
      assessorNotes: null,
      convertedToWorkOrderId: null,
      conversionSkippedReason: null,
      serviceType: null,
      item: { id: 'item-3', name: 'Brake disc', sku: 'BD-1', barcode: null, oemPartNumber: null, pluCode: null },
    },
  ],
}

const fetchMock = jest.fn()

/** The requests that asked the server to save the review of a line. */
function reviewRequests(): Array<Record<string, unknown>> {
  return fetchMock.mock.calls
    .filter(
      ([url, init]) =>
        /^\/api\/insurance-estimates\/est-\d+\/review$/.test(String(url)) &&
        (init as RequestInit | undefined)?.method === 'PUT',
    )
    .map(([, init]) => JSON.parse((init as RequestInit).body as string))
}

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
      writable: true,
      value: () => [],
    })
  }
})

beforeEach(() => {
  jest.clearAllMocks()
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/insurance-estimates/est-1') {
      return { ok: true, status: 200, json: async () => ESTIMATE } as Response
    }
    if (url === '/api/insurance-estimates/est-2') {
      return { ok: true, status: 200, json: async () => ESTIMATE_WITH_APPROVAL } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

/** Renders the estimate and waits for its lines. */
async function renderEstimate(id = 'est-1', locale: 'en' | 'ar' = 'en'): Promise<HTMLElement> {
  const params = Promise.resolve({ slug: 'acme', id })
  let container!: HTMLElement
  await act(async () => {
    const result = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <React.Suspense fallback={null}>
          <InsuranceEstimateDetailPage params={params} />
        </React.Suspense>
      </CompanyContextProvider>,
      { locale },
    )
    container = result.container
  })
  await screen.findByText(id === 'est-1' ? 'EST-0001' : 'EST-0002')
  return container
}

/** The "% off" fields of the lines the assessor may still adjust. */
function markdownInputs(container: HTMLElement): HTMLInputElement[] {
  return Array.from(
    container.querySelectorAll<HTMLInputElement>('input[type="number"][max="100"]'),
  )
}

it('passes the document branch and currency to its preview without overriding the template currency', async () => {
  await renderEstimate()
  fireEvent.click(screen.getByRole('button', { name: 'Print' }))

  expect(screen.getByTestId('print-document-context')).toHaveTextContent('Asia/Dubai BHD')
  expect(screen.getByTestId('template-currency')).toBeEmptyDOMElement()
})

describe('The discount of a line of an insurance estimate (review round 1, P1-4)', () => {
  it('does not change the approved amount when the field is left at 0%', async () => {
    const container = await renderEstimate()

    const inputs = markdownInputs(container)
    expect(inputs).toHaveLength(2)

    for (const input of inputs) {
      fireEvent.change(input, { target: { value: '0' } })
      fireEvent.blur(input)
    }

    // Nothing changed, so nothing is saved: an amount that was rounded on the
    // way out would be saved as 1.230 by the routes of the labour and the parts.
    await act(async () => {
      await Promise.resolve()
    })
    expect(reviewRequests()).toHaveLength(0)
  })

  it('saves the amount of the route when the field carries a markdown', async () => {
    const container = await renderEstimate()

    const input = markdownInputs(container)[0]
    fireEvent.change(input, { target: { value: '10' } })
    fireEvent.blur(input)

    await waitFor(() => {
      expect(reviewRequests()).toHaveLength(1)
    })

    // The route of the review stores the amount at the decimals of the
    // currency: 1.234 x 90 / 100 is 1.111, never 1.11.
    const expected = mulDivMoney('1.234', '90', '100', 'KWD')
    expect(expected).toBe('1.111')
    const items = reviewRequests()[0].items as Array<{ approvedAmount: number }>
    expect(items[0].approvedAmount).toBe(1.111)
  })
})

describe('The markdown of a line that carries a saved approval (review round 2, P2-8)', () => {
  it('does not change the approved amount when the field is left at the markdown it opens on', async () => {
    // The field opens on the markdown of the approval that is saved, rounded
    // for the screen: an approval of 8.765 on an original of 10.000 opens on
    // 12%. Leaving the field without touching it must not save 8.800.
    const container = await renderEstimate('est-2')

    const inputs = markdownInputs(container)
    expect(inputs).toHaveLength(2)
    // The field opens on 12%, for the labour and for the parts.
    expect(inputs[0].value).toBe('12')
    expect(inputs[1].value).toBe('12')

    for (const input of inputs) {
      fireEvent.blur(input)
    }

    await act(async () => {
      await Promise.resolve()
    })
    // Nothing changed, so nothing is saved.
    expect(reviewRequests()).toHaveLength(0)
  })

  it('preserves the saved approval when the rounded unit price is left untouched', async () => {
    const container = await renderEstimate('est-2')
    const input = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="number"]'))
      .find((field) => field.value === '2.922')
    expect(input).toBeDefined()
    fireEvent.blur(input!)
    expect(reviewRequests()).toHaveLength(0)
  })

  it('applies the displayed markdown when the reviewer deliberately re-enters it', async () => {
    const container = await renderEstimate('est-2')
    for (const input of markdownInputs(container)) {
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.change(input, { target: { value: '12' } })
      fireEvent.blur(input)
    }
    await waitFor(() => expect(reviewRequests()).toHaveLength(2))
    const amounts = reviewRequests().map((request) => {
      const items = request.items as Array<{ approvedAmount: number | string }>
      return Number(items[0].approvedAmount)
    })
    expect(amounts).toEqual([8.8, 8.8])
  })

  it.each([0, 1])('preserves the saved discount when markdown field %i is cleared', async (index) => {
    const container = await renderEstimate('est-2')
    const input = markdownInputs(container)[index]
    expect(input.value).toBe('12')
    await act(async () => {
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.blur(input)
    })
    expect(reviewRequests()).toHaveLength(0)
  })

  it.each(['', '-1', '0'])('preserves the saved approval for unit price %j', async (value) => {
    const container = await renderEstimate('est-2')
    const input = container.querySelector<HTMLInputElement>('input[value="2.922"]')!
    expect(input).toBeInTheDocument()
    await act(async () => {
      fireEvent.change(input, { target: { value } })
      fireEvent.blur(input)
    })
    expect(reviewRequests()).toHaveLength(0)
  })

  it('clears the approval when the markdown is 0% after a saved markdown', async () => {
    // The guard of the screen compares with the approval that is saved, not
    // with the original: a markdown of 0% after a saved markdown clears the
    // approval, and the approval of the original is saved.
    const container = await renderEstimate('est-2')

    const inputs = markdownInputs(container)
    expect(inputs).toHaveLength(2)

    for (const input of inputs) {
      fireEvent.change(input, { target: { value: '0' } })
      fireEvent.blur(input)
    }

    await waitFor(() => {
      expect(reviewRequests()).toHaveLength(2)
    })

    for (const request of reviewRequests()) {
      const items = request.items as Array<{ approvedAmount: number }>
      expect(Number(items[0].approvedAmount)).toBe(10)
    }
  })
})

describe('The digits of the amounts of an insurance estimate (review round 1, P2-9)', () => {
  it.each(['en', 'ar'] as const)('keeps a fractional part quantity in %s', async (locale) => {
    const fallback = fetchMock.getMockImplementation()!
    const estimate = {
      ...ESTIMATE,
      items: ESTIMATE.items.map(item => item.id === 'item-part' ? { ...item, quantity: '1234.567' } : item),
    }
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) =>
      input === '/api/insurance-estimates/est-1'
        ? Promise.resolve({ ok: true, status: 200, json: async () => estimate })
        : fallback(input, init),
    )

    await renderEstimate('est-1', locale)
    const part = screen.getByRole('row', { name: /Brake pad/ })
    expect(part).toHaveTextContent('1,234.567')
  })

  it('writes the amounts with the formatting layer, whatever the digits of the device', async () => {
    // A device whose language writes Arabic-Indic digits: a bare
    // toLocaleString() follows the device, the formatting layer does not.
    const original = Number.prototype.toLocaleString
    Number.prototype.toLocaleString = function toLocaleStringOfDevice() {
      return '١٬٢٣٤٫٥'
    }
    try {
      await renderEstimate()

      // The original amount of the part and the approved amount of the other part.
      expect(screen.getAllByText('1.234').length).toBeGreaterThan(0)
      expect(screen.getAllByText('2.500').length).toBeGreaterThan(0)
      expect(screen.queryByText('١٬٢٣٤٫٥')).toBeNull()
    } finally {
      Number.prototype.toLocaleString = original
    }
  })
})
