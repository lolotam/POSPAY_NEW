import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { CartPanel } from '@/components/pos/CartPanel'
import { canCollectPaymentFor } from '@/lib/pos/collect-payment-policy'
import type { CartItem, POSBusinessConfig } from '@/components/pos/types'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import type { ConfirmedBill } from '@/lib/pos/restaurant-queue'
import type { DeliveryConfirmBody, DeliveryQuoteData } from '@/components/pos/DeliveryQuote'

jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))
// DeliveryQuote imports usePermission, whose role helpers import next/server,
// which the jsdom runtime has no Request for.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const mockSession = jest.fn(() => ({
  data: { user: { id: 'user-1', tenantId: 'tenant-1', role: 'owner' } },
  status: 'authenticated',
}))
jest.mock('next-auth/react', () => ({
  useSession: () => mockSession(),
}))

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

    // Tenant data keeps its original text and the amount gets an Arabic prefix.
    expect(await screen.findByText('Brake Pad')).toBeInTheDocument()
    expect(screen.getByText('د.ك 6.250')).toBeInTheDocument()
    expect(screen.getByText('د.ك 8.000')).toBeInTheDocument()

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

  it('writes the weight of a weighed line with the exact decimal of the quantity', async () => {
    renderCartPanel({
      cart: [
        {
          cartLineId: 'line-weight',
          itemId: 'item-weight',
          name: 'Coffee Beans',
          quantity: 2,
          unitPrice: 3.125,
          total: 6.25,
          weight: 1.2345,
          isWeighable: true,
          coreCharge: 0.5,
        },
      ],
      itemCount: 1,
      subtotal: 6.25,
      total: 6.25,
    })

    expect(await screen.findByText('Coffee Beans')).toBeInTheDocument()
    // The weight keeps the three decimals of the quantity, and the rounding
    // is the one of the exact decimal: 1.2345 is 1.235 and not the 1.234 of
    // the double.
    expect(screen.getByText('1.235 kg @ KWD 3.125/kg')).toBeInTheDocument()
    // The core charge is the product of the money module: 0.500 x 2 = 1.000.
    expect(screen.getByText('Core charge: KWD 1.000')).toBeInTheDocument()
  })
})


