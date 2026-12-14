import * as React from 'react'
import { cleanup, screen } from '@testing-library/react'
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
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof global.CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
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

jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
}))

jest.mock('@/components/import-export/ImportWizard', () => ({
  ImportWizard: () => null,
}))

jest.mock('@/hooks/usePermission', () => ({
  usePermission: jest.fn(() => true),
}))

import { usePermission } from '@/hooks/usePermission'
import ImportExportSettingsPage from '@/app/c/[slug]/settings/import-export/page'

const mockUsePermission = usePermission as jest.Mock

function company(businessType: string): CompanyContext {
  return {
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Corp',
    businessType,
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }
}

function renderPage(businessType: string) {
  return renderWithIntl(
    <CompanyContextProvider value={company(businessType)}>
      <ImportExportSettingsPage />
    </CompanyContextProvider>,
  )
}

function mockActivityFetch() {
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ logs: [] }),
  })) as unknown as typeof fetch
}

beforeEach(() => {
  jest.clearAllMocks()
  mockActivityFetch()
})

afterEach(() => {
  cleanup()
})

describe('the export of the appointments on the import and export page', () => {
  it('is hidden from a salon and from a person that does not manage the appointments', () => {
    // The appointments belong to the module of the service center: a salon
    // does not own the module, so the option of its export is not offered.
    renderPage('salon')
    expect(screen.queryByText('Appointments')).not.toBeInTheDocument()
    cleanup()

    // A person that does not manage the appointments of the company does not
    // see the option either.
    mockUsePermission.mockReturnValue(false)
    renderPage('auto_service')
    expect(screen.queryByText('Appointments')).not.toBeInTheDocument()
    cleanup()

    // A company of the service center and a person that manages the
    // appointments see it.
    mockUsePermission.mockReturnValue(true)
    renderPage('auto_service')
    expect(screen.getByText('Appointments')).toBeInTheDocument()
  })
})
