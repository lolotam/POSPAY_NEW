import { Suspense } from 'react'
import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

const mockPush = jest.fn()

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/dealership/imports/import-1',
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

// The realtime hook reads on mount, exactly as the real one does.
jest.mock('@/hooks', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
  useRealtimeData: (fetchFn: () => void | Promise<void>, options?: { enabled?: boolean }) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react')
    useEffect(() => {
      if (options?.enabled !== false) void fetchFn()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
  },
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => <div data-testid="comments" />,
}))

jest.mock('@/components/ui/detail-page-actions', () => ({
  DetailPageActions: () => null,
}))

import ImportDetailPage from '@/app/c/[slug]/dealership/imports/[id]/page'

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'dealership',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const IMPORT_RECORD = {
  id: 'import-1',
  importNo: 'IMP-001',
  status: 'pending',
  vehicleInventoryId: null,
  supplierId: null,
  purchaseOrderId: null,
  fobValue: null,
  freightCost: null,
  insuranceCost: null,
  cifValue: null,
  cifCurrency: null,
  exchangeRate: null,
  cifValueLocal: null,
  customsImportDuty: null,
  customsImportDutyRate: null,
  totalTaxes: null,
  totalLandedCost: null,
  hsCode: null,
  engineCapacityCc: null,
  enginePowerKw: null,
  importCountry: 'Japan',
  yearOfManufacture: null,
  billOfLadingNo: null,
  lcNo: null,
  customsDeclarationNo: null,
  portOfEntry: null,
  arrivalDate: null,
  clearanceDate: null,
  registrationNo: null,
  notes: null,
  additionalCosts: null,
  additionalCostsBreakdown: [],
  documents: [],
  createdAt: '2026-01-01',
  updatedAt: null,
}

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

function refused(): Response {
  return {
    ok: false,
    status: 403,
    json: async () => ({ error: 'Forbidden', reason: 'COMPANY_SCOPE_REQUIRED' }),
  } as Response
}

describe('ImportDetailPage with branch scope', () => {
  const originalFetch = global.fetch
  let urls: string[] = []

  /** The server refuses the company-only routes for a scoped person. */
  function mockFetch(scope: unknown): void {
    const companyOnly = (scope as { mode?: string })?.mode !== 'company'
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url.startsWith('/api/my/scope')) return ok(scope)
      if (url.startsWith('/api/vehicle-imports') || url.startsWith('/api/files')) {
        return companyOnly
          ? refused()
          : ok(url.startsWith('/api/vehicle-imports/import-1') ? IMPORT_RECORD : { data: [] })
      }
      return ok({ data: [] })
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    jest.clearAllMocks()
    urls = []
    __resetMyScopeCacheForTests()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function renderPage() {
    const params = Promise.resolve({ slug: 'test-shop', id: 'import-1' })
    return renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Suspense fallback={null}>
          <ImportDetailPage params={params} />
        </Suspense>
      </CompanyContextProvider>,
    )
  }

  it('sends no company-only request when a scoped person opens the link directly', async () => {
    mockFetch({ mode: 'scoped', branchIds: ['branch-1'] })

    renderPage()

    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()
    expect(
      urls.filter((url) => url.startsWith('/api/vehicle-imports') || url.startsWith('/api/files')),
    ).toEqual([])
    // The page never got as far as its own "not found" redirect.
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('loads the import record for a company person', async () => {
    mockFetch({ mode: 'company' })

    renderPage()

    expect(await screen.findByRole('heading', { name: 'IMP-001' })).toBeInTheDocument()
    await waitFor(() => {
      expect(urls).toContain('/api/vehicle-imports/import-1')
      expect(urls.some((url) => url.startsWith('/api/vehicle-documents'))).toBe(true)
    })
  })
})
