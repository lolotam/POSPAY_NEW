/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { RESTAURANT_ORDER_TYPES } from '@/lib/pos/restaurant-order-type-policy'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => (await clients.connect()).query(queryOrText, values),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { authWithCompany, type CompanySession } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import {
  invalidatePermissionCache,
  loadPermissionsForRequest,
  resetPermissionCacheForTests,
} from '@/lib/auth/permission-cache'
import { resetPermissionOverrides, sessionEffectiveRole } from '@/lib/auth/roles'
import { GET as getEffectivePermissions } from '@/app/api/role-permissions/effective/route'

jest.setTimeout(120000)

type SeededRole = 'owner' | 'manager' | 'chef' | 'waiter' | 'cashier' | 'granted' | 'denied'

type DbActor = {
  id: string
  tenantId: string
  tenantSlug: string
  tenantName: string
  role: string
  customRoleId: string | null
  customBaseRole: string | null
  customRoleActive: boolean | null
  accountId: string | null
  isActive: boolean
  email: string
  name: string
}

type EffectivePermissionsBody = {
  permissions: Record<string, boolean>
  allowedOrderTypes: string[]
  canDispatchDelivery: boolean
  canRecordRestaurantPickup?: boolean
}

let fixture: Awaited<ReturnType<typeof seedDisplayFixture>>

beforeAll(async () => {
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
  resetPermissionOverrides()
  resetPermissionCacheForTests()
})

beforeEach(() => {
  jest.clearAllMocks()
  ;(authWithCompany as jest.Mock).mockReset()
  resetPermissionOverrides()
  resetPermissionCacheForTests()
})

afterEach(() => {
  resetPermissionOverrides()
  resetPermissionCacheForTests()
})

afterAll(async () => {
  resetPermissionOverrides()
  resetPermissionCacheForTests()
  await pg?.close()
})

async function signInAs(tenantId: string, userId: string): Promise<{ actor: DbActor; session: CompanySession }> {
  const { rows } = await pg.query<DbActor>(
    `select u.id,
            u.tenant_id as "tenantId",
            t.slug as "tenantSlug",
            t.name as "tenantName",
            u.role::text as role,
            u.custom_role_id::text as "customRoleId",
            cr.base_role::text as "customBaseRole",
            cr.is_active as "customRoleActive",
            u.account_id::text as "accountId",
            u.is_active as "isActive",
            u.email,
            u.full_name as name
       from users u
       join tenants t on t.id = u.tenant_id
       left join custom_roles cr on cr.tenant_id = u.tenant_id and cr.id = u.custom_role_id
      where u.tenant_id = $1 and u.id = $2`,
    [tenantId, userId],
  )
  expect(rows).toHaveLength(1)
  const actor = rows[0]
  expect(actor.isActive).toBe(true)
  if (actor.customRoleId !== null) {
    expect(actor.customRoleActive).toBe(true)
  }

  const session: CompanySession = {
    user: {
      id: actor.id,
      accountId: actor.accountId,
      email: actor.email,
      name: actor.name,
      role: actor.role,
      customRoleId: actor.customRoleId,
      tenantId: actor.tenantId,
      tenantSlug: actor.tenantSlug,
      tenantName: actor.tenantName,
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: actor.role === 'owner' && !actor.customRoleId,
      mode: 'company',
    },
  }

  // Mirror real authWithCompany(): refresh/load tenant overrides from PGlite before answering.
  ;(authWithCompany as jest.Mock).mockImplementation(async () => {
    await loadPermissionsForRequest(actor.tenantId)
    return session
  })

  return { actor, session }
}

async function refreshPermissions(tenantId: string) {
  invalidatePermissionCache(tenantId)
  expect(await loadPermissionsForRequest(tenantId)).toBe(true)
}

async function readEffectivePermissions(): Promise<{ status: number; body: EffectivePermissionsBody }> {
  const response = await getEffectivePermissions()
  const body = (await response.json()) as EffectivePermissionsBody
  return { status: response.status, body }
}

async function assertCustomCashierIdentity(actor: DbActor, session: CompanySession) {
  expect(actor.role).toBe('cashier')
  expect(actor.customRoleId).not.toBeNull()
  expect(actor.customBaseRole).toBe('cashier')
  expect(session.user.isOwner).toBe(false)
  await refreshPermissions(actor.tenantId)
  expect(sessionEffectiveRole(session)).toBe('cashier')
}

it('reports canRecordRestaurantPickup as true for the custom cashier before takeRestaurantOrders is withdrawn', async () => {
  const tenantA = fixture.a.tenantId
  const { actor, session } = await signInAs(tenantA, fixture.roles[0].granted)
  await assertCustomCashierIdentity(actor, session)

  const result = await readEffectivePermissions()

  expect(result.status).toBe(200)
  expect(logError).not.toHaveBeenCalled()
  expect(result.body.permissions.takeRestaurantOrders).toBe(true)
  expect(result.body.permissions.manageRestaurantOrders).toBe(true)
  expect(result.body.allowedOrderTypes).toEqual([...RESTAURANT_ORDER_TYPES])
  expect(result.body.canRecordRestaurantPickup).toBe(true)
})

