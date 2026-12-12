import { StrictMode } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { useModuleAccess } from '@/hooks/useModuleAccess'
import { __resetMyScopeCacheForTests, invalidateMyScope } from '@/hooks/useMyScope'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        tenantId: 'tenant-1',
        role: 'cashier',
        businessType: 'retail',
      },
    },
    status: 'authenticated',
  }),
}))

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Retail',
  businessType: 'retail',
  role: 'cashier',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The table of the company: the stock module is closed for the cashier. */
const MODULE_ACCESS = [
  { moduleKey: 'stock', role: 'cashier', isEnabled: false },
]

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

let fetchMock: jest.Mock

function countFetch(url: string): number {
  return fetchMock.mock.calls.filter(([input]) => String(input) === url).length
}

/** Lets the pending promises of the test run. */
async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}

/** One consumer of the module table, like the shell, the sidebar or the workspace. */
function Consumer({ name }: { name: string }) {
  const { isModuleEnabled, status } = useModuleAccess()
  return (
    <span
      data-testid={name}
      data-status={status}
      data-stock={String(isModuleEnabled('stock', 'cashier'))}
      data-selling={String(isModuleEnabled('selling', 'cashier'))}
    />
  )
}

describe('the module table of the shell', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    __resetMyScopeCacheForTests()
    __resetSharedReadsForTests()
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
      }
      if (url === '/api/module-access') {
        return { ok: true, status: 200, json: async () => MODULE_ACCESS } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('shares one module-access GET across shell, sidebar and workspace under StrictMode', async () => {
    render(
      <StrictMode>
        <CompanyContextProvider value={COMPANY}>
          <Consumer name="shell" />
          <Consumer name="sidebar" />
          <Consumer name="workspace" />
        </CompanyContextProvider>
      </StrictMode>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('shell')).toHaveAttribute('data-status', 'ready')
    })

    expect(countFetch('/api/my/scope')).toBe(1)
    expect(countFetch('/api/module-access')).toBe(1)
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-status', 'ready')
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-status', 'ready')
  })

  it('does not stay unknown when a consumer mounts after the scope is company', async () => {
    // The first consumer reads the scope and the table of the company.
    render(
      <CompanyContextProvider value={COMPANY}>
        <Consumer name="warm" />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('warm')).toHaveAttribute('data-status', 'ready')
    })

    // The sidebar mounts while the shared scope is already the company
    // scope: the table is read for it too, and not left unknown.
    render(
      <StrictMode>
        <CompanyContextProvider value={COMPANY}>
          <Consumer name="sidebar" />
        </CompanyContextProvider>
      </StrictMode>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('sidebar')).toHaveAttribute('data-status', 'ready')
    })
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-stock', 'false')
    // The answer of the table is shared: the server is asked once.
    expect(countFetch('/api/module-access')).toBe(1)
  })

  it('does not keep the table ready while the scope is read again', async () => {
    const pendingScope = deferred<{ mode: string }>()
    let scopeCalls = 0
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        scopeCalls += 1
        if (scopeCalls === 1) {
          return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
        }
        return { ok: true, status: 200, json: async () => pendingScope.promise } as Response
      }
      if (url === '/api/module-access') {
        return { ok: true, status: 200, json: async () => MODULE_ACCESS } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <CompanyContextProvider value={COMPANY}>
        <Consumer name="shell" />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('shell')).toHaveAttribute('data-status', 'ready')
    })

    // The scope is read again: nothing is known about the modules until
    // the new answer arrives.
    await act(async () => {
      void invalidateMyScope()
    })
    expect(screen.getByTestId('shell')).toHaveAttribute('data-status', 'unknown')
    expect(screen.getByTestId('shell')).toHaveAttribute('data-stock', 'false')
  })

  it('skips the module-access read while the scope is unknown', async () => {
    const pending = deferred<{ mode: string }>()
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => pending.promise } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <CompanyContextProvider value={COMPANY}>
        <Consumer name="shell" />
      </CompanyContextProvider>,
    )

    await flush()

    expect(countFetch('/api/my/scope')).toBe(1)
    expect(countFetch('/api/module-access')).toBe(0)
    expect(screen.getByTestId('shell')).toHaveAttribute('data-status', 'unknown')
  })

  it('skips the module-access read when the scope cannot be read', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/my/scope') {
        return { ok: false, status: 500, json: async () => ({ error: 'boom' }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <CompanyContextProvider value={COMPANY}>
        <Consumer name="shell" />
      </CompanyContextProvider>,
    )

    await flush()

    expect(countFetch('/api/module-access')).toBe(0)
    expect(screen.getByTestId('shell')).toHaveAttribute('data-status', 'denied')
  })

  it('skips the module-access read for a branch-limited person', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/my/scope') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ mode: 'scoped', branchIds: ['branch-1'] }),
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <CompanyContextProvider value={COMPANY}>
        <Consumer name="shell" />
      </CompanyContextProvider>,
    )

    await flush()

    expect(countFetch('/api/module-access')).toBe(0)
    expect(screen.getByTestId('shell')).toHaveAttribute('data-status', 'denied')
    // Every module is closed: the table may not be read.
    expect(screen.getByTestId('shell')).toHaveAttribute('data-stock', 'false')
    expect(screen.getByTestId('shell')).toHaveAttribute('data-selling', 'false')
  })

  it('allows company-scope cashier reads and preserves disabled module entries', async () => {
    render(
      <CompanyContextProvider value={COMPANY}>
        <Consumer name="shell" />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('shell')).toHaveAttribute('data-status', 'ready')
    })

    expect(countFetch('/api/module-access')).toBe(1)
    // The row that closes the stock module is kept.
    expect(screen.getByTestId('shell')).toHaveAttribute('data-stock', 'false')
    // A module with no row is enabled, like the server does.
    expect(screen.getByTestId('shell')).toHaveAttribute('data-selling', 'true')
  })
})
