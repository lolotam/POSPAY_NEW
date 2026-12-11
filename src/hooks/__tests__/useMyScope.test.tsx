import { useState } from 'react'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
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

/** A socket the test drives: the client never talks to a real server. */
class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: FakeWebSocket[] = []

  readyState = FakeWebSocket.CONNECTING
  onopen: (() => void) | null = null
  onclose: ((event: { code: number; reason: string }) => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  sent: string[] = []

  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code = 1000, reason = ''): void {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ code, reason })
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.()
  }

  serverMessage(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) })
  }

  /** The connection is lost. */
  drop(code = 1006, reason = 'network'): void {
    this.close(code, reason)
  }
}

/** An SSE stream the test drives. */
class FakeEventSource {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSED = 2
  static instances: FakeEventSource[] = []

  readyState = FakeEventSource.CONNECTING
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null

  constructor(public url: string) {
    FakeEventSource.instances.push(this)
  }

  close(): void {
    this.readyState = FakeEventSource.CLOSED
  }

  open(): void {
    this.readyState = FakeEventSource.OPEN
    this.onopen?.()
  }

  /** The server closes the stream. */
  fail(): void {
    this.readyState = FakeEventSource.CLOSED
    this.onerror?.()
  }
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

describe('useMyScope, the realtime connection and background revalidation', () => {
  const originalFetch = global.fetch
  const originalWebSocket = global.WebSocket
  const originalEventSource = global.EventSource

  function DraftForm() {
    const [draft, setDraft] = useState('')
    return (
      <input
        data-testid="draft"
        aria-label="draft"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
    )
  }

  function renderGuarded(children: React.ReactNode) {
    return renderWithIntl(
      <CompanyContextProvider value={makeCompany()}>
        <CompanyScopeGuard>{children}</CompanyScopeGuard>
      </CompanyContextProvider>,
    )
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockPathname = '/c/shop-a/accounting'
    __resetMyScopeCacheForTests()
    FakeWebSocket.instances = []
    FakeEventSource.instances = []
    global.WebSocket = FakeWebSocket as unknown as typeof WebSocket
    global.EventSource = FakeEventSource as unknown as typeof EventSource
  })

  afterEach(() => {
    global.fetch = originalFetch
    global.WebSocket = originalWebSocket
    global.EventSource = originalEventSource
  })

  it('drops the cached company scope when the connection is lost and reads it again on reconnect', async () => {
    const afterReconnect = deferred<{ mode: string }>()
    let call = 0
    global.fetch = jest.fn(async () => {
      call += 1
      const body = call === 1 ? { mode: 'company' } : await afterReconnect.promise
      return { ok: true, status: 200, json: async () => body } as Response
    }) as unknown as typeof fetch

    renderGuarded(<div data-testid="protected-child">Secret ledger</div>)
    expect(await screen.findByTestId('protected-child')).toBeInTheDocument()
    expect(global.fetch).toHaveBeenCalledTimes(1)

    const client = new WebSocketClient({ token: 'tok', autoReconnect: true, reconnectInterval: 60000 })
    act(() => {
      client.connect()
    })
    const socket = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
    act(() => {
      socket.open()
      socket.serverMessage({ type: 'authenticated' })
    })

    // A first connection has nothing to revalidate.
    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('protected-child')).toBeInTheDocument()

    // The connection is lost: the cached company scope goes at once, and
    // nothing is read while the connection is down.
    act(() => {
      socket.drop()
    })
    expect(screen.queryByTestId('protected-child')).toBeNull()
    expect(global.fetch).toHaveBeenCalledTimes(1)

    // The connection comes back: the scope is read again before anything shows.
    act(() => {
      client.connect()
    })
    const reconnected = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
    act(() => {
      reconnected.open()
      reconnected.serverMessage({ type: 'authenticated' })
    })
    expect(global.fetch).toHaveBeenCalledTimes(2)
    expect(screen.queryByTestId('protected-child')).toBeNull()

    await act(async () => {
      afterReconnect.resolve({ mode: 'company' })
    })
    expect(await screen.findByTestId('protected-child')).toBeInTheDocument()

    client.disconnect()
  })

  it('drops the cached company scope when the stream is lost and reads it again when polling takes over', async () => {
    const afterFallback = deferred<{ mode: string }>()
    let call = 0
    global.fetch = jest.fn(async () => {
      call += 1
      const body = call === 1 ? { mode: 'company' } : await afterFallback.promise
      return { ok: true, status: 200, json: async () => body } as Response
    }) as unknown as typeof fetch

    renderGuarded(<div data-testid="protected-child">Secret ledger</div>)
    expect(await screen.findByTestId('protected-child')).toBeInTheDocument()

    const client = new WebSocketClient({ token: 'tok', autoReconnect: false })
    act(() => {
      client.connectSSE()
    })
    const source = FakeEventSource.instances[FakeEventSource.instances.length - 1]
    act(() => {
      source.open()
    })

    // A first connection has nothing to revalidate.
    expect(global.fetch).toHaveBeenCalledTimes(1)

    // The stream is lost and polling takes over: the cached scope goes at once
    // and is read again over plain HTTP.
    act(() => {
      source.fail()
    })
    expect(screen.queryByTestId('protected-child')).toBeNull()
    expect(global.fetch).toHaveBeenCalledTimes(2)

    await act(async () => {
      afterFallback.resolve({ mode: 'company' })
    })
    expect(await screen.findByTestId('protected-child')).toBeInTheDocument()
  })

  it('keeps the guarded form and its draft on a background revalidation that stays company', async () => {
    const second = deferred<{ mode: string }>()
    let call = 0
    global.fetch = jest.fn(async () => {
      call += 1
      const body = call === 1 ? { mode: 'company' } : await second.promise
      return { ok: true, status: 200, json: async () => body } as Response
    }) as unknown as typeof fetch

    renderGuarded(<DraftForm />)
    const input = await screen.findByTestId('draft')
    fireEvent.change(input, { target: { value: 'opening balance' } })
    expect(input).toHaveValue('opening balance')

    // The tab takes the focus again: the scope is read again in the background.
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(global.fetch).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('draft')).toHaveValue('opening balance')

    await act(async () => {
      second.resolve({ mode: 'company' })
    })
    expect(screen.getByTestId('draft')).toHaveValue('opening balance')
  })

  it('fails closed when a background revalidation narrows the scope', async () => {
    const second = deferred<{ mode: string; branchIds: string[] }>()
    let call = 0
    global.fetch = jest.fn(async () => {
      call += 1
      const body = call === 1 ? { mode: 'company' } : await second.promise
      return { ok: true, status: 200, json: async () => body } as Response
    }) as unknown as typeof fetch

    renderGuarded(<DraftForm />)
    const input = await screen.findByTestId('draft')
    fireEvent.change(input, { target: { value: 'opening balance' } })

    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await act(async () => {
      second.resolve({ mode: 'scoped', branchIds: ['b-1'] })
    })

    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()
    expect(screen.queryByTestId('draft')).toBeNull()
  })

  it('fails closed when a background revalidation cannot be read', async () => {
    let call = 0
    global.fetch = jest.fn(async () => {
      call += 1
      if (call > 1) return { ok: false, status: 500, json: async () => ({ error: 'boom' }) } as Response
      return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
    }) as unknown as typeof fetch

    const { container } = renderGuarded(<DraftForm />)
    expect(await screen.findByTestId('draft')).toBeInTheDocument()

    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() => {
      expect(screen.queryByTestId('draft')).toBeNull()
    })
    expect(container).toBeEmptyDOMElement()
  })
})
