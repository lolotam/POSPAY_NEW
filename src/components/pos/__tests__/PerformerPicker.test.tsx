import { act, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { PerformerPicker } from '@/components/pos/PerformerPicker'
import { CartPanel } from '@/components/pos/CartPanel'
import type { CartItem, POSBusinessConfig, PerformerShare, StaffOption } from '@/components/pos/types'

// DeliveryQuote imports usePermission, whose role helpers import next/server,
// which the jsdom runtime has no Request for.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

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
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const STAFF_12: StaffOption[] = Array.from({ length: 12 }, (_, idx) => ({
  id: `staff-${idx + 1}`,
  fullName: `Stylist ${idx + 1}`,
}))

const SALON_COMPANY: CompanyContext = {
  tenantId: 'tenant-salon',
  tenantSlug: 'salon-test',
  tenantName: 'Salon Test',
  businessType: 'salon',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const RETAIL_COMPANY: CompanyContext = {
  ...SALON_COMPANY,
  tenantId: 'tenant-retail',
  businessType: 'retail',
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

function StatefulPerformerPicker({
  initial = [],
  staff = STAFF_12,
  readOnly = false,
  onChangeSpy,
}: {
  initial?: PerformerShare[]
  staff?: StaffOption[]
  readOnly?: boolean
  onChangeSpy?: (next: PerformerShare[]) => void
}) {
  const [performers, setPerformers] = useState<PerformerShare[]>(initial)
  return (
    <PerformerPicker
      staff={staff}
      performers={performers}
      readOnly={readOnly}
      onChange={(next) => {
        setPerformers(next)
        onChangeSpy?.(next)
      }}
    />
  )
}

function renderCartPanel(
  company: CompanyContext,
  overrides: Partial<React.ComponentProps<typeof CartPanel>> = {},
) {
  const props: React.ComponentProps<typeof CartPanel> = {
    cart: [],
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
    subtotal: 10,
    itemCount: 1,
    discountAmount: 0,
    saleDiscount: { type: 'percentage', value: 0, reason: '' },
    tax: 0,
    isTaxExempt: false,
    total: 10,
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
    staff: STAFF_12.slice(0, 3),
    onUpdatePerformers: jest.fn(),
    ...overrides,
  }

  return render(
    <CompanyContextProvider value={company}>
      <CartPanel {...props} />
    </CompanyContextProvider>,
    { locale: 'en' },
  )
}

describe('PerformerPicker & CartPanel performer UI (station 4.3)', () => {
  it('defaults first selected performer to 100%, splits evenly on add, and resets to 100% when removing down to one', async () => {
    const user = userEvent.setup({ delay: null })
    const onChangeSpy = jest.fn()
    render(<StatefulPerformerPicker onChangeSpy={onChangeSpy} staff={STAFF_12.slice(0, 3)} />)

    // First performer defaults to 100% (10000 bps)
    await user.click(screen.getByRole('combobox', { name: 'Add performer' }))
    await user.click(await screen.findByRole('option', { name: 'Stylist 1' }))
    expect(onChangeSpy).toHaveBeenLastCalledWith([{ userId: 'staff-1', shareBps: 10000 }])
    expect(screen.getByTestId('performer-share-total')).toHaveTextContent('Total: 100.00%')

    // Second performer splits evenly 50/50
    await user.click(screen.getByRole('combobox', { name: 'Add performer' }))
    await user.click(await screen.findByRole('option', { name: 'Stylist 2' }))
    expect(onChangeSpy).toHaveBeenLastCalledWith([
      { userId: 'staff-1', shareBps: 5000 },
      { userId: 'staff-2', shareBps: 5000 },
    ])

    // Removing one performer resets the remaining performer to 100%
    const removeButtons = screen.getAllByRole('button', { name: 'Remove performer' })
    await user.click(removeButtons[0])
    expect(onChangeSpy).toHaveBeenLastCalledWith([{ userId: 'staff-2', shareBps: 10000 }])
  })

  it('prevents duplicate performers by omitting already selected staff from dropdown options', async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <StatefulPerformerPicker
        initial={[{ userId: 'staff-1', shareBps: 10000 }]}
        staff={STAFF_12.slice(0, 3)}
      />,
    )

    await user.click(screen.getByRole('combobox', { name: 'Add performer' }))
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent?.trim())).toEqual(['Stylist 2', 'Stylist 3'])
  })

  it('clamps share input to minimum 0.01% (1 bps) and maximum 100% (10000 bps)', () => {
    const onChangeSpy = jest.fn()
    render(
      <StatefulPerformerPicker
        initial={[
          { userId: 'staff-1', shareBps: 5000 },
          { userId: 'staff-2', shareBps: 5000 },
        ]}
        staff={STAFF_12.slice(0, 2)}
        onChangeSpy={onChangeSpy}
      />,
    )

    const shareInput1 = screen.getByRole('spinbutton', { name: 'Share of Stylist 1' }) as HTMLInputElement
    fireEvent.change(shareInput1, { target: { value: '0' } })
    fireEvent.blur(shareInput1)
    expect(onChangeSpy).toHaveBeenLastCalledWith([
      { userId: 'staff-1', shareBps: 1 },
      { userId: 'staff-2', shareBps: 5000 },
    ])
    const updatedInputAfterMin = screen.getByRole('spinbutton', { name: 'Share of Stylist 1' }) as HTMLInputElement
    expect(updatedInputAfterMin.value).toBe('0.01')

    fireEvent.change(updatedInputAfterMin, { target: { value: '150' } })
    fireEvent.blur(updatedInputAfterMin)
    expect(onChangeSpy).toHaveBeenLastCalledWith([
      { userId: 'staff-1', shareBps: 10000 },
      { userId: 'staff-2', shareBps: 5000 },
    ])
    const updatedInputAfterMax = screen.getByRole('spinbutton', { name: 'Share of Stylist 1' }) as HTMLInputElement
    expect(updatedInputAfterMax.value).toBe('100')
  })

  it('enforces max 10 performers by hiding the add selector at 10', () => {
    const ten: PerformerShare[] = STAFF_12.slice(0, 10).map((s) => ({
      userId: s.id,
      shareBps: 1000,
    }))
    render(<StatefulPerformerPicker initial={ten} staff={STAFF_12} />)

    expect(screen.getByTestId('performer-share-total')).toHaveTextContent('Total: 100.00%')
    expect(screen.queryByRole('combobox', { name: 'Add performer' })).toBeNull()
  })

  it('renders return lines read-only in CartPanel: share input disabled, no remove button, no add combobox', () => {
    const returnCart: CartItem[] = [
      {
        cartLineId: 'ret-line-1',
        itemId: 'srv-1',
        name: 'Haircut',
        quantity: -1,
        unitPrice: 10,
        total: -10,
        itemKind: 'service',
        originalSaleItemId: 'orig-si-1',
        performers: [{ userId: 'staff-1', shareBps: 10000, fullName: 'Stylist 1' }],
      },
    ]

    renderCartPanel(SALON_COMPANY, {
      cart: returnCart,
      isReturnMode: true,
    })

    expect(screen.getByText('Stylist 1')).toBeInTheDocument()
    const shareInput = screen.getByRole('spinbutton', { name: 'Share of Stylist 1' })
    expect(shareInput).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Remove performer' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Add performer' })).toBeNull()
  })

  it('shows picker on service lines in any business type and on all lines in salon', () => {
    const mixedCart: CartItem[] = [
      {
        cartLineId: 'line-srv',
        itemId: 'item-srv',
        name: 'Wash',
        quantity: 1,
        unitPrice: 5,
        total: 5,
        itemKind: 'service',
      },
      {
        cartLineId: 'line-prd',
        itemId: 'item-prd',
        name: 'Shampoo',
        quantity: 1,
        unitPrice: 8,
        total: 8,
        itemKind: 'product',
      },
    ]

    const { unmount } = renderCartPanel(RETAIL_COMPANY, { cart: mixedCart })
    expect(screen.getAllByText('Served by')).toHaveLength(1)
    unmount()

    renderCartPanel(SALON_COMPANY, { cart: mixedCart })
    expect(screen.getAllByText('Served by')).toHaveLength(2)
  })
})

