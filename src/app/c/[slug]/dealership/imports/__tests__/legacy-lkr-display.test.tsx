import * as React from 'react'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  prefetch: jest.fn(),
  back: jest.fn(),
}

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/dealership/imports',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Motors',
    businessType: 'dealership',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
  useCompany: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Motors',
    businessType: 'dealership',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

jest.mock('@/hooks', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
  usePaginatedData: () => ({
    data: [
      {
        id: 'legacy-1',
        importNo: 'IM-LEGACY-1',
        vehicleInventoryId: null,
        supplierId: null,
        supplierName: 'Tokyo Auto',
        vehicleDescription: null,
        stockNo: null,
        cifCurrency: 'USD',
        cifValueLocal: '300000.000',
        totalTaxes: '46000.000',
        totalLandedCost: '346000.000',
        surcharge: '1000.000',
        billOfLadingNo: null,
        customsDeclarationNo: null,
        portOfEntry: null,
        arrivalDate: null,
        clearanceDate: null,
        status: 'cleared',
        createdAt: '2025-01-01T00:00:00.000Z',
      },
      {
        id: 'gcc-1',
        importNo: 'IM-GCC-1',
        vehicleInventoryId: 'vehicle-1',
        make: 'Toyota',
        model: 'Corolla',
        supplierId: null,
        supplierName: 'Dubai Auto',
        vehicleDescription: null,
        stockNo: null,
        cifCurrency: 'USD',
        cifValueLocal: '3070.000',
        totalTaxes: '153.500',
        totalLandedCost: '3223.500',
        surcharge: null,
        billOfLadingNo: null,
        customsDeclarationNo: null,
        portOfEntry: null,
        arrivalDate: null,
        clearanceDate: null,
        status: 'pending',
        createdAt: '2026-12-05T00:00:00.000Z',
      },
    ],
    pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
  }),
  useRealtimeData: (fn: () => void) => {
    React.useEffect(() => {
      fn()
    }, [fn])
  },
}))

jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

jest.mock('@/components/ui/pagination', () => ({
  Pagination: () => null,
}))

