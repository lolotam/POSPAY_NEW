import { Suspense } from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

const mockPush = jest.fn()

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/acme/dealership/dealers/new',
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

// The realtime hook reads on mount, exactly as the real one does.
jest.mock('@/hooks', () => ({
  useRealtimeData: () => undefined,
}))

import DealerDetailPage from '@/app/c/[slug]/dealership/dealers/[id]/page'

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Motors',
  businessType: 'dealership',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

describe('the route of a new dealer', () => {
  let urls: string[] = []

  beforeEach(() => {
    urls = []
    __resetMyScopeCacheForTests()
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.startsWith('/api/my/scope')) {
        return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({}) } as Response
    }) as unknown as typeof fetch
  })

  function renderNewDealer() {
    const params = Promise.resolve({ slug: 'acme', id: 'new' })
    return renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Suspense fallback={null}>
          <DealerDetailPage params={params} />
        </Suspense>
      </CompanyContextProvider>
    )
  }

  it('shows the form of the dealer instead of waiting for a dealer', async () => {
    renderNewDealer()

    expect(await screen.findByRole('heading', { name: 'Add Dealer' })).toBeInTheDocument()
    expect(screen.getByLabelText(/Name/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Code/)).toBeInTheDocument()
    expect(screen.queryByText('Loading dealer details...')).not.toBeInTheDocument()
  })

  it('never asks for a dealer called new', async () => {
    renderNewDealer()

    await screen.findByRole('heading', { name: 'Add Dealer' })
    expect(urls.filter((url) => url.startsWith('/api/dealers/'))).toEqual([])
  })
})
