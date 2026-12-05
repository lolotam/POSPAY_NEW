import * as React from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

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

jest.mock('@/components/providers/CompanyContextProvider', () => ({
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
        cifValueLocal: '300000.00',
        totalTaxes: '45000.00',
        totalLandedCost: '345000.00',
        surcharge: '1000.00',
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
        vehicleInventoryId: null,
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

describe('Legacy LKR import display separation', () => {
  it('renders legacy Sri Lankan rows in LKR with a Legacy LKR badge while GCC rows render in company currency', () => {
    render(<VehicleImportsPage />)

    expect(screen.getByText('Legacy LKR')).toBeInTheDocument()
    expect(screen.getByText('LKR 300,000.00')).toBeInTheDocument()
    expect(screen.getByText('LKR 45,000.00')).toBeInTheDocument()
    expect(screen.getByText('LKR 345,000.00')).toBeInTheDocument()

    expect(screen.getByText('KWD 3,070.000')).toBeInTheDocument()
    expect(screen.getByText('KWD 153.500')).toBeInTheDocument()
    expect(screen.getByText('KWD 3,223.500')).toBeInTheDocument()
  })

  it('displays legacy LKR banner and LKR labels on the import detail page', async () => {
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
          customsImportDuty: '45000.000',
          customsImportDutyRate: '25.00',
          surcharge: '100.000',
          totalTaxes: '45000.000',
          totalLandedCost: '345000.000',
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
          additionalCosts: '0.000',
          additionalCostsBreakdown: [],
          documents: [],
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: null,
        }),
      } as Response
    }) as unknown as typeof fetch

    await React.act(async () => {
      render(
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
    expect(screen.getByText('LKR 345,000.00')).toBeInTheDocument()
    expect(screen.queryByText('KWD 345,000.000')).not.toBeInTheDocument()
  })
})
