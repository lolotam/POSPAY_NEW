/**
 * The create screen of an insurance estimate.
 *
 * The screen asks for the incident date of an estimate of an insurer, because
 * the server refuses the estimate without it, and it never reads an estimate
 * that does not exist: the route of a new estimate would refuse its path and
 * the screen would show a refusal of nothing.
 */

import * as React from 'react'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

jest.setTimeout(30000)

const mockRouter = { push: jest.fn(), replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/insurance-estimates/new',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Owner',
        role: 'owner',
        businessType: 'auto_service',
        accountId: 'acct-1',
        tenantName: 'Acme Auto',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
  ServiceTypeModal: () => null,
  ItemModal: () => null,
  StockAdjustmentModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

jest.mock('@/components/print', () => ({
  PrintPreview: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  EstimateTemplate: () => null,
}))

jest.mock('@/components/estimates', () => ({
  RevisionComparisonModal: () => null,
  AttachmentBrowserModal: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/ui/document-viewer-context', () => ({
  useDocumentViewer: () => ({ openViewer: jest.fn() }),
}))

jest.mock('@/components/ui/creatable-select', () => ({
  CreatableSelect: () => <div data-testid="creatable-select" />,
}))

jest.mock('@/components/ui/warehouse-selector', () => ({
  WarehouseSelector: () => <div data-testid="warehouse-selector" />,
}))

// The subscription of the screen calls the readers once, the way the hook
// of the application does.
jest.mock('@/hooks/useRealtimeData', () => {
  const react = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeDataMultiple: (fetchers: Array<() => Promise<unknown>>) => {
      react.useEffect(() => {
        for (const fetcher of fetchers) {
          void fetcher()
        }
      }, [])
      return { refreshAll: jest.fn(), isRealtime: false, isConnected: false }
    },
    useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
  }
})

import InsuranceEstimateDetailPage from '@/app/c/[slug]/insurance-estimates/[id]/page'

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Auto',
  businessType: 'auto_service',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** Every request the screen sent to the server. */
let requestedUrls: string[] = []

beforeEach(() => {
  requestedUrls = []
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    requestedUrls.push(typeof input === 'string' ? input : String(input))
    return {
      ok: true,
      status: 200,
      json: async () => [],
    } as unknown as Response
  }) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

/** Renders the screen of a new estimate and waits for the form. */
async function renderCreateScreen(): Promise<void> {
  const params = Promise.resolve({ slug: 'acme', id: 'new' })
  await act(async () => {
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <React.Suspense fallback={null}>
          <InsuranceEstimateDetailPage params={params} />
        </React.Suspense>
      </CompanyContextProvider>,
    )
  })
}

describe('the create screen of an insurance estimate', () => {
  it('never reads an estimate that does not exist', async () => {
    await renderCreateScreen()

    await waitFor(() => {
      expect(requestedUrls.length).toBeGreaterThan(0)
    })
    expect(
      requestedUrls.some((url) => url.includes('/api/insurance-estimates/new')),
    ).toBe(false)
  })

  it('asks for the incident date of an estimate of an insurer', async () => {
    await renderCreateScreen()

    const label = await screen.findByText(/Incident Date/)
    expect(label.closest('label')?.textContent).toContain('*')
  })
})
