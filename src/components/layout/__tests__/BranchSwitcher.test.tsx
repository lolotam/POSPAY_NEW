import { waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { BranchSwitcher } from '@/components/layout/BranchSwitcher'
import { ALL_BRANCHES_VALUE, useSelectedBranch } from '@/hooks/useSelectedBranch'

function makeCompany(tenantId: string): CompanyContext {
  return {
    tenantId,
    tenantSlug: `slug-${tenantId}`,
    tenantName: 'Test Co',
    businessType: 'retail',
    role: 'owner',
    isOwner: true,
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

  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('resets stored branchId to all when stored branch is not in active /api/branches/options list', async () => {
    const tenantId = 'tenant-reset-not-in-list'
    window.localStorage.setItem(`pospay.branch.${tenantId}`, 'deactivated-branch-id')

    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => [
        { id: 'branch-1', name: 'Main', nameAr: null, code: 'MAIN', isDefault: true },
      ],
    })) as unknown as typeof fetch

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

    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => [
        { id: 'branch-1', name: 'Main', nameAr: null, code: 'MAIN', isDefault: true },
        { id: 'branch-2', name: 'Mall', nameAr: null, code: 'MALL', isDefault: false },
      ],
    })) as unknown as typeof fetch

    const { getByTestId } = renderWithIntl(
      <CompanyContextProvider value={makeCompany(tenantId)}>
        <BranchSwitcher />
        <Probe tenantId={tenantId} />
      </CompanyContextProvider>
    )

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/branches/options')
    })
    expect(getByTestId('probe')).toHaveAttribute('data-branch-id', 'branch-2')
    expect(getByTestId('probe')).toHaveAttribute('data-value', 'branch-2')
    expect(window.localStorage.getItem(`pospay.branch.${tenantId}`)).toBe('branch-2')
  })

  it('does not reset stored branchId when /api/branches/options fails', async () => {
    const tenantId = 'tenant-keep-on-error'
    window.localStorage.setItem(`pospay.branch.${tenantId}`, 'branch-2')

    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: 'Insufficient permissions' }),
    })) as unknown as typeof fetch

    const { getByTestId } = renderWithIntl(
      <CompanyContextProvider value={makeCompany(tenantId)}>
        <BranchSwitcher />
        <Probe tenantId={tenantId} />
      </CompanyContextProvider>
    )

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/branches/options')
    })
    expect(getByTestId('probe')).toHaveAttribute('data-branch-id', 'branch-2')
    expect(window.localStorage.getItem(`pospay.branch.${tenantId}`)).toBe('branch-2')
  })
})
