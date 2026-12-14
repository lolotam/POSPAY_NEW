/** @jest-environment node */

/**
 * SEC-PERM-2: when the permission overrides of a company cannot be loaded and
 * no earlier load is known, its permissions fail CLOSED. A permission the
 * company revoked must not come back from the system defaults during a
 * database failure.
 */

const mockRows = { fail: false, overrides: [] as unknown[] }

jest.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => {
          if (mockRows.fail) throw new Error('connection refused')
          return mockRows.overrides
        },
      }),
    }),
  },
}))

import {
  getCustomRoleBaseRole,
  getCustomRolePermission,
  getPermissionOverride,
  invalidatePermissionCache,
  warmPermissionCache,
} from '@/lib/auth/permission-cache'
import {
  hasPermission,
  registerPermissionOverrides,
  requirePermission,
  resetPermissionOverrides,
  setPermissionOverridesAvailability,
} from '@/lib/auth/roles'

const TENANT_A = '11111111-1111-4111-8111-00000000aaaa'
const TENANT_B = '11111111-1111-4111-8111-00000000bbbb'

function sessionOf(role: string, tenantId: string) {
  return { user: { id: 'u1', role, tenantId } } as unknown as Parameters<typeof requirePermission>[0]
}

/** What authWithCompany does on every request. */
async function signIn(tenantId: string) {
  setPermissionOverridesAvailability(tenantId, await warmPermissionCache(tenantId))
}

describe('permission overrides fail closed (SEC-PERM-2)', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    resetPermissionOverrides()
    registerPermissionOverrides({ getPermissionOverride, getCustomRolePermission, getCustomRoleBaseRole })
    invalidatePermissionCache(TENANT_A)
    invalidatePermissionCache(TENANT_B)
    mockRows.fail = false
    mockRows.overrides = []
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
    resetPermissionOverrides()
  })

  it('refuses a permission the company revoked when its overrides cannot be loaded', async () => {
    // The company revoked manageCommissions from managers; the default grants it.
    mockRows.overrides = [{ role: 'manager', permissionKey: 'manageCommissions', isGranted: false }]
    await signIn(TENANT_A)
    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(403)

    invalidatePermissionCache(TENANT_A)
    mockRows.fail = true
    await signIn(TENANT_A)

    expect(hasPermission('manager', 'manageCommissions', TENANT_A)).toBe(false)
    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(503)
  })

  it('lets the owner through, as the owner cannot be overridden', async () => {
    mockRows.fail = true
    await signIn(TENANT_A)

    expect(requirePermission(sessionOf('owner', TENANT_A), 'manageCommissions')).toBeNull()
  })

  it('still answers from an earlier load when the next one fails', async () => {
    mockRows.overrides = [{ role: 'cashier', permissionKey: 'manageCommissions', isGranted: true }]
    await signIn(TENANT_A)
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60 * 1000) // past the 5-minute TTL
    mockRows.fail = true

    await signIn(TENANT_A)

    expect(requirePermission(sessionOf('cashier', TENANT_A), 'manageCommissions')).toBeNull()
    ;(Date.now as jest.Mock).mockRestore()
  })

  it('loads again on the next request and clears the refusal once the database answers', async () => {
    mockRows.fail = true
    await signIn(TENANT_A)
    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(503)

    mockRows.fail = false
    await signIn(TENANT_A)

    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')).toBeNull()
  })

  it('never refuses another company because one company failed', async () => {
    mockRows.fail = true
    await signIn(TENANT_A)
    mockRows.fail = false
    await signIn(TENANT_B)

    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(503)
    expect(requirePermission(sessionOf('manager', TENANT_B), 'manageCommissions')).toBeNull()
  })

  it('warns once per failed company, not on every request', async () => {
    mockRows.fail = true
    await signIn(TENANT_A)
    await signIn(TENANT_A)
    await signIn(TENANT_A)
    await signIn(TENANT_B)

    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls[0][0]).toContain(TENANT_A)
    expect(warn.mock.calls[1][0]).toContain(TENANT_B)
  })

  it('keeps the defaults for a company whose load was never attempted (tests, client pages)', () => {
    expect(hasPermission('manager', 'manageCommissions', TENANT_A)).toBe(true)
    expect(hasPermission('cashier', 'manageCommissions', TENANT_A)).toBe(false)
  })
})
