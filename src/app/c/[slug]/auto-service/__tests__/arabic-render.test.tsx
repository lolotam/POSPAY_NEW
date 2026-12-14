import { screen, within } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { InsuranceCompanyFormModal } from '@/components/modals/InsuranceCompanyFormModal'
import { ServiceTypeFormModal } from '@/components/modals/ServiceTypeFormModal'
import { ServiceTypeModal } from '@/components/modals/ServiceTypeModal'
import { VehicleFormModal } from '@/components/modals/VehicleFormModal'
import { VehicleTypeFormModal } from '@/components/modals/VehicleTypeFormModal'
import { renderWithIntl } from '@/test-utils/intl'
import InsuranceEstimatesPage from '../../insurance-estimates/page'
import ServiceTypesPage from '../../service-types/page'
import VehiclesPage from '../../vehicles/page'
import WorkOrdersPage from '../../work-orders/page'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

const company: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'auto_service',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  timezone: 'Asia/Kuwait',
}

const createdAt = '2026-01-02T22:30:00Z'
const vehicle = { id: 'v1', make: 'Toyota', model: 'Camry', year: 2024, licensePlate: 'ABC-1234', createdAt }
const rows: Record<string, object[]> = {
  '/api/vehicles': [vehicle],
  '/api/service-types': [{ id: 's1', name: 'Oil change', defaultHours: '1.50', defaultRate: '2.000' }],
  '/api/work-orders': [{ id: 'w1', orderNo: 'WO-1', status: 'invoiced', paymentStatus: 'paid', vehicle, total: '2.000', createdAt }],
  '/api/insurance-estimates': [{
    id: 'e1', estimateNo: 'EST-1', estimateType: 'insurance', status: 'under_review',
    revisionNumber: 1234, originalTotal: '2.000', approvedTotal: '0', vehicle,
  }],
}

const originalFetch = global.fetch

beforeEach(() => {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input), 'https://pospay.test')
    const data = rows[pathname]
    return {
      ok: true,
      status: 200,
      json: async () => data
        ? { data, pagination: { page: 1, pageSize: 25, total: data.length, totalPages: 1 } }
        : [],
    } as Response
  })
})

afterEach(() => {
  global.fetch = originalFetch
})

const modalProps = { isOpen: true, onClose: jest.fn(), onSaved: jest.fn(), onCreated: jest.fn() }
const arabicDigits = /[\u0660-\u0669\u06f0-\u06f9]/

describe('auto-service lists in Arabic', () => {
  it.each([
    { Page: VehiclesPage, heading: 'المركبة', action: 'إضافة مركبة', oldHeading: 'Vehicle', oldAction: 'Add Vehicle', data: '2024 Toyota Camry', date: true },
    { Page: ServiceTypesPage, heading: 'نوع الخدمة', action: 'إضافة نوع خدمة', oldHeading: 'Service Type', oldAction: 'Add Service Type', data: '1.50', date: false },
    { Page: WorkOrdersPage, heading: 'أمر العمل', action: 'أمر عمل جديد', oldHeading: 'Work Order', oldAction: 'New Work Order', data: 'مدفوع', date: true },
    { Page: InsuranceEstimatesPage, heading: 'تقدير التأمين', action: 'تقدير جديد', oldHeading: 'Insurance Estimate', oldAction: 'New Estimate', data: 'مراجعة 1234', date: false },
  ])('renders $heading and keeps Latin digits', async ({ Page, heading, action, oldHeading, oldAction, data, date }) => {
    const { container } = renderWithIntl(
      <CompanyContextProvider value={company}><Page /></CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'خدمات المركبات' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: action })).toBeInTheDocument()
    const table = within(screen.getByRole('table'))
    expect(table.getByText(data)).toBeInTheDocument()
    if (date) expect(table.getByText(/03\/01\/2026/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: oldHeading })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: oldAction })).not.toBeInTheDocument()
    expect(container).not.toHaveTextContent(arabicDigits)
  })
})

describe('auto-service modals in Arabic', () => {
  it.each([
    { name: 'مركبة جديدة', oldName: 'New Vehicle', label: 'الماركة *', action: 'إضافة المركبة', oldAction: 'Create Vehicle', Modal: VehicleFormModal },
    { name: 'إضافة نوع مركبة', oldName: 'Create Vehicle Type', label: 'نوع الهيكل', action: 'إنشاء', oldAction: 'Create', Modal: VehicleTypeFormModal },
    { name: 'نوع خدمة جديد', oldName: 'New Service Type', label: 'التعرفة الافتراضية (لكل ساعة)', action: 'إنشاء', oldAction: 'Create', Modal: ServiceTypeFormModal },
    { name: 'نوع خدمة جديد', oldName: 'New Service Type', label: 'اسم الخدمة *', action: 'إنشاء نوع الخدمة', oldAction: 'Create Service Type', Modal: ServiceTypeModal },
    { name: 'شركة تأمين جديدة', oldName: 'New Insurance Company', label: 'بيانات الشركة', action: 'إضافة الشركة', oldAction: 'Create Company', Modal: InsuranceCompanyFormModal },
  ])('renders $name and $label', async ({ name, oldName, label, action, oldAction, Modal }) => {
    renderWithIntl(
      <CompanyContextProvider value={company}><Modal {...modalProps} /></CompanyContextProvider>,
      { locale: 'ar' },
    )

    const dialog = await screen.findByRole('dialog', { name })
    const modal = within(dialog)
    expect(modal.getByText(label)).toBeInTheDocument()
    expect(modal.getByRole('button', { name: action })).toBeInTheDocument()
    expect(modal.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: oldName })).not.toBeInTheDocument()
    expect(modal.queryByRole('button', { name: oldAction })).not.toBeInTheDocument()
    expect(modal.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(dialog).not.toHaveTextContent(arabicDigits)
  })
})