it('flips canRecordRestaurantPickup to false after withdrawing takeRestaurantOrders for the same custom cashier while keeping manageRestaurantOrders fixed and tenant B unaffected', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const { actor: actorA, session: sessionA } = await signInAs(tenantA, fixture.roles[0].granted)
  await assertCustomCashierIdentity(actorA, sessionA)
  const customRoleIdA = actorA.customRoleId
  if (!customRoleIdA) {
    throw new Error('Expected fixture.roles[0].granted to reference a custom role')
  }

  const before = await readEffectivePermissions()
  expect(before.status).toBe(200)
  expect(logError).not.toHaveBeenCalled()
  expect(before.body.permissions.takeRestaurantOrders).toBe(true)
  expect(before.body.permissions.manageRestaurantOrders).toBe(true)
  expect(before.body.allowedOrderTypes).toEqual([...RESTAURANT_ORDER_TYPES])

  try {
    await pg.query(
      `insert into role_permission_overrides (tenant_id, custom_role_id, permission_key, is_granted)
       values ($1, $2, 'takeRestaurantOrders', false)`,
      [tenantA, customRoleIdA],
    )
    await refreshPermissions(tenantA)
    expect(sessionEffectiveRole(sessionA)).toBe('cashier')

    const after = await readEffectivePermissions()
    expect(after.status).toBe(200)
    expect(logError).not.toHaveBeenCalled()
    expect(after.body.permissions.takeRestaurantOrders).toBe(false)
    expect(after.body.permissions.manageRestaurantOrders).toBe(before.body.permissions.manageRestaurantOrders)
    expect(after.body.permissions.manageRestaurantOrders).toBe(true)
    expect(after.body.allowedOrderTypes).toEqual([])

    const { actor: actorB, session: sessionB } = await signInAs(tenantB, fixture.roles[1].granted)
    await assertCustomCashierIdentity(actorB, sessionB)
    const tenantBResult = await readEffectivePermissions()
    expect(tenantBResult.status).toBe(200)
    expect(logError).not.toHaveBeenCalled()
    expect(tenantBResult.body.permissions.takeRestaurantOrders).toBe(true)
    expect(tenantBResult.body.permissions.manageRestaurantOrders).toBe(true)
    expect(tenantBResult.body.allowedOrderTypes).toEqual([...RESTAURANT_ORDER_TYPES])

    expect(after.body.canRecordRestaurantPickup).toBe(false)
    expect(tenantBResult.body.canRecordRestaurantPickup).toBe(true)
  } finally {
    await pg.query(
      `delete from role_permission_overrides
        where tenant_id = $1 and custom_role_id = $2 and permission_key = 'takeRestaurantOrders'`,
      [tenantA, customRoleIdA],
    )
  }
})

const o1Cases: ReadonlyArray<readonly [SeededRole, string, boolean, boolean, boolean, boolean, readonly string[]]> = [
  ['owner', 'owner', false, true, true, true, [...RESTAURANT_ORDER_TYPES]],
  ['manager', 'manager', false, true, true, true, [...RESTAURANT_ORDER_TYPES]],
  ['cashier', 'cashier', false, true, false, true, [...RESTAURANT_ORDER_TYPES]],
  ['chef', 'chef', false, true, true, false, [...RESTAURANT_ORDER_TYPES]],
  ['waiter', 'waiter', false, true, true, false, ['dine_in', 'drive_through']],
  ['denied', 'chef', true, true, false, false, [...RESTAURANT_ORDER_TYPES]],
]

it.each(o1Cases)(
  'applies O1 canRecordRestaurantPickup eligibility for seeded %s actor',
  async (roleKey, expectedEffectiveRole, expectsCustomRole, expectedTake, expectedManage, expectedPickup, expectedTypes) => {
    const { actor, session } = await signInAs(fixture.a.tenantId, fixture.roles[0][roleKey])
    expect(actor.role).toBe(expectedEffectiveRole)
    if (expectsCustomRole) {
      expect(actor.customRoleId).not.toBeNull()
      expect(actor.customBaseRole).toBe(expectedEffectiveRole)
    } else {
      expect(actor.customRoleId).toBeNull()
    }
    expect(session.user.isOwner).toBe(roleKey === 'owner')

    await refreshPermissions(actor.tenantId)
    expect(sessionEffectiveRole(session)).toBe(expectedEffectiveRole)

    const result = await readEffectivePermissions()
    expect(result.status).toBe(200)
    expect(logError).not.toHaveBeenCalled()
    expect(result.body.permissions.takeRestaurantOrders).toBe(expectedTake)
    expect(result.body.permissions.manageRestaurantOrders).toBe(expectedManage)
    expect(result.body.allowedOrderTypes).toEqual(expectedTypes)
    expect(result.body.canRecordRestaurantPickup).toBe(expectedPickup)
  },
)
