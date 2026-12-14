/** @jest-environment node */

/**
 * SEC-PERM-2 (review round 2): while the overrides of the company are unknown,
 * the effective permissions answer 503, not a map of refusals the screen would
 * apply and keep after the server recovers.
 */

jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { authWithCompany } from '@/lib/auth'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { GET } from '@/app/api/role-permissions/effective/route'

const TENANT = '11111111-1111-4111-8111-00000000eeee'

function signIn(role: string) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: { id: 'u1', role, tenantId: TENANT, customRoleId: null } })
}

function overridesUnknown(unknown: boolean) {
  registerPermissionOverrides({
    getPermissionOverride: () => undefined,
    getCustomRolePermission: () => undefined,
    getCustomRoleBaseRole: () => undefined,
    arePermissionOverridesUnknown: () => unknown,
  })
}

describe('GET /api/role-permissions/effective while the overrides are unknown', () => {
  afterEach(() => resetPermissionOverrides())

  it('answers 503 to a non-owner', async () => {
    overridesUnknown(true)
    signIn('manager')

    expect((await GET()).status).toBe(503)
  })

  it('answers the owner, whose permissions cannot be overridden', async () => {
    overridesUnknown(true)
    signIn('owner')

    const res = await GET()

    expect(res.status).toBe(200)
    expect((await res.json()).permissions.manageCommissions).toBe(true)
  })

  it('answers the map when the overrides are known', async () => {
    overridesUnknown(false)
    signIn('manager')

    const res = await GET()

    expect(res.status).toBe(200)
    expect((await res.json()).permissions.manageCommissions).toBe(true)
  })
})
