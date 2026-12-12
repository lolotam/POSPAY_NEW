import { act, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { BranchSwitcher } from '@/components/layout/BranchSwitcher'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { __resetMyScopeCacheForTests, invalidateMyScope } from '@/hooks/useMyScope'

/**
 * The grants of the person are driven by the test: the switcher has to
 * react to a grant that is taken away and to a scope that is narrowed.
 */
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => {
    const state = (globalThis as { __branchPermissions?: Record<string, boolean> | null })
      .__branchPermissions ?? null
    // True when the map of the grants is old: the refresh that follows a
    // change of the settings failed.
    const stale = (globalThis as { __branchStale?: boolean }).__branchStale ?? false
    return {
      permissions: state,
      loading: state === null,
      stale,
      hasPermission: (permission: string) => state?.[permission] === true,
      refresh: jest.fn(),
    }
  },
}))

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Retail',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const BRANCHES = [
  { id: 'branch-1', name: 'Main', nameAr: null, code: 'MAIN', isDefault: true },
  { id: 'branch-2', name: 'Mall', nameAr: null, code: 'MALL', isDefault: false },
]

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

type Branch = (typeof BRANCHES)[number]

describe('the branch switcher when the scope or the grants change', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock
  /** The scope of the person, as the server answers it. */
  let scopeAnswer: { mode: string; branchIds?: string[] }

  beforeEach(() => {
    window.localStorage.clear()
    __resetSharedReadsForTests()
    __resetMyScopeCacheForTests()
    ;(globalThis as { __branchPermissions?: Record<string, boolean> | null }).__branchPermissions = {
      managePOS: true,
      viewReports: false,
    }
    scopeAnswer = { mode: 'company' }
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => scopeAnswer } as Response
      }
      if (url === '/api/branches/options') {
        return { ok: true, status: 200, json: async () => BRANCHES } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
    delete (globalThis as { __branchPermissions?: Record<string, boolean> | null }).__branchPermissions
    delete (globalThis as { __branchStale?: boolean }).__branchStale
  })

  function countFetch(url: string): number {
    return fetchMock.mock.calls.filter(([input]) => String(input) === url).length
  }

  it('drops the options of the old scope when the scope is narrowed', async () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <BranchSwitcher />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(countFetch('/api/branches/options')).toBe(1)
    })
    // Two branches: the switcher is shown.
    await waitFor(() => {
      expect(screen.getByLabelText('Branch')).toBeInTheDocument()
    })

    // The scope is narrowed: the options of the company may not stay.
    scopeAnswer = { mode: 'scoped', branchIds: ['branch-1'] }
    const pending = deferred<Branch[]>()
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => scopeAnswer } as Response
      }
      if (url === '/api/branches/options') {
        const answers = fetchMock.mock.calls.filter(([call]) => String(call) === url).length
        if (answers > 1) {
          return { ok: true, status: 200, json: async () => pending.promise } as Response
        }
        return { ok: true, status: 200, json: async () => BRANCHES } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })

    await act(async () => {
      void invalidateMyScope()
    })

    // The options of the old scope are gone while the new ones are on their way.
    expect(screen.queryByLabelText('Branch')).not.toBeInTheDocument()

    // The list is read again under the new scope.
    pending.resolve(BRANCHES)
    await waitFor(() => {
      expect(countFetch('/api/branches/options')).toBe(2)
    })
    await waitFor(() => {
      expect(screen.getByLabelText('Branch')).toBeInTheDocument()
    })
  })

  it('does not read the branches while the scope of the person is not known', async () => {
    // The scope of the person is still on its way.
    const pending = deferred<{ mode: string }>()
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => pending.promise } as Response
      }
      if (url === '/api/branches/options') {
        return { ok: true, status: 200, json: async () => BRANCHES } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <BranchSwitcher />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(countFetch('/api/my/scope')).toBe(1)
    })

    // The scope is not known: the branches are filtered by it, so they are
    // neither read nor shown.
    expect(countFetch('/api/branches/options')).toBe(0)
    expect(screen.queryByLabelText('Branch')).not.toBeInTheDocument()

    // The scope is known: the branches are read under it.
    await act(async () => {
      pending.resolve({ mode: 'company' })
    })
    await waitFor(() => {
      expect(countFetch('/api/branches/options')).toBe(1)
    })
    await waitFor(() => {
      expect(screen.getByLabelText('Branch')).toBeInTheDocument()
    })
  })

  it('does not read the branches while the map of the grants is stale', async () => {
    // The map of the grants is old: the refresh that follows a change of
    // the settings failed.
    ;(globalThis as { __branchStale?: boolean }).__branchStale = true

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <BranchSwitcher />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(countFetch('/api/my/scope')).toBe(1)
    })
    // The scope of the person is known: the switcher decides.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200))
    })

    // The gate fails closed: the read of the branches is not opened and the
    // switcher is not shown.
    expect(countFetch('/api/branches/options')).toBe(0)
    expect(screen.queryByLabelText('Branch')).not.toBeInTheDocument()
  })

  it('hides the switcher when the grants no longer allow it', async () => {
    const { rerender } = renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <BranchSwitcher />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(countFetch('/api/branches/options')).toBe(1)
    })
    await waitFor(() => {
      expect(screen.getByLabelText('Branch')).toBeInTheDocument()
    })

    // The register permission and the reports permission are taken away.
    ;(globalThis as { __branchPermissions?: Record<string, boolean> | null }).__branchPermissions = {
      managePOS: false,
      viewReports: false,
    }
    rerender(
      <CompanyContextProvider value={COMPANY}>
        <BranchSwitcher />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.queryByLabelText('Branch')).not.toBeInTheDocument()
    })
  })
})
