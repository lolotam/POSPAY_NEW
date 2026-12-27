/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'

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
  get resolveUserIdRequired() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired },
  get resolveUserId() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserId },
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
}))

import { authWithCompany, type CompanySession } from '@/lib/auth'
import {
  invalidatePermissionCache,
  loadPermissionsForRequest,
  resetPermissionCacheForTests,
} from '@/lib/auth/permission-cache'
import { resetPermissionOverrides } from '@/lib/auth/roles'
import { __resetAppRoleCheckForTests, withTenantTransaction } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  seedDeliveryPlatformFixture,
  seedPlatformCatalog,
  type DeliveryPlatformCatalog,
  type DeliveryPlatformFixture,
} from '@/lib/db/test-support/delivery-platform-fixture'
import {
  freshDeliveryPlatformAuthority,
  type DeliveryPlatformAccess,
  type DeliveryPlatformAction,
} from '@/lib/pos/delivery-platform-access'
import { GET as GETEffective } from '@/app/api/role-permissions/effective/route'
import { GET as GETAvailable } from '@/app/api/restaurant/delivery-platforms/available/route'

const oldRole = process.env.DATABASE_APP_ROLE
let f: DeliveryPlatformFixture
let catalog: DeliveryPlatformCatalog
let systemManagerId: string
let accountsManagerId: string
const mockAuthWithCompany = jest.mocked(authWithCompany)

type FixtureRoleLike = {
  id: string
  role: string
  customRoleId?: string | null
}

const OWNER: DeliveryPlatformAccess = {
  configure: true,
  takeOrders: true,
  settle: true,
  prepare: true,
  cancelSubmitted: true,
  refund: true,
  void: true,
  viewCommercialReports: true,
}

const MANAGER: DeliveryPlatformAccess = { ...OWNER, configure: false }
const CASHIER: DeliveryPlatformAccess = {
  configure: false,
  takeOrders: true,
  settle: true,
  prepare: false,
  cancelSubmitted: false,
  refund: false,
  void: false,
  viewCommercialReports: false,
}
const KITCHEN_ONLY: DeliveryPlatformAccess = {
  configure: false,
  takeOrders: false,
  settle: false,
  prepare: true,
  cancelSubmitted: false,
  refund: false,
  void: false,
  viewCommercialReports: false,
}
const NONE: DeliveryPlatformAccess = {
  configure: false,
  takeOrders: false,
  settle: false,
  prepare: false,
  cancelSubmitted: false,
  refund: false,
  void: false,
  viewCommercialReports: false,
}

function sessionFor(
  tenantId: string,
  tenantSlug: string,
  user: FixtureRoleLike,
  options: {
    role?: string
    customRoleId?: string | null
    businessType?: string
    accountId?: string | null
  } = {},
): CompanySession {
  const role = options.role ?? user.role
  const customRoleId = options.customRoleId === undefined ? null : options.customRoleId
  return {
    user: {
      id: user.id,
      accountId: options.accountId ?? null,
      email: `${user.id}@example.test`,
      name: 'Platform permissions user',
      role,
      customRoleId,
      tenantId,
      tenantSlug,
      tenantName: tenantSlug,
      businessType: options.businessType ?? 'restaurant',
      aiEnabled: false,
      isOwner: role === 'owner' && !customRoleId,
      isSuperAdmin: false,
      mode: 'company',
    },
  }
}

function asUser(
  tenant: { tenantId: string; slug: string },
  user: FixtureRoleLike,
  options: Parameters<typeof sessionFor>[3] = {},
) {
  const session = sessionFor(tenant.tenantId, tenant.slug, user, options)
  mockAuthWithCompany.mockResolvedValue(session)
  return session
}

async function refreshPermissions(tenantId: string) {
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
    'delete from role_permission_overrides where tenant_id=$1 and role=$2::user_role and permission_key=$3',
    [tenantId, role, permission],
  )
  await pg.query(
    'insert into role_permission_overrides (tenant_id, role, permission_key, is_granted) values ($1, $2::user_role, $3, $4)',
    [tenantId, role, permission, granted],
  )
  await refreshPermissions(tenantId)
}

async function createCustomRole(
  tenantId: string,
  baseRole: string,
  userId: string,
  permissions: Record<string, boolean> = {},
): Promise<string> {
  const slug = `platform-role-${crypto.randomUUID().slice(0, 8)}`
  const roleId = (await pg.query<{ id: string }>(
    'insert into custom_roles (tenant_id, name, slug, base_role) values ($1, $2, $3, $4) returning id',
    [tenantId, slug, slug, baseRole],
  )).rows[0].id
  await pg.query('update users set custom_role_id=$1 where tenant_id=$2 and id=$3', [
    roleId,
    tenantId,
    userId,
  ])
  for (const [permission, granted] of Object.entries(permissions)) {
    await pg.query(
      `insert into role_permission_overrides (tenant_id, custom_role_id, permission_key, is_granted)
       values ($1, $2, $3, $4)`,
      [tenantId, roleId, permission, granted],
    )
  }
  await refreshPermissions(tenantId)
  return roleId
}

async function effectiveAs(
  tenant: { tenantId: string; slug: string },
  user: FixtureRoleLike,
  options: Parameters<typeof sessionFor>[3] = {},
) {
  asUser(tenant, user, options)
  return GETEffective()
}

