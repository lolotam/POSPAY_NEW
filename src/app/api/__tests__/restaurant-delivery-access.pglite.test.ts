/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantDeliveryFixture, type FixtureRole } from '@/lib/db/test-support/restaurant-delivery-fixture'
import { authWithCompany } from '@/lib/auth'
import {
  invalidatePermissionCache,
  loadPermissionsForRequest,
  resetPermissionCacheForTests,
} from '@/lib/auth/permission-cache'
import { resetPermissionOverrides } from '@/lib/auth/roles'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import {
  canConfigureDelivery,
  canHandleDelivery,
  canOverrideDelivery,
  canTakeDelivery,
  deliveryCapabilities,
  freshDeliveryConfigureAuthority,
  freshDeliveryOverrideAuthority,
} from '@/lib/pos/delivery/access'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { GET } from '@/app/api/role-permissions/effective/route'

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantDeliveryFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

type DeliverySession = NonNullable<Parameters<typeof canConfigureDelivery>[0]>

function sessionFor(
  user: FixtureRole,
  tenantId: string,
  options: {
    role?: string
    customRoleId?: string | null
    businessType?: string
    omitTenant?: boolean
  } = {},
): DeliverySession {
  const role = options.role ?? user.role
  const userFields: Record<string, unknown> = {
    id: user.id,
    role,
    customRoleId: options.customRoleId ?? null,
    businessType: options.businessType ?? 'restaurant',
    mode: 'company',
    isOwner: role === 'owner',
  }
  if (!options.omitTenant) {
    userFields.tenantId = tenantId
    userFields.tenantSlug = 'delivery-a'
  }
  return { user: userFields } as unknown as DeliverySession
}

async function refresh(tenantId: string): Promise<void> {
  invalidatePermissionCache(tenantId)
  expect(await loadPermissionsForRequest(tenantId)).toBe(true)
}

async function setOverride(
  tenantId: string,
  role: string,
  permission: string,
  granted: boolean,
): Promise<void> {
  await pg.query(
    'delete from role_permission_overrides where tenant_id=$1 and role=$2 and permission_key=$3',
    [tenantId, role, permission],
  )
  await pg.query(
    "insert into role_permission_overrides (tenant_id, role, permission_key, is_granted) values ($1, $2, $3, $4)",
    [tenantId, role, permission, granted],
  )
  await refresh(tenantId)
}

async function createCustomRole(
  tenantId: string,
  baseRole: string,
  userId: string,
  overrides: [string, boolean][],
): Promise<string> {
  const slug = 'custom-' + crypto.randomUUID().slice(0, 8)
  const { rows: [role] } = await pg.query<{ id: string }>(
    'insert into custom_roles (tenant_id, name, slug, base_role) values ($1, $2, $3, $4) returning id',
    [tenantId, slug, slug, baseRole],
  )
  await pg.query(
    'update users set custom_role_id=$1 where tenant_id=$2 and id=$3',
    [role.id, tenantId, userId],
  )
  for (const [permission, granted] of overrides) {
    await pg.query(
      'insert into role_permission_overrides (tenant_id, custom_role_id, permission_key, is_granted) values ($1, $2, $3, $4)',
      [tenantId, role.id, permission, granted],
    )
  }
  await refresh(tenantId)
  return role.id
}

beforeEach(async () => {
  resetPermissionCacheForTests()
  resetPermissionOverrides()
  jest.clearAllMocks()
  const tenants = [f.a.tenantId, f.b.tenantId]
  await pg.query('update users set custom_role_id=null where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from role_permission_overrides where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from custom_roles where tenant_id = any($1::uuid[])', [tenants])
  await refresh(f.a.tenantId)
  await refresh(f.b.tenantId)
})

