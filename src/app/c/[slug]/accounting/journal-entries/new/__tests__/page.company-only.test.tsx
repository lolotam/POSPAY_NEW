import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/accounting/journal-entries/new',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

jest.mock('@/hooks', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
}))

import NewJournalEntryPage from '@/app/c/[slug]/accounting/journal-entries/new/page'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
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
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

describe('NewJournalEntryPage with branch scope', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    __resetMyScopeCacheForTests()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('guards the screen as company-only for a scoped user despite helper party searches', async () => {
    const urls: string[] = []
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url.startsWith('/api/my/scope')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ mode: 'scoped', branchIds: ['branch-1'] }),
        } as Response
      }
      return { ok: true, status: 200, json: async () => [] } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <NewJournalEntryPage />
      </CompanyContextProvider>,
    )

    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()
    expect(urls.filter((u) => u.includes('/api/accounting'))).toEqual([])
    expect(screen.queryByRole('heading', { name: 'New Journal Entry' })).toBeNull()
  })

  it('loads accounts and cost centers for a company user', async () => {
    const urls: string[] = []
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url.startsWith('/api/my/scope')) {
        return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
      }
      return { ok: true, status: 200, json: async () => [] } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <NewJournalEntryPage />
      </CompanyContextProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'New Journal Entry' })).toBeInTheDocument()
    await waitFor(() => {
      expect(urls).toContain('/api/accounting/accounts?all=true')
      expect(urls).toContain('/api/accounting/cost-centers?all=true')
    })
  })
})