jest.mock('@/components/ui/detail-page-actions', () => ({
  DetailPageActions: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/ui/loading-spinner', () => ({
  PageLoading: () => <div>Loading...</div>,
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

import VehicleImportsPage from '@/app/c/[slug]/dealership/imports/page'
import ImportDetailPage from '@/app/c/[slug]/dealership/imports/[id]/page'

afterEach(() => {
  cleanup()
})

describe('Legacy LKR and uncalculated import display', () => {
  it('renders legacy Sri Lankan rows in LKR with a Legacy LKR badge while GCC rows render in company currency', () => {
    renderWithIntl(<VehicleImportsPage />)

    expect(screen.getByRole('columnheader', { name: 'CIF Value' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'CIF Value (KWD)' })).not.toBeInTheDocument()

    expect(screen.getByText('Legacy LKR')).toBeInTheDocument()
    expect(screen.getByText('LKR 300,000.00')).toBeInTheDocument()
    expect(screen.getByText('LKR 46,000.00')).toBeInTheDocument()
    expect(screen.getByText('LKR 346,000.00')).toBeInTheDocument()

    expect(screen.getByText('KWD 3,070.000')).toBeInTheDocument()
    expect(screen.getByText('KWD 153.500')).toBeInTheDocument()
    expect(screen.getByText('KWD 3,223.500')).toBeInTheDocument()
  })

  it('links to inventory using the linked vehicle?s catalog name', () => {
    renderWithIntl(<VehicleImportsPage />)

    expect(screen.getByRole('link', { name: 'Toyota Corolla' })).toHaveAttribute(
      'href', '/c/acme/dealership/inventory/vehicle-1',
    )
  })

  it('displays legacy LKR banner, Other legacy taxes line, and balanced formula on the import detail page', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/vehicle-documents')) {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'legacy-1',
          importNo: 'IM-LEGACY-1',
          vehicleInventoryId: null,
          supplierId: null,
          purchaseOrderId: null,
          fobValue: '1000.000',
          freightCost: '0.000',
          insuranceCost: '0.000',
          cifValue: '1000.000',
          cifCurrency: 'USD',
          exchangeRate: '300.000000',
          cifValueLocal: '300000.000',
          customsImportDuty: '75000.000',
          customsImportDutyRate: '25.00',
          surcharge: '100.000',
          exciseDuty: '200.000',
          luxuryTax: '50.000',
          vatAmount: '150.000',
          palCharge: '75.000',
          cessFee: '25.000',
          totalTaxes: '75600.000',
          totalLandedCost: '380600.000',
          hsCode: null,
          engineCapacityCc: null,
          enginePowerKw: null,
          importCountry: null,
          yearOfManufacture: null,
          billOfLadingNo: null,
          lcNo: null,
          customsDeclarationNo: null,
          portOfEntry: null,
          arrivalDate: null,
          clearanceDate: null,
          registrationNo: null,
          status: 'cleared',
          notes: null,
          additionalCosts: '5000.000',
          additionalCostsBreakdown: [],
          documents: [],
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: null,
        }),
      } as Response
    }) as unknown as typeof fetch

    await React.act(async () => {
      renderWithIntl(
        <React.Suspense fallback={null}>
          <ImportDetailPage params={Promise.resolve({ slug: 'acme', id: 'legacy-1' })} />
        </React.Suspense>,
      )
    })

    await waitFor(() => {
      expect(screen.getByText('Legacy Sri Lankan calculation (LKR)')).toBeInTheDocument()
    })

    expect(screen.getByText('Exchange rate (to LKR)')).toBeInTheDocument()
    expect(screen.getByText('CIF Value (LKR)')).toBeInTheDocument()
    expect(screen.getByText('Other legacy taxes')).toBeInTheDocument()
    expect(screen.getAllByText('LKR 600.00')).toHaveLength(2)
    expect(screen.getByText('LKR 75,600.00')).toBeInTheDocument()
    expect(screen.getByText('LKR 380,600.00')).toBeInTheDocument()
    expect(screen.queryByText('KWD 380,600.000')).not.toBeInTheDocument()
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent?.includes('CIF LKR 300,000.00') === true &&
          element.textContent?.includes('+ Customs Duty LKR 75,000.00') === true &&
          element.textContent?.includes('+ Other legacy taxes LKR 600.00') === true &&
          element.textContent?.includes('+ Additional Costs LKR 5,000.00') === true,
      ),
    ).toBeInTheDocument()
  })

  it('shows "-" instead of 0 for uncalculated figures on the import detail page', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/vehicle-documents')) {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'uncalc-1',
          importNo: 'IM-UNCALC-1',
          vehicleInventoryId: null,
          supplierId: null,
          purchaseOrderId: null,
          fobValue: '10000.000',
          freightCost: null,
          insuranceCost: null,
          cifValue: '10000.000',
          cifCurrency: 'USD',
          exchangeRate: null,
          cifValueLocal: null,
          customsImportDuty: null,
          customsImportDutyRate: '5.00',
          surcharge: null,
          totalTaxes: null,
          totalLandedCost: null,
          hsCode: null,
          engineCapacityCc: null,
          enginePowerKw: null,
          importCountry: null,
          yearOfManufacture: null,
          billOfLadingNo: null,
          lcNo: null,
          customsDeclarationNo: null,
          portOfEntry: null,
          arrivalDate: null,
          clearanceDate: null,
          registrationNo: null,
          status: 'pending',
          notes: null,
          additionalCosts: null,
          additionalCostsBreakdown: [],
          documents: [],
          createdAt: '2026-12-05T00:00:00.000Z',
          updatedAt: null,
        }),
      } as Response
    }) as unknown as typeof fetch

    await React.act(async () => {
      renderWithIntl(
        <React.Suspense fallback={null}>
          <ImportDetailPage params={Promise.resolve({ slug: 'acme', id: 'uncalc-1' })} />
        </React.Suspense>,
      )
    })

    await waitFor(() => {
      expect(screen.getByText('Taxes have not been calculated yet')).toBeInTheDocument()
    })

    expect(screen.getAllByText('USD 10,000.00').length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText(/1 USD = KWD 0/)).not.toBeInTheDocument()
    expect(screen.queryByText('KWD 0.000')).not.toBeInTheDocument()
  })
})
