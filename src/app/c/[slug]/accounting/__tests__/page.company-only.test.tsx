/**
 * Station 1.9c, part C (QA-042 acceptance, section 4.5): the accounting hub.
 *
 * A branch-limited person who opens the hub from a bookmark gets the statement
 * of the rule, and the refused request is never made (R-C6). A company person
 * gets the hub with its accounts.
 */

import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/accounting',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
}))

jest.mock('@/hooks', () => {
  const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (callback: () => void) => {
      const ref = useRef(callback)
      ref.current = callback
      useEffect(() => {
        ref.current()
      }, [])
    },
  }
})

import AccountingPage from '@/app/c/[slug]/accounting/page'

// jsdom has no Web Animations API and no performance entries.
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

const ACCOUNTS = [{ id: 'acc-1', name: 'Cash' }]

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

/** Installs a fetch that answers the scope route and the accounts route. */
function installFetch(answer: (url: string) => unknown): string[] {
  const urls: string[] = []
  const mock = jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    urls.push(url)
    const body = await answer(url)
    return { ok: true, status: 200, json: async () => body } as Response
  })
  global.fetch = mock as unknown as typeof fetch
  return urls
}

function renderPage() {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <AccountingPage />
    </CompanyContextProvider>,
  )
}

describe('AccountingPage with a branch scope', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    __resetMyScopeCacheForTests()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('renders the statement of the rule for a scoped person and never calls the accounts', async () => {
    const urls = installFetch((url) =>
      url.startsWith('/api/my/scope') ? { mode: 'scoped', branchIds: ['branch-1'] } : ACCOUNTS,
    )

    renderPage()

    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to dashboard' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Accounting' })).toBeNull()
    expect(urls.filter((url) => url.includes('/api/accounting'))).toEqual([])
  })

  it('renders the hub for a company person', async () => {
    const urls = installFetch((url) =>
      url.startsWith('/api/my/scope') ? { mode: 'company' } : ACCOUNTS,
    )

    renderPage()

    expect(await screen.findByRole('heading', { name: 'Accounting' })).toBeInTheDocument()
    expect(screen.getByText('Chart of Accounts')).toBeInTheDocument()
    expect(urls).toContain('/api/accounting/accounts?all=true')
    expect(screen.queryByText('This screen is available at company level only')).toBeNull()
  })

  it('renders nothing and makes no data call until the scope is known', async () => {
    const gate = deferred<{ mode: string; branchIds: string[] }>()
    const urls = installFetch((url) =>
      url.startsWith('/api/my/scope') ? gate.promise : ACCOUNTS,
    )

    const { container } = renderPage()

    await waitFor(() => expect(urls).toContain('/api/my/scope'))
    expect(container).toBeEmptyDOMElement()
    expect(urls.filter((url) => url.includes('/api/accounting'))).toEqual([])

    gate.resolve({ mode: 'scoped', branchIds: ['branch-1'] })

    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()
    expect(urls.filter((url) => url.includes('/api/accounting'))).toEqual([])
  })

  it('renders nothing when the scope cannot be read', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })) as unknown as typeof fetch

    const { container } = renderPage()

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/my/scope', { cache: 'no-store' }))
    expect(container).toBeEmptyDOMElement()
  })
})
