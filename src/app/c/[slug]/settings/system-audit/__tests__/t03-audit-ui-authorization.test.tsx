import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import AuditPage from '@/app/c/[slug]/settings/system-audit/page'

let mockGrant: { loading: boolean; stale: boolean; failed: boolean; permissions: Record<string, boolean> | null }

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({
    status: 'authenticated',
    data: { user: { id: 'synthetic-audit-actor', tenantId: 'synthetic-audit-company', role: 'manager' } },
  }),
}))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantId: 'synthetic-audit-company', tenantSlug: 'synthetic-audit', currency: 'KWD' }),
}))
jest.mock('@/hooks/useFormatting', () => ({
  useFormatting: () => ({ formatDateTime: String, formatCount: String }),
}))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => mockGrant,
}))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))
jest.mock('@/hooks', () => ({
  usePaginatedData: jest.requireActual('@/hooks/usePaginatedData').usePaginatedData,
  useRealtimeData: jest.requireActual('@/hooks/useRealtimeData').useRealtimeData,
}))

const originalFetch = global.fetch

function installReads() {
  const read = jest.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), 'http://localhost:43107')
    if (url.pathname === '/api/auth/ws-token') return { ok: false, status: 503 } as Response
    if (url.pathname !== '/api/audit' && url.pathname !== '/api/audit/progress') {
      throw new Error('Unexpected fixture request')
    }
    const body = url.pathname.endsWith('/progress')
      ? { status: 'idle', completedCategories: 0, totalCategories: 0 }
      : { data: [], categoryCounts: [], pagination: { page: 1, pageSize: 25, total: 0, totalPages: 0 } }
    return { ok: true, status: 200, json: async () => body } as Response
  })
  global.fetch = read as typeof fetch
  return read
}

function grant(viewActivityLogs: boolean, manageSettings: boolean) {
  return { loading: false, stale: false, failed: false, permissions: { viewActivityLogs, manageSettings } }
}
const runAudit = () => screen.queryByRole('button', { name: 'Run Full Audit' })
afterEach(() => { global.fetch = originalFetch })

it.each([
  { name: 'loading', state: { ...grant(true, false), loading: true, permissions: null } },
  { name: 'denied', state: grant(false, false) },
])('sends no results or progress requests while permission is $name', async ({ state }) => {
  mockGrant = state
  const read = installReads()
  renderWithIntl(<AuditPage />)
  await act(async () => {})
  expect(read.mock.calls.filter(([input]) => String(input).startsWith('/api/audit'))).toHaveLength(0)
  expect(runAudit()).not.toBeInTheDocument()
})

it('allows a read-only audit observer while withholding the audit-start control', async () => {
  mockGrant = grant(true, false)
  const read = installReads()
  renderWithIntl(<AuditPage />)
  await waitFor(() => expect(read.mock.calls.some(([input]) => String(input).startsWith('/api/audit?'))).toBe(true))
  expect(runAudit()).not.toBeInTheDocument()
})

it('keeps the audit-start control for a reader with the start grant', async () => {
  mockGrant = grant(true, true)
  installReads()
  renderWithIntl(<AuditPage />)
  expect(await screen.findByRole('button', { name: 'Run Full Audit' })).toBeEnabled()
})

it('allows a company actor with only the start grant to start without reading or polling', async () => {
  mockGrant = grant(false, true)
  const read = installReads()
  const start = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true }) }) as Response)
  const request = jest.fn((input: string | URL | Request, init?: RequestInit) => {
    if (String(input) === '/api/audit' && init?.method === 'POST') return start()
    return read(input)
  })
  global.fetch = request as typeof fetch
  jest.useFakeTimers()

  try {
    renderWithIntl(<AuditPage />)
    await act(async () => {})
    expect(read.mock.calls.filter(([input]) => String(input).startsWith('/api/audit'))).toHaveLength(0)

    const button = screen.getByRole('button', { name: 'Run Full Audit' })
    expect(button).toBeEnabled()
    await act(async () => { fireEvent.click(button) })
    expect(start).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('/api/audit', expect.objectContaining({ method: 'POST' }))

    await act(async () => { jest.advanceTimersByTime(3100) })
    expect(read.mock.calls.filter(([input]) => String(input).startsWith('/api/audit'))).toHaveLength(0)
  } finally {
    jest.useRealTimers()
  }
})
