import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import enMessages from '../../../../../../../messages/en/autoService.json'
import arMessages from '../../../../../../../messages/ar/autoService.json'
import InsuranceEstimateDetailPage from '../page'

const mockRouter = { push: jest.fn(), replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/insurance-estimates/est-1',
  useSearchParams: () => new URLSearchParams(),
}))
jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'user-1', role: 'owner', businessType: 'auto_service' } },
    status: 'authenticated',
  }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => {
  const company = {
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
  return { useCompany: () => company, useCompanyOptional: () => company }
})

jest.mock('@/components/ui/document-viewer-context', () => ({
  useDocumentViewer: () => ({ openViewer: jest.fn(), closeViewer: jest.fn(), isOpen: false }),
}))
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeDataMultiple: jest.fn(),
  useRealtimeData: jest.fn(() => ({ refresh: jest.fn(), isRealtime: false, isConnected: false })),
  useRealtimeDocument: jest.fn(() => ({ refresh: jest.fn(), otherUsers: [], isRealtime: false, isConnected: false })),
}))
jest.mock('@/components/print', () => ({ PrintPreview: () => null, EstimateTemplate: () => null }))
jest.mock('@/components/ui/document-comments', () => ({ DocumentCommentsAndActivity: () => null }))
jest.mock('@/components/estimates', () => ({ RevisionComparisonModal: () => null, AttachmentBrowserModal: () => null }))
jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
  ServiceTypeModal: () => null,
  ItemModal: () => null,
  StockAdjustmentModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

const originalFetch = global.fetch

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...global.CSS, supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

afterEach(() => {
  global.fetch = originalFetch
})

const assessor = {
  id: 'asr-1',
  name: 'Fahad Al Ali',
  phone: '555-0123',
  email: 'assessor@example.com',
  insuranceCompanyId: 'ins-1',
}

function makeEstimate(status: 'draft' | 'approved') {
  const approved = status === 'approved'
  return {
    id: 'est-1',
    estimateNo: 'EST-0001',
    estimateType: 'insurance',
    status,
    revisionNumber: 2,
    createdAt: '2026-01-02T09:00:00.000Z',
    incidentDate: '2026-01-02',
    odometerIn: 30000,
    originalTotal: '100.000',
    approvedTotal: approved ? '80.000' : '0.000',
    holdStock: false,
    claimNumber: 'CLM-456',
    policyNumber: 'POL-123',
    customer: { id: 'cust-1', name: 'Jane Smith', balance: '0' },
    vehicle: { id: 'veh-1', make: 'Honda', model: 'Accord', year: 2023, licensePlate: 'XYZ-789' },
    insuranceCompany: { id: 'ins-1', name: 'Safe Insurance', shortName: 'SAFE' },
    workOrder: null,
    assessorId: approved ? assessor.id : null,
    assessorName: approved ? assessor.name : null,
    assessorPhone: approved ? assessor.phone : null,
    assessorEmail: approved ? assessor.email : null,
    assessor: approved ? assessor : null,
    items: [
      {
        id: 'service-1',
        itemType: 'service',
        serviceType: { name: 'Bumper Repair' },
        hours: '2.00',
        rate: '50.00',
        originalAmount: '100.00',
        approvedAmount: approved ? '80.00' : null,
        status: approved ? 'approved' : 'pending',
      },
      {
        id: 'part-1',
        itemType: 'part',
        partName: 'Bumper',
        quantity: '3',
        unitPrice: '0.00',
        originalAmount: '0.00',
        status: approved ? 'future_status' : 'pending',
      },
    ],
    revisions: [],
  }
}

async function renderEstimate(status: 'draft' | 'approved') {
  global.fetch = jest.fn(async (url: string) => ({
    ok: true,
    json: async () => url === '/api/insurance-estimates/est-1' ? makeEstimate(status) : [],
  })) as unknown as typeof fetch
  const params = Promise.resolve({ slug: 'acme', id: 'est-1' })
  const result = await act(async () =>
    renderWithIntl(<InsuranceEstimateDetailPage params={params} />, { locale: 'ar' }),
  )
  await screen.findByRole('heading', { name: 'EST-0001' })
  return result
}

const oldHeadings = ['Customer', 'Vehicle', 'Services', 'Parts', 'Assessor', 'Insurance Details', 'Estimate Summary', 'Item Status', 'Photos & Attachments']
const oldButtons = ['Add Service', 'Add Part', 'Submit to Insurance', 'Create Work Order', 'Cancel Estimate', 'Browse Existing', 'Upload']

function expectArabicPage(container: HTMLElement) {
  for (const name of oldHeadings) expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument()
  for (const name of oldButtons) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Back to Estimates' })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'العودة إلى التقديرات' })).toBeInTheDocument()
  expect(screen.getByText('النسخة 2')).toBeInTheDocument()
  expect(screen.getByText('02/01/2026')).toBeInTheDocument()
  for (const odometer of screen.getAllByText('30,000', { selector: 'bdi' })) {
    expect(odometer.parentElement).toHaveTextContent('كم')
  }
  expect(container.textContent).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/)
}

it('renders an Arabic draft with both item types and localized actions', async () => {
  const { container } = await renderEstimate('draft')

  expect(screen.getByText('مسودة')).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'الخدمات' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'القطع' })).toBeInTheDocument()
  expect(screen.getByText('Bumper Repair')).toBeInTheDocument()
  expect(screen.getByText('Bumper')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'إضافة خدمة' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'إرسال إلى شركة التأمين' })).toBeInTheDocument()
  expectArabicPage(container)
})

it('renders an Arabic approval with assessor details and the work-order dialog', async () => {
  const { container } = await renderEstimate('approved')

  expect(screen.getByRole('heading', { name: 'المقيّم' })).toBeInTheDocument()
  expect(screen.getByText('Fahad Al Ali')).toBeInTheDocument()
  expect(screen.getAllByText('معتمد').length).toBeGreaterThan(0)
  expect(screen.getByText('الإجمالي المعتمد')).toBeInTheDocument()
  expect(screen.getByText('future_status')).toBeInTheDocument()
  expectArabicPage(container)

  await userEvent.click(screen.getByRole('button', { name: 'إنشاء أمر عمل' }))
  expect(await screen.findByText('التحويل إلى أمر عمل')).toBeInTheDocument()
  expect(screen.getByText(/سيُنشأ أمر عمل للبنود المعتمدة \(بند واحد\)/)).toBeInTheDocument()
})

it('keeps the insurance estimate detail message keys in sync in both locales', () => {
  function keys(messages: Record<string, unknown>): string[] {
    return Object.entries(messages).flatMap(([key, value]) =>
      typeof value === 'string' ? [key] : keys(value as Record<string, unknown>).map(child => key + '.' + child),
    ).sort()
  }

  expect(keys(arMessages.insurance.detail)).toEqual(keys(enMessages.insurance.detail))
})

