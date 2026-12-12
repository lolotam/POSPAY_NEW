import * as React from 'react'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.setTimeout(20000)

beforeAll(() => {
  Element.prototype.getAnimations = () => []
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
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  prefetch: jest.fn(),
  back: jest.fn(),
}
const mockUseRealtimeDataMultiple = jest.fn()

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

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

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
  useCompanyOptional: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

jest.mock('@/components/ui/document-viewer-context', () => ({
  useDocumentViewer: () => ({
    openViewer: jest.fn(),
    closeViewer: jest.fn(),
    isOpen: false,
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeDataMultiple: (...args: unknown[]) => mockUseRealtimeDataMultiple(...args),
  useRealtimeData: jest.fn(() => ({ refresh: jest.fn(), isRealtime: false, isConnected: false })),
  useRealtimeDocument: jest.fn(() => ({ refresh: jest.fn(), otherUsers: [], isRealtime: false, isConnected: false })),
}))

jest.mock('@/components/print', () => ({
  PrintPreview: () => null,
  EstimateTemplate: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/estimates', () => ({
  RevisionComparisonModal: () => null,
  AttachmentBrowserModal: () => null,
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
  ServiceTypeModal: () => null,
  ItemModal: () => null,
  StockAdjustmentModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

import InsuranceEstimateDetailPage from '@/app/c/[slug]/insurance-estimates/[id]/page'

interface EstimateFixture {
  id: string
  estimateNo: string
  estimateType: 'insurance' | 'direct'
  status: string
  revisionNumber: number
  policyNumber: string | null
  claimNumber: string | null
  assessorName: string | null
  assessorPhone: string | null
  assessorEmail: string | null
  incidentDate: string | null
  incidentDescription: string | null
  odometerIn: number | null
  originalSubtotal: string
  originalTaxAmount: string
  originalTotal: string
  approvedSubtotal: string
  approvedTaxAmount: string
  approvedTotal: string
  insuranceRemarks: string | null
  reviewedAt: string | null
  workOrderId: string | null
  cancellationReason: string | null
  holdStock: boolean
  createdAt: string
  customer: { id: string; name: string; phone: string | null; balance: string } | null
  vehicle: { id: string; make: string; model: string; year: number | null; licensePlate: string | null } | null
  insuranceCompany: { id: string; name: string; shortName: string | null; phone: string | null; email: string | null } | null
  workOrder: { id: string; orderNo: string } | null
  assessorId: string | null
  assessor: { id: string; name: string; phone: string | null; email: string | null; insuranceCompanyId: string | null } | null
  items: Array<{
    id: string
    itemType: 'service' | 'part'
    serviceTypeId: string | null
    description: string | null
    hours: string | null
    rate: string | null
    itemId: string | null
    partName: string | null
    quantity: string | null
    unitPrice: string | null
    originalAmount: string
    approvedAmount: string | null
    status: 'pending' | 'approved' | 'price_adjusted' | 'rejected' | 'requires_reinspection'
    rejectionReason: string | null
    assessorNotes: string | null
    convertedToWorkOrderId: string | null
    conversionSkippedReason: string | null
    serviceType?: { name: string } | null
    item?: { name: string } | null
  }>
  revisions: Array<{
    id: string
    revisionNumber: number
    changeReason: string | null
    createdAt: string
    changedByUser?: { fullName: string } | null
  }>
}

function makeEstimate(overrides: Partial<EstimateFixture> = {}): EstimateFixture {
  return {
    id: 'est-1',
    estimateNo: 'EST-0001',
    estimateType: 'insurance',
    status: 'draft',
    revisionNumber: 1,
    policyNumber: 'POL-123',
    claimNumber: 'CLM-456',
    assessorName: 'Initial Assessor',
    assessorPhone: '555-0199',
    assessorEmail: 'assessor@example.com',
    incidentDate: '2026-01-01',
    incidentDescription: null,
    odometerIn: 30000,
    originalSubtotal: '100.00',
    originalTaxAmount: '0.00',
    originalTotal: '100.00',
    approvedSubtotal: '0.00',
    approvedTaxAmount: '0.00',
    approvedTotal: '0.00',
    insuranceRemarks: null,
    reviewedAt: null,
    workOrderId: null,
    cancellationReason: null,
    holdStock: false,
    createdAt: '2026-01-01T09:00:00.000Z',
    customer: { id: 'cust-1', name: 'Jane Smith', phone: '555-0101', balance: '0' },
    vehicle: { id: 'veh-1', make: 'Honda', model: 'Accord', year: 2023, licensePlate: 'XYZ-789' },
    insuranceCompany: { id: 'ins-1', name: 'Safe Insurance', shortName: 'SAFE', phone: null, email: null },
    workOrder: null,
    assessorId: 'asr-1',
    assessor: { id: 'asr-1', name: 'Initial Assessor', phone: '555-0199', email: 'assessor@example.com', insuranceCompanyId: 'ins-1' },
    items: [
      {
        id: 'item-1',
        itemType: 'service',
        serviceTypeId: 'st-1',
        description: 'Bumper Repair',
        hours: '2.00',
        rate: '50.00',
        itemId: null,
        partName: null,
        quantity: null,
        unitPrice: null,
        originalAmount: '100.00',
        approvedAmount: null,
        status: 'pending',
        rejectionReason: null,
        assessorNotes: null,
        convertedToWorkOrderId: null,
        conversionSkippedReason: null,
        serviceType: { name: 'Bumper Repair' },
      },
    ],
    revisions: [],
    ...overrides,
  }
}

let latestRealtimeFns: Array<() => void | Promise<void>> = []
let currentEstimate: EstimateFixture
let currentAssessors: Array<{
  id: string
  name: string
  phone: string | null
  email: string | null
  insuranceCompanyId: string | null
}>

function setupFetchMock() {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = (init?.method || 'GET').toUpperCase()

    if (url === '/api/insurance-estimates/est-1' && method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => currentEstimate,
      } as Response
    }

    if (url === '/api/insurance-estimates/est-1' && method === 'PUT') {
      const parsed = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      const assessorId = (parsed.assessorId as string | null) ?? null
      const assessorName = (parsed.assessorName as string | null) ?? null
      const assessorPhone = (parsed.assessorPhone as string | null) ?? null
      const assessorEmail = (parsed.assessorEmail as string | null) ?? null
      currentEstimate = {
        ...currentEstimate,
        assessorId,
        assessorName,
        assessorPhone,
        assessorEmail,
        assessor: assessorId && assessorName
          ? {
              id: assessorId,
              name: assessorName,
              phone: assessorPhone,
              email: assessorEmail,
              insuranceCompanyId: currentEstimate.insuranceCompany?.id ?? null,
            }
          : currentEstimate.assessor,
      }
      return {
        ok: true,
        status: 200,
        json: async () => currentEstimate,
      } as Response
    }

    if (url === '/api/insurance-assessors' && method === 'POST') {
      const parsed = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      const created = {
        id: 'asr-created',
        name: String(parsed.name || ''),
        phone: (parsed.phone as string | null) ?? null,
        email: (parsed.email as string | null) ?? null,
        insuranceCompanyId: (parsed.insuranceCompanyId as string | null) ?? null,
      }
      currentAssessors = [...currentAssessors, created]
      return {
        ok: true,
        status: 200,
        json: async () => created,
      } as Response
    }

    if (url.startsWith('/api/insurance-assessors') && method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => currentAssessors,
      } as Response
    }

    return {
      ok: true,
      status: 200,
      json: async () => [],
    } as Response
  }) as unknown as typeof fetch
}

function getAssessorCard() {
  const heading = screen.getByRole('heading', { name: 'Assessor' })
  const card = heading.closest('div')?.parentElement
  expect(card).not.toBeNull()
  return within(card as HTMLElement)
}

async function triggerBackgroundRefresh() {
  await act(async () => {
    await Promise.all(latestRealtimeFns.map((fn) => fn()))
  })
}

async function renderLoadedEstimate(expectedAssessorText = 'Initial Assessor') {
  const params = Promise.resolve({ slug: 'acme', id: 'est-1' })
  await act(async () => {
    render(
      <React.Suspense fallback={null}>
        <InsuranceEstimateDetailPage params={params} />
      </React.Suspense>,
    )
  })
  await screen.findByRole('heading', { name: 'EST-0001' })
  await waitFor(() => {
    expect(getAssessorCard().getByText(expectedAssessorText)).toBeInTheDocument()
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  latestRealtimeFns = []
  currentEstimate = makeEstimate()
  currentAssessors = [
    {
      id: 'asr-1',
      name: 'Initial Assessor',
      phone: '555-0199',
      email: 'assessor@example.com',
      insuranceCompanyId: 'ins-1',
    },
  ]
  mockUseRealtimeDataMultiple.mockImplementation((fetchFns: Array<() => void | Promise<void>>) => {
    latestRealtimeFns = fetchFns
    return { refreshAll: jest.fn(), isRealtime: false, isConnected: false }
  })
  setupFetchMock()
})

afterEach(() => {
  cleanup()
})

describe('InsuranceEstimateDetailPage assessor form refresh', () => {
  it('preserves typed assessor name when a background refresh runs during editing', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedEstimate()

    const assessorCard = getAssessorCard()
    await user.click(assessorCard.getByRole('button', { name: 'Edit' }))

    const nameInput = assessorCard.getByPlaceholderText('Name *')
    await user.clear(nameInput)
    await user.type(nameInput, 'Typed Local Assessor')

    currentEstimate = makeEstimate({
      assessorName: 'Server Updated Assessor',
      assessor: {
        id: 'asr-2',
        name: 'Server Updated Assessor',
        phone: '555-0200',
        email: 'server@example.com',
        insuranceCompanyId: 'ins-1',
      },
      assessorId: 'asr-2',
    })

    await triggerBackgroundRefresh()

    expect(nameInput).toHaveValue('Typed Local Assessor')
  })

  it('shows the server newer assessor name in the read-only view after cancelling editing', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedEstimate()

    const assessorCard = getAssessorCard()
    await user.click(assessorCard.getByRole('button', { name: 'Edit' }))

    const nameInput = assessorCard.getByPlaceholderText('Name *')
    await user.clear(nameInput)
    await user.type(nameInput, 'Draft Assessor Name')

    currentEstimate = makeEstimate({
      assessorName: 'Server Newer Assessor',
      assessorId: 'asr-2',
    })

    await triggerBackgroundRefresh()
    expect(nameInput).toHaveValue('Draft Assessor Name')

    await user.click(assessorCard.getByRole('button', { name: 'Cancel' }))

    await waitFor(() => {
      expect(assessorCard.getByText('Server Newer Assessor')).toBeInTheDocument()
    })
  })

  it('updates the displayed assessor name on background refresh when not editing', async () => {
    await renderLoadedEstimate()

    currentEstimate = makeEstimate({
      assessorName: 'Remote Updated Assessor',
      assessorId: 'asr-2',
    })

    await triggerBackgroundRefresh()

    await waitFor(() => {
      expect(getAssessorCard().getByText('Remote Updated Assessor')).toBeInTheDocument()
    })
  })

  it('seeds assessorId and saved fields after Assessor Visit -> Save & Create -> Edit', async () => {
    const user = userEvent.setup({ delay: null })
    currentEstimate = makeEstimate({
      status: 'submitted',
      assessorId: null,
      assessor: null,
      assessorName: null,
      assessorPhone: null,
      assessorEmail: null,
    })
    currentAssessors = []
    await renderLoadedEstimate('No assessor assigned')

    await user.click(screen.getByRole('button', { name: 'Assessor Visit' }))

    const assessorCard = getAssessorCard()
    await user.type(assessorCard.getByPlaceholderText('Name *'), 'Nadia Al-Sabah')
    await user.type(assessorCard.getByPlaceholderText('Phone'), '555-0300')
    await user.type(assessorCard.getByPlaceholderText('Email'), 'nadia@example.com')

    await user.click(assessorCard.getByRole('button', { name: 'Save & Create' }))

    await waitFor(() => {
      expect(assessorCard.getByText('Nadia Al-Sabah')).toBeInTheDocument()
      expect(assessorCard.queryByPlaceholderText('Name *')).not.toBeInTheDocument()
    })

    await user.click(assessorCard.getByRole('button', { name: 'Edit' }))

    expect(assessorCard.getByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(assessorCard.queryByRole('button', { name: 'Save & Create' })).not.toBeInTheDocument()
    expect(assessorCard.getByPlaceholderText('Name *')).toHaveValue('Nadia Al-Sabah')
    expect(assessorCard.getByPlaceholderText('Phone')).toHaveValue('555-0300')
    expect(assessorCard.getByPlaceholderText('Email')).toHaveValue('nadia@example.com')
  })

  it('loads the server updated assessor fields when Edit is clicked after a background refresh', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedEstimate()

    currentEstimate = makeEstimate({
      assessorId: 'asr-2',
      assessorName: 'Remote New Assessor',
      assessorPhone: '555-0888',
      assessorEmail: 'remote@example.com',
      assessor: {
        id: 'asr-2',
        name: 'Remote New Assessor',
        phone: '555-0888',
        email: 'remote@example.com',
        insuranceCompanyId: 'ins-1',
      },
    })

    await triggerBackgroundRefresh()

    await waitFor(() => {
      expect(getAssessorCard().getByText('Remote New Assessor')).toBeInTheDocument()
    })

    const assessorCard = getAssessorCard()
    await user.click(assessorCard.getByRole('button', { name: 'Edit' }))

    expect(assessorCard.getByPlaceholderText('Name *')).toHaveValue('Remote New Assessor')
    expect(assessorCard.getByPlaceholderText('Phone')).toHaveValue('555-0888')
    expect(assessorCard.getByPlaceholderText('Email')).toHaveValue('remote@example.com')
  })
})
