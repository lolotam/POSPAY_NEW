import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { CartPanel } from '@/components/pos/CartPanel'
import type { CartItem, POSBusinessConfig } from '@/components/pos/types'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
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

const KWD_COMPANY: CompanyContext = {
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

const DEFAULT_CONFIG: POSBusinessConfig = {
  showVehicleSelector: false,
  showTableSelector: false,
  showOrderTypeSelector: false,
  enableBarcodeAutoAdd: true,
  enableWeighableItems: false,
  enableModifiers: false,
  enableTips: false,
  enableKitchenSend: false,
  enableCoreChargeDisplay: false,
  redirectToDealPipeline: false,
}

const SAMPLE_CART: CartItem[] = [
  {
    cartLineId: 'line-1',
    itemId: 'item-1',
    name: 'Brake Pad',
    quantity: 2,
    unitPrice: 3.125,
    total: 6.25,
  },
  {
    cartLineId: 'line-2',
    itemId: 'item-2',
    name: 'Spark Plug',
    quantity: 1,
    unitPrice: 1.75,
    total: 1.75,
  },
]

function renderCartPanel(
  overrides: Partial<React.ComponentProps<typeof CartPanel>> = {},
  locale: 'en' | 'ar' = 'en',
) {
  const props: React.ComponentProps<typeof CartPanel> = {
    cart: SAMPLE_CART,
    isReturnMode: false,
    returnAgainstSale: null,
    config: DEFAULT_CONFIG,
    selectedCustomer: null,
    selectedVehicle: null,
    customers: [],
    filteredVehicles: [],
    onCustomerChange: jest.fn(),
    onVehicleSelect: jest.fn(),
    onCreateCustomer: jest.fn(),
    onCreateVehicle: jest.fn(),
    onUpdateQuantity: jest.fn(),
    onRemoveFromCart: jest.fn(),
    onUpdatePrice: jest.fn(),
    onSetQuantityDirectly: jest.fn(),
    onClearCart: jest.fn(),
    onCancelReturnMode: jest.fn(),
    subtotal: 8,
    itemCount: 3,
    discountAmount: 0.8,
    saleDiscount: { type: 'percentage', value: 10, reason: 'Loyal customer' },
    tax: 0.36,
    isTaxExempt: false,
    total: 7.56,
    loyaltyRedeemValue: 0,
    loyaltyRedeemPoints: 0,
    heldSales: [],
    onShowHeldSales: jest.fn(),
    holdingInProgress: false,
    onHoldSale: jest.fn(),
    onOpenPayment: jest.fn(),
    allowDiscount: true,
    onShowDiscount: jest.fn(),
    loyaltyProgram: null,
    ...overrides,
  }

  return {
    ...render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <CartPanel {...props} />
      </CompanyContextProvider>,
      { locale },
    ),
    props,
  }
}