describe('delivery access capabilities', () => {
  it('resolves role defaults for delivery configuration, overrides and handling', () => {
    const owner = sessionFor(f.ownerA, f.a.tenantId)
    expect(deliveryCapabilities(owner)).toEqual({ canConfigureDelivery: true, canOverrideDelivery: true })
    expect(canTakeDelivery(owner)).toBe(true)
    expect(canHandleDelivery(owner)).toBe(true)

    const manager = sessionFor(f.managerA, f.a.tenantId)
    expect(deliveryCapabilities(manager)).toEqual({ canConfigureDelivery: true, canOverrideDelivery: true })
    expect(canTakeDelivery(manager)).toBe(true)
    expect(canHandleDelivery(manager)).toBe(true)

    const cashier = sessionFor(f.cashierA, f.a.tenantId)
    expect(deliveryCapabilities(cashier)).toEqual({ canConfigureDelivery: false, canOverrideDelivery: false })
    expect(canTakeDelivery(cashier)).toBe(true)
    expect(canHandleDelivery(cashier)).toBe(false)

    const waiter = sessionFor(f.waiterA, f.a.tenantId)
    expect(deliveryCapabilities(waiter)).toEqual({ canConfigureDelivery: false, canOverrideDelivery: false })
    expect(canTakeDelivery(waiter)).toBe(false)
    expect(canHandleDelivery(waiter)).toBe(false)

    const chef = sessionFor(f.chefA, f.a.tenantId)
    expect(deliveryCapabilities(chef)).toEqual({ canConfigureDelivery: false, canOverrideDelivery: false })
    expect(canTakeDelivery(chef)).toBe(true)
    expect(canHandleDelivery(chef)).toBe(true)

    const salesManager = sessionFor(f.managerA, f.a.tenantId, { role: 'sales_manager' })
    expect(deliveryCapabilities(salesManager)).toEqual({ canConfigureDelivery: false, canOverrideDelivery: false })
    expect(canTakeDelivery(salesManager)).toBe(false)
    expect(canHandleDelivery(salesManager)).toBe(false)
  })

  it('honours revocations, explicit grants and the unconditional owner', async () => {
    await setOverride(f.a.tenantId, 'manager', 'manageRestaurantOrders', false)
    let manager = sessionFor(f.managerA, f.a.tenantId)
    expect(canConfigureDelivery(manager)).toBe(false)
    expect(canOverrideDelivery(manager)).toBe(true)

    await setOverride(f.a.tenantId, 'manager', 'overrideDeliveryRules', false)
    manager = sessionFor(f.managerA, f.a.tenantId)
    expect(canOverrideDelivery(manager)).toBe(false)

    await setOverride(f.a.tenantId, 'owner', 'manageRestaurantOrders', false)
    await setOverride(f.a.tenantId, 'owner', 'overrideDeliveryRules', false)
    const owner = sessionFor(f.ownerA, f.a.tenantId)
    expect(canConfigureDelivery(owner)).toBe(true)
    expect(canOverrideDelivery(owner)).toBe(true)

    await setOverride(f.a.tenantId, 'cashier', 'overrideDeliveryRules', true)
    let cashier = sessionFor(f.cashierA, f.a.tenantId)
    expect(canOverrideDelivery(cashier)).toBe(true)
    expect(canConfigureDelivery(cashier)).toBe(false)

    await setOverride(f.a.tenantId, 'cashier', 'takeRestaurantOrders', false)
    cashier = sessionFor(f.cashierA, f.a.tenantId)
    expect(canOverrideDelivery(cashier)).toBe(false)

    await setOverride(f.a.tenantId, 'cashier', 'takeRestaurantOrders', true)
    await setOverride(f.a.tenantId, 'cashier', 'overrideDeliveryRules', false)
    cashier = sessionFor(f.cashierA, f.a.tenantId)
    expect(canOverrideDelivery(cashier)).toBe(false)

    await setOverride(f.a.tenantId, 'waiter', 'overrideDeliveryRules', true)
    await setOverride(f.a.tenantId, 'waiter', 'takeRestaurantOrders', true)
    const waiter = sessionFor(f.waiterA, f.a.tenantId)
    expect(canOverrideDelivery(waiter)).toBe(false)
    expect(canTakeDelivery(waiter)).toBe(false)

    await setOverride(f.a.tenantId, 'chef', 'overrideDeliveryRules', true)
    let chef = sessionFor(f.chefA, f.a.tenantId)
    expect(canOverrideDelivery(chef)).toBe(true)
    expect(canHandleDelivery(chef)).toBe(true)

    await setOverride(f.a.tenantId, 'chef', 'takeRestaurantOrders', false)
    chef = sessionFor(f.chefA, f.a.tenantId)
    expect(canOverrideDelivery(chef)).toBe(false)
    expect(canHandleDelivery(chef)).toBe(true)
  })

  it('resolves custom roles from their base role and custom grants', async () => {
    let customId = await createCustomRole(f.a.tenantId, 'manager', f.cashierA.id, [])
    let session = sessionFor(f.cashierA, f.a.tenantId, { role: 'cashier', customRoleId: customId })
    expect(canConfigureDelivery(session)).toBe(true)
    expect(canOverrideDelivery(session)).toBe(true)

    customId = await createCustomRole(f.a.tenantId, 'manager', f.cashierA.id, [
      ['manageRestaurantOrders', false],
    ])
    session = sessionFor(f.cashierA, f.a.tenantId, { role: 'cashier', customRoleId: customId })
    expect(canConfigureDelivery(session)).toBe(false)
    expect(canOverrideDelivery(session)).toBe(true)

    customId = await createCustomRole(f.a.tenantId, 'cashier', f.cashierA.id, [
      ['overrideDeliveryRules', true],
    ])
    session = sessionFor(f.cashierA, f.a.tenantId, { role: 'cashier', customRoleId: customId })
    expect(canConfigureDelivery(session)).toBe(false)
    expect(canOverrideDelivery(session)).toBe(true)

    customId = await createCustomRole(f.a.tenantId, 'waiter', f.waiterA.id, [
      ['overrideDeliveryRules', true],
      ['takeRestaurantOrders', true],
    ])
    session = sessionFor(f.waiterA, f.a.tenantId, { role: 'waiter', customRoleId: customId })
    expect(canOverrideDelivery(session)).toBe(false)
  })

  it('denies the delivery capabilities outside a restaurant company or without company identity', async () => {
    const retail = sessionFor(f.ownerA, f.a.tenantId, { businessType: 'retail' })
    expect(deliveryCapabilities(retail)).toEqual({ canConfigureDelivery: false, canOverrideDelivery: false })
    expect(canTakeDelivery(retail)).toBe(false)
    expect(canHandleDelivery(retail)).toBe(false)

    const noTenant = sessionFor(f.ownerA, f.a.tenantId, { omitTenant: true })
    expect(deliveryCapabilities(noTenant)).toEqual({ canConfigureDelivery: false, canOverrideDelivery: false })
    expect(canTakeDelivery(noTenant)).toBe(false)
    expect(canHandleDelivery(noTenant)).toBe(false)

    ;(authWithCompany as jest.Mock).mockResolvedValue(retail)
    const response = await GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      canConfigureDelivery: false,
      canOverrideDelivery: false,
    })
  })

  it('returns server-computed delivery capabilities on the effective permissions API', async () => {
    async function effective(session: DeliverySession) {
      ;(authWithCompany as jest.Mock).mockResolvedValue(session)
      const response = await GET()
      expect(response.status).toBe(200)
      return response.json()
    }

    const owner = await effective(sessionFor(f.ownerA, f.a.tenantId))
    expect(owner).toMatchObject({
      canConfigureDelivery: true,
      canOverrideDelivery: true,
      canDispatchDelivery: true,
    })
    expect(owner.allowedOrderTypes).toEqual(expect.arrayContaining(['delivery']))
    expect(owner.permissions.overrideDeliveryRules).toBe(true)

    const manager = await effective(sessionFor(f.managerA, f.a.tenantId))
    expect(manager).toMatchObject({
      canConfigureDelivery: true,
      canOverrideDelivery: true,
      canDispatchDelivery: true,
    })

    const cashier = await effective(sessionFor(f.cashierA, f.a.tenantId))
    expect(cashier).toMatchObject({
      canConfigureDelivery: false,
      canOverrideDelivery: false,
      canDispatchDelivery: true,
    })
    expect(cashier.permissions.manageRestaurantOrders).toBe(false)
    expect(cashier.allowedOrderTypes).toEqual(expect.arrayContaining(['delivery']))

    await setOverride(f.a.tenantId, 'cashier', 'overrideDeliveryRules', true)
    const grantedCashier = await effective(sessionFor(f.cashierA, f.a.tenantId))
    expect(grantedCashier).toMatchObject({
      canConfigureDelivery: false,
      canOverrideDelivery: true,
      canDispatchDelivery: true,
    })
    expect(grantedCashier.permissions.manageRestaurantOrders).toBe(false)
    expect(grantedCashier.permissions.overrideDeliveryRules).toBe(true)

    await setOverride(f.a.tenantId, 'sales_manager', 'takeRestaurantOrders', true)
    await setOverride(f.a.tenantId, 'sales_manager', 'manageRestaurantOrders', true)
    await setOverride(f.a.tenantId, 'sales_manager', 'overrideDeliveryRules', true)
    const salesManager = await effective(sessionFor(f.managerA, f.a.tenantId, { role: 'sales_manager' }))
    expect(salesManager).toMatchObject({
      canConfigureDelivery: false,
      canOverrideDelivery: false,
      canDispatchDelivery: false,
      allowedOrderTypes: [],
    })
  })

  it('answers 503 for non-owners while overrides are unknown and keeps the owner capabilities', async () => {
    invalidatePermissionCache(f.a.tenantId)
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionFor(f.managerA, f.a.tenantId))
    let response = await GET()
    expect(response.status).toBe(503)

    const manager = sessionFor(f.managerA, f.a.tenantId)
    expect(canConfigureDelivery(manager)).toBe(false)
    expect(canOverrideDelivery(manager)).toBe(false)
    expect(canTakeDelivery(manager)).toBe(false)

    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionFor(f.ownerA, f.a.tenantId))
    response = await GET()
    expect(response.status).toBe(200)
    const ownerBody = await response.json()
    expect(ownerBody).toMatchObject({
      canConfigureDelivery: true,
      canOverrideDelivery: true,
      canDispatchDelivery: true,
    })
    expect(ownerBody.permissions.manageRestaurantOrders).toBe(true)

    await refresh(f.a.tenantId)
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionFor(f.managerA, f.a.tenantId))
    response = await GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      canConfigureDelivery: true,
      canOverrideDelivery: true,
    })
  })
})

