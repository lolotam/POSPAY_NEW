import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl as render } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ProductGrid } from '@/components/pos/ProductGrid'
import type { Item, POSBusinessConfig } from '@/components/pos/types'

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

const ZERO_STOCK_PRODUCT: Item = {
  id: 'prd-1',
  name: 'Hair Serum',
  sku: 'PRD-HS',
  barcode: null,
  sellingPrice: '12.000',
  currentStock: '0',
  reservedStock: '0',
  availableStock: '0',
  trackStock: true,
  oemPartNumber: null,
  supplierPartNumber: null,
  alternatePartNumbers: null,
  categoryId: null,
}

describe('ProductGrid service item with zero stock', () => {
  it('enables and adds a service item to cart even when availableStock is 0, while disabling out-of-stock products', async () => {
    const user = userEvent.setup({ delay: null })
    const onAddToCart = jest.fn()

    render(
      <CompanyContextProvider value={SALON_COMPANY}>
        <ProductGrid
          items={[SERVICE_ITEM, ZERO_STOCK_PRODUCT]}
          categories={[]}
          search=""
          onSearchChange={jest.fn()}
          selectedCategory={null}
          onCategoryChange={jest.fn()}
          onAddToCart={onAddToCart}
          isReturnMode={false}
          searchingItems={false}
          hasMoreItems={false}
          activeShift={null}
          posWarehouseName={null}
          onOpenShift={jest.fn()}
          onCloseShift={jest.fn()}
          onOpenReturnLookup={jest.fn()}
          cartHasItems={false}
          onReturnModeConfirm={jest.fn()}
          config={DEFAULT_CONFIG}
          businessType="salon"
        />
      </CompanyContextProvider>,
      { locale: 'en' }
    )

    const serviceButton = screen.getByRole('button', { name: /Haircut/i })
    const productButton = screen.getByRole('button', { name: /Hair Serum/i })

    expect(serviceButton).toBeEnabled()
    expect(productButton).toBeDisabled()

    await user.click(productButton)
    expect(onAddToCart).not.toHaveBeenCalled()

    await user.click(serviceButton)
    expect(onAddToCart).toHaveBeenCalledTimes(1)
    expect(onAddToCart).toHaveBeenCalledWith(SERVICE_ITEM)
  })
})
