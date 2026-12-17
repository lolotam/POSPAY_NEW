/**
 * QA-026: the targets of the screens of the salon are at least 44 px.
 *
 * The rule of the owner (2026-12-03): every control a finger has to find is
 * at least 44 px high and 44 px wide on the phone and on the tablet. The
 * boxes of the services were 13 px, the stock of the warehouse was 25 px
 * wide, and the void of a visit was 32 px wide.
 *
 * jsdom has no layout, so this suite pins the CLASS contract the measurement
 * of the browser relies on: the class that carries the pixel value.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import ItemsPage from '@/app/c/[slug]/items/page'
import { useMyScope } from '@/hooks/useMyScope'

jest.mock('@/hooks/useMyScope', () => ({ useMyScope: jest.fn(() => ({ scope: { mode: 'company' }, loading: false })) }))
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => ({ hasPermission: (permission: string) => permission === 'manageItems', loading: false, stale: false }),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [
      {
        id: 'item-1',
        name: 'Haircut',
        sku: 'HC-01',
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
        kind: 'service',
        durationMinutes: 30,
        category: { id: 'cat-1', name: 'Cutting' },
        supplier: null,
        oemPartNumber: null,
        alternatePartNumbers: null,
        brand: null,
        condition: null,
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
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    loading: false,
    error: null,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    setAdditionalParams: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
    isConnected: false,
  }),
  useRealtimeData: () => undefined,
  useRealtimeDataMultiple: () => undefined,
  useRealtimeDocument: () => undefined,
  useCurrency: () => ({ currency: 'KWD' }),
}))

jest.mock('@/components/modals', () => ({
  ItemFormModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="item-editor" /> : null,
}))

jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/import-export/ImportWizard', () => ({ ImportWizard: () => null }))
jest.mock('@/components/labels/PrintLabelsModal', () => ({ PrintLabelsModal: () => null }))
jest.mock('@/components/ui/warehouse-selector', () => ({ WarehouseSelector: () => null }))
jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
jest.mock('@/components/ui/pagination', () => ({ Pagination: () => null }))

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'salon',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The classes of an element. */
function classesOf(element: HTMLElement): string[] {
  return (element.getAttribute('class') ?? '').split(/\s+/).filter((name) => name.length > 0)
}

/** The pixel value a bracket class carries, when it is one of the prefixes. */
function pxOf(className: string, prefixes: string[]): number | null {
  for (const prefix of prefixes) {
    const match = new RegExp('^' + prefix + '\\[(\\d+(?:\\.\\d+)?)px\\]$').exec(className)
    if (match) return Number(match[1])
  }
  return null
}

/** True when the element carries a class that gives it at least 44 px of height. */
function hasMinHeight44(element: HTMLElement): boolean {
  return classesOf(element).some((name) => {
    const value = pxOf(name, ['min-h-', 'h-', 'size-'])
    return value !== null && value >= 44
  })
}

/** True when the element carries a class that gives it at least 44 px of width. */
function hasMinWidth44(element: HTMLElement): boolean {
  return classesOf(element).some((name) => {
    const value = pxOf(name, ['min-w-', 'w-', 'size-'])
    return value !== null && value >= 44
  })
}

function renderItemsPage() {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <ItemsPage />
    </CompanyContextProvider>,
  )
}

describe('the targets of the screen of the services', () => {
  it('gives the box of the selection a target of 44 px', async () => {
    renderItemsPage()

    const selectAll = await screen.findByRole('checkbox', { name: 'Select all items' })
    expect(hasMinHeight44(selectAll)).toBe(true)
    expect(hasMinWidth44(selectAll)).toBe(true)

    const row = screen.getByRole('checkbox', { name: 'Select Haircut' })
    expect(hasMinHeight44(row)).toBe(true)
    expect(hasMinWidth44(row)).toBe(true)
  })

  it('gives the stock of the warehouse a target of 44 px', async () => {
    renderItemsPage()

    const stock = await screen.findByRole('button', { name: 'View warehouse stock for Haircut' })
    expect(hasMinHeight44(stock)).toBe(true)
    expect(hasMinWidth44(stock)).toBe(true)
  })

  it('gives the cleanup editor a 44 px target and hides it in scoped mode', async () => {
    const { unmount } = renderItemsPage()
    const buffer = await screen.findByRole('button', { name: 'Edit cleanup time' })
    expect(hasMinHeight44(buffer) && hasMinWidth44(buffer)).toBe(true)
    unmount()
    jest.mocked(useMyScope).mockReturnValueOnce({ scope: { mode: 'scoped', branchIds: ['east'] }, loading: false })
    renderItemsPage()
    expect(await screen.findByRole('checkbox', { name: 'Select Haircut' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit cleanup time' })).toBeNull()
  })
})
