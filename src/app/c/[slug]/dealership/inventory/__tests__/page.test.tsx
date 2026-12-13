import * as React from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() }

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/dealership/inventory',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantId: 'tenant-1', tenantSlug: 'acme', currency: 'KWD' }),
}))

jest.mock('@/hooks/useFormatting', () => ({
  useFormatting: () => ({ formatCount: (value: number) => String(value) }),
}))

jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

jest.mock('@/components/ui/pagination', () => ({ Pagination: () => null }))
jest.mock('@/components/ui/confirm-modal', () => ({ ConfirmModal: () => null }))
jest.mock('@/components/modals/VehicleInventoryFormModal', () => ({
  VehicleInventoryFormModal: () => null,
}))
jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

const VEHICLES = [
  {
    id: 'v1',
    stockNo: 'STK-000001',
    vin: null,
    make: 'Toyota',
    model: 'Corolla',
    makeName: 'Toyota',
    modelName: 'Corolla',
    year: 2024,
    trim: null,
    exteriorColor: null,
    interiorColor: null,
    mileage: 1000,
    condition: 'used',
    bodyType: null,
    engine: null,
    transmission: null,
    fuelType: null,
    drivetrain: null,
    purchasePrice: null,
    askingPrice: null,
    minimumPrice: null,
    location: null,
    description: null,
    status: 'available',
    createdAt: '2026-01-01',
  },
  {
    id: 'v2',
    stockNo: 'STK-000002',
    vin: null,
    make: null,
    model: null,
    year: 2023,
    trim: null,
    exteriorColor: null,
    interiorColor: null,
    mileage: null,
    condition: 'used',
    bodyType: null,
    engine: null,
    transmission: null,
    fuelType: null,
    drivetrain: null,
    purchasePrice: null,
    askingPrice: null,
    minimumPrice: null,
    location: null,
    description: null,
    status: 'available',
    createdAt: '2026-01-01',
  },
]

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: VEHICLES,
    pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
  }),
}))

import VehicleInventoryPage from '@/app/c/[slug]/dealership/inventory/page'

describe('the vehicle inventory list', () => {
  beforeEach(() => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ total: 2, available: 2, reserved: 0, sold: 0 }),
    })) as unknown as typeof fetch
  })

  it('shows the make and the model of the vehicle', () => {
    renderWithIntl(<VehicleInventoryPage />)

    expect(screen.getByText('Toyota Corolla')).toBeInTheDocument()
  })

  it('never writes undefined in the label of an action', () => {
    renderWithIntl(<VehicleInventoryPage />)

    expect(screen.getByLabelText('Edit Toyota Corolla')).toBeInTheDocument()
    // A vehicle without a name falls back to its stock number.
    expect(screen.getByLabelText('Edit STK-000002')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /undefined/ })).toBeNull()
  })
})
