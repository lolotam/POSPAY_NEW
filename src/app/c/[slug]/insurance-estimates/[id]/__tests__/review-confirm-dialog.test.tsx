/**
 * The confirmation of the review of an insurance estimate (review round 1,
 * P3).
 *
 * The sheet of the review and the confirmation of the outcome are two
 * dialogs, and only one of them is on the screen at a time: the sheet closes
 * before the confirmation opens, so the person who reviews never answers a
 * question behind another one.
 */

import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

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
  PrintPreview: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  EstimateTemplate: () => null,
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
  currencyCode: 'KWD',
  estimateNo: 'EST-0001',
  estimateType: 'insurance' as const,
  status: 'under_review',
  revisionNumber: 1,
  policyNumber: null,
  claimNumber: null,
  assessorName: null,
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
  ],
}

const fetchMock = jest.fn()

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
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

/** Renders the estimate that waits for a review. */
async function renderEstimate(): Promise<void> {
  const params = Promise.resolve({ slug: 'acme', id: 'est-1' })
  await act(async () => {
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <React.Suspense fallback={null}>
          <InsuranceEstimateDetailPage params={params} />
        </React.Suspense>
      </CompanyContextProvider>,
    )
  })
  await screen.findByText('EST-0001')
}

describe('the confirmation of the review of an insurance estimate', () => {
  it('opens one confirmation and closes the sheet of the review', async () => {
    await renderEstimate()

    // The sheet of the review opens first.
    fireEvent.click(screen.getByRole('button', { name: 'Complete Review' }))
    expect(await screen.findByText('Complete Insurance Review')).toBeInTheDocument()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)

    // The outcome opens the confirmation, and the sheet closes with it.
    fireEvent.click(screen.getByRole('button', { name: 'Approve All' }))

    await waitFor(() => {
      expect(screen.getAllByRole('dialog')).toHaveLength(1)
    })
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Are you sure you want to complete this review as "approved"?',
    )
    // The sheet of the review is closed: it leaves the screen once its
    // exit is over.
    await waitFor(() => {
      expect(screen.queryByText('Complete Insurance Review')).toBeNull()
    })
  })
})
