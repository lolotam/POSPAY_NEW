import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl as render } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ProductGrid } from '@/components/pos/ProductGrid'
import type { ActiveShift, Item, POSBusinessConfig } from '@/components/pos/types'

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
})

const SALON_COMPANY: CompanyContext = {
  tenantId: 'tenant-salon-1',
  tenantSlug: 'salon-1',
  tenantName: 'Test Salon',
  businessType: 'salon',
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

const SERVICE_ITEM: Item = {
  id: 'srv-1',
  name: 'Haircut',
  sku: 'SRV-HC',
  barcode: null,
  sellingPrice: '15.000',
  currentStock: '0',
  reservedStock: '0',
  availableStock: '0',
  trackStock: false,
  oemPartNumber: null,
  supplierPartNumber: null,
  alternatePartNumbers: null,
  categoryId: null,
}

const OPEN_SHIFT: ActiveShift = {
  id: 'shift-1',
  entryNumber: 'POS-OPEN-1',
  openingTime: '2026-12-05T08:00:00.000Z',
  status: 'open',
}

const LONG_WAREHOUSE_NAME = 'Main Warehouse - Al Jahra Branch (Cold Storage)'

type Handlers = {
  onSearchChange?: jest.Mock<void, [string]>
  onOpenReturnLookup?: jest.Mock<void, []>
  onReturnModeConfirm?: jest.Mock<void, []>
  cartHasItems?: boolean
  activeShift?: ActiveShift | null
  posWarehouseName?: string | null
}

function renderGrid(
  handlers: Handlers = {},
  { locale = 'en', item = SERVICE_ITEM, width }: { locale?: 'ar' | 'en'; item?: Item; width?: number } = {},
) {
  const {
    onSearchChange = jest.fn(),
    onOpenReturnLookup = jest.fn(),
    onReturnModeConfirm = jest.fn(),
    cartHasItems = false,
    activeShift = null,
    posWarehouseName = null,
  } = handlers

  const grid = (
    <ProductGrid
      items={[item]}
      categories={[]}
      search=""
      onSearchChange={onSearchChange}
      selectedCategory={null}
      onCategoryChange={jest.fn()}
      onAddToCart={jest.fn()}
      isReturnMode={false}
      searchingItems={false}
      hasMoreItems={false}
      activeShift={activeShift}
      posWarehouseName={posWarehouseName}
      onOpenShift={jest.fn()}
      onCloseShift={jest.fn()}
      onOpenReturnLookup={onOpenReturnLookup}
      cartHasItems={cartHasItems}
      onReturnModeConfirm={onReturnModeConfirm}
      config={DEFAULT_CONFIG}
      businessType="salon"
    />
  )
  const utils = render(
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} style={{ width }}>
      <CompanyContextProvider value={SALON_COMPANY}>{grid}</CompanyContextProvider>
    </div>,
    { locale }
  )

  return { ...utils, onSearchChange, onOpenReturnLookup, onReturnModeConfirm }
}

function classes(element: Element): string[] {
  return element.className.split(/\s+/).filter(Boolean)
}

describe('ProductGrid item names in narrow tablet cards', () => {
  it.each([
    { viewport: 820, columns: 3, gridClass: 'md:grid-cols-3', locale: 'en', name: 'Grilled chicken sandwich' },
    { viewport: 820, columns: 3, gridClass: 'md:grid-cols-3', locale: 'ar', name: 'ساندويتش دجاج مشوي' },
    { viewport: 1024, columns: 4, gridClass: 'lg:grid-cols-4', locale: 'en', name: 'Grilled chicken sandwich' },
    { viewport: 1024, columns: 4, gridClass: 'lg:grid-cols-4', locale: 'ar', name: 'ساندويتش دجاج مشوي' },
  ] as const)('keeps the $locale name visible with the $viewport px grid classes', ({ columns, gridClass, locale, name }) => {
    // Allow 120px per card, 12px per gap and 32px for grid padding.
    const width = 120 * columns + 12 * (columns - 1) + 32
    renderGrid({}, { locale, item: { ...SERVICE_ITEM, name }, width })

    const heading = screen.getByRole('heading', { name, level: 3 })
    const card = screen.getByRole('button', { name: new RegExp(name) })

    // jsdom cannot resolve grid tracks or container queries, so check their class contract.
    expect(card.parentElement).toHaveClass(gridClass)
    expect(card).toHaveClass('@container', 'min-w-[44px]', 'min-h-[44px]')
    expect(card).toContainElement(heading)
    expect(heading.parentElement).toHaveClass('min-w-0', 'flex-1')
    expect(heading.parentElement?.parentElement).toHaveClass('flex-col', '@min-[104px]:flex-row')
    expect(heading).toHaveClass('line-clamp-2', 'whitespace-normal')
    expect(heading).toHaveTextContent(name)
    expect(heading).toBeVisible()
  })
})

