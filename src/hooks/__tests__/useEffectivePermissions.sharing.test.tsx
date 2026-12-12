import { act, render, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { TrialBanner } from '@/components/layout/TrialBanner'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'

// The permission helpers import next/server, which the jsdom runtime has no
// Request for.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const mockSession = jest.fn()

jest.mock('next-auth/react', () => ({
  useSession: () => mockSession(),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function PermissionProbe({ name }: { name: string }) {
  const { permissions, loading, hasPermission } = useEffectivePermissions()
  return (
    <span
      data-testid={name}
      data-loading={String(loading)}
      data-manage-pos={String(hasPermission('managePOS'))}
      data-keys={Object.keys(permissions ?? {}).length}
    />
  )
}

describe('the effective permissions', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock
  /** The grants the server answers with. */
  let grants: () => Promise<unknown>

  beforeEach(() => {
    __resetSharedReadsForTests()
    grants = async () => ({ permissions: { managePOS: true, viewReports: false } })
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
          json: async () => grants(),
        } as Response
      }
      if (url === '/api/auth/ws-token') {
        return { ok: false, status: 401, json: async () => ({}) } as Response
      }
      if (url === '/api/company/subscription') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'trial', trialEndsAt: '2026-12-31' }),
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function countFetch(url: string): number {
    return fetchMock.mock.calls.filter(([input]) => String(input) === url).length
  }

  it('loads effective permissions once for every surface that asks for them', async () => {
    render(
      <PermissionProbe name="shell" />
    )
    render(
      <PermissionProbe name="sidebar" />
    )

    await waitFor(() => {
      expect(screen.getByTestId('shell')).toHaveAttribute('data-loading', 'false')
    })

    expect(countFetch('/api/role-permissions/effective')).toBe(1)
    expect(screen.getByTestId('shell')).toHaveAttribute('data-manage-pos', 'true')
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-manage-pos', 'true')
  })

  it('does not keep the grants of the previous identity', async () => {
    const { rerender } = render(
      <PermissionProbe name="shell" />
    )

    await waitFor(() => {
      expect(screen.getByTestId('shell')).toHaveAttribute('data-manage-pos', 'true')
    })
    expect(screen.getByTestId('shell')).toHaveAttribute('data-keys', '2')

    // The identity changes: the read of the new identity is still on its
    // way, and the grants of the old one may not stay on the screen.
    const pending = deferred<{ permissions: Record<string, boolean> }>()
    grants = async () => pending.promise
    mockSession.mockReturnValue({
      data: { user: { id: 'user-2', tenantId: 'tenant-2', role: 'cashier' } },
      status: 'authenticated',
    })
    rerender(<PermissionProbe name="shell" />)

    await waitFor(() => {
      expect(screen.getByTestId('shell')).toHaveAttribute('data-keys', '0')
    })
    expect(screen.getByTestId('shell')).toHaveAttribute('data-manage-pos', 'false')

    // The grants of the new identity arrive: they are the ones on the screen.
    pending.resolve({ permissions: { viewReports: true } })
    await waitFor(() => {
      expect(screen.getByTestId('shell')).toHaveAttribute('data-keys', '1')
    })
    expect(screen.getByTestId('shell')).toHaveAttribute('data-manage-pos', 'false')
  })

  it('ignores the answer of a read that a newer one superseded', async () => {
    const slow = deferred<{ permissions: Record<string, boolean> }>()
    grants = async () => slow.promise

    const { rerender } = render(
      <PermissionProbe name="shell" />
    )
    await waitFor(() => {
      expect(countFetch('/api/role-permissions/effective')).toBe(1)
    })

    // The identity changes and the read of the new identity answers first.
    grants = async () => ({ permissions: { viewReports: true } })
    mockSession.mockReturnValue({
      data: { user: { id: 'user-2', tenantId: 'tenant-2', role: 'cashier' } },
      status: 'authenticated',
    })
    rerender(<PermissionProbe name="shell" />)

    await waitFor(() => {
      expect(screen.getByTestId('shell')).toHaveAttribute('data-keys', '1')
    })
    expect(screen.getByTestId('shell')).toHaveAttribute('data-manage-pos', 'false')

    // The read of the old identity answers late: it may not bring its
    // answer back over the grants of the new identity.
    slow.resolve({ permissions: { managePOS: true, viewReports: false } })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(screen.getByTestId('shell')).toHaveAttribute('data-keys', '1')
    expect(screen.getByTestId('shell')).toHaveAttribute('data-manage-pos', 'false')
  })

  it('skips the subscription request of a cashier', async () => {
    mockSession.mockReturnValue({
      data: { user: { id: 'user-2', tenantId: 'tenant-1', role: 'cashier' } },
      status: 'authenticated',
    })

    renderWithIntl(
      <>
        <PermissionProbe name="shell" />
        <TrialBanner companySlug="acme" />
      </>,
    )

    await waitFor(() => {
      expect(countFetch('/api/role-permissions/effective')).toBe(1)
    })

    expect(countFetch('/api/company/subscription')).toBe(0)
  })
})
