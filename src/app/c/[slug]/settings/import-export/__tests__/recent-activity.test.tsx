import * as React from 'react'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'

jest.setTimeout(20000)

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
  }),
  usePathname: () => '/c/acme/settings/import-export',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/hooks', () => ({
  useRealtimeData: jest.fn(() => ({ refresh: jest.fn(), isRealtime: false, isConnected: false })),
}))

jest.mock('@/hooks/usePermission', () => ({
  usePermission: jest.fn(() => true),
}))

jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
}))

jest.mock('@/components/import-export/ImportWizard', () => ({
  ImportWizard: () => null,
}))

import ImportExportSettingsPage from '@/app/c/[slug]/settings/import-export/page'

const company: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Corp',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function renderPage() {
  return renderWithIntl(
    <CompanyContextProvider value={company}>
      <ImportExportSettingsPage />
    </CompanyContextProvider>,
  )
}

const importRow = {
  id: 'log-1',
  action: 'import',
  entityType: 'item',
  description: 'Imported 12 items records (3 skipped)',
  metadata: { mode: 'insert', imported: 12, skipped: 3, autoCreated: 0 },
  createdAt: '2026-01-15T10:30:00.000Z',
}

const exportRow = {
  id: 'log-2',
  action: 'export',
  entityType: 'item',
  description: 'Exported 40 items records as CSV',
  metadata: { format: 'csv', rowCount: 40, filters: {} },
  createdAt: '2026-01-15T11:00:00.000Z',
}

function mockActivityFetch(payload: unknown) {
  const fetchMock = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => payload,
  }))
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

beforeEach(() => {
  jest.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('ImportExportSettingsPage recent activity', () => {
  it('renders import and export activity rows from data.logs without crashing (A1)', async () => {
    mockActivityFetch({
      logs: [importRow, exportRow],
      pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
    })

    renderPage()

    await waitFor(() => {
      expect(screen.getByText('Imported 12 items records (3 skipped)')).toBeInTheDocument()
    })
    expect(screen.getByText('Exported 40 items records as CSV')).toBeInTheDocument()
    expect(screen.getByText('3 skipped')).toBeInTheDocument()
    expect(screen.getByText('40 rows')).toBeInTheDocument()
    expect(screen.getByText('csv')).toBeInTheDocument()
  })

  it('renders empty state when data.logs is an empty array (A2)', async () => {
    mockActivityFetch({
      logs: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    })

    renderPage()

    await waitFor(() => {
      expect(screen.getByText('No import/export activity yet')).toBeInTheDocument()
    })
  })

  it.each([
    ['empty object', {}],
    ['null logs', { logs: null }],
  ])('renders empty state without throwing on unexpected body (%s) (A3)', async (_label, body) => {
    mockActivityFetch(body)

    renderPage()

    await waitFor(() => {
      expect(screen.getByText('No import/export activity yet')).toBeInTheDocument()
    })
  })

  // Pins unchanged request URL behaviour.
  it('requests /api/activity-logs?action=import,export&limit=20 (A4)', async () => {
    const fetchMock = mockActivityFetch({
      logs: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    })

    renderPage()

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/activity-logs?action=import,export&limit=20')
    })
  })
})