describe('ProductGrid POS toolbar at tablet widths', () => {
  it('wraps the toolbar below xl and keeps the desktop single row from xl', () => {
    renderGrid()

    const toolbar = screen.getByTestId('pos-toolbar')
    const toolbarClasses = classes(toolbar)

    expect(toolbarClasses).toContain('flex-wrap')
    expect(toolbarClasses).toContain('xl:flex-nowrap')
    expect(toolbarClasses).not.toContain('md:flex-nowrap')
  })

  it('gives the search field its own full-width row below xl', () => {
    renderGrid()

    const searchWrapper = screen.getByTestId('pos-toolbar-search')
    const wrapperClasses = classes(searchWrapper)

    expect(wrapperClasses).toContain('w-full')
    expect(wrapperClasses).toContain('min-w-0')
    expect(wrapperClasses).toContain('flex-none')
    expect(wrapperClasses).toContain('xl:w-auto')
    expect(wrapperClasses).toContain('xl:flex-1')
    expect(wrapperClasses).not.toContain('md:basis-0')
  })

  it('keeps the search input at a 44px minimum height below xl only', () => {
    renderGrid()

    const input = screen.getByPlaceholderText('Search products...')
    const inputClasses = classes(input)

    expect(inputClasses).toContain('max-xl:min-h-[44px]')
    expect(inputClasses).not.toContain('min-h-[44px]')
  })

  it('truncates a long warehouse name instead of stretching the toolbar', () => {
    renderGrid({ posWarehouseName: LONG_WAREHOUSE_NAME })

    const badge = screen.getByTestId('pos-toolbar-warehouse')
    expect(classes(badge)).toContain('max-xl:max-w-full')
    expect(classes(badge)).toContain('max-xl:min-w-0')
    expect(classes(badge)).toContain('max-xl:shrink')

    const badgeName = screen.getByText(LONG_WAREHOUSE_NAME)
    expect(classes(badgeName)).toContain('truncate')
    expect(classes(badgeName)).toContain('min-w-0')
  })

  it('keeps the open shift chip inside the toolbar row with a truncating label', () => {
    renderGrid({ activeShift: OPEN_SHIFT, posWarehouseName: LONG_WAREHOUSE_NAME })

    const shiftWrapper = screen.getByTestId('pos-toolbar-shift')
    const wrapperClasses = classes(shiftWrapper)

    expect(wrapperClasses).toContain('max-xl:min-w-0')
    expect(wrapperClasses).toContain('max-xl:max-w-full')
    expect(wrapperClasses).toContain('max-xl:[&_span]:truncate')
    expect(wrapperClasses).toContain('max-xl:[&_span]:min-w-0')
    expect(wrapperClasses).toContain('max-xl:[&_div]:min-w-0')

    expect(screen.getByText('POS-OPEN-1')).toBeInTheDocument()
  })

  it('calls onSearchChange when the cashier types in the search field', async () => {
    const user = userEvent.setup({ delay: null })
    const { onSearchChange } = renderGrid()

    const input = screen.getByPlaceholderText('Search products...')
    await user.type(input, 'hair')

    expect(onSearchChange).toHaveBeenCalledTimes(4)
    expect(onSearchChange.mock.calls.map((call: [string]) => call[0])).toEqual(['h', 'a', 'i', 'r'])
  })

  it('keeps the Return button at a 44px minimum height below xl only', () => {
    renderGrid()

    const returnButton = screen.getByRole('button', { name: 'Return' })
    const buttonClasses = classes(returnButton)

    expect(buttonClasses).toContain('min-h-[44px]')
    expect(buttonClasses).toContain('xl:min-h-0')
  })

  it('opens the return lookup when the cart is empty', async () => {
    const user = userEvent.setup({ delay: null })
    const { onOpenReturnLookup, onReturnModeConfirm } = renderGrid({ cartHasItems: false })

    await user.click(screen.getByRole('button', { name: 'Return' }))

    expect(onOpenReturnLookup).toHaveBeenCalledTimes(1)
    expect(onReturnModeConfirm).not.toHaveBeenCalled()
  })

  it('asks for confirmation before returning when the cart has items', async () => {
    const user = userEvent.setup({ delay: null })
    const { onOpenReturnLookup, onReturnModeConfirm } = renderGrid({ cartHasItems: true })

    await user.click(screen.getByRole('button', { name: 'Return' }))

    expect(onReturnModeConfirm).toHaveBeenCalledTimes(1)
    expect(onOpenReturnLookup).not.toHaveBeenCalled()
  })
})