describe('CartPanel', () => {
  it('renders the Arabic cart copy, keeps the money output and drops the English labels', async () => {
    renderCartPanel({}, 'ar')

    // Tenant data and the monetary output stay untouched.
    expect(await screen.findByText('Brake Pad')).toBeInTheDocument()
    expect(screen.getByText('KWD 6.250')).toBeInTheDocument()
    expect(screen.getByText('KWD 8.000')).toBeInTheDocument()

    expect(screen.getByText('الأصناف (3)')).toBeInTheDocument()
    expect(screen.getByText('الضريبة')).toBeInTheDocument()
    expect(screen.getByText('الإجمالي')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /خصم/ })).toHaveTextContent('(10%)')
    expect(screen.getByRole('button', { name: 'ادفع الآن' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تعليق' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تفريغ' })).toBeInTheDocument()

    expect(screen.queryByText('Items (3)')).toBeNull()
    expect(screen.queryByText('Discount')).toBeNull()
    expect(screen.queryByText('Tax')).toBeNull()
    expect(screen.queryByText('Total')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Pay Now' })).toBeNull()
  })

  it('emits the original order type enum in English and in Arabic', async () => {
    const user = userEvent.setup({ delay: null })
    const onOrderTypeChange = jest.fn()
    const config = { ...DEFAULT_CONFIG, showOrderTypeSelector: true }

    const { unmount } = renderCartPanel({
      config,
      orderType: 'dine_in',
      onOrderTypeChange,
    })
    await user.click(screen.getByRole('button', { name: 'Takeaway' }))
    expect(onOrderTypeChange).toHaveBeenCalledWith('takeaway')
    unmount()

    onOrderTypeChange.mockClear()
    renderCartPanel({ config, orderType: 'dine_in', onOrderTypeChange }, 'ar')
    await user.click(screen.getByRole('button', { name: 'سفري' }))
    expect(onOrderTypeChange).toHaveBeenCalledWith('takeaway')
  })

  it('displays line totals, Items total, Discount, Tax, and Total formatted in KWD (3 decimals)', async () => {
    renderCartPanel()

    expect(await screen.findByText('Brake Pad')).toBeInTheDocument()
    expect(screen.getByText('KWD 6.250')).toBeInTheDocument()
    expect(screen.getByText('Spark Plug')).toBeInTheDocument()
    expect(screen.getByText('KWD 1.750')).toBeInTheDocument()

    // Unit price inputs reflect the item unit prices (3.125 and 1.75)
    const spinbuttons = screen.getAllByRole('spinbutton') as HTMLInputElement[]
    expect(spinbuttons.map((input) => input.value)).toEqual(['2', '3.125', '1', '1.75'])

    // Items total
    expect(screen.getByText('Items (3)')).toBeInTheDocument()
    expect(screen.getByText('KWD 8.000')).toBeInTheDocument()

    // Discount row
    const discountButton = screen.getByRole('button', { name: /Discount/i })
    expect(discountButton).toHaveTextContent('Discount')
    expect(discountButton).toHaveTextContent('(10%)')
    expect(discountButton).toHaveTextContent('-KWD 0.800')

    // Tax row
    expect(screen.getByText('Tax')).toBeInTheDocument()
    expect(screen.getByText('KWD 0.360')).toBeInTheDocument()

    // Total row
    expect(screen.getByText('Total')).toBeInTheDocument()
    expect(screen.getByText('KWD 7.560')).toBeInTheDocument()
  })

  it('displays 3-decimal KWD formatting for a 3.125 line total and the zero of the discount at the decimals of the currency (QA-017)', async () => {
    renderCartPanel({
      cart: [
        {
          cartLineId: 'line-3',
          itemId: 'item-3',
          name: 'Filter',
          quantity: 1,
          unitPrice: 3.125,
          total: 3.125,
        },
      ],
      itemCount: 1,
      subtotal: 3.125,
      discountAmount: 0,
      saleDiscount: { type: 'percentage', value: 0, reason: '' },
      tax: 0,
      total: 3.125,
    })

    expect(await screen.findByText('Filter')).toBeInTheDocument()
    expect(screen.getAllByText('KWD 3.125')).toHaveLength(3)
    expect(screen.getByRole('button', { name: /Discount/i })).toHaveTextContent('KWD 0.000')
    // QA-017: the zero of the discount is shown at the decimals of the
    // currency, so the two decimals of a dollar are gone.
    expect(screen.queryByText('KWD 0.00')).not.toBeInTheDocument()
  })

  it('calls quantity +/- and remove callbacks with the line cartLineId and delta', async () => {
    const user = userEvent.setup({ delay: null })
    const { props } = renderCartPanel()

    await screen.findByText('Brake Pad')

    const removeButtons = screen.getAllByRole('button', { name: 'Remove item' })
    const minusButtons = screen.getAllByRole('button', { name: 'Decrease quantity' })
    const plusButtons = screen.getAllByRole('button', { name: 'Increase quantity' })
    expect(removeButtons).toHaveLength(2)
    expect(minusButtons).toHaveLength(2)
    expect(plusButtons).toHaveLength(2)

    const [removeLine1, removeLine2] = removeButtons
    const [minusLine1] = minusButtons
    const [plusLine1] = plusButtons

    await user.click(minusLine1)
    await waitFor(() => {
      expect(props.onUpdateQuantity).toHaveBeenCalledWith('line-1', -1)
    })

    await user.click(plusLine1)
    await waitFor(() => {
      expect(props.onUpdateQuantity).toHaveBeenCalledWith('line-1', 1)
    })

    await user.click(removeLine1)
    await waitFor(() => {
      expect(props.onRemoveFromCart).toHaveBeenCalledWith('line-1')
    })

    await user.click(removeLine2)
    await waitFor(() => {
      expect(props.onRemoveFromCart).toHaveBeenCalledWith('line-2')
    })
  })

  it('passes a three-decimal quantity typed by the cashier without truncating it', async () => {
    // Station 4.5, P2: the quantity of a line is numeric(12,3). A manual edit
    // that reads the field with parseInt turns -1.100 into -1, so the return
    // line loses 0.100 of what was sold.
    const user = userEvent.setup({ delay: null })
    const { props } = renderCartPanel({
      cart: [
        {
          cartLineId: 'line-return',
          itemId: 'item-1',
          name: 'Haircut',
          quantity: -1.1,
          unitPrice: 15,
          total: -16.5,
        },
      ],
      isReturnMode: true,
      itemCount: 1,
      subtotal: -16.5,
      total: -16.5,
    })

    await screen.findByText('Haircut')

    const qtyInput = screen.getAllByRole('spinbutton')[0] as HTMLInputElement
    expect(qtyInput.value).toBe('-1.1')

    await user.clear(qtyInput)
    await user.type(qtyInput, '-1.200')
    fireEvent.blur(qtyInput)

    expect(props.onSetQuantityDirectly).toHaveBeenCalledWith('line-return', -1.2)
  })

  it('calls Pay Now, Hold, Clear, and Discount callbacks, and disables action buttons when cart is empty', async () => {
    const user = userEvent.setup({ delay: null })
    const { props, rerender } = renderCartPanel()

    await user.click(await screen.findByRole('button', { name: 'Pay Now' }))
    expect(props.onOpenPayment).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    expect(props.onHoldSale).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(props.onClearCart).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: /Discount/i }))
    expect(props.onShowDiscount).toHaveBeenCalledTimes(1)

    rerender(
      <CompanyContextProvider value={KWD_COMPANY}>
        <CartPanel {...props} cart={[]} itemCount={0} subtotal={0} discountAmount={0} tax={0} total={0} />
      </CompanyContextProvider>,
    )

    expect(screen.getByText('Cart is empty')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pay Now' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Hold' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled()
  })
})
