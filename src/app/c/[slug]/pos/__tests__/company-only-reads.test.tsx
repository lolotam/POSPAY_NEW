import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { ROLE_PERMISSIONS } from '@/lib/auth/roles'

// The permission helpers import next/server, which the jsdom runtime has no
// Request for.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/pos',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

const mockSession = { role: 'manager', businessType: 'retail' }
const mockDeniedPermissions = new Set<string>()

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        role: mockSession.role,
        businessType: mockSession.businessType,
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

// The suite uses the real permission hooks: the server answer of
// /api/role-permissions/effective is the one that decides what the person may
// do, so a role and a company override are tested through the same path as
// the register.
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
  // The payment action of the cart, and the flag that tells it to stay closed.
  // The button itself stays clickable, so a click reaches the page even when
  // the page says the payment must not start.
  CartPanel: ({
    onOpenPayment,
    paymentDisabled,
    paymentNotice,
  }: {
    onOpenPayment: () => void
    paymentDisabled?: boolean
    paymentNotice?: React.ReactNode
  }) => (
    <div data-testid="cart-panel">
      {paymentNotice}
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
  // The payment screen, and a way to send the sale that does not go through
  // the payment action: the sale must not be sent before the reads resolved.
  POSPaymentModal: ({
    isOpen,
    onCompleteSale,
  }: {
    isOpen: boolean
    onCompleteSale: () => void
  }) => (
    <div data-testid="payment-modal">
      {isOpen ? (
        <button type="button" data-testid="complete-sale" onClick={() => { void onCompleteSale() }}>
          complete-sale
        </button>
      ) : null}
      <button type="button" data-testid="force-complete" onClick={() => { void onCompleteSale() }}>
        force-complete
      </button>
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

/** An answer whose body records the url it was read for: that read is over. */
function okTracked(url: string, body: unknown, read: string[]): Response {
  return {
    ok: true,
    status: 200,
    json: async () => {
      read.push(url)
      return body
    },
  } as Response
}

describe('POSPage company-only reads', () => {
  const originalFetch = global.fetch
  let urls: string[] = []
  let posts: string[] = []
  /** The accounting reads whose body was read: those reads are over. */
  let bodies: string[] = []

  function mockFetch(
    scope: unknown,
    options: {
      hold?: Promise<void>
      holdScope?: Promise<void>
      holdCostCenters?: Promise<void>
      holdPermissions?: Promise<void>
      failAccounting?: boolean
      taxContextFails?: boolean
      taxContextHasCostCenters?: boolean
      costCenters?: unknown
      permissionsStatus?: number
      permissionsFail?: boolean
    } = {},
  ): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if ((init?.method || 'GET').toUpperCase() === 'POST') posts.push(url)
      if (url.startsWith('/api/my/scope')) {
        // The scope is still on its way.
        if (options.holdScope) await options.holdScope
        return ok(scope)
      }
      if (url === '/api/role-permissions/effective') {
        // The effective grants are still on their way.
        if (options.holdPermissions) await options.holdPermissions
        if (options.permissionsFail) throw new Error('permissions unavailable')
        if (options.permissionsStatus === 503) {
          return {
            ok: false,
            status: 503,
            json: async () => ({ error: 'Permissions are temporarily unavailable' }),
          } as Response
        }
        const permissions: Record<string, boolean> = {}
        for (const [permission, roles] of Object.entries(ROLE_PERMISSIONS)) {
          permissions[permission] = mockSession.role === 'owner' || (roles as readonly string[]).includes(mockSession.role)
        }
        for (const denied of mockDeniedPermissions) permissions[denied] = false
        return ok({
          permissions,
          allowedOrderTypes: ['dine_in', 'takeaway', 'delivery', 'drive_through'],
          canDispatchDelivery: true,
        })
      }
      if (url === '/api/sales/tax-context') {
        if (options.taxContextFails) throw new Error('tax context unavailable')
        return ok({
          templates: [],
          defaultTemplateId: null,
          hasCostCenters: options.taxContextHasCostCenters ?? false,
        })
      }
      if (url.startsWith('/api/pos-opening-entries')) return ok({ shift: SHIFT })
      if (url.startsWith('/api/accounting/cost-centers')) {
        // The read is still on its way.
        if (options.holdCostCenters) await options.holdCostCenters
        // The read fails: the network is down.
        if (options.failAccounting) throw new Error('accounting read failed')
        return ok(options.costCenters ?? { data: [] })
      }
      if (url.startsWith('/api/accounting')) {
        // The read is still on its way.
        if (options.hold) await options.hold
        // The read fails: the network is down.
        if (options.failAccounting) throw new Error('accounting read failed')
        return okTracked(url, { data: [] }, bodies)
      }
      if (url.startsWith('/api/branches/options')) {
        return ok([{ id: 'branch-1', name: 'Main', timezone: 'Asia/Kuwait', isDefault: true }])
      }
      if (url.startsWith('/api/pos/performers')) {
        return ok([{ id: 'staff-1', name: 'Amina' }])
      }
      return ok({ data: [] })
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockSession.role = 'manager'
    mockSession.businessType = 'retail'
    mockDeniedPermissions.clear()
    urls = []
    posts = []
    bodies = []
    __resetMyScopeCacheForTests()
    __resetSharedReadsForTests()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function renderPage(company: CompanyContext = COMPANY) {
    return renderWithIntl(
      <CompanyContextProvider value={company}>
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

  it('reads no accounting endpoint for a cashier and prices with the sales tax context', async () => {
    mockSession.role = 'cashier'
    mockFetch({ mode: 'company' })

    renderPage()

    expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
    await waitFor(() => expect(urls).toContain('/api/sales/tax-context'))
    expect(urls).not.toContain('/api/accounting/tax-templates?all=true')
    expect(urls).not.toContain('/api/accounting/settings')
    expect(urls).not.toContain('/api/accounting/cost-centers?all=true')
    expect(urls.filter((url) => url.startsWith('/api/accounting'))).toEqual([])
  })

  it('still reads the tax templates, the accounting settings and the cost centers for an owner', async () => {
    mockSession.role = 'owner'
    mockFetch({ mode: 'company' })

    renderPage()

    await waitFor(() => {
      expect(urls).toContain('/api/accounting/tax-templates?all=true')
      expect(urls).toContain('/api/accounting/settings')
      expect(urls).toContain('/api/accounting/cost-centers?all=true')
    })
  })

  it('refuses the accounting reads of a manager whose viewAccounting is taken away by the company', async () => {
    // The company took viewAccounting from the manager: the default of the
    // role may not open the accounting reads before the effective grants arrive.
    mockSession.role = 'manager'
    mockDeniedPermissions.add('viewAccounting')
    mockFetch({ mode: 'company' })

    renderPage()

    expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
    await waitFor(() => expect(urls).toContain('/api/sales/tax-context'))
    expect(urls.filter((url) => url.startsWith('/api/accounting'))).toEqual([])
  })

  it('starts no pricing or accounting read until the effective permissions resolve', async () => {
    let releasePermissions!: () => void
    const heldPermissions = new Promise<void>((resolve) => {
      releasePermissions = resolve
    })
    mockFetch({ mode: 'company' }, { holdPermissions: heldPermissions })

    renderPage()

    expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
    await waitFor(() => expect(urls).toContain('/api/role-permissions/effective'))
    await act(async () => {})
    expect(urls.filter((url) => url.startsWith('/api/accounting'))).toEqual([])
    expect(urls).not.toContain('/api/sales/tax-context')

    releasePermissions()
    await waitFor(() => {
      expect(urls).toContain('/api/accounting/tax-templates?all=true')
      expect(urls).toContain('/api/accounting/settings')
      expect(urls).toContain('/api/accounting/cost-centers?all=true')
    })
  })

  it('requires a cost center at checkout for a cashier when the tax context reports active cost centers', async () => {
    mockSession.role = 'cashier'
    mockFetch({ mode: 'company' }, { taxContextHasCostCenters: true })
    const user = userEvent.setup({ delay: null })

    renderPage()

    await user.click(await screen.findByTestId('add-item'))
    await waitFor(() =>
      expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'),
    )
    expect(urls.filter((url) => url.startsWith('/api/accounting'))).toEqual([])

    await user.click(screen.getByTestId('force-complete'))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Cost Center is required. Please configure a Cost Center in your POS Profile settings.',
      ),
    )
    expect(posts).not.toContain('/api/sales')
  })

  it('does not require a cost center when the accounting list has only inactive cost centers', async () => {
    mockSession.role = 'manager'
    mockFetch(
      { mode: 'company' },
      { costCenters: { data: [{ id: 'cc-1', name: 'Old branch', isGroup: false, isActive: false }] } },
    )
    const user = userEvent.setup({ delay: null })

    renderPage()

    await user.click(await screen.findByTestId('add-item'))
    await waitFor(() =>
      expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'),
    )

    await user.click(screen.getByTestId('force-complete'))
    await act(async () => {})
    expect(toast.error).not.toHaveBeenCalledWith(
      'Cost Center is required. Please configure a Cost Center in your POS Profile settings.',
    )
  })

  describe('the payment waits for the accounting reads of a company person', () => {
    it('keeps the payment closed, and sends no sale, until the reads have resolved', async () => {
      let release!: () => void
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      mockFetch({ mode: 'company' }, { hold: held })
      const user = userEvent.setup({ delay: null })

      renderPage()

      await waitFor(() => expect(urls).toContain('/api/accounting/tax-templates?all=true'))
      await user.click(await screen.findByTestId('add-item'))

      // The reads are still on their way: the payment action stays closed.
      expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'true')

      // A click cannot open the payment...
      await user.click(screen.getByTestId('open-payment'))
      expect(screen.queryByTestId('complete-sale')).toBeNull()

      // ...and the sale is not sent, even through a path that skips the action.
      await user.click(screen.getByTestId('force-complete'))
      await waitFor(() => expect(screen.getByTestId('open-payment')).toBeInTheDocument())
      expect(posts).toEqual([])

      // The reads come back: the payment may start.
      release()
      await waitFor(() =>
        expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'),
      )

      await user.click(screen.getByTestId('open-payment'))
      expect(await screen.findByTestId('complete-sale')).toBeInTheDocument()
    })

    it('blocks payment after a tax context failure and allows retry', async () => {
      const options = { failAccounting: true, taxContextFails: true }
      mockFetch({ mode: 'company' }, options)
      const user = userEvent.setup({ delay: null })
      renderPage()
      await user.click(await screen.findByTestId('add-item'))
      const retry = await screen.findByRole('button', { name: 'Retry tax lookup' })
      expect(retry).toHaveClass('min-h-[44px]', 'xl:min-h-0')
      expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'true')
      expect(screen.queryByTestId('complete-sale')).not.toBeInTheDocument()
      expect(posts).not.toContain('/api/sales')
      options.taxContextFails = false
      await user.click(retry)
      await waitFor(() => expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'))
      await user.click(screen.getByTestId('open-payment'))
      expect(await screen.findByTestId('complete-sale')).toBeInTheDocument()
    })

    it('opens the payment when the accounting reads fail', async () => {
      mockFetch({ mode: 'company' }, { failAccounting: true })
      const user = userEvent.setup({ delay: null })

      renderPage()

      await user.click(await screen.findByTestId('add-item'))
      await waitFor(() => expect(urls).toContain('/api/accounting/tax-templates?all=true'))

      // A refused read is a resolved read: the cashier is not locked out.
      await waitFor(() =>
        expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'),
      )

      await user.click(screen.getByTestId('open-payment'))
      expect(await screen.findByTestId('complete-sale')).toBeInTheDocument()
    })

    it('keeps the payment available for a scoped person, who starts no accounting read', async () => {
      mockFetch({ mode: 'scoped', branchIds: ['branch-1'] })
      const user = userEvent.setup({ delay: null })

      renderPage()

      await user.click(await screen.findByTestId('add-item'))
      // The payment opens once the scope is confirmed as branch-limited: that
      // person starts no accounting read, so there is nothing to wait for.
      await waitFor(() =>
        expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'),
      )

      await user.click(screen.getByTestId('open-payment'))
      expect(await screen.findByTestId('complete-sale')).toBeInTheDocument()
      expect(urls.filter((url) => url.startsWith('/api/accounting'))).toEqual([])
    })

    it('keeps the payment closed while the scope is unknown, until the reads of a company person finish', async () => {
      let releaseScope!: () => void
      const heldScope = new Promise<void>((resolve) => {
        releaseScope = resolve
      })
      let releaseAccounting!: () => void
      const heldAccounting = new Promise<void>((resolve) => {
        releaseAccounting = resolve
      })
      mockFetch({ mode: 'company' }, { holdScope: heldScope, hold: heldAccounting })
      const user = userEvent.setup({ delay: null })

      renderPage()

      await user.click(await screen.findByTestId('add-item'))

      // The scope is not known yet: the page cannot tell a company person from a
      // branch-limited one, so the payment stays closed and no sale is sent.
      expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'true')
      await user.click(screen.getByTestId('force-complete'))
      await act(async () => {})
      expect(posts).toEqual([])

      // The scope comes back as company: the accounting reads start, and the
      // payment waits for them.
      releaseScope()
      await waitFor(() => expect(urls).toContain('/api/accounting/tax-templates?all=true'))
      expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'true')

      // The reads come back: the payment may start.
      releaseAccounting()
      await waitFor(() =>
        expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'),
      )
    })

    it('keeps the payment closed until the cost centers have resolved, then requires the cost center', async () => {
      let releaseCostCenters!: () => void
      const heldCostCenters = new Promise<void>((resolve) => {
        releaseCostCenters = resolve
      })
      mockFetch(
        { mode: 'company' },
        {
          holdCostCenters: heldCostCenters,
          costCenters: { data: [{ id: 'cc-1', name: 'Main', isGroup: false }] },
        },
      )
      const user = userEvent.setup({ delay: null })

      renderPage()

      await user.click(await screen.findByTestId('add-item'))
      // The tax templates and the accounting settings are over; the cost centers
      // are still on their way.
      await waitFor(() => {
        expect(bodies).toContain('/api/accounting/tax-templates?all=true')
        expect(bodies).toContain('/api/accounting/settings')
      })
      await act(async () => {})

      expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'true')
      await user.click(screen.getByTestId('force-complete'))
      await act(async () => {})
      expect(posts).toEqual([])

      // The cost centers come back: the payment may start...
      releaseCostCenters()
      await waitFor(() =>
        expect(screen.getByTestId('open-payment')).toHaveAttribute('data-payment-disabled', 'false'),
      )

      // ...and the cost center of the POS profile is required before the sale.
      await user.click(screen.getByTestId('force-complete'))
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'Cost Center is required. Please configure a Cost Center in your POS Profile settings.',
        ),
      )
      expect(posts).toEqual([])
    })
  })

  describe('the kitchen reads follow the permission of the kitchen-orders route', () => {
    const RESTAURANT_COMPANY: CompanyContext = { ...COMPANY, businessType: 'restaurant' }

    function kitchenUrls(): string[] {
      return urls.filter((url) => url.startsWith('/api/kitchen-orders'))
    }

    it('sends no kitchen-orders request for a sales_manager', async () => {
      // The kitchen-orders route requires takeRestaurantOrders or
      // manageRestaurantOrders; the sales manager holds neither, so the
      // register must not start the read that the server would refuse.
      mockSession.role = 'sales_manager'
      mockSession.businessType = 'restaurant'
      mockFetch({ mode: 'company' })

      renderPage({ ...RESTAURANT_COMPANY, role: 'sales_manager' })

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => {
        expect(urls).toContain('/api/role-permissions/effective')
        // The sales manager cannot collect payment in a restaurant, so it
        // starts no tax-context read; the tenant and shift reads anchor the
        // settled page instead.
        expect(urls).toContain('/api/tenant')
        expect(urls).toContain('/api/pos-opening-entries?current=true')
      })
      await act(async () => {})
      expect(kitchenUrls()).toEqual([])
    })

    it.each(['manager', 'cashier'] as const)(
      'still reads the kitchen orders for a %s who holds the permission',
      async (role) => {
        mockSession.role = role
        mockSession.businessType = 'restaurant'
        mockFetch({ mode: 'company' })

        renderPage({ ...RESTAURANT_COMPANY, role })

        expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
        await waitFor(() => {
          expect(kitchenUrls()).toContain('/api/kitchen-orders?activeOnly=true&sortOrder=asc')
          expect(kitchenUrls()).toContain('/api/kitchen-orders?view=outputs')
        })
      },
    )

    it('sends no accounting or kitchen-orders read when the effective permissions answer 503', async () => {
      // SEC-PERM-2: the map of the company is unavailable. The gate must fail
      // closed instead of opening the reads on the static defaults of the role.
      mockSession.role = 'manager'
      mockSession.businessType = 'restaurant'
      mockFetch({ mode: 'company' }, { permissionsStatus: 503 })

      renderPage({ ...RESTAURANT_COMPANY, role: 'manager' })

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => expect(urls).toContain('/api/role-permissions/effective'))
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
      expect(urls.filter((url) => url.startsWith('/api/accounting'))).toEqual([])
      expect(kitchenUrls()).toEqual([])
      expect(urls.filter((url) => url.startsWith('/api/branches/options'))).toEqual([])
      expect(urls.filter((url) => url.startsWith('/api/pos/performers'))).toEqual([])
    })

    it('sends no accounting or kitchen-orders read when the effective permissions fail', async () => {
      mockSession.role = 'cashier'
      mockSession.businessType = 'restaurant'
      mockFetch({ mode: 'company' }, { permissionsFail: true })

      renderPage({ ...RESTAURANT_COMPANY, role: 'cashier' })

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => expect(urls).toContain('/api/role-permissions/effective'))
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
      expect(urls.filter((url) => url.startsWith('/api/accounting'))).toEqual([])
      expect(kitchenUrls()).toEqual([])
      expect(urls.filter((url) => url.startsWith('/api/branches/options'))).toEqual([])
      expect(urls.filter((url) => url.startsWith('/api/pos/performers'))).toEqual([])
    })

    it('T04 handles failed display tax without payment notices when a waiter cannot collect', async () => {
      mockSession.role = 'waiter'
      mockSession.businessType = 'restaurant'
      mockDeniedPermissions.add('createSales')
      mockFetch({ mode: 'company' }, { taxContextFails: true })

      renderPage({ ...RESTAURANT_COMPANY, role: 'waiter' })

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => expect(urls).toContain('/api/role-permissions/effective'))
      await waitFor(() => expect(urls).toContain('/api/sales/tax-context'))
      const taxRead = jest.mocked(global.fetch).mock.results[urls.indexOf('/api/sales/tax-context')]
      await act(async () => { await expect(taxRead.value).rejects.toThrow('tax context unavailable') })
      expect(urls.filter((url) => url.startsWith('/api/accounting'))).toEqual([])
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Retry tax lookup' })).not.toBeInTheDocument()
    }, 30000)

    it('still shows the payment notice for a cashier whose tax read fails', async () => {
      mockSession.role = 'cashier'
      mockSession.businessType = 'restaurant'
      mockFetch({ mode: 'company' }, { taxContextFails: true })

      renderPage({ ...RESTAURANT_COMPANY, role: 'cashier' })

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      const retry = await screen.findByRole('button', { name: 'Retry tax lookup' })
      expect(retry).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent('Tax details are unavailable')
    })

    it('starts no kitchen-orders read until the effective permissions resolve', async () => {
      let releasePermissions!: () => void
      const heldPermissions = new Promise<void>((resolve) => {
        releasePermissions = resolve
      })
      mockSession.role = 'manager'
      mockSession.businessType = 'restaurant'
      mockFetch({ mode: 'company' }, { holdPermissions: heldPermissions })

      renderPage(RESTAURANT_COMPANY)

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => expect(urls).toContain('/api/role-permissions/effective'))
      await act(async () => {})
      expect(kitchenUrls()).toEqual([])

      releasePermissions()
      await waitFor(() => {
        expect(kitchenUrls()).toContain('/api/kitchen-orders?activeOnly=true&sortOrder=asc')
        expect(kitchenUrls()).toContain('/api/kitchen-orders?view=outputs')
      })
    })
  })

  describe('the branch options and performers reads follow the permissions of their routes', () => {
    const RESTAURANT_COMPANY: CompanyContext = { ...COMPANY, businessType: 'restaurant' }

    function branchOptionUrls(): string[] {
      return urls.filter((url) => url.startsWith('/api/branches/options'))
    }

    function performerUrls(): string[] {
      return urls.filter((url) => url.startsWith('/api/pos/performers'))
    }

    it('sends no branch-options or performers request for a restaurant waiter whose createSales is overridden off', async () => {
      // GET /api/branches/options?includeInactive=true needs viewReports,
      // managePOS or createSales, and GET /api/pos/performers needs createSales:
      // the waiter whose company took createSales from the role holds none of
      // them, so the register must not start the reads the server refuses.
      mockSession.role = 'waiter'
      mockSession.businessType = 'restaurant'
      mockDeniedPermissions.add('createSales')
      mockFetch({ mode: 'company' })

      renderPage({ ...RESTAURANT_COMPANY, role: 'waiter' })

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => {
        expect(urls).toContain('/api/role-permissions/effective')
        expect(urls).toContain('/api/tenant')
        expect(urls).toContain('/api/pos-opening-entries?current=true')
      })
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
      expect(branchOptionUrls()).toEqual([])
      expect(performerUrls()).toEqual([])
    })

    it('still reads the branch options and the performers for an owner', async () => {
      mockSession.role = 'owner'
      mockSession.businessType = 'restaurant'
      mockFetch({ mode: 'company' })

      renderPage({ ...RESTAURANT_COMPANY, role: 'owner', isOwner: true })

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => {
        expect(branchOptionUrls()).toContain('/api/branches/options?includeInactive=true')
        expect(performerUrls()).toContain('/api/pos/performers?branchId=branch-1')
      })
    })

    it('keeps both reads for a cashier whose role holds createSales', async () => {
      mockSession.role = 'cashier'
      mockSession.businessType = 'restaurant'
      mockFetch({ mode: 'company' })

      renderPage({ ...RESTAURANT_COMPANY, role: 'cashier' })

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => {
        expect(branchOptionUrls()).toContain('/api/branches/options?includeInactive=true')
        expect(performerUrls()).toContain('/api/pos/performers?branchId=branch-1')
      })
    })

    it('starts neither read until the effective permissions resolve', async () => {
      let releasePermissions!: () => void
      const heldPermissions = new Promise<void>((resolve) => {
        releasePermissions = resolve
      })
      mockSession.role = 'manager'
      mockSession.businessType = 'restaurant'
      mockFetch({ mode: 'company' }, { holdPermissions: heldPermissions })

      renderPage(RESTAURANT_COMPANY)

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => expect(urls).toContain('/api/role-permissions/effective'))
      await act(async () => {})
      expect(branchOptionUrls()).toEqual([])
      expect(performerUrls()).toEqual([])

      releasePermissions()
      await waitFor(() => {
        expect(branchOptionUrls()).toContain('/api/branches/options?includeInactive=true')
        expect(performerUrls()).toContain('/api/pos/performers?branchId=branch-1')
      })
    })

    it('reads branch options but not performers for a report_user who holds viewReports without createSales', async () => {
      mockSession.role = 'report_user'
      mockSession.businessType = 'restaurant'
      mockFetch({ mode: 'company' })

      renderPage({ ...RESTAURANT_COMPANY, role: 'report_user', isOwner: false })

      expect(await screen.findByTestId('register-layout')).toBeInTheDocument()
      await waitFor(() => {
        expect(urls).toContain('/api/role-permissions/effective')
        expect(branchOptionUrls()).toContain('/api/branches/options?includeInactive=true')
      })
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
      expect(performerUrls()).toEqual([])
    })
  })
})
