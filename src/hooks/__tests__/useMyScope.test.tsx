import { act, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { WebSocketClient } from '@/lib/websocket/client'
import {
  __resetMyScopeCacheForTests,
  refreshMyScope,
  useMyScope,
} from '@/hooks/useMyScope'

let mockPathname = '/c/shop-a/accounting'

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeCompany(overrides: Partial<CompanyContext> = {}): CompanyContext {
  return {
    userId: 'user-1',
    tenantId: 'tenant-1',
    tenantSlug: 'shop-a',
    tenantName: 'Shop A',
    businessType: 'retail',
    role: 'manager',
    isOwner: false,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
    ...overrides,
  }
}

function ProtectedChild({ onMount }: { onMount?: () => void }) {
  const { scope, loading } = useMyScope()
  if (onMount && !loading && scope?.mode === 'company') {
    onMount()
  }
  return <div data-testid="protected-child">Protected content</div>
}

describe('useMyScope and CompanyScopeGuard stale-scope protections', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    mockPathname = '/c/shop-a/accounting'
    __resetMyScopeCacheForTests()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('drops company scope immediately on revalidation, unmounts children, and fails closed when scope narrows', async () => {
    const first = deferred<{ mode: string; branchIds?: string[] }>()
    const second = deferred<{ mode: string; branchIds?: string[] }>()
    let call = 0
    global.fetch = jest.fn(async () => {
      call += 1
      const body = await (call === 1 ? first.promise : second.promise)
      return { ok: true, status: 200, json: async () => body } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany()}>
        <CompanyScopeGuard>
          <div data-testid="protected-child">Secret ledger</div>
        </CompanyScopeGuard>
      </CompanyContextProvider>,
    )

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('protected-child')).toBeNull()

    await act(async () => {
      first.resolve({ mode: 'company' })
    })
    expect(await screen.findByTestId('protected-child')).toBeInTheDocument()

    // Trigger revalidation (e.g. tab focus or refresh): 'company' must drop immediately.
    let revalidationPromise!: Promise<unknown>
    act(() => {
      revalidationPromise = refreshMyScope()
    })

    expect(screen.queryByTestId('protected-child')).toBeNull()

    await act(async () => {
      second.resolve({ mode: 'scoped', branchIds: ['branch-1'] })
      await revalidationPromise
    })

    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()
    expect(screen.queryByTestId('protected-child')).toBeNull()
  })

  it('drops company scope on navigation before the new route mounts children', async () => {
    const first = deferred<{ mode: string }>()
    const second = deferred<{ mode: string; branchIds: string[] }>()
    let call = 0
    const childDataFetch = jest.fn()

    global.fetch = jest.fn(async () => {
      call += 1
      const body = await (call === 1 ? first.promise : second.promise)
      return { ok: true, status: 200, json: async () => body } as Response
    }) as unknown as typeof fetch

    function AccountingSubpage() {
      childDataFetch()
      return <div data-testid="subpage">Subpage</div>
    }

    const { rerender } = renderWithIntl(
      <CompanyContextProvider value={makeCompany()}>
        <CompanyScopeGuard>
          <div data-testid="hub">Hub</div>
        </CompanyScopeGuard>
      </CompanyContextProvider>,
    )

    await act(async () => {
      first.resolve({ mode: 'company' })
    })
    expect(await screen.findByTestId('hub')).toBeInTheDocument()

    mockPathname = '/c/shop-a/accounting/journal-entries'
    rerender(
      <CompanyContextProvider value={makeCompany()}>
        <CompanyScopeGuard>
          <AccountingSubpage />
        </CompanyScopeGuard>
      </CompanyContextProvider>,
    )

    // While the new scope request is pending, children must NOT mount and must NOT fetch.
    expect(screen.queryByTestId('subpage')).toBeNull()
    expect(childDataFetch).not.toHaveBeenCalled()

    await act(async () => {
      second.resolve({ mode: 'scoped', branchIds: ['branch-1'] })
    })

    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()
    expect(childDataFetch).not.toHaveBeenCalled()
  })

  it('keys the cache by session user and tenant so switching either drops prior company scope', async () => {
    let mode: 'company' | 'scoped' = 'company'
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => (mode === 'company' ? { mode: 'company' } : { mode: 'scoped', branchIds: ['b1'] }),
    })) as unknown as typeof fetch

    const { rerender } = renderWithIntl(
      <CompanyContextProvider value={makeCompany({ userId: 'user-1', tenantId: 'tenant-1' })}>
        <CompanyScopeGuard>
          <ProtectedChild />
        </CompanyScopeGuard>
      </CompanyContextProvider>,
    )

    expect(await screen.findByTestId('protected-child')).toBeInTheDocument()

    // Switch session user on the same pathname/tenant
    mode = 'scoped'
    rerender(
      <CompanyContextProvider value={makeCompany({ userId: 'user-2', tenantId: 'tenant-1' })}>
        <CompanyScopeGuard>
          <ProtectedChild />
        </CompanyScopeGuard>
      </CompanyContextProvider>,
    )

    expect(screen.queryByTestId('protected-child')).toBeNull()
    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()

    // Switch tenant for user-2 back to a company where they have company scope
    mode = 'company'
    rerender(
      <CompanyContextProvider value={makeCompany({ userId: 'user-2', tenantId: 'tenant-2', tenantSlug: 'shop-b' })}>
        <CompanyScopeGuard>
          <ProtectedChild />
        </CompanyScopeGuard>
      </CompanyContextProvider>,
    )

    expect(await screen.findByTestId('protected-child')).toBeInTheDocument()
  })

  it('ignores out-of-order in-flight stale responses', async () => {
    const staleReq = deferred<{ mode: string }>()
    const freshReq = deferred<{ mode: string; branchIds: string[] }>()
    let call = 0

    global.fetch = jest.fn(async () => {
      call += 1
      const body = await (call === 1 ? staleReq.promise : freshReq.promise)
      return { ok: true, status: 200, json: async () => body } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany()}>
        <CompanyScopeGuard>
          <div data-testid="protected-child">Secret</div>
        </CompanyScopeGuard>
      </CompanyContextProvider>,
    )

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))

    // Start a newer revalidation before the first request settles
    let p2!: Promise<unknown>
    act(() => {
      p2 = refreshMyScope()
    })
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2))

    // Newer request resolves first as 'scoped'
    await act(async () => {
      freshReq.resolve({ mode: 'scoped', branchIds: ['b-1'] })
      await p2
    })
    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()

    // Stale in-flight request #1 finally resolves with 'company' — must be ignored!
    await act(async () => {
      staleReq.resolve({ mode: 'company' })
      await Promise.resolve()
    })
    expect(screen.queryByTestId('protected-child')).toBeNull()
    expect(screen.getByText('This screen is available at company level only')).toBeInTheDocument()
  })

  it('fails closed when revalidation fails after a prior company scope', async () => {
    let shouldFail = false
    global.fetch = jest.fn(async () => {
      if (shouldFail) {
        return { ok: false, status: 500, json: async () => ({ error: 'boom' }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
    }) as unknown as typeof fetch

    const { container } = renderWithIntl(
      <CompanyContextProvider value={makeCompany()}>
        <CompanyScopeGuard>
          <div data-testid="protected-child">Secret</div>
        </CompanyScopeGuard>
      </CompanyContextProvider>,
    )

    expect(await screen.findByTestId('protected-child')).toBeInTheDocument()

    shouldFail = true
    await act(async () => {
      await refreshMyScope()
    })

    expect(screen.queryByTestId('protected-child')).toBeNull()
    expect(container).toBeEmptyDOMElement()
  })

  it('invalidates cached company scope when the WebSocket client receives a scope-changed event', async () => {
    let mode: 'company' | 'scoped' = 'company'
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => (mode === 'company' ? { mode: 'company' } : { mode: 'scoped', branchIds: ['b-1'] }),
    })) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany()}>
        <CompanyScopeGuard>
          <div data-testid="protected-child">Secret</div>
        </CompanyScopeGuard>
      </CompanyContextProvider>,
    )

    expect(await screen.findByTestId('protected-child')).toBeInTheDocument()

    const client = new WebSocketClient({ token: 'tok', autoReconnect: false })
    mode = 'scoped'
    const gated = deferred<{ mode: string; branchIds: string[] }>()
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => gated.promise,
    })) as unknown as typeof fetch

    // Simulate WebSocket server delivering { type: 'scope-changed' }
    act(() => {
      ;(client as unknown as { handleMessage: (msg: { type: 'scope-changed' }) => void }).handleMessage({
        type: 'scope-changed',
      })
    })

    // Immediately unmounts protected children while revalidating
    expect(screen.queryByTestId('protected-child')).toBeNull()

    await act(async () => {
      gated.resolve({ mode: 'scoped', branchIds: ['b-1'] })
    })

    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()
  })
})
