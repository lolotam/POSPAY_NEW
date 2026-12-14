/** @jest-environment node */

/**
 * SEC-PERM-2: when the permission overrides of a company are unknown, its
 * permissions fail CLOSED. A permission the company revoked must not come back
 * from the system defaults during a database failure, after the stale cap, or
 * when a change of its roles clears the cache during a request.
 *
 * The tests drive loadPermissionsForRequest, the very step authWithCompany
 * runs on every company request.
 */

const mockRows = { fail: false, overrides: [] as unknown[], gate: null as Promise<void> | null }

jest.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => {
          if (mockRows.gate) await mockRows.gate
          if (mockRows.fail) throw new Error('connection refused')
          return mockRows.overrides
        },
      }),
    }),
  },
}))

import {
  invalidatePermissionCache,
  loadPermissionsForRequest,
  resetPermissionCacheForTests,
} from '@/lib/auth/permission-cache'
import {
  checkRoleGrant,
  hasPermission,
  registerPermissionOverrides,
  requirePermission,
  resetPermissionOverrides,
} from '@/lib/auth/roles'

const TENANT_A = '11111111-1111-4111-8111-00000000aaaa'
const TENANT_B = '11111111-1111-4111-8111-00000000bbbb'
const MINUTE = 60 * 1000

function sessionOf(role: string, tenantId: string) {
  return { user: { id: 'u1', role, tenantId } } as unknown as Parameters<typeof requirePermission>[0]
}

const revokedFromManagers = [{ role: 'manager', permissionKey: 'manageCommissions', isGranted: false }]