async function expectEffectiveAccess(
  response: Response,
  expected: DeliveryPlatformAccess,
): Promise<Record<string, unknown>> {
  expect(response.status).toBe(200)
  const body = await response.json() as Record<string, unknown>
  const permissions = body.permissions
  expect(permissions).not.toBeNull()
  expect(typeof permissions).toBe('object')
  expect(Array.isArray(permissions)).toBe(false)
  const permissionRecord = permissions as Record<string, unknown>
  for (const field of [
    'manageSettings',
    'takeRestaurantOrders',
    'createSales',
    'manageRestaurantOrders',
    'processReturns',
    'voidSales',
    'viewReports',
  ] as const) {
    expect(typeof permissionRecord[field]).toBe('boolean')
  }
  expect(Array.isArray(body.allowedOrderTypes)).toBe(true)
  expect(typeof body.canDispatchDelivery).toBe('boolean')
  expect(body.deliveryPlatformAccess).toEqual(expected)
  const access = body.deliveryPlatformAccess as Record<string, unknown>
  expect(Object.keys(access).sort()).toEqual([
    'cancelSubmitted',
    'configure',
    'prepare',
    'refund',
    'settle',
    'takeOrders',
    'viewCommercialReports',
    'void',
  ])
  expect(JSON.stringify(access)).not.toMatch(/commission|bps|rate|catalog|branch|price/i)
  return body
}

function availableRequest(branchId: string) {
  return GETAvailable(
    new NextRequest(
      `http://localhost/api/restaurant/delivery-platforms/available?branchId=${branchId}`,
    ),
  )
}

function availableQuery(search: string) {
  return GETAvailable(
    new NextRequest(`http://localhost/api/restaurant/delivery-platforms/available${search}`),
  )
}

async function fresh(
  session: ReturnType<typeof sessionFor>,
  action: DeliveryPlatformAction,
) {
  return withTenantTransaction(
    session as unknown as Parameters<typeof withTenantTransaction>[0],
    (tx) => freshDeliveryPlatformAuthority(tx, session, action),
  )
}

async function resetDatabase(): Promise<void> {
  const tenants = [f.a.tenantId, f.b.tenantId]
  await pg.query('delete from activity_logs where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from restaurant_delivery_platform_branches where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from restaurant_delivery_platforms where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from role_permission_overrides where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('update users set custom_role_id=null where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from custom_roles where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from module_access where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from user_scopes where tenant_id = any($1::uuid[])', [tenants])

  for (const tenant of [f.a, f.b]) {
    await pg.query(
      `insert into user_scopes (tenant_id, user_id, branch_id)
       values ($1, $2, $4), ($1, $3, $4)`,
      [tenant.tenantId, tenant.roles.scopedManager.id, tenant.roles.scopedReportUser.id, tenant.branches.first.branchId],
    )
  }

  await pg.query("update tenants set business_type='restaurant' where id = any($1::uuid[])", [tenants])
  await pg.query(
    "update activities set is_active=true, business_type='restaurant' where tenant_id = any($1::uuid[])",
    [tenants],
  )
  await pg.query('update branches set is_active=true where tenant_id = any($1::uuid[])', [tenants])

  const roles: Array<[string, string, string, 'company' | 'scoped']> = []
  for (const tenant of [f.a, f.b]) {
    roles.push(
      [tenant.tenantId, tenant.roles.owner.id, tenant.roles.owner.role, 'company'],
      [tenant.tenantId, tenant.roles.manager.id, tenant.roles.manager.role, 'company'],
      [tenant.tenantId, tenant.roles.scopedManager.id, tenant.roles.scopedManager.role, 'scoped'],
      [tenant.tenantId, tenant.roles.cashier.id, tenant.roles.cashier.role, 'company'],
      [tenant.tenantId, tenant.roles.chef.id, tenant.roles.chef.role, 'company'],
      [tenant.tenantId, tenant.roles.waiter.id, tenant.roles.waiter.role, 'company'],
      [tenant.tenantId, tenant.roles.customCashier.id, tenant.roles.customCashier.role, 'company'],
      [tenant.tenantId, tenant.roles.scopedReportUser.id, tenant.roles.scopedReportUser.role, 'scoped'],
    )
  }
  roles.push(
    [f.a.tenantId, systemManagerId, 'system_manager', 'company'],
    [f.a.tenantId, accountsManagerId, 'accounts_manager', 'company'],
  )
  for (const [tenantId, userId, role, accessMode] of roles) {
    await pg.query(
      'update users set role=$2, access_mode=$3, is_active=true, custom_role_id=null where tenant_id=$1 and id=$4',
      [tenantId, role, accessMode, userId],
    )
  }

  await pg.query('update accounting_settings set platform_clearing_account_id=null where tenant_id = any($1::uuid[])', [tenants])
  catalog = await seedPlatformCatalog(pg, f)

  resetPermissionCacheForTests()
  resetPermissionOverrides()
  expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
  expect(await loadPermissionsForRequest(f.b.tenantId)).toBe(true)
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedDeliveryPlatformFixture(pg, '-s2permissions')

  systemManagerId = (await pg.query<{ id: string }>(
    `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
     values ($1, 'Platform system manager', $2, 'fixture', 'system_manager', 'company') returning id`,
    [f.a.tenantId, `platform-perm-system-${f.suffix}@example.test`],
  )).rows[0].id
  accountsManagerId = (await pg.query<{ id: string }>(
    `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
     values ($1, 'Platform accounts manager', $2, 'fixture', 'accounts_manager', 'company') returning id`,
    [f.a.tenantId, `platform-perm-accounts-${f.suffix}@example.test`],
  )).rows[0].id

  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
}, 120000)

beforeEach(async () => {
  jest.clearAllMocks()
  await resetDatabase()
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  __resetAppRoleCheckForTests()
  await pg?.close()
})

