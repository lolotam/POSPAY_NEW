import { renderHook } from '@testing-library/react'

// The permission helpers import next/server, which the jsdom runtime has no
// Request for.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const mockSession = jest.fn()

jest.mock('next-auth/react', () => ({
  useSession: () => mockSession(),
}))

interface EffectiveState {
  permissions: Record<string, boolean> | null
  loading: boolean
  stale: boolean
}

let effective: EffectiveState = { permissions: null, loading: true, stale: false }

jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => ({
    ...effective,
    allowedOrderTypes: null,
    canDispatchDelivery: null,
    hasPermission: () => false,
    refresh: jest.fn(),
  }),
}))

import { usePermission, usePermissionsPending, useResolvedPermission } from '@/hooks/usePermission'

beforeEach(() => {
  jest.clearAllMocks()
  effective = { permissions: null, loading: true, stale: false }
  mockSession.mockReturnValue({
    status: 'authenticated',
    data: { user: { id: 'user-1', tenantId: 'tenant-1', role: 'owner' } },
  })
})

describe('removeServiceCharge client permission gates', () => {
  it('fails closed while the effective map is loading, missing or stale', () => {
    // The system default of an owner is not authority while the server has not answered.
    effective = { permissions: null, loading: true, stale: false }
    const loading = renderHook(() => ({
      resolved: useResolvedPermission('removeServiceCharge'),
      fallback: usePermission('removeServiceCharge'),
      pending: usePermissionsPending(),
    }))
    expect(loading.result.current).toEqual({ resolved: false, fallback: true, pending: true })

    effective = { permissions: null, loading: false, stale: false }
    expect(renderHook(() => useResolvedPermission('removeServiceCharge')).result.current).toBe(false)
    expect(renderHook(() => usePermissionsPending()).result.current).toBe(true)

    effective = { permissions: { removeServiceCharge: true }, loading: true, stale: false }
    expect(renderHook(() => useResolvedPermission('removeServiceCharge')).result.current).toBe(false)
    expect(renderHook(() => usePermissionsPending()).result.current).toBe(true)

    effective = { permissions: { removeServiceCharge: true }, loading: false, stale: true }
    expect(renderHook(() => useResolvedPermission('removeServiceCharge')).result.current).toBe(false)
    expect(renderHook(() => usePermissionsPending()).result.current).toBe(true)
  })

  it('grants the permission only from the resolved server map', () => {
    effective = { permissions: { removeServiceCharge: true }, loading: false, stale: false }
    expect(renderHook(() => useResolvedPermission('removeServiceCharge')).result.current).toBe(true)
    expect(renderHook(() => usePermissionsPending()).result.current).toBe(false)

    effective = { permissions: { removeServiceCharge: false }, loading: false, stale: false }
    expect(renderHook(() => useResolvedPermission('removeServiceCharge')).result.current).toBe(false)
    expect(renderHook(() => usePermissionsPending()).result.current).toBe(false)

    // A custom role that gained the permission through a company grant.
    mockSession.mockReturnValue({
      status: 'authenticated',
      data: { user: { id: 'user-2', tenantId: 'tenant-1', role: 'waiter', customRoleId: 'custom-1' } },
    })
    effective = { permissions: { removeServiceCharge: true }, loading: false, stale: false }
    expect(renderHook(() => useResolvedPermission('removeServiceCharge')).result.current).toBe(true)
  })

  it('does not establish removal authority from the ordinary usePermission fallback', () => {
    mockSession.mockReturnValue({
      status: 'authenticated',
      data: { user: { id: 'user-3', tenantId: 'tenant-1', role: 'cashier' } },
    })
    effective = { permissions: null, loading: false, stale: false }
    const fallback = renderHook(() => ({
      resolved: useResolvedPermission('removeServiceCharge'),
      fallback: usePermission('removeServiceCharge'),
    }))
    expect(fallback.result.current).toEqual({ resolved: false, fallback: true })

    mockSession.mockReturnValue({
      status: 'authenticated',
      data: { user: { id: 'user-4', tenantId: 'tenant-1', role: 'waiter' } },
    })
    const waiter = renderHook(() => ({
      resolved: useResolvedPermission('removeServiceCharge'),
      fallback: usePermission('removeServiceCharge'),
    }))
    expect(waiter.result.current).toEqual({ resolved: false, fallback: false })
  })

  it('resolves the pending state from the session and the company scope', () => {
    mockSession.mockReturnValue({ status: 'loading', data: null })
    effective = { permissions: { removeServiceCharge: true }, loading: false, stale: false }
    const loadingSession = renderHook(() => ({
      resolved: useResolvedPermission('removeServiceCharge'),
      pending: usePermissionsPending(),
    }))
    expect(loadingSession.result.current).toEqual({ resolved: false, pending: true })

    mockSession.mockReturnValue({
      status: 'authenticated',
      data: { user: { id: 'user-5', role: 'owner' } },
    })
    effective = { permissions: null, loading: false, stale: false }
    const noCompany = renderHook(() => ({
      resolved: useResolvedPermission('removeServiceCharge'),
      pending: usePermissionsPending(),
    }))
    expect(noCompany.result.current).toEqual({ resolved: false, pending: false })
  })
})
