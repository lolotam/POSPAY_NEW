import { render, screen, waitFor } from '@testing-library/react'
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

  beforeEach(() => {
    __resetSharedReadsForTests()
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
          json: async () => ({ permissions: { managePOS: true, viewReports: false } }),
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
