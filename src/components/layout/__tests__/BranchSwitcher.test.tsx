import { waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { BranchSwitcher } from '@/components/layout/BranchSwitcher'
import { ALL_BRANCHES_VALUE, useSelectedBranch } from '@/hooks/useSelectedBranch'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

const mockSession = jest.fn()

jest.mock('next-auth/react', () => ({
  useSession: () => mockSession(),
}))

const BRANCHES = [
  { id: 'branch-1', name: 'Main', nameAr: null, code: 'MAIN', isDefault: true },
  { id: 'branch-2', name: 'Mall', nameAr: null, code: 'MALL', isDefault: false },
]

function makeCompany(tenantId: string, role = 'owner'): CompanyContext {
  return {
    userId: 'user-1',
    tenantId,
    tenantSlug: `slug-${tenantId}`,
    tenantName: 'Test Co',
    businessType: 'retail',
    role,
    isOwner: role === 'owner',
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }
}

function Probe({ tenantId }: { tenantId: string }) {
  const { branchId, value } = useSelectedBranch(tenantId)
  return <div data-testid="probe" data-branch-id={branchId ?? ''} data-value={value} />
}

describe('BranchSwitcher + useSelectedBranch', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock
  /** The effective permissions of the person, as the server answers them. */
  let effectivePermissions: Record<string, boolean>
  /** The branches of the company, or null when the server refuses the read. */
  let branches: typeof BRANCHES | null

  beforeEach(() => {
    window.localStorage.clear()
    __resetSharedReadsForTests()
    __resetMyScopeCacheForTests()
    effectivePermissions = { managePOS: true, viewReports: true }
    branches = BRANCHES
    mockSession.mockReturnValue({
      data: { user: { id: 'user-1', tenantId: 'tenant-1', role: 'owner' } },
      status: 'authenticated',
    })
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/role-permissions/effective') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ permissions: effectivePermissions }),
        } as Response
      }
      if (url === '/api/my/scope') {
        // The scope of the person decides whether the branches are read at
        // all: the switcher waits for it.
        return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
      }
      if (url === '/api/branches/options') {
        if (!branches) {
          return { ok: false, status: 403, json: async () => ({ error: 'Insufficient permissions' }) } as Response
        }
        return { ok: true, status: 200, json: async () => branches } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  function countFetch(url: string): number {
    return fetchMock.mock.calls.filter(([input]) => String(input) === url).length
  }

  it('resets stored branchId to all when stored branch is not in active /api/branches/options list', async () => {
    const tenantId = 'tenant-reset-not-in-list'
    window.localStorage.setItem(`pospay.branch.${tenantId}`, 'deactivated-branch-id')
    branches = [BRANCHES[0]]

    const { getByTestId } = renderWithIntl(
      <CompanyContextProvider value={makeCompany(tenantId)}>
        <BranchSwitcher />
        <Probe tenantId={tenantId} />
      </CompanyContextProvider>
    )

    await waitFor(() => {
      expect(getByTestId('probe')).toHaveAttribute('data-value', ALL_BRANCHES_VALUE)
    })
    expect(getByTestId('probe')).toHaveAttribute('data-branch-id', '')
    expect(window.localStorage.getItem(`pospay.branch.${tenantId}`)).toBe(ALL_BRANCHES_VALUE)
  })

  it('preserves stored branchId when it exists in active /api/branches/options list', async () => {
    const tenantId = 'tenant-keep-active'
    window.localStorage.setItem(`pospay.branch.${tenantId}`, 'branch-2')

    const { getByTestId } = renderWithIntl(
      <CompanyContextProvider value={makeCompany(tenantId)}>
        <BranchSwitcher />
        <Probe tenantId={tenantId} />
      </CompanyContextProvider>
    )

    await waitFor(() => {
      expect(countFetch('/api/branches/options')).toBe(1)
    })
    expect(getByTestId('probe')).toHaveAttribute('data-value', 'branch-2')
    expect(getByTestId('probe')).toHaveAttribute('data-branch-id', 'branch-2')
    expect(window.localStorage.getItem(`pospay.branch.${tenantId}`)).toBe('branch-2')
  })

  it('does not reset stored branchId when /api/branches/options fails', async () => {
    const tenantId = 'tenant-keep-on-error'
    window.localStorage.setItem(`pospay.branch.${tenantId}`, 'branch-2')
    branches = null

    const { getByTestId } = renderWithIntl(
      <CompanyContextProvider value={makeCompany(tenantId)}>
        <BranchSwitcher />
        <Probe tenantId={tenantId} />
      </CompanyContextProvider>
    )

    await waitFor(() => {
      expect(countFetch('/api/branches/options')).toBe(1)
    })
    expect(getByTestId('probe')).toHaveAttribute('data-value', 'branch-2')
    expect(getByTestId('probe')).toHaveAttribute('data-branch-id', 'branch-2')
    expect(window.localStorage.getItem(`pospay.branch.${tenantId}`)).toBe('branch-2')
  })

  it.each([
    ['the register permission', { managePOS: true, viewReports: false }],
    ['the reports permission', { managePOS: false, viewReports: true }],
    ['a custom grant of the register permission', { managePOS: true, viewReports: false, customRoleId: 'role-9' }],
  ])('reads the branches of the company with %s', async (_name, permissions) => {
    effectivePermissions = permissions as Record<string, boolean>

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('tenant-with-permission')}>
        <BranchSwitcher />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(countFetch('/api/branches/options')).toBe(1)
    })
  })

  it.each([
    ['neither permission', { managePOS: false, viewReports: false }],
    ['a revoked register permission', { managePOS: false, viewReports: true }],
  ])('does not read the branches of the company with %s', async (_name, permissions) => {
    effectivePermissions = permissions as Record<string, boolean>

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('tenant-without-permission')}>
        <BranchSwitcher />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(countFetch('/api/role-permissions/effective')).toBe(1)
    })
    expect(countFetch('/api/branches/options')).toBe(0)
  })
})
