import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/pos',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        role: 'manager',
        businessType: 'retail',
        tenantId: 'tenant-1',
        tenantSlug: 'test-shop',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))
jest.mock('@/hooks/useDebounce', () => ({ useDebouncedValue: (value: unknown) => value }))
jest.mock('@/hooks/usePrint', () => ({ quickPrint: jest.fn() }))
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks/useUnsavedChangesWarning', () => ({ useUnsavedChangesWarning: () => {} }))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))
jest.mock('@/components/ui/loading-spinner', () => ({
  LoadingSpinner: () => <div data-testid="loading" />,
}))
jest.mock('@/components/ui/confirm-modal', () => ({ ConfirmModal: () => null }))
jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))
jest.mock('@/components/pos/WeightInputModal', () => ({ WeightInputModal: () => null }))
jest.mock('@/components/pos/SerialPickerModal', () => ({ SerialPickerModal: () => null }))
jest.mock('@/components/pos/ModifierPickerModal', () => ({ ModifierPickerModal: () => null }))
jest.mock('@/components/pos/RegisterLayout', () => ({
  RegisterLayout: ({ products, cart }: { products: React.ReactNode; cart: React.ReactNode }) => (
    <div data-testid="register-layout">
      {products}
      {cart}
    </div>
  ),
}))
jest.mock('@/components/pos', () => ({
  ShiftOpenModal: () => null,
  ShiftCloseModal: () => null,
  DiscountModal: () => null,
  ProductGrid: () => <div data-testid="product-grid" />,
  CartPanel: () => <div data-testid="cart-panel" />,
  POSPaymentModal: () => null,
  HeldSalesModal: () => null,
  ReturnLookupModal: () => null,
  VehicleMismatchDialog: () => null,
  SaleSuccessModal: () => null,
  PendingAttemptDialog: () => null,
}))

import POSPage from '@/app/c/[slug]/pos/page'

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const SHIFT = {
  id: 'shift-1',
  branchId: 'branch-1',
  warehouse: { id: 'wh-1', name: 'Main' },
  openedAt: '2026-01-01T08:00:00Z',
}

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

describe('POSPage company-only reads', () => {
  const originalFetch = global.fetch
  let urls: string[] = []

  function mockFetch(scope: unknown): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url.startsWith('/api/my/scope')) return ok(scope)
      if (url.startsWith('/api/pos-opening-entries')) return ok({ shift: SHIFT })
      return ok({ data: [] })
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    jest.clearAllMocks()
    urls = []
    __resetMyScopeCacheForTests()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function renderPage() {
    return renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
    )
  }

  it('reads no accounting data for a scoped person and keeps the register usable', async () => {
    mockFetch({ mode: 'scoped', branchIds: ['branch-1'] })

    renderPage()

    // The register itself still opens and still reads what a branch may read.
    expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
    await waitFor(() => {
      expect(urls.some((url) => url.startsWith('/api/pos-opening-entries'))).toBe(true)
      expect(urls.some((url) => url.startsWith('/api/items'))).toBe(true)
    })
    expect(urls.filter((url) => url.startsWith('/api/accounting'))).toEqual([])
  })

  it('reads the tax templates, the accounting settings and the cost centers for a company person', async () => {
    mockFetch({ mode: 'company' })

    renderPage()

    await waitFor(() => {
      expect(urls).toContain('/api/accounting/tax-templates?all=true')
      expect(urls).toContain('/api/accounting/settings')
      expect(urls).toContain('/api/accounting/cost-centers?all=true')
    })
  })
})