describe('delivery platform effective permissions API (T015b)', () => {
  it('returns the server-computed capability object for every base role in the matrix', async () => {
    const owner = await effectiveAs(f.a, f.a.roles.owner)
    const ownerBody = await expectEffectiveAccess(owner, OWNER)
    expect((ownerBody.permissions as Record<string, boolean>).manageSettings).toBe(true)

    await expectEffectiveAccess(
      await effectiveAs(f.a, f.a.roles.manager),
      MANAGER,
    )
    await expectEffectiveAccess(
      await effectiveAs(f.a, f.a.roles.cashier),
      CASHIER,
    )

    const chefBody = await expectEffectiveAccess(
      await effectiveAs(f.a, f.a.roles.chef),
      KITCHEN_ONLY,
    )
    expect(chefBody.allowedOrderTypes).toEqual(expect.arrayContaining(['delivery']))

    const waiterBody = await expectEffectiveAccess(
      await effectiveAs(f.a, f.a.roles.waiter),
      KITCHEN_ONLY,
    )
    expect(waiterBody.allowedOrderTypes).not.toContain('delivery')

    const systemBody = await expectEffectiveAccess(
      await effectiveAs(f.a, { id: systemManagerId, role: 'system_manager' }),
      NONE,
    )
    expect((systemBody.permissions as Record<string, boolean>).manageSettings).toBe(true)
    expect((systemBody.permissions as Record<string, boolean>).manageAccounting).toBe(false)

    await expectEffectiveAccess(
      await effectiveAs(f.a, { id: accountsManagerId, role: 'accounts_manager' }),
      NONE,
    )
  })

  it('applies overrides and custom roles without widening Q1 or crossing tenant caches', async () => {
    await setOverride(f.a.tenantId, 'manager', 'takeRestaurantOrders', false)
    await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.manager), {
      ...MANAGER,
      takeOrders: false,
      settle: false,
      cancelSubmitted: false,
    })

    await setOverride(f.a.tenantId, 'manager', 'viewReports', false)
    await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.manager), {
      ...MANAGER,
      takeOrders: false,
      settle: false,
      cancelSubmitted: false,
      viewCommercialReports: false,
    })

    await expectEffectiveAccess(await effectiveAs(f.b, f.b.roles.manager), MANAGER)

    await setOverride(f.a.tenantId, 'cashier', 'createSales', false)
    await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.cashier), {
      ...CASHIER,
      settle: false,
    })

    for (const [permission, granted] of [
      ['manageRestaurantOrders', true],
      ['manageSettings', true],
      ['processReturns', true],
      ['voidSales', true],
      ['viewReports', true],
      ['manageAccounting', true],
      ['takeRestaurantOrders', true],
    ] as const) {
      await setOverride(f.a.tenantId, 'cashier', permission, granted)
    }
    await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.cashier), {
      configure: false,
      takeOrders: true,
      settle: false,
      prepare: true,
      cancelSubmitted: true,
      refund: false,
      void: false,
      viewCommercialReports: false,
    })

    const cashierCustom = await createCustomRole(f.a.tenantId, 'cashier', f.a.roles.customCashier.id, {
      takeRestaurantOrders: false,
      createSales: true,
      manageRestaurantOrders: true,
      processReturns: true,
      voidSales: true,
      viewReports: true,
      manageSettings: true,
    })
    await expectEffectiveAccess(
      await effectiveAs(f.a, f.a.roles.customCashier, { role: 'cashier', customRoleId: cashierCustom }),
      {
        configure: false,
        takeOrders: false,
        settle: false,
        prepare: true,
        cancelSubmitted: false,
        refund: false,
        void: false,
        viewCommercialReports: false,
      },
    )

    const managerCustom = await createCustomRole(f.a.tenantId, 'manager', f.a.roles.customCashier.id, {
      viewReports: false,
    })
    const managerCustomDenied = await expectEffectiveAccess(
      await effectiveAs(f.a, f.a.roles.customCashier, { role: 'cashier', customRoleId: managerCustom }),
      {
        ...MANAGER,
        takeOrders: false,
        settle: false,
        cancelSubmitted: false,
        viewCommercialReports: false,
      },
    )
    expect((managerCustomDenied.permissions as Record<string, boolean>).takeRestaurantOrders).toBe(false)

    await setOverride(f.a.tenantId, 'manager', 'takeRestaurantOrders', true)
    const managerCustomAllowed = await expectEffectiveAccess(
      await effectiveAs(f.a, f.a.roles.customCashier, { role: 'cashier', customRoleId: managerCustom }),
      {
        ...MANAGER,
        viewCommercialReports: false,
      },
    )
    expect((managerCustomAllowed.permissions as Record<string, boolean>).takeRestaurantOrders).toBe(true)

    const ownerCustom = await createCustomRole(f.a.tenantId, 'owner', f.a.roles.owner.id)
    await expectEffectiveAccess(
      await effectiveAs(f.a, f.a.roles.owner, { role: 'owner', customRoleId: ownerCustom }),
      {
        ...OWNER,
        configure: false,
      },
    )

    await expectEffectiveAccess(await effectiveAs(f.b, f.b.roles.owner), OWNER)
  })

  it('fails effective permissions with 503 while overrides are unavailable and rechecks revocations', async () => {
    await setOverride(f.a.tenantId, 'manager', 'takeRestaurantOrders', false)
    await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.manager), {
      ...MANAGER,
      takeOrders: false,
      settle: false,
      cancelSubmitted: false,
    })

    await pg.query(
      `update role_permission_overrides set is_granted=true
        where tenant_id=$1 and role='manager'::user_role and permission_key='takeRestaurantOrders'`,
      [f.a.tenantId],
    )
    invalidatePermissionCache(f.a.tenantId)

    asUser(f.a, f.a.roles.manager)
    const unavailable = await GETEffective()
    expect(unavailable.status).toBe(503)

    asUser(f.a, f.a.roles.owner)
    const ownerAvailable = await GETEffective()
    expect(ownerAvailable.status).toBe(200)
    expect((await ownerAvailable.json()).deliveryPlatformAccess).toEqual(OWNER)

    expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
    await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.manager), MANAGER)

    await setOverride(f.a.tenantId, 'manager', 'viewReports', false)
    await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.manager), {
      ...MANAGER,
      viewCommercialReports: false,
    })
    await setOverride(f.a.tenantId, 'manager', 'viewReports', true)
    await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.manager), MANAGER)
  })
})