describe('PerformerPicker branch guidance, live share validation, and Arabic RTL (station 4.3, T082)', () => {
  it.each([
    ['en', /branch/i],
    ['ar', /فرع/],
  ] as const)(
    'shows translated branch-assignment guidance when eligible staff is empty without naming hidden staff (%s)',
    (locale, guidancePattern) => {
      const { container } = render(
        <PerformerPicker staff={[]} performers={[]} onChange={jest.fn()} />,
        { locale },
      )

      expect(screen.queryByRole('combobox')).toBeNull()
      expect(container.textContent ?? '').toMatch(guidancePattern)
      expect(container.textContent ?? '').not.toMatch(/Stylist 1|Hidden Staff/)
    },
  )

  it.each(['en', 'ar'] as const)(
    'updates performer-share-total live while typing before blur (%s)',
    (locale) => {
      const onChangeSpy = jest.fn()
      render(
        <StatefulPerformerPicker
          initial={[
            { userId: 'staff-1', shareBps: 5000 },
            { userId: 'staff-2', shareBps: 5000 },
          ]}
          staff={STAFF_12.slice(0, 2)}
          onChangeSpy={onChangeSpy}
        />,
        { locale },
      )

      const totalEl = screen.getByTestId('performer-share-total')
      expect(totalEl).toHaveTextContent('100.00%')
      expect(totalEl.className).toContain('text-pp-success')

      const shareLabel = locale === 'ar' ? 'حصة Stylist 1' : 'Share of Stylist 1'
      const shareInput1 = screen.getByRole('spinbutton', { name: shareLabel }) as HTMLInputElement
      shareInput1.focus()
      fireEvent.change(shareInput1, { target: { value: '30' } })

      // Must update live BEFORE onBlur and preserve focus on the field.
      expect(document.activeElement).toBe(shareInput1)
      expect(totalEl).toHaveTextContent('80.00%')
      expect(totalEl.className).toContain('text-pp-danger')
      expect(totalEl.className).not.toContain('text-pp-success')

      fireEvent.change(shareInput1, { target: { value: '50' } })
      expect(totalEl).toHaveTextContent('100.00%')
      expect(totalEl.className).toContain('text-pp-success')
      expect(totalEl.className).not.toContain('text-pp-danger')
    },
  )

  it('supports Arabic RTL selection via keyboard and keeps bdi dir="ltr" around the share percent', async () => {
    const user = userEvent.setup({ delay: null })
    const onChangeSpy = jest.fn()

    render(
      <div dir="rtl">
        <StatefulPerformerPicker onChangeSpy={onChangeSpy} staff={STAFF_12.slice(0, 3)} />
      </div>,
      { locale: 'ar' },
    )

    const trigger = screen.getByRole('combobox', { name: 'إضافة مُنفِّذ' })
    act(() => {
      trigger.focus()
    })
    await user.keyboard('{Enter}')
    await screen.findByRole('option', { name: 'Stylist 1' })
    await user.keyboard('{ArrowDown}{ArrowUp}{Enter}')

    expect(onChangeSpy).toHaveBeenLastCalledWith([{ userId: 'staff-1', shareBps: 10000 }])
    const totalEl = screen.getByTestId('performer-share-total')
    const bdi = totalEl.querySelector('bdi[dir="ltr"]')
    expect(bdi).not.toBeNull()
    expect(bdi?.textContent).toBe('100.00%')
  })
})
