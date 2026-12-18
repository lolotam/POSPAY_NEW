/**
 * Fix round 1 (P1-1): the refusal of a sale the terminal was charged for.
 *
 * A KNET sale is always protected: the register opens the terminal dialog
 * instead of sending the sale, and the sale is sent when the dialog finishes.
 * The refusal of that sale used to be answered with the generic sentence of
 * the dialog ("the sale could not be confirmed"), which sent the cashier
 * nowhere, while the sentence of the setting the owner has to fix (the bank
 * account of the KNET mode of payment) was already written further down the
 * same function and never ran.
 */
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import enPosCheckout from '../../../../../../messages/en/posCheckout.json'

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

// The register reads the permissions of the person; this suite is about the
// refusal of a sale the terminal was charged for, so the person may do
// everything.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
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
  ...jest.requireActual('@/components/pos/RegisterLayout'),
  RegisterLayout: ({ products, cart }: { products: React.ReactNode; cart: React.ReactNode }) => (
    <div data-testid="register-layout">
      {products}
      {cart}
    </div>
  ),
}))

// The dialog of the terminal is not what this test reads: what is read is the
// answer of the page when the dialog finishes. The decision of the protection
// (a KNET leg is a terminal leg) stays the real one.
jest.mock('@/components/pos/TerminalAttemptDialog', () => ({
  ...jest.requireActual('@/components/pos/TerminalAttemptDialog'),
  TerminalAttemptDialog: ({ onFinish }: { onFinish?: () => Promise<void> }) => (
    <button type="button" data-testid="finish-attempt" onClick={() => { void onFinish?.() }}>
      finish
    </button>
  ),
}))

jest.mock('@/components/pos', () => ({
  ShiftOpenModal: () => null,
  ShiftCloseModal: () => null,
  DiscountModal: () => null,
  ProductGrid: ({ onAddToCart }: { onAddToCart: (item: unknown) => void }) => (
    <div data-testid="product-grid">
      <button
        type="button"
        data-testid="add-item"
        onClick={() =>
          onAddToCart({
            id: 'item-1',
            name: 'Espresso Beans',
            sku: null,
            barcode: null,
            sellingPrice: '10.000',
            currentStock: '100.000',
            reservedStock: '0',
            availableStock: '100.000',
            trackStock: true,
            alternatePartNumbers: null,
            categoryId: null,
          })
        }
      >
        add-item
      </button>
    </div>
  ),
  CartPanel: ({
    onOpenPayment,
    paymentDisabled,
  }: {
    onOpenPayment: () => void
    paymentDisabled?: boolean
  }) => (
    <div data-testid="cart-panel">
      <button
        type="button"
        data-testid="open-payment"
        data-payment-disabled={String(Boolean(paymentDisabled))}
        onClick={() => {
          void onOpenPayment()
        }}
      >
        open-payment
      </button>
    </div>
  ),
  // The payment screen, reduced to what the page needs: a way to choose the
  // KNET tender and a way to confirm the sale.
  POSPaymentModal: ({
    isOpen,
    onCompleteSale,
    setPaymentMethod,
    setAmountPaid,
  }: {
    isOpen: boolean
    onCompleteSale: () => void
    setPaymentMethod: (method: string) => void
    setAmountPaid: (value: string) => void
  }) => (
    <div data-testid="payment-modal">
      {isOpen ? (
        <>
          <button
            type="button"
            data-testid="pay-knet"
            onClick={() => {
              setPaymentMethod('knet')
              setAmountPaid('10.000')
            }}
          >
            pay-knet
          </button>
          <button type="button" data-testid="complete-sale" onClick={() => { void onCompleteSale() }}>
            complete-sale
          </button>
        </>
      ) : null}
    </div>
  ),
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

describe('the refusal of a KNET sale the terminal was charged for', () => {
  const originalFetch = global.fetch
  let posted: Record<string, unknown>[] = []

  function mockFetch(saleAnswer: { status: number; body: unknown }): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if ((init?.method || 'GET').toUpperCase() === 'POST' && url === '/api/sales') {
        posted.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
        return {
          ok: saleAnswer.status < 300,
          status: saleAnswer.status,
          json: async () => saleAnswer.body,
        } as Response
      }
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'scoped', branchIds: ['branch-1'] })
      if (url === '/api/sales/tax-context') return ok({ templates: [], defaultTemplateId: null })
      if (url.startsWith('/api/pos-opening-entries')) return ok({ shift: SHIFT })
      return ok({ data: [] })
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    jest.clearAllMocks()
    posted = []
    localStorage.clear()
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

  it('answers the sentence of the bank account of KNET, not the generic sentence of a refused sale', async () => {
    mockFetch({
      status: 400,
      body: {
        error: 'The KNET mode of payment has no bank account',
        code: 'GL_ACCOUNTS_MISSING',
        setting: 'knet_bank_account',
      },
    })
    const user = userEvent.setup({ delay: null })

    renderPage()

    await user.click(await screen.findByTestId('add-item'))
    await waitFor(() =>
      expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'),
    )
    await user.click(screen.getByTestId('open-payment'))
    await user.click(await screen.findByTestId('pay-knet'))
    await user.click(screen.getByTestId('complete-sale'))

    // A KNET leg is a terminal leg: the sale is protected, so nothing is sent
    // before the dialog of the terminal finishes.
    expect(await screen.findByTestId('finish-attempt')).toBeInTheDocument()
    expect(posted).toEqual([])

    await user.click(screen.getByTestId('finish-attempt'))
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0]).toMatchObject({ terminalProtection: true })
    expect(typeof posted[0].attemptKey).toBe('string')

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(enPosCheckout.errors.knetBankAccountMissing),
    )
    expect(toast.error).not.toHaveBeenCalledWith(enPosCheckout.terminalAttempt.saleRefused)
  })

  it('keeps the generic sentence for a refusal that names no setting', async () => {
    mockFetch({
      status: 400,
      body: { error: 'The Sales Revenue account is missing', code: 'GL_ACCOUNTS_MISSING' },
    })
    const user = userEvent.setup({ delay: null })

    renderPage()

    await user.click(await screen.findByTestId('add-item'))
    await waitFor(() =>
      expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'),
    )
    await user.click(screen.getByTestId('open-payment'))
    await user.click(await screen.findByTestId('pay-knet'))
    await user.click(screen.getByTestId('complete-sale'))
    await user.click(await screen.findByTestId('finish-attempt'))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(enPosCheckout.terminalAttempt.saleRefused),
    )
    expect(toast.error).not.toHaveBeenCalledWith(enPosCheckout.errors.knetBankAccountMissing)
  })
})