describe('fresh delivery platform authority in real tenant transactions (T015b)', () => {
  it('checks current owner identity, restaurant eligibility and tenant identity from the database', async () => {
    const ownerA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.owner)
    expect(await fresh(ownerA, 'configure')).toMatchObject({
      kind: 'granted',
      action: 'configure',
      role: 'owner',
      customRoleId: null,
    })

    const managerA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.manager)
    expect(await fresh(managerA, 'configure')).toMatchObject({
      kind: 'refused',
      action: 'configure',
      code: 'PERMISSION_NOT_HELD',
    })

    await setOverride(f.a.tenantId, 'manager', 'manageSettings', true)
    expect(await fresh(managerA, 'configure')).toMatchObject({
      kind: 'refused',
      action: 'configure',
      code: 'PLATFORM_SETTINGS_FORBIDDEN',
    })

    const customRoleId = await createCustomRole(f.a.tenantId, 'owner', f.a.roles.owner.id)
    const ownerWithCustomRole = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.owner, {
      role: 'owner',
      customRoleId,
    })
    expect(await fresh(ownerWithCustomRole, 'configure')).toMatchObject({
      kind: 'refused',
      action: 'configure',
      code: 'PLATFORM_SETTINGS_FORBIDDEN',
    })

    await pg.query('update users set custom_role_id=null where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a.roles.owner.id,
    ])
    await pg.query('update users set is_active=false where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a.roles.owner.id,
    ])
    expect(await fresh(ownerA, 'configure')).toMatchObject({
      kind: 'refused',
      action: 'configure',
      code: 'NO_ACTIVE_ACTOR',
    })
    await pg.query('update users set is_active=true where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a.roles.owner.id,
    ])

    const ownerInTenantB = sessionFor(f.b.tenantId, f.b.slug, f.a.roles.owner)
    expect(await fresh(ownerInTenantB, 'configure')).toMatchObject({
      kind: 'refused',
      action: 'configure',
      code: 'NO_ACTIVE_ACTOR',
    })

    await pg.query("update tenants set business_type='retail' where id=$1", [f.a.tenantId])
    expect(await fresh(ownerA, 'configure')).toMatchObject({
      kind: 'refused',
      action: 'configure',
      code: 'PLATFORM_INELIGIBLE',
    })
    await pg.query("update tenants set business_type='restaurant' where id=$1", [f.a.tenantId])
    expect(await fresh(ownerA, 'configure')).toMatchObject({ kind: 'granted' })
  })

  it('honours fresh grants, denials, role boundaries, modules and unreadable failures', async () => {
    const managerA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.manager)
    expect(await fresh(managerA, 'takeOrders')).toMatchObject({
      kind: 'granted',
      action: 'takeOrders',
      role: 'manager',
      customRoleId: null,
    })

    await setOverride(f.a.tenantId, 'manager', 'processReturns', false)
    expect(await fresh(managerA, 'refund')).toMatchObject({
      kind: 'refused',
      action: 'refund',
      code: 'PERMISSION_NOT_HELD',
    })
    await pg.query(
      `update role_permission_overrides set is_granted=true
        where tenant_id=$1 and role='manager'::user_role and permission_key='processReturns'`,
      [f.a.tenantId],
    )
    expect(await fresh(managerA, 'refund')).toMatchObject({
      kind: 'granted',
      action: 'refund',
      role: 'manager',
    })

    const cashierA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.cashier)
    expect(await fresh(cashierA, 'settle')).toMatchObject({
      kind: 'granted',
      action: 'settle',
      role: 'cashier',
    })
    await pg.query(
      `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
       values ($1, 'cashier'::user_role, 'createSales', false)`,
      [f.a.tenantId],
    )
    expect(await fresh(cashierA, 'settle')).toMatchObject({
      kind: 'refused',
      action: 'settle',
      code: 'PERMISSION_NOT_HELD',
    })

    const chefA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.chef)
    expect(await fresh(chefA, 'takeOrders')).toMatchObject({
      kind: 'refused',
      action: 'takeOrders',
      code: 'PLATFORM_ORDER_FORBIDDEN',
    })
    expect(await fresh(chefA, 'prepare')).toMatchObject({
      kind: 'granted',
      action: 'prepare',
      role: 'chef',
    })
    await pg.query(
      `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
       values ($1, 'chef'::user_role, 'processReturns', true)`,
      [f.a.tenantId],
    )
    expect(await fresh(chefA, 'refund')).toMatchObject({
      kind: 'refused',
      action: 'refund',
      code: 'PLATFORM_REFUND_FORBIDDEN',
    })

    const waiterA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.waiter)
    expect(await fresh(waiterA, 'takeOrders')).toMatchObject({
      kind: 'refused',
      action: 'takeOrders',
      code: 'ORDER_TYPE_NOT_ALLOWED',
    })

    await pg.query(
      `insert into module_access (tenant_id, module_key, role, is_enabled)
       values ($1, 'restaurant', 'manager'::user_role, false)`,
      [f.a.tenantId],
    )
    try {
      expect(await fresh(managerA, 'prepare')).toMatchObject({
        kind: 'refused',
        action: 'prepare',
        code: 'MODULE_DISABLED',
      })
      expect(await fresh(managerA, 'takeOrders')).toMatchObject({
        kind: 'refused',
        action: 'takeOrders',
        code: 'MODULE_DISABLED',
      })
    } finally {
      await pg.query('delete from module_access where tenant_id=$1', [f.a.tenantId])
    }

    const ownerA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.owner)
    await pg.query('revoke select on role_permission_overrides from app_user')
    try {
      expect(await fresh(ownerA, 'configure')).toMatchObject({
        kind: 'refused',
        action: 'configure',
        code: 'PERMISSION_UNREADABLE',
      })
    } finally {
      await pg.query('grant select on role_permission_overrides to app_user')
    }

    const systemManager = sessionFor(f.a.tenantId, f.a.slug, {
      id: systemManagerId,
      role: 'system_manager',
    })
    await setOverride(f.a.tenantId, 'system_manager', 'viewReports', true)
    expect(await fresh(systemManager, 'viewCommercialReports')).toMatchObject({
      kind: 'refused',
      action: 'viewCommercialReports',
      code: 'PLATFORM_REPORT_FORBIDDEN',
    })
  })

  it('denies revoked manager and cashier takeOrders while keeping waiter and chef boundaries', async () => {
    const managerA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.manager)
    const cashierA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.cashier)
    const waiterA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.waiter)
    const chefA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.chef)

    await setOverride(f.a.tenantId, 'manager', 'takeRestaurantOrders', false)
    await setOverride(f.a.tenantId, 'cashier', 'takeRestaurantOrders', false)
    try {
      for (const session of [managerA, cashierA]) {
        expect(await fresh(session, 'takeOrders')).toMatchObject({
          kind: 'refused',
          action: 'takeOrders',
          code: 'PERMISSION_NOT_HELD',
        })
      }
      expect(await fresh(waiterA, 'takeOrders')).toMatchObject({
        kind: 'refused',
        action: 'takeOrders',
        code: 'ORDER_TYPE_NOT_ALLOWED',
      })
      expect(await fresh(chefA, 'takeOrders')).toMatchObject({
        kind: 'refused',
        action: 'takeOrders',
        code: 'PLATFORM_ORDER_FORBIDDEN',
      })
    } finally {
      await setOverride(f.a.tenantId, 'manager', 'takeRestaurantOrders', true)
      await setOverride(f.a.tenantId, 'cashier', 'takeRestaurantOrders', true)
    }

    for (const session of [managerA, cashierA]) {
      expect(await fresh(session, 'takeOrders')).toMatchObject({
        kind: 'granted',
        action: 'takeOrders',
      })
    }
  })

  it('uses the fresh DB role for takeOrders, available and derived actions despite stale cached order rights', async () => {
    const waiterSession = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.waiter)
    const cashierSession = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.cashier)

    await pg.query(
      `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
       values ($1, 'cashier'::user_role, 'manageRestaurantOrders', true)`,
      [f.a.tenantId],
    )
    try {
      await pg.query(
        "update users set role='cashier' where tenant_id=$1 and id=$2",
        [f.a.tenantId, f.a.roles.waiter.id],
      )
      await pg.query(
        "update users set role='waiter' where tenant_id=$1 and id=$2",
        [f.a.tenantId, f.a.roles.cashier.id],
      )

      expect(await fresh(waiterSession, 'takeOrders')).toMatchObject({
        kind: 'granted',
        action: 'takeOrders',
        role: 'cashier',
      })
      expect(await fresh(waiterSession, 'settle')).toMatchObject({
        kind: 'granted',
        action: 'settle',
        role: 'cashier',
      })
      expect(await fresh(waiterSession, 'cancelSubmitted')).toMatchObject({
        kind: 'granted',
        action: 'cancelSubmitted',
        role: 'cashier',
      })

      asUser(f.a, f.a.roles.waiter)
      const available = await availableRequest(f.a1.branchId)
      expect(available.status).toBe(200)
      expect(await available.json()).toEqual(expect.arrayContaining([
        { id: catalog.platforms.aTalabat.id, name: 'Talabat' },
        { id: catalog.platforms.aDeliveroo.id, name: 'Deliveroo' },
      ]))

      expect(await fresh(cashierSession, 'takeOrders')).toMatchObject({
        kind: 'refused',
        action: 'takeOrders',
        code: 'ORDER_TYPE_NOT_ALLOWED',
      })
      expect(await fresh(cashierSession, 'settle')).toMatchObject({
        kind: 'refused',
        action: 'settle',
        code: 'ORDER_TYPE_NOT_ALLOWED',
      })
      expect(await fresh(cashierSession, 'cancelSubmitted')).toMatchObject({
        kind: 'refused',
        action: 'cancelSubmitted',
        code: 'ORDER_TYPE_NOT_ALLOWED',
      })

      asUser(f.a, f.a.roles.cashier)
      const revoked = await availableRequest(f.a1.branchId)
      expect(revoked.status).toBe(403)
      expect(await revoked.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
    } finally {
      await pg.query(
        "update users set role='waiter' where tenant_id=$1 and id=$2",
        [f.a.tenantId, f.a.roles.waiter.id],
      )
      await pg.query(
        "update users set role='cashier' where tenant_id=$1 and id=$2",
        [f.a.tenantId, f.a.roles.cashier.id],
      )
      await pg.query(
        `delete from role_permission_overrides
          where tenant_id=$1 and role='cashier'::user_role and permission_key='manageRestaurantOrders'`,
        [f.a.tenantId],
      )
    }
  })

  it('uses a fresh takeRestaurantOrders grant while the cache denies and refuses a stale allowed cache after revocation', async () => {
    const cashierSession = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.cashier)
    const managerSession = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.manager)

    await setOverride(f.a.tenantId, 'cashier', 'takeRestaurantOrders', false)
    await pg.query(
      `update role_permission_overrides set is_granted=true
        where tenant_id=$1 and role='cashier'::user_role and permission_key='takeRestaurantOrders'`,
      [f.a.tenantId],
    )
    await pg.query(
      `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
       values ($1, 'cashier'::user_role, 'manageRestaurantOrders', true)`,
      [f.a.tenantId],
    )
    await pg.query(
      `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
       values ($1, 'manager'::user_role, 'takeRestaurantOrders', false)`,
      [f.a.tenantId],
    )
    try {
      expect(await fresh(cashierSession, 'takeOrders')).toMatchObject({
        kind: 'granted',
        action: 'takeOrders',
        role: 'cashier',
      })
      expect(await fresh(cashierSession, 'settle')).toMatchObject({
        kind: 'granted',
        action: 'settle',
        role: 'cashier',
      })
      expect(await fresh(cashierSession, 'cancelSubmitted')).toMatchObject({
        kind: 'granted',
        action: 'cancelSubmitted',
        role: 'cashier',
      })

      asUser(f.a, f.a.roles.cashier)
      const available = await availableRequest(f.a1.branchId)
      expect(available.status).toBe(200)

      expect(await fresh(managerSession, 'takeOrders')).toMatchObject({
        kind: 'refused',
        action: 'takeOrders',
        code: 'PERMISSION_NOT_HELD',
      })
      expect(await fresh(managerSession, 'settle')).toMatchObject({
        kind: 'refused',
        action: 'settle',
        code: 'PERMISSION_NOT_HELD',
      })
      expect(await fresh(managerSession, 'cancelSubmitted')).toMatchObject({
        kind: 'refused',
        action: 'cancelSubmitted',
        code: 'PERMISSION_NOT_HELD',
      })

      asUser(f.a, f.a.roles.manager)
      const denied = await availableRequest(f.a1.branchId)
      expect(denied.status).toBe(403)
      expect(await denied.json()).toMatchObject({ code: 'PERMISSION_NOT_HELD' })
    } finally {
      await pg.query(
        `delete from role_permission_overrides
          where tenant_id=$1 and role='cashier'::user_role
            and permission_key in ('takeRestaurantOrders','manageRestaurantOrders')`,
        [f.a.tenantId],
      )
      await pg.query(
        `delete from role_permission_overrides
          where tenant_id=$1 and role='manager'::user_role and permission_key='takeRestaurantOrders'`,
        [f.a.tenantId],
      )
    }
  })

  it('maps missing or inactive account memberships and owner-based custom roles to closed authority', async () => {
    const accountId = (await pg.query<{ id: string }>(
      `insert into accounts (email, password_hash, full_name)
       values ($1, 'fixture', 'Platform Membership') returning id`,
      [`platform-membership-${f.suffix}-${crypto.randomUUID().slice(0, 8)}@example.test`],
    )).rows[0].id
    const memberUserId = (await pg.query<{ id: string }>(
      `insert into users (tenant_id, full_name, email, password_hash, role, access_mode, account_id)
       values ($1, 'Platform Membership Owner', $2, 'fixture', 'owner', 'company', $3) returning id`,
      [
        f.a.tenantId,
        `platform-member-${f.suffix}-${crypto.randomUUID().slice(0, 8)}@example.test`,
        accountId,
      ],
    )).rows[0].id

    try {
      const member = sessionFor(
        f.a.tenantId,
        f.a.slug,
        { id: memberUserId, role: 'owner' },
        { accountId },
      )
      expect(await fresh(member, 'configure')).toMatchObject({
        kind: 'refused',
        action: 'configure',
        code: 'NO_ACTIVE_ACTOR',
      })

      await pg.query(
        `insert into account_tenants (account_id, tenant_id, role, is_active)
         values ($1, $2, 'owner', false)`,
        [accountId, f.a.tenantId],
      )
      expect(await fresh(member, 'configure')).toMatchObject({
        kind: 'refused',
        action: 'configure',
        code: 'NO_ACTIVE_ACTOR',
      })

      await pg.query(
        'update account_tenants set is_active=true where account_id=$1 and tenant_id=$2',
        [accountId, f.a.tenantId],
      )
      expect(await fresh(member, 'configure')).toMatchObject({
        kind: 'granted',
        action: 'configure',
        role: 'owner',
      })
    } finally {
      await pg.query('delete from account_tenants where account_id=$1', [accountId])
      await pg.query('delete from users where id=$1', [memberUserId])
      await pg.query('delete from accounts where id=$1', [accountId])
    }

    const ownerCustom = await createCustomRole(f.a.tenantId, 'owner', f.a.roles.owner.id)
    const forgedOwner = sessionFor(
      f.a.tenantId,
      f.a.slug,
      f.a.roles.owner,
      { role: 'owner', customRoleId: ownerCustom },
    )
    forgedOwner.user.isOwner = true
    expect(await fresh(forgedOwner, 'configure')).toMatchObject({
      kind: 'refused',
      action: 'configure',
      code: 'PLATFORM_SETTINGS_FORBIDDEN',
    })

    const forgedEffectiveSession = asUser(f.a, f.a.roles.owner, {
      role: 'owner',
      customRoleId: ownerCustom,
    })
    forgedEffectiveSession.user.isOwner = true
    await expectEffectiveAccess(await GETEffective(), { ...OWNER, configure: false })
  })

  it('re-reads the current role and grants so revoked role or grant changes close fresh authority', async () => {
    const ownerSession = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.owner)
    expect(await fresh(ownerSession, 'configure')).toMatchObject({ kind: 'granted' })

    await pg.query("update users set role='manager' where tenant_id=$1 and id=$2", [
      f.a.tenantId,
      f.a.roles.owner.id,
    ])
    try {
      await setOverride(f.a.tenantId, 'manager', 'manageSettings', true)
      expect(await fresh(ownerSession, 'configure')).toMatchObject({
        kind: 'refused',
        action: 'configure',
        code: 'PLATFORM_SETTINGS_FORBIDDEN',
      })
    } finally {
      await pg.query("update users set role='owner' where tenant_id=$1 and id=$2", [
        f.a.tenantId,
        f.a.roles.owner.id,
      ])
      await setOverride(f.a.tenantId, 'manager', 'manageSettings', false)
    }
    expect(await fresh(ownerSession, 'configure')).toMatchObject({ kind: 'granted' })

    const cashierA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.cashier)
    await setOverride(f.a.tenantId, 'cashier', 'manageRestaurantOrders', true)
    expect(await fresh(cashierA, 'cancelSubmitted')).toMatchObject({
      kind: 'granted',
      action: 'cancelSubmitted',
    })

    await setOverride(f.a.tenantId, 'cashier', 'takeRestaurantOrders', false)
    expect(await fresh(cashierA, 'settle')).toMatchObject({
      kind: 'refused',
      action: 'settle',
      code: 'PERMISSION_NOT_HELD',
    })
    expect(await fresh(cashierA, 'cancelSubmitted')).toMatchObject({
      kind: 'refused',
      action: 'cancelSubmitted',
      code: 'PERMISSION_NOT_HELD',
    })

    await setOverride(f.a.tenantId, 'cashier', 'takeRestaurantOrders', true)
    await setOverride(f.a.tenantId, 'cashier', 'manageRestaurantOrders', false)
    expect(await fresh(cashierA, 'settle')).toMatchObject({ kind: 'granted', action: 'settle' })
    expect(await fresh(cashierA, 'cancelSubmitted')).toMatchObject({
      kind: 'refused',
      action: 'cancelSubmitted',
      code: 'PERMISSION_NOT_HELD',
    })
  })

  it('withholds platform capabilities whose module is disabled for the effective role', async () => {
    await pg.query(
      `insert into module_access (tenant_id, module_key, role, is_enabled)
       values ($1, 'restaurant', 'manager'::user_role, false),
              ($1, 'selling', 'manager'::user_role, false),
              ($1, 'reports', 'manager'::user_role, false)`,
      [f.a.tenantId],
    )
    try {
      await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.manager), {
        ...MANAGER,
        takeOrders: false,
        settle: false,
        prepare: false,
        cancelSubmitted: false,
        refund: false,
        void: false,
        viewCommercialReports: false,
      })
      await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.owner), OWNER)
    } finally {
      await pg.query('delete from module_access where tenant_id=$1', [f.a.tenantId])
    }

    await pg.query(
      `insert into module_access (tenant_id, module_key, role, is_enabled)
       values ($1, 'settings', 'owner'::user_role, false)`,
      [f.a.tenantId],
    )
    try {
      await expectEffectiveAccess(await effectiveAs(f.a, f.a.roles.owner), {
        ...OWNER,
        configure: false,
      })
      const ownerA = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.owner)
      expect(await fresh(ownerA, 'configure')).toMatchObject({
        kind: 'refused',
        action: 'configure',
        code: 'MODULE_DISABLED',
      })
    } finally {
      await pg.query('delete from module_access where tenant_id=$1', [f.a.tenantId])
    }
  })
})