describe('permission overrides fail closed (SEC-PERM-2)', () => {
  let warn: jest.SpyInstance
  let now: number

  beforeEach(() => {
    resetPermissionOverrides()
    resetPermissionCacheForTests()
    mockRows.fail = false
    mockRows.overrides = []
    mockRows.gate = null
    now = Date.parse('2026-12-14T10:00:00Z')
    jest.spyOn(Date, 'now').mockImplementation(() => now)
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
    resetPermissionOverrides()
    resetPermissionCacheForTests()
  })

  it('refuses a permission the company revoked when its overrides cannot be loaded', async () => {
    mockRows.overrides = revokedFromManagers
    await loadPermissionsForRequest(TENANT_A)
    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(403)

    invalidatePermissionCache(TENANT_A)
    mockRows.fail = true
    await loadPermissionsForRequest(TENANT_A)

    expect(hasPermission('manager', 'manageCommissions', TENANT_A)).toBe(false)
    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(503)
  })

  it('lets the owner through, as the owner cannot be overridden', async () => {
    mockRows.fail = true
    await loadPermissionsForRequest(TENANT_A)

    expect(requirePermission(sessionOf('owner', TENANT_A), 'manageCommissions')).toBeNull()
  })

  it('refuses during a request whose company had its roles changed (cache cleared mid-request)', async () => {
    mockRows.overrides = revokedFromManagers
    await loadPermissionsForRequest(TENANT_A)

    invalidatePermissionCache(TENANT_A) // another request changed a role of the company

    expect(hasPermission('manager', 'manageCommissions', TENANT_A)).toBe(false)
    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(503)
  })

  it('still answers from an earlier load up to the 30-minute cap, then fails closed and warns once', async () => {
    mockRows.overrides = [{ role: 'cashier', permissionKey: 'manageCommissions', isGranted: true }]
    await loadPermissionsForRequest(TENANT_A)
    mockRows.fail = true

    now += 29 * MINUTE
    await loadPermissionsForRequest(TENANT_A)
    expect(requirePermission(sessionOf('cashier', TENANT_A), 'manageCommissions')).toBeNull()

    now += 2 * MINUTE
    await loadPermissionsForRequest(TENANT_A)
    await loadPermissionsForRequest(TENANT_A)
    expect(requirePermission(sessionOf('cashier', TENANT_A), 'manageCommissions')?.status).toBe(503)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('30-minute cap')
  })

  it('stops answering from an entry past the cap even without a new load', async () => {
    mockRows.overrides = [{ role: 'cashier', permissionKey: 'manageCommissions', isGranted: true }]
    await loadPermissionsForRequest(TENANT_A)

    now += 31 * MINUTE // no request reloaded it in between

    expect(requirePermission(sessionOf('cashier', TENANT_A), 'manageCommissions')?.status).toBe(503)
  })

  it('never publishes a load that started before a change of the roles', async () => {
    mockRows.overrides = [{ role: 'manager', permissionKey: 'manageCommissions', isGranted: true }]
    let release!: () => void
    mockRows.gate = new Promise((resolve) => { release = resolve })
    const load = loadPermissionsForRequest(TENANT_A) // reads the rows before the change

    mockRows.overrides = revokedFromManagers
    invalidatePermissionCache(TENANT_A) // the change lands while the old rows are in flight
    release()
    await load

    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(503)
    mockRows.gate = null
    await loadPermissionsForRequest(TENANT_A)
    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(403)
  })

  it('does not fall back to the default when the entry expires between the check and the lookup', () => {
    let checks = 0
    registerPermissionOverrides({
      getPermissionOverride: () => undefined, // the entry expired: no override is answered
      getCustomRolePermission: () => undefined,
      getCustomRoleBaseRole: () => undefined,
      arePermissionOverridesUnknown: () => checks++ > 0, // known at the first check only
    })

    expect(hasPermission('manager', 'manageCommissions', TENANT_A)).toBe(false)
  })

  it('loads again on the next request and clears the refusal once the database answers', async () => {
    mockRows.fail = true
    await loadPermissionsForRequest(TENANT_A)
    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(503)

    mockRows.fail = false
    await loadPermissionsForRequest(TENANT_A)

    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')).toBeNull()
  })

  it('never refuses another company because one company failed', async () => {
    mockRows.fail = true
    await loadPermissionsForRequest(TENANT_A)
    mockRows.fail = false
    await loadPermissionsForRequest(TENANT_B)

    expect(requirePermission(sessionOf('manager', TENANT_A), 'manageCommissions')?.status).toBe(503)
    expect(requirePermission(sessionOf('manager', TENANT_B), 'manageCommissions')).toBeNull()
  })

  it('keeps "never attempted" per company: a failed company does not touch an untouched one', async () => {
    mockRows.fail = true
    await loadPermissionsForRequest(TENANT_A)

    expect(hasPermission('manager', 'manageCommissions', TENANT_B)).toBe(true)
  })

  it('warns once per failed company, not on every request', async () => {
    mockRows.fail = true
    await loadPermissionsForRequest(TENANT_A)
    await loadPermissionsForRequest(TENANT_A)
    await loadPermissionsForRequest(TENANT_A)
    await loadPermissionsForRequest(TENANT_B)

    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls[0][0]).toContain(TENANT_A)
    expect(warn.mock.calls[1][0]).toContain(TENANT_B)
  })

  it('refuses a role grant while the overrides are unknown (the subset check would pass empty)', async () => {
    mockRows.fail = true
    await loadPermissionsForRequest(TENANT_A)

    const check = checkRoleGrant({ role: 'manager', tenantId: TENANT_A }, { role: 'hr_manager' })

    expect(check.allowed).toBe(false)
  })

  it('refuses a role grant when the entry expires during the subset check (round 4)', () => {
    let checks = 0
    registerPermissionOverrides({
      getPermissionOverride: () => undefined,
      getCustomRolePermission: () => undefined,
      getCustomRoleBaseRole: () => undefined,
      arePermissionOverridesUnknown: () => checks++ > 0, // known before the loop only
    })

    const check = checkRoleGrant({ role: 'manager', tenantId: TENANT_A }, { role: 'hr_manager' })

    expect(check.allowed).toBe(false)
  })

  it('lets a role grant with its own fresh reader decide, whatever the cache says', async () => {
    mockRows.fail = true
    await loadPermissionsForRequest(TENANT_A)

    const check = checkRoleGrant({ role: 'manager', tenantId: TENANT_A }, { role: 'hr_manager' }, () => true)

    expect(check.allowed).toBe(true)
  })

  it('keeps the defaults for a company that was never loaded in this process', () => {
    expect(hasPermission('manager', 'manageCommissions', TENANT_A)).toBe(true)
    expect(hasPermission('cashier', 'manageCommissions', TENANT_A)).toBe(false)
  })
})