describe('fresh transactional delivery authority', () => {
  function configure(session: DeliverySession) {
    return withTenantTransaction(
      session as unknown as Parameters<typeof withTenantTransaction>[0],
      (tx) => freshDeliveryConfigureAuthority(tx, session),
    )
  }

  function override(session: DeliverySession) {
    return withTenantTransaction(
      session as unknown as Parameters<typeof withTenantTransaction>[0],
      (tx) => freshDeliveryOverrideAuthority(tx, session),
    )
  }

  it('grants manager configuration and refuses revoked, unauthorized and chef configuration', async () => {
    expect(await configure(sessionFor(f.managerA, f.a.tenantId))).toMatchObject({
      kind: 'granted',
      permission: 'manageRestaurantOrders',
      role: 'manager',
    })
    expect(await configure(sessionFor(f.cashierA, f.a.tenantId))).toMatchObject({
      kind: 'refused',
      code: 'PERMISSION_NOT_HELD',
    })
    expect(await configure(sessionFor(f.chefA, f.a.tenantId))).toMatchObject({
      kind: 'refused',
      code: 'DELIVERY_SETTINGS_FORBIDDEN',
    })

    await setOverride(f.a.tenantId, 'manager', 'manageRestaurantOrders', false)
    expect(await configure(sessionFor(f.managerA, f.a.tenantId))).toMatchObject({
      kind: 'refused',
      code: 'PERMISSION_NOT_HELD',
    })

    await setOverride(f.a.tenantId, 'owner', 'manageRestaurantOrders', false)
    expect(await configure(sessionFor(f.ownerA, f.a.tenantId))).toMatchObject({
      kind: 'granted',
      role: 'owner',
    })
  })

  it('grants explicit cashier override, refuses waiter delivery override and honours custom base roles', async () => {
    expect(await override(sessionFor(f.cashierA, f.a.tenantId))).toMatchObject({
      kind: 'refused',
      code: 'PERMISSION_NOT_HELD',
    })

    await setOverride(f.a.tenantId, 'cashier', 'overrideDeliveryRules', true)
    expect(await override(sessionFor(f.cashierA, f.a.tenantId))).toMatchObject({
      kind: 'granted',
      permission: 'overrideDeliveryRules',
      role: 'cashier',
    })

    await setOverride(f.a.tenantId, 'waiter', 'overrideDeliveryRules', true)
    await setOverride(f.a.tenantId, 'waiter', 'takeRestaurantOrders', true)
    expect(await override(sessionFor(f.waiterA, f.a.tenantId))).toMatchObject({
      kind: 'refused',
      code: 'DELIVERY_OVERRIDE_FORBIDDEN',
    })

    let customId = await createCustomRole(f.a.tenantId, 'manager', f.cashierA.id, [])
    let session = sessionFor(f.cashierA, f.a.tenantId, { role: 'cashier', customRoleId: customId })
    expect(await configure(session)).toMatchObject({
      kind: 'granted',
      role: 'manager',
    })

    customId = await createCustomRole(f.a.tenantId, 'manager', f.cashierA.id, [
      ['manageRestaurantOrders', false],
    ])
    session = sessionFor(f.cashierA, f.a.tenantId, { role: 'cashier', customRoleId: customId })
    expect(await configure(session)).toMatchObject({
      kind: 'refused',
      code: 'PERMISSION_NOT_HELD',
    })
  })

  it('refuses delivery authority outside restaurant companies', async () => {
    const retail = sessionFor(f.ownerA, f.a.tenantId, { businessType: 'retail' })
    expect(await configure(retail)).toMatchObject({
      kind: 'refused',
      code: 'DELIVERY_SETTINGS_FORBIDDEN',
    })
    expect(await override(retail)).toMatchObject({
      kind: 'refused',
      code: 'DELIVERY_OVERRIDE_FORBIDDEN',
    })
  })
})
