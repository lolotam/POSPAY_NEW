import { screen, within } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { TestDriveFormModal } from '@/components/modals/TestDriveFormModal'
import { TradeInFormModal } from '@/components/modals/TradeInFormModal'
import { VehicleInventoryFormModal } from '@/components/modals/VehicleInventoryFormModal'
import { renderWithIntl } from '@/test-utils/intl'
import DealersPage from '../dealers/page'
import FinancingPage from '../financing/page'
import ImportsPage from '../imports/page'
import InventoryPage from '../inventory/page'
import SalesPage from '../sales/page'
import TestDrivesPage from '../test-drives/page'

const company: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Motors',
  businessType: 'dealership',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
}

const vehicle = {
  id: 'v1', stockNo: 'STK-101', makeName: 'Toyota', modelName: 'Corolla',
  year: 2024, mileage: 15000, condition: 'used', askingPrice: '12500.125', status: 'available',
}

const mockRows: Record<string, object[]> = {
  '/api/vehicle-inventory': [vehicle],
  '/api/test-drives': [{
    id: 'td1', customerName: 'Hamad', scheduledDate: '2026-12-14',
    scheduledTime: '14:30', durationMinutes: 15, status: 'scheduled',
    vehicleMake: 'Toyota', vehicleModel: 'Corolla', vehicleYear: 2024,
  }],
  '/api/vehicle-sales': [{
    id: 's1', invoiceNo: 'INV-208', saleDate: '2026-12-14',
    salePrice: '12500.125', status: 'completed',
  }],
  '/api/financing-options': [{
    id: 'f1', lenderName: 'Gulf Bank', loanType: 'new_vehicle', minTermMonths: 12, maxTermMonths: 84,
    interestRateMin: '4.50', interestRateMax: '9.00', isActive: true,
  }],
  '/api/vehicle-imports': [{
    id: 'i1', importNo: 'IM-123', cifCurrency: 'USD', cifValueLocal: '3070.125',
    status: 'at_port', createdAt: '2026-12-14T00:00:00Z',
  }],
  '/api/dealers': [{
    id: 'd1', name: 'Acme Motors', code: 'D-402', type: 'sub_dealer', status: 'active',
    creditLimit: '10000.000',
  }],
}

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/dealership/inventory',
  useSearchParams: () => new URLSearchParams(),
}))
jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))
jest.mock('@/hooks/useResponsive', () => ({
  useIsMobile: () => false,
}))
jest.mock('@/hooks', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
  usePaginatedData: ({ endpoint }: { endpoint: string }) => ({
    data: mockRows[endpoint],
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
  }),
}))

const originalFetch = global.fetch
beforeEach(() => {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const body = url.endsWith('/stats')
      ? { total: 54, available: 53, reserved: 1, sold: 0 }
      : url.startsWith('/api/vehicle-inventory') ? [vehicle] : []
    return { ok: true, json: async () => body } as Response
  })
})
afterEach(() => {
  global.fetch = originalFetch
})

const oldEnglishCopy = [
  'Vehicle Inventory', 'Add Vehicle', 'Test Drives', 'Schedule Test Drive',
  'Vehicle Sales', 'New Sale', 'Financing Options', 'Add Lender',
  'Vehicle Imports', 'New Import', 'Dealer Network', 'Add Dealer',
  'New Trade-In Valuation', 'Create Valuation', 'Salesperson',
]

function renderArabic(ui: React.ReactElement) {
  return renderWithIntl(
    <CompanyContextProvider value={company}><div dir="rtl">{ui}</div></CompanyContextProvider>,
    { locale: 'ar' },
  )
}

function expectArabicOutput(root: HTMLElement, latinDigits: string) {
  const content = root.textContent ?? ''
  expect(content).toContain(latinDigits)
  expect(content).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/)
  for (const oldText of oldEnglishCopy) {
    expect(content).not.toContain(oldText)
    expect(within(root).queryByRole('button', { name: oldText })).not.toBeInTheDocument()
  }
}

it.each([
  [InventoryPage, 'مخزون المركبات', 'إضافة مركبة', 'مستعملة', '54'],
  [TestDrivesPage, 'تجارب القيادة', 'جدولة تجربة قيادة', 'مجدولة', '15'],
  [SalesPage, 'مبيعات المركبات', 'عملية بيع جديدة', 'مكتملة', '125'],
  [FinancingPage, 'خيارات التمويل', 'إضافة جهة تمويل', 'مركبة جديدة', '84'],
  [ImportsPage, 'واردات المركبات', 'استيراد جديد', 'في الميناء', '3,070.125'],
  [DealersPage, 'شبكة الوكلاء', 'إضافة وكيل', 'وكيل فرعي', '402'],
] as const)('renders the Arabic list for %p', async (Page, heading, button, label, digits) => {
  const { container } = renderArabic(<Page />)

  expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument()
  expect(screen.getByRole(Page === ImportsPage ? 'link' : 'button', { name: button })).toBeInTheDocument()
  expect(within(screen.getByRole('table')).getByText(label)).toBeInTheDocument()
  if (Page === InventoryPage) expect(await screen.findByText('54')).toBeInTheDocument()
  else if (Page === ImportsPage) expect(screen.getByText('KWD 3,070.125')).toBeInTheDocument()
  expectArabicOutput(container, digits)
})

const modalProps = { isOpen: true, onClose: jest.fn(), onSuccess: jest.fn() }

it.each([
  [<VehicleInventoryFormModal key="vehicle" {...modalProps} />, 'إضافة مركبة', 'اختر الماركة', '2024'],
  [<TestDriveFormModal key="drive" {...modalProps} />, 'جدولة تجربة قيادة', '15 دقيقة', '15'],
  [<TradeInFormModal key="trade" {...modalProps} />, 'تقييم استبدال جديد', 'إنشاء التقييم', '2020'],
] as const)('renders the Arabic modal for %p', async (modal, title, label, digits) => {
  renderArabic(modal)

  const dialog = await screen.findByRole('dialog', { name: title })
  expect(within(dialog).getByText(label)).toBeInTheDocument()
  if (digits !== '15') {
    expect(within(dialog).getByPlaceholderText('مثل ' + digits)).toBeInTheDocument()
  }
  // Some examples are in placeholders whose text is absent from textContent.
  expectArabicOutput(dialog, digits === '15' ? digits : '')
  expect(dialog.innerHTML).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/)
})