describe('CartPanel layout (restaurant register)', () => {
  const RESTAURANT_COMPANY: CompanyContext = {
    ...KWD_COMPANY,
    businessType: 'restaurant',
  }

  const RESTAURANT_CONFIG: POSBusinessConfig = {
    ...DEFAULT_CONFIG,
    showOrderTypeSelector: true,
    showTableSelector: true,
    enableTips: true,
    enableKitchenSend: true,
  }

  const RESTAURANT_CART: CartItem[] = [
    { cartLineId: 'r-1', itemId: 'i-1', name: 'Chicken Shawarma', quantity: 2, unitPrice: 3.5, total: 7 },
    { cartLineId: 'r-2', itemId: 'i-2', name: 'Hummus', quantity: 1, unitPrice: 2.25, total: 2.25 },
    { cartLineId: 'r-3', itemId: 'i-3', name: 'Fresh Orange Juice', quantity: 3, unitPrice: 1.5, total: 4.5 },
    { cartLineId: 'r-4', itemId: 'i-4', name: 'Falafel Plate', quantity: 1, unitPrice: 4.125, total: 4.125 },
  ]

  const RESTAURANT_TABLES = Array.from({ length: 8 }, (_, index) => ({
    id: `table-${index + 1}`,
    name: `T${index + 1}`,
    area: 'Main',
    capacity: 4,
    status: 'available',
  }))

  it('allows a detached sent bill to pick a replacement table while service stays locked',()=>{
    const {props}=renderRestaurantCart({selectedTableId:null,serviceLocked:true,allowTableReassignment:true})
    const table=screen.getByRole('button',{name:/^T1\b/})
    expect(table).toBeEnabled()
    table.click()
    expect(props.onTableSelect).toHaveBeenCalledWith('table-1')
    expect(props.onOrderTypeChange).not.toHaveBeenCalled()
  })

  function renderRestaurantCart(
    overrides: Partial<React.ComponentProps<typeof CartPanel>> = {},
    currency = RESTAURANT_COMPANY.currency,
    locale: 'en' | 'ar' = 'en',
  ) {
    const props: React.ComponentProps<typeof CartPanel> = {
      cart: RESTAURANT_CART,
      isReturnMode: false,
      returnAgainstSale: null,
      config: RESTAURANT_CONFIG,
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
      subtotal: 17.875,
      itemCount: 7,
      discountAmount: 0,
      saleDiscount: { type: 'percentage', value: 0, reason: '' },
      tax: 0,
      isTaxExempt: false,
      total: 17.875,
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
      orderType: 'dine_in',
      onOrderTypeChange: jest.fn(),
      tables: RESTAURANT_TABLES,
      selectedTableId: 'table-1',
      onTableSelect: jest.fn(),
      tipAmount: 1,
      onTipChange: jest.fn(),
      onSendToKitchen: jest.fn(),
      restaurantOrderId: 'order-1',
      staff: [{ id: 'staff-1', fullName: 'Amina Saleh' }],
      onDefaultStaffChange: jest.fn(),
      ...overrides,
    }

    return {
      ...render(
        <CompanyContextProvider value={{ ...RESTAURANT_COMPANY, currency }}>
          <CartPanel {...props} />
        </CompanyContextProvider>,
        { locale },
      ),
      props,
    }
  }

  it('T01 keeps a rejected tip off another zero-tip bill', async () => {
    const user = userEvent.setup({ delay: null })
    const onTipChange = jest.fn().mockResolvedValue(false)
    const { props, rerender } = renderRestaurantCart({ tipAmount: 0, onTipChange })
    const tip = screen.getByRole('spinbutton', { name: 'Tip' })
    await user.clear(tip)
    await user.type(tip, '1.500{Enter}')
    expect(onTipChange).toHaveBeenCalledWith(1.5)
    rerender(<CompanyContextProvider value={RESTAURANT_COMPANY}>
      <CartPanel {...props} restaurantOrderId="order-2" />
    </CompanyContextProvider>)
    await user.click(screen.getByTestId('pos-payment'))
    expect(onTipChange).toHaveBeenCalledTimes(1)
    expect(props.onOpenPayment).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('spinbutton', { name: 'Tip' })).toHaveValue(0)
  })

  it('T03 locks the tip while Pay waits for its save', async () => {
    let finish!: (ok: boolean) => void
    const save = new Promise<boolean>(resolve => { finish = resolve })
    const { props } = renderRestaurantCart({ tipAmount: 0, onTipChange: () => save })
    const tip = screen.getByRole('spinbutton', { name: 'Tip' })
    fireEvent.change(tip, { target: { value: '1.500' } })
    fireEvent.click(screen.getByTestId('pos-payment'))
    expect(tip).toBeDisabled()
    expect(props.onOpenPayment).not.toHaveBeenCalled()
    await act(async () => { finish(true) })
    expect(tip).toBeEnabled()
    expect(props.onOpenPayment).toHaveBeenCalledTimes(1)
  })

  it('keeps the delivery draft and blocks payment after a tip save', async () => {
    const user = userEvent.setup({ delay: null })
    const onTipChange = jest.fn().mockResolvedValue(true)
    const bill = { id: 'order-1', updatedAt: '2026-12-17T10:00:00Z', items: [], deliveryFee: '1.000' }
    const { props, rerender } = renderRestaurantCart({
      orderType: 'delivery', deliveryBill: bill, onDeliveryChange: jest.fn(), tipAmount: 0, onTipChange,
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Delivery fee' }), { target: { value: '1.250' } })
    expect(screen.getByTestId('pos-payment')).toBeDisabled()

    const tip = screen.getByRole('spinbutton', { name: 'Tip' })
    await user.clear(tip)
    await user.type(tip, '1.500{Enter}')
    expect(onTipChange).toHaveBeenCalledWith(1.5)
    await waitFor(() => expect(tip).toBeEnabled())
    const saved = { ...bill, updatedAt: '2026-12-17T10:01:00Z', tipAmount: '1.500' }
    rerender(<CompanyContextProvider value={RESTAURANT_COMPANY}>
      <CartPanel {...props} tipAmount={1.5} deliveryBill={saved} />
    </CompanyContextProvider>)

    expect(screen.getByRole('textbox', { name: 'Delivery fee' })).toHaveValue('1.250')
    expect(screen.getByRole('button', { name: 'Save delivery details' })).toBeEnabled()
    expect(screen.getByTestId('pos-payment')).toBeDisabled()
  })

  it.each([
    { change: 'switching to takeaway', overrides: { orderType: 'takeaway' } },
    { change: 'switching to dine_in', overrides: { orderType: 'dine_in' } },
    { change: 'switching to drive_through', overrides: { orderType: 'drive_through' } },
    { change: 'losing the bill', overrides: { deliveryBill: null } },
  ] as const)('does not revive the delivery draft after $change', ({ overrides }) => {
    const { props, rerender } = renderRestaurantCart({
      orderType: 'delivery', onDeliveryChange: jest.fn(),
      deliveryBill: {
        id: 'order-1', updatedAt: '2026-12-17T10:00:00Z', items: [],
        deliveryAddress: null, deliveryPhone: null, deliveryNotes: null, deliveryFee: '0.000',
      },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Delivery phone' }), { target: { value: '12345678' } })
    expect(screen.getByRole('textbox', { name: 'Delivery phone' })).toHaveValue('12345678')
    expect(screen.getByTestId('pos-payment')).toBeDisabled()

    rerender(<CompanyContextProvider value={RESTAURANT_COMPANY}>
      <CartPanel {...props} {...overrides} />
    </CompanyContextProvider>)
    expect(screen.queryByRole('textbox', { name: 'Delivery phone' })).toBeNull()
    expect(screen.getByTestId('pos-payment')).toBeEnabled()

    rerender(<CompanyContextProvider value={RESTAURANT_COMPANY}>
      <CartPanel {...props} />
    </CompanyContextProvider>)
    expect(screen.getByRole('textbox', { name: 'Delivery phone' })).toHaveValue('')
    expect(screen.queryByRole('button', { name: 'Save delivery details' })).toBeNull()
    expect(screen.getByTestId('pos-payment')).toBeEnabled()
  })

  it.each([
    { field: 'deliveryAddress', name: 'Delivery address', value: 'Block 4' },
    { field: 'deliveryPhone', name: 'Delivery phone', value: '87654321' },
    { field: 'deliveryNotes', name: 'Delivery notes', value: 'Ring twice' },
    { field: 'deliveryFee', name: 'Delivery fee', value: '2.500' },
  ] as const)('C02 drops the draft when the server changes $field', ({ field, name, value }) => {
    const bill = { id: 'order-1', updatedAt: '2026-12-17T10:00:00Z', items: [], deliveryFee: '1.000' }
    const { props, rerender } = renderRestaurantCart({
      orderType: 'delivery', deliveryBill: bill, onDeliveryChange: jest.fn(),
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Delivery phone' }), { target: { value: '12345678' } })
    expect(screen.getByRole('button', { name: 'Save delivery details' })).toBeEnabled()
    expect(screen.getByTestId('pos-payment')).toBeDisabled()
    rerender(<CompanyContextProvider value={RESTAURANT_COMPANY}>
      <CartPanel {...props} deliveryBill={{ ...bill, [field]: value }} />
    </CompanyContextProvider>)
    expect(screen.getByRole('textbox', { name })).toHaveValue(value)
    expect(screen.queryByRole('button', { name: 'Save delivery details' })).toBeNull()
    expect(screen.getByTestId('pos-payment')).toBeEnabled()

    // Restoring the original fee or any other delivery field must not revive the discarded draft.
    rerender(<CompanyContextProvider value={RESTAURANT_COMPANY}>
      <CartPanel {...props} deliveryBill={{ ...bill, updatedAt: '2026-12-17T10:02:00Z' }} />
    </CompanyContextProvider>)
    expect(screen.getByRole('textbox', { name: 'Delivery phone' })).toHaveValue('')
    expect(screen.getByTestId('pos-payment')).toBeEnabled()
  })

  it('shares delivery field validation and saves the fee before enabling payment',()=>{
    const onDeliveryChange=jest.fn()
    renderRestaurantCart({orderType:'delivery',onDeliveryChange,
      deliveryBill:{id:'order-1',updatedAt:'2026-12-17T10:00:00Z',items:[],deliveryFee:'0.000'}})
    const fee=screen.getByRole('textbox',{name:'Delivery fee'})
    fireEvent.change(fee,{target:{value:'abc'}})
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid delivery fee')
    expect(screen.getByRole('button',{name:'Save delivery details'})).toBeDisabled()
    expect(screen.getByTestId('pos-payment')).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox',{name:'Delivery phone'}),{target:{value:'00123456'}})
    fireEvent.change(fee,{target:{value:'1.250'}})
    fireEvent.click(screen.getByRole('button',{name:'Save delivery details'}))
    expect(onDeliveryChange).toHaveBeenCalledWith({
      deliveryAddress:null,deliveryPhone:'00123456',deliveryNotes:null,deliveryFee:'1.250',
    })
  })

  it.each([
    ['0.000', '0.00'],
    ['1.500', '1.50'],
  ])('saves a stored SAR delivery fee of %s as %s before enabling payment', async (storedFee, fee) => {
    const onDeliveryChange = jest.fn().mockResolvedValue(true)
    renderRestaurantCart({
      orderType: 'delivery',
      onDeliveryChange,
      deliveryBill: { id: 'order-1', updatedAt: '2026-12-17T10:00:00Z', items: [], deliveryFee: storedFee },
    }, 'SAR')

    expect(screen.getByRole('textbox', { name: 'Delivery fee' })).toHaveValue(fee)
    const payButton = screen.getByRole('button', { name: 'Pay Bill' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Delivery phone' }), { target: { value: '00123456' } })

    expect(payButton).toBeDisabled()
    const saveButton = screen.getByRole('button', { name: 'Save delivery details' })
    expect(saveButton).toBeEnabled()
    fireEvent.click(saveButton)

    expect(onDeliveryChange).toHaveBeenCalledWith({
      deliveryAddress: null,
      deliveryPhone: '00123456',
      deliveryNotes: null,
      deliveryFee: fee,
    })
    await waitFor(() => expect(payButton).toBeEnabled())
  })

  it('hides Hold even when the kitchen send callback is unavailable',()=>{
    renderRestaurantCart({onSendToKitchen:undefined})
    expect(screen.queryByRole('button',{name:'Hold'})).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pay Bill' })).toHaveClass('col-span-2')
  })

  it('gives both delivery edit actions a 44px minimum touch target', () => {
    renderRestaurantCart({
      orderType: 'delivery', onDeliveryChange: jest.fn(),
      deliveryBill: { id: 'order-1', updatedAt: '2026-12-17T10:00:00Z', items: [], deliveryFee: '0.000' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Delivery fee' }), { target: { value: '1.250' } })
    for (const name of ['Save delivery details', 'Discard delivery changes']) {
      expect(screen.getByRole('button', { name })).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    }
  })

  it('keeps review accessible from the cart after a stale save',()=>{
    const onReview=jest.fn()
    renderRestaurantCart({restaurantReview:{label:'Review order',onReview},restaurantError:'Save refused'})
    fireEvent.click(screen.getByRole('button',{name:'Review order'}))
    expect(onReview).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button',{name:/send to kitchen/i})).toBeDisabled()
  })
  it.each(['takeaway','delivery'] as const)('blocks %s while saving and shows a refusal', orderType => {
    renderRestaurantCart({orderType, restaurantPending:true, restaurantError:'Save refused'})
    expect(screen.getByRole('button',{name:/send to kitchen/i})).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('Save refused')
  })

  it('keeps Send blocked until the first takeaway save is confirmed and exposes held quantities', async () => {
    const line = { ...RESTAURANT_CART[0], restaurantOrderItemId: 'saved', unsentQuantity: 2, sentQuantity: 0 }
    const { props } = renderRestaurantCart({ orderType: 'takeaway', cart: [line] })
    expect(screen.getByText(/2 unsent/i)).toBeInTheDocument()
    const send = screen.getByRole('button', { name: /send to kitchen/i })
    send.focus()
    await userEvent.setup().keyboard('{Enter}')
    expect(props.onSendToKitchen).toHaveBeenCalledTimes(1)
  })

  it('hides the actions of the restaurant without the permission of the order taking', () => {
    renderRestaurantCart({ canTakeOrders: false, onRunningBills: jest.fn() })
    expect(screen.queryByRole('button', { name: /send to kitchen/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Running bills' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('prepared-kitchen-register')).not.toBeInTheDocument()
  })

  it('GR-002 blocks bill navigation while cancellation is unresolved', () => {
    renderRestaurantCart({
      restaurantOrderId: 'order-1', orderType: 'dine_in', selectedTableId: 'table-1', canCollectPayment: true,
      pendingCancelReason: 'Sold out', onRunningBills: jest.fn(),
    })
    expect(screen.queryByTestId('bill-split')).toBeNull()
    expect(screen.getByRole('button', { name: 'Running bills' })).toBeDisabled()
    expect(screen.queryByTestId('prepared-kitchen-register')).toBeNull()
  })

  it('hides the payment without the permission of the collection', () => {
    renderRestaurantCart({ canCollectPayment: false })
    expect(screen.queryByTestId('pos-payment')).not.toBeInTheDocument()
  })

  it('hides the split of the bill without the permission of the collection', () => {
    // The split of a bill is the money of the bill: every action of the panel
    // is refused by the server for a person who may not collect it, so the
    // button of the panel is not on the screen either.
    renderRestaurantCart({ canCollectPayment: false })
    expect(screen.queryByTestId('bill-split')).not.toBeInTheDocument()
  })

  it('hides the Pay button when the company took createSales from the role', () => {
    // Owner decision D1: the money is collected by the people who may create
    // a sale. The effective permission of the server carries the overrides of
    // the company, so the button of the payment follows the grant of the owner
    // and not the role of the person.
    const granted = canCollectPaymentFor('restaurant', true, true)
    expect(granted).toBe(true)
    const { unmount } = renderRestaurantCart({ canCollectPayment: granted })
    expect(screen.getByTestId('pos-payment')).toBeInTheDocument()
    unmount()

    // The owner took createSales from the role of the waiter.
    const refused = canCollectPaymentFor('restaurant', false, true)
    expect(refused).toBe(false)
    renderRestaurantCart({ canCollectPayment: refused })
    expect(screen.queryByTestId('pos-payment')).not.toBeInTheDocument()
  })

  it('keeps the refund for a role that may process returns without taking the orders', () => {
    // The refund is the work of the people who may process returns: it does
    // not follow the collection of the money. A supervisor of the sales takes
    // no order of the restaurant and takes nothing at the counter, and he
    // still refunds.
    renderRestaurantCart({ isReturnMode: true, canCollectPayment: false, canProcessReturns: true })
    expect(screen.getByTestId('pos-payment')).toBeInTheDocument()
    expect(screen.getByText('Process Refund')).toBeInTheDocument()
  })

  it('hides the refund from a role that may not process returns', () => {
    // The collection of the money says nothing about the refund: the waiter
    // collects the money of the table and never refunds.
    renderRestaurantCart({ isReturnMode: true, canCollectPayment: true, canProcessReturns: false })
    expect(screen.queryByTestId('pos-payment')).not.toBeInTheDocument()
  })

  it('scrolls the panel as one column and pins the total with the payment actions', async () => {
    renderRestaurantCart({
      onRunningBills: jest.fn(),
      restaurantReview: { label: 'Review order', onReview: jest.fn() },
      cart: [{ ...RESTAURANT_CART[0], quantityShare: { numerator: '1', denominator: '2' } }],
    })

    await screen.findByText('Chicken Shawarma')

    const root = document.querySelector('[data-cart-region="root"]')
    expect(root).toHaveClass('overflow-y-auto')
    expect(root).not.toHaveClass('md:overflow-hidden')

    const lines = document.querySelector('[data-cart-region="lines"]')
    expect(lines).toHaveClass('md:min-h-[180px]')

    const actions = document.querySelector('[data-cart-region="footer-actions"]') as HTMLElement
    expect(actions).toHaveClass('md:sticky', 'md:bottom-0')
    expect(within(actions).getByText('Total')).toBeInTheDocument()
    expect(actions.contains(screen.getByTestId('pos-payment'))).toBe(true)

    expect(actions.contains(screen.getByTestId('prepared-kitchen-register'))).toBe(false)
    expect(actions.contains(screen.getByRole('button', { name: 'Running bills' }))).toBe(false)

    expect(screen.getByTestId('prepared-kitchen-register')).toHaveClass('min-h-[44px]')
    expect(screen.getByRole('button', { name: 'Running bills' })).toHaveClass('min-h-[44px]')
    expect(screen.getByRole('button', { name: 'Review order' })).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(screen.getByTestId('return-full')).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(screen.getByTestId('return-half')).toHaveClass('min-h-[44px]', 'min-w-[44px]')
  })

  it('keeps every cart line inside the lines region and the Pay action inside the panel', async () => {
    renderRestaurantCart()

    await screen.findByText('Chicken Shawarma')

    const root = document.querySelector('[data-cart-region="root"]') as HTMLElement
    const lines = document.querySelector('[data-cart-region="lines"]') as HTMLElement
    const actions = document.querySelector('[data-cart-region="footer-actions"]') as HTMLElement
    expect(lines).toBeInstanceOf(HTMLElement)
    expect(actions).toBeInstanceOf(HTMLElement)

    for (const name of ['Chicken Shawarma', 'Hummus', 'Fresh Orange Juice', 'Falafel Plate']) {
      expect(lines.contains(screen.getByText(name))).toBe(true)
    }

    const pay = screen.getByRole('button', { name: 'Pay Bill' })
    expect(root.contains(pay)).toBe(true)
    expect(actions.contains(pay)).toBe(true)
  })

  it('commits the typed tip and opens the payment with a single click on Pay Bill', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveTip!: (saved: boolean) => void
    const onTipChange = jest.fn((_amount: number) => new Promise<boolean>((resolve) => {
      resolveTip = resolve
    }))
    const onOpenPayment = jest.fn()
    renderRestaurantCart({ tipAmount: 0, onTipChange, onOpenPayment })

    const tip = screen.getByRole('spinbutton', { name: 'Tip' })
    await user.clear(tip)
    await user.type(tip, '1.5')
    await user.click(screen.getByRole('button', { name: 'Pay Bill' }))

    expect(onTipChange).toHaveBeenCalledTimes(1)
    expect(onTipChange).toHaveBeenCalledWith(1.5)
    expect(onOpenPayment).not.toHaveBeenCalled()

    await act(async () => { resolveTip(true) })
    await waitFor(() => expect(onOpenPayment).toHaveBeenCalledTimes(1))
  })

  it('saves the tip on blur again after a Pay Bill tap whose save failed', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveTip!: (saved: boolean) => void
    const onTipChange = jest.fn()
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => { resolveTip = resolve }))
      .mockReturnValueOnce(true)
    const onOpenPayment = jest.fn()
    renderRestaurantCart({ tipAmount: 0, onTipChange, onOpenPayment })

    const tip = screen.getByRole('spinbutton', { name: 'Tip' })
    await user.clear(tip)
    await user.type(tip, '1.5')
    await user.click(screen.getByRole('button', { name: 'Pay Bill' }))
    expect(onTipChange).toHaveBeenCalledWith(1.5)

    await act(async () => { resolveTip(false) })
    await waitFor(() => expect(onOpenPayment).not.toHaveBeenCalled())

    // The press of Pay Bill is over: a later edit must save on blur again.
    await user.clear(tip)
    await user.type(tip, '2')
    fireEvent.blur(tip)
    expect(onTipChange).toHaveBeenLastCalledWith(2)
  })

  it('waits for a blur save that is still on its way and keeps the payment closed when it fails', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveTip!: (saved: boolean) => void
    const onTipChange = jest.fn((_amount: number) => new Promise<boolean>((resolve) => {
      resolveTip = resolve
    }))
    const onOpenPayment = jest.fn()
    renderRestaurantCart({ tipAmount: 0, onTipChange, onOpenPayment })

    const tip = screen.getByRole('spinbutton', { name: 'Tip' })
    await user.clear(tip)
    await user.type(tip, '1.5')
    // Enter blurs the field and starts the save before the tap of Pay Bill.
    await user.keyboard('{Enter}')
    expect(onTipChange).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Pay Bill' }))
    expect(onTipChange).toHaveBeenCalledTimes(1)
    expect(onOpenPayment).not.toHaveBeenCalled()

    await act(async () => { resolveTip(false) })
    await act(async () => {})
    expect(onOpenPayment).not.toHaveBeenCalled()
  })

  it('calls the latest onOpenPayment after the save resolves', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveTip!: (saved: boolean) => void
    const onTipChange = jest.fn((_amount: number) => new Promise<boolean>((resolve) => {
      resolveTip = resolve
    }))
    const firstOpenPayment = jest.fn()
    const latestOpenPayment = jest.fn()
    const { props, rerender } = renderRestaurantCart({
      tipAmount: 0,
      onTipChange,
      onOpenPayment: firstOpenPayment,
    })

    const tip = screen.getByRole('spinbutton', { name: 'Tip' })
    await user.clear(tip)
    await user.type(tip, '1.5')
    await user.click(screen.getByRole('button', { name: 'Pay Bill' }))

    rerender(
      <CompanyContextProvider value={RESTAURANT_COMPANY}>
        <CartPanel {...props} onOpenPayment={latestOpenPayment} />
      </CompanyContextProvider>,
    )
    await act(async () => { resolveTip(true) })
    await waitFor(() => expect(latestOpenPayment).toHaveBeenCalledTimes(1))
    expect(firstOpenPayment).not.toHaveBeenCalled()
  })

  it('opens the payment once while the first open is still on its way', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveOpen!: () => void
    const onOpenPayment = jest.fn(() => new Promise<void>((resolve) => { resolveOpen = resolve }))
    renderRestaurantCart({ tipAmount: 1, onTipChange: jest.fn(), onOpenPayment })

    const pay = screen.getByRole('button', { name: 'Pay Bill' })
    await user.click(pay)
    await user.click(pay)
    expect(onOpenPayment).toHaveBeenCalledTimes(1)
    await act(async () => { resolveOpen() })
  })

  it('removes the last line of the cart and opens the payment exactly once', async () => {
    const user = userEvent.setup({ delay: null })
    const { props } = renderRestaurantCart()

    await screen.findByText('Chicken Shawarma')

    const removeButtons = screen.getAllByRole('button', { name: 'Remove item' })
    const lastRemove = removeButtons[removeButtons.length - 1]
    await user.click(lastRemove)
    expect(props.onRemoveFromCart).toHaveBeenCalledWith('r-4')

    await user.click(screen.getByRole('button', { name: 'Pay Bill' }))
    expect(props.onOpenPayment).toHaveBeenCalledTimes(1)
  })

  it('removes the pay-press listeners from the window when the cart unmounts', () => {
    const tracked = new Set(['pointerup', 'mouseup', 'pointercancel'])
    const addSpy = jest.spyOn(window, 'addEventListener')
    const removeSpy = jest.spyOn(window, 'removeEventListener')
    const trackedCalls = (spy: jest.SpyInstance, from: number) =>
      (spy.mock.calls.slice(from) as unknown as Array<[string, unknown, unknown?]>)
        .filter(([type]) => tracked.has(type))
        .map(([type, listener]) => [type, listener] as const)
    try {
      const { unmount } = renderRestaurantCart()
      const pay = screen.getByRole('button', { name: 'Pay Bill' })
      const addedFrom = addSpy.mock.calls.length
      const removedFrom = removeSpy.mock.calls.length
      // A real press fires pointerdown and mousedown: the second one replaces
      // the listeners of the first instead of stacking another set.
      fireEvent.pointerDown(pay)
      fireEvent.mouseDown(pay)

      unmount()

      const added = trackedCalls(addSpy, addedFrom)
      const removed = trackedCalls(removeSpy, removedFrom)
      expect(added).toHaveLength(6)
      expect(removed).toEqual(added)
    } finally {
      addSpy.mockRestore()
      removeSpy.mockRestore()
    }
  })

  describe('governed delivery draft (020)', () => {
    const AREA_SALMIYA = {
      id: '11111111-1111-4111-8111-111111111111',
      nameAr: 'السالمية',
      nameEn: 'Salmiya',
      fee: '0.750',
      minimumOrder: '3.000',
      freeDeliveryFrom: '25.000',
    }
    const originalFetch = global.fetch
    let fetchMock: jest.Mock

    function makeGovernedDraft(overrides: Partial<ConfirmedBill> = {}): ConfirmedBill {
      return {
        id: 'order-1',
        updatedAt: '2026-12-20T12:00:00.000Z',
        items: [],
        orderType: 'delivery',
        deliveryPolicyState: 'draft',
        deliveryAddress: 'Block 2, Street 4',
        deliveryPhone: '00123456',
        deliveryNotes: null,
        deliveryFee: null,
        deliveryAreaId: null,
        deliveryAreaName: null,
        deliveryTerms: null,
        ...overrides,
      }
    }

    function makeDeliveryQuote(overrides: Partial<DeliveryQuoteData> = {}): DeliveryQuoteData {
      return {
        outcome: 'ELIGIBLE',
        code: null,
        policyMode: 'governed',
        policyRevision: 3,
        currency: 'KWD',
        eligibleAmount: '17.875',
        minimum: '3.000',
        shortfall: null,
        baseFee: '0.750',
        freeDeliveryFrom: '25.000',
        ordinaryFee: '0.750',
        deliveryFee: '0.750',
        amountDue: '18.625',
        areaId: AREA_SALMIYA.id,
        areaNameAr: 'السالمية',
        areaNameEn: 'Salmiya',
        quoteFingerprint: 'a'.repeat(64),
        timeZone: 'Asia/Kuwait',
        cutoffLocal: '22:30',
        closingLocal: '23:00',
        exceptions: [],
        ...overrides,
      }
    }

    function jsonResponse(body: unknown, status = 200): Response {
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
      } as Response
    }

    function installFetch(
      quoteReply: (body: Record<string, unknown>, index: number) => DeliveryQuoteData = () => makeDeliveryQuote(),
    ) {
      let quoteIndex = 0
      fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/api/role-permissions/effective') {
          return jsonResponse({
            permissions: { takeRestaurantOrders: true, overrideDeliveryRules: true },
            allowedOrderTypes: ['dine_in', 'takeaway', 'delivery', 'drive_through'],
            canDispatchDelivery: true,
            canConfigureDelivery: true,
            canOverrideDelivery: true,
          })
        }
        if (url.startsWith('/api/restaurant-orders/delivery-areas')) {
          return jsonResponse({
            branchId: 'branch-1',
            currency: 'KWD',
            timeZone: 'Asia/Kuwait',
            policyMode: 'governed',
            policyRevision: 3,
            areas: [AREA_SALMIYA],
          })
        }
        if (url === '/api/restaurant-orders/delivery-quote') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
          return jsonResponse(quoteReply(body, quoteIndex++))
        }
        throw new Error(`Unexpected fetch: ${url}`)
      })
      global.fetch = fetchMock as unknown as typeof fetch
    }

    function callsFor(fragment: string) {
      return (fetchMock.mock.calls as Array<[RequestInfo | URL, RequestInit | undefined]>)
        .filter(([url]) => String(url).includes(fragment))
    }

    beforeEach(() => {
      __resetSharedReadsForTests()
      mockSession.mockReturnValue({
        data: { user: { id: 'user-1', tenantId: 'tenant-1', role: 'owner' } },
        status: 'authenticated',
      })
    })

    afterEach(() => {
      global.fetch = originalFetch
    })

    it('quotes, confirms with expectedUpdatedAt, accepts the draft, and does not revive pre-acceptance edits', async () => {
      const user = userEvent.setup({ delay: null })
      installFetch()
      const draft = makeGovernedDraft()
      const accepted: ConfirmedBill = {
        ...draft,
        updatedAt: '2026-12-20T12:01:00.000Z',
        deliveryPolicyState: 'accepted',
        deliveryFee: '0.750',
        deliveryAreaId: AREA_SALMIYA.id,
        deliveryTerms: {
          state: 'accepted',
          deliveryFee: '0.750',
          eligibleAmount: '17.875',
          amountDue: '18.625',
        },
      }
      const onConfirmDelivery = jest.fn(async (_body: DeliveryConfirmBody) => accepted)
      const { props, rerender } = renderRestaurantCart({
        orderType: 'delivery',
        deliveryBill: draft,
        onDeliveryChange: jest.fn(),
        onConfirmDelivery,
      })

      expect(screen.getByTestId('delivery-quote')).toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: 'Delivery fee' })).toBeNull()
      expect(screen.queryByText('Delivery fee')).toBeNull()
      expect(screen.getByTestId('pos-payment')).toBeDisabled()
      expect(screen.getByTestId('delivery-quote-confirm')).toBeDisabled()

      await waitFor(() => expect(callsFor('/delivery-areas')).toHaveLength(1))
      fireEvent.change(screen.getByRole('textbox', { name: 'Delivery phone' }), { target: { value: '99999999' } })
      await user.click(screen.getByRole('combobox', { name: 'Delivery area' }))
      await user.click(await screen.findByRole('option', { name: 'Salmiya' }))

      await waitFor(() => expect(callsFor('/delivery-quote')).toHaveLength(1))
      await waitFor(() => expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('KWD 0.750'))
      expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent('KWD 18.625')
      expect(screen.getByTestId('pos-payment')).toBeDisabled()

      const confirm = screen.getByTestId('delivery-quote-confirm')
      await waitFor(() => expect(confirm).toBeEnabled())
      await user.click(confirm)
      await waitFor(() => expect(onConfirmDelivery).toHaveBeenCalledTimes(1))
      expect(onConfirmDelivery).toHaveBeenCalledWith({
        expectedUpdatedAt: '2026-12-20T12:00:00.000Z',
        destination: {
          areaId: AREA_SALMIYA.id,
          areaName: null,
          address: 'Block 2, Street 4',
          phone: '99999999',
          notes: null,
        },
        quotationFingerprint: 'a'.repeat(64),
        reviewedDeliveryFee: '0.750',
      })
      await waitFor(() => expect(confirm).toBeEnabled())

      rerender(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <CartPanel {...props} deliveryBill={accepted} />
        </CompanyContextProvider>,
      )

      await waitFor(() => expect(screen.queryByTestId('delivery-quote')).toBeNull())
      expect(screen.getByRole('textbox', { name: 'Delivery phone' })).toHaveValue('00123456')
      expect(screen.getByRole('textbox', { name: 'Delivery fee' })).toHaveValue('0.750')
      expect(screen.queryByRole('button', { name: 'Save delivery details' })).toBeNull()
      const summary = document.querySelector('[data-cart-region="footer-secondary"]') as HTMLElement
      expect(within(summary).getByText('Delivery fee')).toBeInTheDocument()
      expect(within(summary).getByText('KWD 0.750')).toBeInTheDocument()
      expect(screen.getByTestId('pos-payment')).toBeEnabled()

      // Returning to the original draft version must not revive the discarded pre-acceptance edit.
      rerender(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <CartPanel {...props} deliveryBill={draft} />
        </CompanyContextProvider>,
      )
      await waitFor(() => expect(callsFor('/delivery-areas')).toHaveLength(2))
      expect(screen.getByTestId('delivery-quote')).toBeInTheDocument()
      expect(screen.getByRole('textbox', { name: 'Delivery phone' })).toHaveValue('00123456')
      expect(screen.getByTestId('pos-payment')).toBeDisabled()
    })

    it('re-quotes a governed draft when the bill version changes and confirms with the latest updatedAt', async () => {
      const user = userEvent.setup({ delay: null })
      installFetch((_body, index) => index === 0
        ? makeDeliveryQuote()
        : makeDeliveryQuote({
            deliveryFee: '1.000',
            ordinaryFee: '1.000',
            baseFee: '1.000',
            amountDue: '18.875',
            quoteFingerprint: 'b'.repeat(64),
          }))
      const draft = makeGovernedDraft({ deliveryAreaId: AREA_SALMIYA.id })
      const onConfirmDelivery = jest.fn(async (_body: DeliveryConfirmBody) => ({
        ...draft,
        updatedAt: '2026-12-20T12:02:00.000Z',
        deliveryPolicyState: 'accepted' as const,
        deliveryFee: '1.000',
      }))
      const { props, rerender } = renderRestaurantCart({
        orderType: 'delivery',
        deliveryBill: draft,
        onDeliveryChange: jest.fn(),
        onConfirmDelivery,
      })

      await waitFor(() => expect(callsFor('/delivery-quote')).toHaveLength(1))
      await waitFor(() => expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('KWD 0.750'))

      rerender(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <CartPanel {...props} deliveryBill={{ ...draft, updatedAt: '2026-12-20T12:01:00.000Z' }} />
        </CompanyContextProvider>,
      )

      await waitFor(() => expect(callsFor('/delivery-quote')).toHaveLength(2))
      await waitFor(() => expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('KWD 1.000'))
      expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent('KWD 18.875')

      const confirm = screen.getByTestId('delivery-quote-confirm')
      await waitFor(() => expect(confirm).toBeEnabled())
      await user.click(confirm)
      await waitFor(() => expect(onConfirmDelivery).toHaveBeenCalledTimes(1))
      expect(onConfirmDelivery).toHaveBeenCalledWith({
        expectedUpdatedAt: '2026-12-20T12:01:00.000Z',
        destination: {
          areaId: AREA_SALMIYA.id,
          areaName: null,
          address: 'Block 2, Street 4',
          phone: '00123456',
          notes: null,
        },
        quotationFingerprint: 'b'.repeat(64),
        reviewedDeliveryFee: '1.000',
      })
      await waitFor(() => expect(confirm).toBeEnabled())
    })

    it('renders the governed draft and accepted delivery fee in Arabic without English labels', async () => {
      const user = userEvent.setup({ delay: null })
      installFetch()
      const draft = makeGovernedDraft()
      const accepted: ConfirmedBill = {
        ...draft,
        updatedAt: '2026-12-20T12:01:00.000Z',
        deliveryPolicyState: 'accepted',
        deliveryFee: '0.750',
        deliveryAreaId: AREA_SALMIYA.id,
        deliveryTerms: {
          state: 'accepted',
          deliveryFee: '0.750',
          eligibleAmount: '17.875',
          amountDue: '18.625',
        },
      }
      const { props, rerender } = renderRestaurantCart(
        {
          orderType: 'delivery',
          deliveryBill: draft,
          onDeliveryChange: jest.fn(),
          onConfirmDelivery: jest.fn(async () => accepted),
        },
        'KWD',
        'ar',
      )

      await waitFor(() => expect(callsFor('/delivery-areas')).toHaveLength(1))
      expect(screen.getByRole('combobox', { name: 'منطقة التوصيل' })).toBeInTheDocument()
      expect(screen.getByRole('textbox', { name: 'هاتف التوصيل' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'تأكيد التوصيل' })).toBeDisabled()
      expect(screen.getByTestId('pos-payment')).toBeDisabled()
      expect(screen.queryByRole('combobox', { name: 'Delivery area' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Confirm delivery' })).toBeNull()
      expect(screen.queryByRole('textbox', { name: 'Delivery fee' })).toBeNull()

      await user.click(screen.getByRole('combobox', { name: 'منطقة التوصيل' }))
      await user.click(await screen.findByRole('option', { name: 'السالمية' }))
      await waitFor(() => expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('د.ك 0.750'))
      expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent('د.ك 18.625')
      await waitFor(() => expect(screen.getByRole('button', { name: 'تأكيد التوصيل' })).toBeEnabled())

      rerender(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <CartPanel {...props} deliveryBill={accepted} />
        </CompanyContextProvider>,
      )

      await waitFor(() => expect(screen.queryByTestId('delivery-quote')).toBeNull())
      const summary = document.querySelector('[data-cart-region="footer-secondary"]') as HTMLElement
      expect(within(summary).getByText('رسوم التوصيل')).toBeInTheDocument()
      expect(within(summary).getByText('د.ك 0.750')).toBeInTheDocument()
      expect(within(summary).queryByText('Delivery fee')).toBeNull()
      expect(screen.getByTestId('pos-payment')).toBeEnabled()
    })

    it('keeps payment available for a takeaway converted from a governed delivery draft', async () => {
      const user = userEvent.setup({ delay: null })
      installFetch()
      const draft = makeGovernedDraft({
        deliveryPolicyState: 'draft',
        deliveryFee: null,
      })
      const { props, rerender } = renderRestaurantCart({
        orderType: 'delivery',
        deliveryBill: draft,
        onDeliveryChange: jest.fn(),
      })

      expect(screen.getByTestId('delivery-quote')).toBeInTheDocument()
      expect(screen.getByTestId('pos-payment')).toBeDisabled()

      rerender(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <CartPanel
            {...props}
            orderType="takeaway"
            deliveryBill={{ ...draft, orderType: 'takeaway', deliveryPolicyState: 'draft', deliveryFee: null }}
          />
        </CompanyContextProvider>,
      )

      expect(screen.queryByTestId('delivery-quote')).toBeNull()
      const pay = screen.getByTestId('pos-payment')
      expect(pay).toBeEnabled()
      await user.click(pay)
      await waitFor(() => expect(props.onOpenPayment).toHaveBeenCalledTimes(1))
    })
  })
})

describe('CartPanel touch targets (T003)', () => {
  const TOUCH_CONFIG: POSBusinessConfig = { ...DEFAULT_CONFIG, enableTips: true }

  it('names the quantity, the unit price and the tip fields and gives them the shared 44px minima', async () => {
    renderCartPanel({ config: TOUCH_CONFIG, tipAmount: 0, onTipChange: jest.fn() })

    await screen.findByText('Brake Pad')

    const quantity = screen.getByRole('spinbutton', { name: 'Quantity of Brake Pad' })
    const price = screen.getByRole('spinbutton', { name: 'Unit price of Brake Pad' })
    const tip = screen.getByRole('spinbutton', { name: 'Tip' })

    for (const field of [quantity, price, tip]) {
      // The shared input marker of the SDK wrapper.
      expect(field).toHaveAttribute('data-pospay-input')
      expect(field).toHaveClass('max-xl:min-h-[44px]', 'max-xl:min-w-[44px]')
    }

    // The names carry the line they belong to.
    expect(quantity).toHaveAccessibleName('Quantity of Brake Pad')
    expect(price).toHaveAccessibleName('Unit price of Brake Pad')
    expect(tip).toHaveAccessibleName('Tip')
  })

  it('keeps the quantity, the price and the tip editable in Arabic', async () => {
    renderCartPanel({ config: TOUCH_CONFIG, tipAmount: 0, onTipChange: jest.fn() }, 'ar')

    await screen.findByText('Brake Pad')

    expect(screen.getByRole('spinbutton', { name: 'كمية Brake Pad' })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'سعر الوحدة لـ Brake Pad' })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'الإكرامية' })).toBeInTheDocument()
  })

  it('accepts a three-decimal quantity, a three-decimal price and a positive tip', async () => {
    const user = userEvent.setup({ delay: null })
    const onSetQuantityDirectly = jest.fn()
    const onUpdatePrice = jest.fn()
    const onTipChange = jest.fn()

    renderCartPanel({
      config: TOUCH_CONFIG,
      tipAmount: 0,
      onTipChange,
      onSetQuantityDirectly,
      onUpdatePrice,
    })

    await screen.findByText('Brake Pad')

    const quantity = screen.getByRole('spinbutton', { name: 'Quantity of Brake Pad' })
    await user.clear(quantity)
    await user.type(quantity, '1.125')
    fireEvent.blur(quantity)
    expect(onSetQuantityDirectly).toHaveBeenCalledWith('line-1', 1.125)

    const price = screen.getByRole('spinbutton', { name: 'Unit price of Brake Pad' })
    await user.clear(price)
    await user.type(price, '4.375')
    fireEvent.blur(price)
    expect(onUpdatePrice).toHaveBeenCalledWith('line-1', 4.375)

    const tip = screen.getByRole('spinbutton', { name: 'Tip' })
    await user.clear(tip)
    await user.type(tip, '1.5')
    fireEvent.blur(tip)
    expect(onTipChange).toHaveBeenCalledWith(1.5)
  })

  it('blurs the quantity field on Enter', async () => {
    const user = userEvent.setup({ delay: null })
    const { props } = renderCartPanel({
      config: TOUCH_CONFIG,
      tipAmount: 0,
      onTipChange: jest.fn(),
    })

    await screen.findByText('Brake Pad')

    const quantity = screen.getByRole('spinbutton', { name: 'Quantity of Brake Pad' })
    await user.clear(quantity)
    await user.type(quantity, '2.5{Enter}')

    await waitFor(() => {
      expect(props.onSetQuantityDirectly).toHaveBeenCalledWith('line-1', 2.5)
    })
  })

  it('hides Cancel order when canCancelOrder is not given (GR-001 fail-closed default)', async () => {
    const user = userEvent.setup({ delay: null })
    renderCartPanel({
      restaurantOrderId: 'order-1',
      onParkOrder: jest.fn(),
      onCancelOrder: jest.fn(async () => ({ ok: true })),
    })

    await screen.findByText('Brake Pad')
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Park order' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
  })
})