describe('cashier /available catalogue confidentiality and branch scope (T015b)', () => {
  it('returns only id and name for the resolved branch with private no-store and two-tenant isolation', async () => {
    for (const user of [f.a.roles.owner, f.a.roles.manager, f.a.roles.cashier]) {
      asUser(f.a, user)
      const response = await availableRequest(f.a1.branchId)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      const body = await response.json()
      expect(body).toEqual([
        { id: catalog.platforms.aDeliveroo.id, name: 'Deliveroo' },
        { id: catalog.platforms.aTalabat.id, name: 'Talabat' },
      ])
      for (const item of body) {
        expect(Object.keys(item).sort()).toEqual(['id', 'name'])
      }
      expect(JSON.stringify(body)).not.toMatch(
        /commission|bps|rate|revision|nameKey|active|branchId|updated/i,
      )
    }

    asUser(f.a, f.a.roles.cashier)
    const branchA2 = await availableRequest(f.a2.branchId)
    expect(branchA2.status).toBe(200)
    expect(await branchA2.json()).toEqual([
      { id: catalog.platforms.aTalabat.id, name: 'Talabat' },
    ])

    asUser(f.b, f.b.roles.cashier)
    const branchB1 = await availableRequest(f.b1.branchId)
    expect(branchB1.status).toBe(200)
    expect(branchB1.headers.get('cache-control')).toBe('private, no-store')
    expect(await branchB1.json()).toEqual([
      { id: catalog.platforms.bTalabat.id, name: 'Talabat' },
    ])

    asUser(f.b, f.b.roles.cashier)
    const branchB2 = await availableRequest(f.b2.branchId)
    expect(await branchB2.json()).toEqual([
      { id: catalog.platforms.bTalabat.id, name: 'Talabat' },
    ])
  })

  it('refuses waiter, chef and unauthorized roles before disclosing any catalogue', async () => {
    asUser(f.a, f.a.roles.waiter)
    const waiter = await availableRequest(f.a1.branchId)
    expect(waiter.status).toBe(403)
    expect(await waiter.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })

    asUser(f.a, f.a.roles.chef)
    const chef = await availableRequest(f.a1.branchId)
    expect(chef.status).toBe(403)
    expect(await chef.json()).toMatchObject({ code: 'PLATFORM_ORDER_FORBIDDEN' })

    asUser(f.a, { id: systemManagerId, role: 'system_manager' })
    const systemManager = await availableRequest(f.a1.branchId)
    expect(systemManager.status).toBe(403)
    expect(await systemManager.json()).toMatchObject({ code: 'PLATFORM_ORDER_FORBIDDEN' })
  })

  it('refuses revoked manager and cashier takeOrders on a valid branch while preserving waiter and chef codes', async () => {
    await setOverride(f.a.tenantId, 'manager', 'takeRestaurantOrders', false)
    await setOverride(f.a.tenantId, 'cashier', 'takeRestaurantOrders', false)
    try {
      for (const user of [f.a.roles.manager, f.a.roles.cashier]) {
        asUser(f.a, user)
        const response = await availableRequest(f.a1.branchId)
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ code: 'PERMISSION_NOT_HELD' })
      }

      asUser(f.a, f.a.roles.waiter)
      const waiter = await availableRequest(f.a1.branchId)
      expect(waiter.status).toBe(403)
      expect(await waiter.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })

      asUser(f.a, f.a.roles.chef)
      const chef = await availableRequest(f.a1.branchId)
      expect(chef.status).toBe(403)
      expect(await chef.json()).toMatchObject({ code: 'PLATFORM_ORDER_FORBIDDEN' })
    } finally {
      await setOverride(f.a.tenantId, 'manager', 'takeRestaurantOrders', true)
      await setOverride(f.a.tenantId, 'cashier', 'takeRestaurantOrders', true)
    }

    for (const user of [f.a.roles.manager, f.a.roles.cashier]) {
      asUser(f.a, user)
      const response = await availableRequest(f.a1.branchId)
      expect(response.status).toBe(200)
    }
  })

  it('authorizes before rejecting a malformed available query', async () => {
    const cases: Array<[FixtureRoleLike, string]> = [
      [f.a.roles.waiter, 'ORDER_TYPE_NOT_ALLOWED'],
      [f.a.roles.chef, 'PLATFORM_ORDER_FORBIDDEN'],
      [{ id: systemManagerId, role: 'system_manager' }, 'PLATFORM_ORDER_FORBIDDEN'],
    ]
    for (const [user, code] of cases) {
      asUser(f.a, user)
      const response = await availableQuery('?branchId=not-a-uuid')
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ code })
    }
  })

  it('refuses missing or malformed branch queries and never falls through to the catalogue', async () => {
    asUser(f.a, f.a.roles.cashier)
    for (const search of [
      '',
      '?branchId=',
      '?branchId=not-a-uuid',
      `?branchId=${f.a1.branchId}&unknown=1`,
    ]) {
      const response = await availableQuery(search)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    }
    const own = await availableRequest(f.a1.branchId)
    expect(own.status).toBe(200)
  })

  it('checks branch scope before branch lookup so out-of-scope missing branches answer like foreign branches', async () => {
    await pg.query('insert into user_scopes (tenant_id, user_id, branch_id) values ($1,$2,$3)', [
      f.a.tenantId,
      f.a.roles.cashier.id,
      f.a1.branchId,
    ])
    await pg.query("update users set access_mode='scoped' where tenant_id=$1 and id=$2", [
      f.a.tenantId,
      f.a.roles.cashier.id,
    ])
    asUser(f.a, f.a.roles.cashier)

    const missing = await availableRequest(crypto.randomUUID())
    expect(missing.status).toBe(403)
    expect(await missing.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    const foreign = await availableRequest(f.b1.branchId)
    expect(foreign.status).toBe(403)
    expect(await foreign.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    const own = await availableRequest(f.a1.branchId)
    expect(own.status).toBe(200)
  })

  it('treats only active branches of active restaurant activities as available', async () => {
    asUser(f.a, f.a.roles.cashier)

    await pg.query('update branches set is_active=false where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a1.branchId,
    ])
    try {
      const disabledBranch = await availableRequest(f.a1.branchId)
      expect(disabledBranch.status).toBe(400)
      expect(await disabledBranch.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query('update branches set is_active=true where tenant_id=$1 and id=$2', [
        f.a.tenantId,
        f.a1.branchId,
      ])
    }

    await pg.query('update activities set is_active=false where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a.activityId,
    ])
    try {
      const inactiveActivity = await availableRequest(f.a1.branchId)
      expect(inactiveActivity.status).toBe(400)
      expect(await inactiveActivity.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query('update activities set is_active=true where tenant_id=$1 and id=$2', [
        f.a.tenantId,
        f.a.activityId,
      ])
    }

    await pg.query("update activities set business_type='retail' where tenant_id=$1 and id=$2", [
      f.a.tenantId,
      f.a.activityId,
    ])
    try {
      const nonRestaurantActivity = await availableRequest(f.a1.branchId)
      expect(nonRestaurantActivity.status).toBe(400)
      expect(await nonRestaurantActivity.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query("update activities set business_type='restaurant' where tenant_id=$1 and id=$2", [
        f.a.tenantId,
        f.a.activityId,
      ])
    }

    await pg.query("update tenants set business_type='retail' where id=$1", [f.a.tenantId])
    try {
      const nonRestaurantTenant = await availableRequest(f.a1.branchId)
      expect(nonRestaurantTenant.status).toBe(400)
      expect(await nonRestaurantTenant.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query("update tenants set business_type='restaurant' where id=$1", [f.a.tenantId])
    }

    const healthy = await availableRequest(f.a1.branchId)
    expect(healthy.status).toBe(200)
    expect(await healthy.json()).toEqual([
      { id: catalog.platforms.aDeliveroo.id, name: 'Deliveroo' },
      { id: catalog.platforms.aTalabat.id, name: 'Talabat' },
    ])
  })

  it('confines a scoped cashier to its branch and refuses foreign or ineligible branches', async () => {
    asUser(f.a, f.a.roles.cashier)
    const foreign = await availableRequest(f.b1.branchId)
    expect(foreign.status).toBe(400)
    expect(await foreign.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })

    await pg.query('insert into user_scopes (tenant_id, user_id, branch_id) values ($1,$2,$3)', [
      f.a.tenantId,
      f.a.roles.cashier.id,
      f.a1.branchId,
    ])
    await pg.query("update users set access_mode='scoped' where tenant_id=$1 and id=$2", [
      f.a.tenantId,
      f.a.roles.cashier.id,
    ])
    asUser(f.a, f.a.roles.cashier)
    const own = await availableRequest(f.a1.branchId)
    expect(own.status).toBe(200)
    expect(await own.json()).toEqual([
      { id: catalog.platforms.aDeliveroo.id, name: 'Deliveroo' },
      { id: catalog.platforms.aTalabat.id, name: 'Talabat' },
    ])

    const otherBranch = await availableRequest(f.a2.branchId)
    expect(otherBranch.status).toBe(403)
    expect(await otherBranch.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    const otherTenant = await availableRequest(f.b1.branchId)
    expect(otherTenant.status).toBe(403)
    expect(await otherTenant.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    await pg.query('update branches set is_active=false where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a1.branchId,
    ])
    try {
      const disabled = await availableRequest(f.a1.branchId)
      expect(disabled.status).toBe(400)
      expect(await disabled.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query('update branches set is_active=true where tenant_id=$1 and id=$2', [
        f.a.tenantId,
        f.a1.branchId,
      ])
    }
  })
})
