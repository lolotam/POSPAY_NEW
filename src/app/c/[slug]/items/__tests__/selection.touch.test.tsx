import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import ItemsPage from '@/app/c/[slug]/items/page'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

// The page reads its rows through the pagination hook and the realtime hook.
// Both are replaced here so the table renders rows without a server.
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => ({ hasPermission: () => false, loading: false, stale: false }),
}))

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [
      {
        id: 'item-1',
        name: 'Brake Pad',
        sku: 'BP-01',
        barcode: null,
        categoryId: 'cat-1',
        costPrice: '2.000',
        sellingPrice: '3.000',
        currentStock: '10',
        reservedStock: '0',
        availableStock: '10',
        minStock: '2',
        unit: 'pcs',
        isActive: true,
        trackStock: true,
        trackBatches: false,
        trackSerialNumbers: false,
        kind: 'product',
        durationMinutes: null,
        category: { id: 'cat-1', name: 'Brakes' },
        supplier: null,
        oemPartNumber: null,
        alternatePartNumbers: null,
        brand: null,
        condition: 'new',
        reorderQty: null,
        binLocation: null,
        supplierId: null,
        supplierPartNumber: null,
        leadTimeDays: null,
        weight: null,
        dimensions: null,
        warrantyMonths: null,
        imageUrl: null,
        supersededBy: null,
        preparationTime: null,
        allergens: null,
        calories: null,
        isVegetarian: false,
        isVegan: false,
        isGlutenFree: false,
        spiceLevel: null,
        availableFrom: null,
        availableTo: null,
        pluCode: null,
        shelfLifeDays: null,
        storageTemp: null,
        expiryDate: null,
        isGiftCard: false,
        taxTemplateId: null,
      },
      {
        id: 'item-2',
        name: 'Oil Filter',
        sku: 'OF-02',
        barcode: null,
        categoryId: 'cat-2',
        costPrice: '1.500',
        sellingPrice: '2.500',
        currentStock: '5',
        reservedStock: '0',
        availableStock: '5',
        minStock: '1',
        unit: 'pcs',
        isActive: true,
        trackStock: true,
        trackBatches: false,
        trackSerialNumbers: false,
        kind: 'product',
        durationMinutes: null,
        category: { id: 'cat-2', name: 'Filters' },
        supplier: null,
        oemPartNumber: null,
        alternatePartNumbers: null,
        brand: null,
        condition: 'new',
        reorderQty: null,
        binLocation: null,
        supplierId: null,
        supplierPartNumber: null,
        leadTimeDays: null,
        weight: null,
        dimensions: null,
        warrantyMonths: null,
        imageUrl: null,
        supersededBy: null,
        preparationTime: null,
        allergens: null,
        calories: null,
        isVegetarian: false,
        isVegan: false,
        isGlutenFree: false,
        spiceLevel: null,
        availableFrom: null,
        availableTo: null,
        pluCode: null,
        shelfLifeDays: null,
        storageTemp: null,
        expiryDate: null,
        isGiftCard: false,
        taxTemplateId: null,
      },
    ],
    pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
    loading: false,
    error: null,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    setAdditionalParams: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
  }),
  useRealtimeData: () => undefined,
  useRealtimeDataMultiple: () => undefined,
  useRealtimeDocument: () => undefined,
  useCurrency: () => ({ currency: 'KWD' }),
}))

// The modals and the lists around the table are not what this test is about.
jest.mock('@/components/modals', () => ({
  ItemFormModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="item-editor" /> : null,
}))

jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
}))

jest.mock('@/components/import-export/ImportWizard', () => ({
  ImportWizard: () => null,
}))

jest.mock('@/components/labels/PrintLabelsModal', () => ({
  PrintLabelsModal: () => null,
}))

jest.mock('@/components/ui/warehouse-selector', () => ({
  WarehouseSelector: () => null,
}))

jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

jest.mock('@/components/ui/pagination', () => ({
  Pagination: () => null,
}))

// jsdom knows no animation, no layout and no observer.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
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

const COMPANY: CompanyContext = {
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

function renderItemsPage() {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <ItemsPage />
    </CompanyContextProvider>,
  )
}

it.each([
  ['en', 'SKU', 'OEM Part #', 'PLU'],
  ['ar', 'رمز الصنف', 'رقم القطعة الأصلي', 'رمز البحث عن السعر'],
] as const)('localizes item identifier column headers in %s', (locale, sku, oem, plu) => {
  renderWithIntl(
    <CompanyContextProvider value={{ ...COMPANY, businessType: 'supermarket' }}>
      <ItemsPage />
    </CompanyContextProvider>,
    { locale },
  )
  for (const name of [sku, oem, plu]) {
    expect(screen.getByRole('columnheader', { name })).toBeInTheDocument()
  }
  expect(screen.getByText('BP-01')).toBeInTheDocument()
})

describe('items list selection touch targets', () => {
  it('wraps the select-all checkbox in a 44px label and selects every row from it', async () => {
    const user = userEvent.setup()
    renderItemsPage()

    const selectAll = screen.getByRole('checkbox', { name: 'Select all items' })
    const selectAllLabel = selectAll.closest('label')

    expect(selectAllLabel).not.toBeNull()
    expect(selectAllLabel).toHaveClass(
      'inline-flex',
      'items-center',
      'justify-center',
      'min-w-[44px]',
      'min-h-[44px]',
      'xl:min-w-0',
      'xl:min-h-0',
    )

    // The touch target is the label around the box, so the press lands on the
    // padding of the label and not on the small native box itself.
    await user.click(selectAllLabel as HTMLLabelElement)

    expect(screen.getByRole('checkbox', { name: 'Select Brake Pad' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Select Oil Filter' })).toBeChecked()
    expect(screen.queryByTestId('item-editor')).toBeNull()
  })

  it('wraps a row checkbox in a 44px label and selects only that row from it', async () => {
    const user = userEvent.setup()
    renderItemsPage()

    const rowCheckbox = screen.getByRole('checkbox', { name: 'Select Brake Pad' })
    const rowLabel = rowCheckbox.closest('label')

    expect(rowLabel).not.toBeNull()
    expect(rowLabel).toHaveClass(
      'inline-flex',
      'items-center',
      'justify-center',
      'min-w-[44px]',
      'min-h-[44px]',
      'xl:min-w-0',
      'xl:min-h-0',
    )

    await user.click(rowLabel as HTMLLabelElement)

    expect(rowCheckbox).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Select Oil Filter' })).not.toBeChecked()
    // The row itself opens the editor, the checkbox must not.
    expect(screen.queryByTestId('item-editor')).toBeNull()
  })

  it('still opens the item editor when the row is pressed outside the checkbox', async () => {
    const user = userEvent.setup()
    renderItemsPage()

    await user.click(screen.getByText('Brake Pad'))

    expect(screen.getByTestId('item-editor')).toBeInTheDocument()
  })
})
