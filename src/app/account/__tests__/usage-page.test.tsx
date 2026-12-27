import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useRef } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import UsagePage from '../usage/[tenantId]/page'

// Behavioral tests of the usage screen: the table search, the module
// expansion and the manual refresh. English captions are the `en` message
// values the test provider pins on purpose.

const TENANT_ID = 'co-alpha'
const GIB = 1024 * 1024 * 1024

// The realtime stand-in performs the mount reads only, exactly once.
function useMountReadEach(fetchers: Array<() => void | Promise<void>>) {
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    for (const read of fetchers) void read()
  }, [fetchers])
  return { refresh: jest.fn(), isRealtime: false, isConnected: false }
}

const mockUseRealtimeDataMultiple = jest.fn(useMountReadEach)

jest.mock('@/hooks', () => ({
  useRealtimeDataMultiple: (fetchers: Array<() => void | Promise<void>>) => mockUseRealtimeDataMultiple(fetchers),
}))

function usagePayload(totalBytes: number) {
  return {
    tenant: { id: TENANT_ID, name: 'Alpha Market', slug: 'alpha-market', businessType: 'retail' },
    usage: { updatedAt: '2026-12-24T00:00:00.000Z' },
    totals: { storageBytes: totalBytes, fileStorageBytes: 5 * 1024 },
    subscription: { status: 'active', trialEndsAt: null },
    limits: { maxFileStorageBytes: 5 * GIB },
    canManage: true,
  }
}

function breakdownPayload(totalBytes: number) {
  return {
    database: {
      totalBytes,
      modules: [
        {
          key: 'customers',
          label: 'Customers',
          color: '#0ea5e9',
          totalBytes: Math.round(totalBytes * 0.6),
          totalRows: 120,
          tables: [{ name: 'customers', label: 'Customers', rows: 95, bytes: Math.round(totalBytes * 0.6) }],
        },
        {
          key: 'sales',
          label: 'Sales',
          color: '#22c55e',
          totalBytes: Math.round(totalBytes * 0.4),
          totalRows: 40,
          tables: [{ name: 'sales', label: 'Sales', rows: 31, bytes: Math.round(totalBytes * 0.4) }],
        },
      ],
    },
    files: {
      totalBytes: 5 * 1024,
      byCategory: [{ category: 'receipts', bytes: 5 * 1024, count: 3, color: '#f59e0b' }],
      topFiles: [],
    },
  }
}

function installFetch(totalBytes: number) {
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async (input) => {
    const url = String(input)
    if (url === `/api/account/usage/${TENANT_ID}`) {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => usagePayload(totalBytes) } as unknown as Response
    }
    if (url === `/api/account/usage/${TENANT_ID}/breakdown`) {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => breakdownPayload(totalBytes) } as unknown as Response
    }
    return { ok: false, status: 404, headers: { get: () => 'application/json' }, json: async () => ({}) } as unknown as Response
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

describe('Account usage page', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  async function renderPage() {
    await act(async () => {
      renderWithIntl(<UsagePage params={Promise.resolve({ tenantId: TENANT_ID })} />)
    })
  }

  it('narrows the table list through the search and shows the no-match note', async () => {
    const user = userEvent.setup()
    installFetch(1024)
    await renderPage()

    const search = await screen.findByRole('textbox', { name: 'Search tables...' })
    await user.type(search, 'sales')
    expect(screen.getByRole('button', { name: /Sales/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Customers/ })).not.toBeInTheDocument()
    // A search expands what it keeps, down to the table rows.
    expect(screen.getByRole('button', { name: /Sales/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('31 rows')).toBeInTheDocument()

    await user.type(search, 'zzz')
    expect(screen.getByText(/No tables match/)).toHaveTextContent('zzz')
  })

  it('expands a module through its own action and collapses it again', async () => {
    const user = userEvent.setup()
    installFetch(1024)
    await renderPage()

    const customers = await screen.findByRole('button', { name: /Customers/ })
    expect(customers).toHaveAttribute('aria-expanded', 'false')
    // Collapsed, only the module summary row count shows.
    expect(screen.queryByText('95 rows')).not.toBeInTheDocument()
    await user.click(customers)
    expect(customers).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('95 rows')).toBeInTheDocument()
    await user.click(customers)
    expect(customers).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('95 rows')).not.toBeInTheDocument()
  })

  it('refetches the usage and the breakdown through the refresh action', async () => {
    const user = userEvent.setup()
    installFetch(1024)
    await renderPage()
    // The database total shows on the card and in the doughnut centre.
    expect((await screen.findAllByText('1 KB')).length).toBeGreaterThan(0)

    installFetch(2048)
    await user.click(screen.getByRole('button', { name: 'Refresh' }))

    expect((await screen.findAllByText('2 KB')).length).toBeGreaterThan(0)
    await waitFor(() => expect(screen.queryByText('1 KB')).not.toBeInTheDocument())
  })
})
