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

import { authWithCompany } from '@/lib/auth'
import {
  invalidatePermissionCache,
  loadPermissionsForRequest,
  resetPermissionCacheForTests,
} from '@/lib/auth/permission-cache'
import { resetPermissionOverrides } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  insertPlatformOrderRow,
  seedDeliveryPlatformFixture,
  seedPlatformCatalog,
  type DeliveryPlatformCatalog,
  type DeliveryPlatformFixture,
} from '@/lib/db/test-support/delivery-platform-fixture'
import { scopeOf } from '@/lib/branches/scope'
import { AbortWrite } from '@/lib/idempotency'
import { percentOf } from '@/lib/money'
import { requireActiveDeliveryPlatform } from '@/lib/pos/delivery-platform-settings'
import {
  GET as GETPlatforms,
  POST as POSTPlatform,
} from '@/app/api/restaurant/delivery-platforms/route'
import { PUT as PUTPlatform } from '@/app/api/restaurant/delivery-platforms/[id]/route'
import { GET as GETAvailable } from '@/app/api/restaurant/delivery-platforms/available/route'
import {
  GET as GETAccountingSettings,
  PUT as PUTAccountingSettings,
} from '@/app/api/accounting/settings/route'
import { GET as GETActivityLogs } from '@/app/api/activity-logs/route'
import { GET as GETDocumentActivity } from '@/app/api/document-activity/route'

const oldRole = process.env.DATABASE_APP_ROLE
let f: DeliveryPlatformFixture
let catalog: DeliveryPlatformCatalog
let systemManagerId: string
let accountsManagerId: string

type FixtureRoleLike = {
  id: string
  role: string
  customRoleId?: string | null
}

function sessionFor(
  tenantId: string,
  tenantSlug: string,
  user: FixtureRoleLike,
  options: {
    role?: string
    customRoleId?: string | null
    businessType?: string
    isActive?: boolean
  } = {},
) {
  const role = options.role ?? user.role
  return {
    user: {
      id: user.id,
      accountId: null,
      email: `${user.id}@example.test`,
      name: 'Platform test user',
      role,
      customRoleId: options.customRoleId === undefined ? null : options.customRoleId,
      tenantId,
      tenantSlug,
      tenantName: tenantSlug,
      businessType: options.businessType ?? 'restaurant',
      isOwner: role === 'owner' && !options.customRoleId,
      isSuperAdmin: false,
      mode: 'company',
    },
  }
}

function actAs(
  tenantId: string,
  tenantSlug: string,
  user: FixtureRoleLike,
  options: Parameters<typeof sessionFor>[3] = {},
) {
  const session = sessionFor(tenantId, tenantSlug, user, options)
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
  return session
}

function actAsOwnerA() {
  return actAs(f.a.tenantId, f.a.slug, f.a.roles.owner)
}

function jsonRequest(path: string, method: string, body?: unknown): NextRequest {
  return new NextRequest('http://localhost' + path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function rawJsonRequest(path: string, method: string, rawBody: string): NextRequest {
  return new NextRequest('http://localhost' + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: rawBody,
  })
}

function listPlatforms() {
  return GETPlatforms()
}

function createPlatform(body: unknown) {
  return POSTPlatform(jsonRequest('/api/restaurant/delivery-platforms', 'POST', body))
}

function updatePlatform(id: string, body: unknown) {
  return PUTPlatform(
    jsonRequest(`/api/restaurant/delivery-platforms/${id}`, 'PUT', body),
    { params: Promise.resolve({ id }) },
  )
}

function availablePlatforms(branchId: string) {
  return GETAvailable(
    jsonRequest(`/api/restaurant/delivery-platforms/available?branchId=${branchId}`, 'GET'),
  )
}

function getAccountingSettings() {
  return GETAccountingSettings(jsonRequest('/api/accounting/settings', 'GET'))
}

function putAccountingSettings(body: unknown) {
  return PUTAccountingSettings(jsonRequest('/api/accounting/settings', 'PUT', body))
}

function getActivityLogs(query = '') {
  return GETActivityLogs(jsonRequest(`/api/activity-logs${query}`, 'GET'))
}

function getDocumentActivity(entityType: string, entityId: string) {
  return GETDocumentActivity(
    jsonRequest(`/api/document-activity?entityType=${entityType}&entityId=${entityId}`, 'GET'),
  )
}

async function refreshPermissions(tenantId: string) {
  invalidatePermissionCache(tenantId)
  expect(await loadPermissionsForRequest(tenantId)).toBe(true)
}

async function createCustomRole(
  tenantId: string,
  baseRole: string,
  userId: string,
  slugPrefix = 'platform-custom',
): Promise<string> {
  const slug = `${slugPrefix}-${crypto.randomUUID().slice(0, 8)}`
  const role = (await pg.query<{ id: string }>(
    'insert into custom_roles (tenant_id, name, slug, base_role) values ($1, $2, $3, $4) returning id',
    [tenantId, slug, slug, baseRole],
  )).rows[0]
  await pg.query('update users set custom_role_id=$1 where tenant_id=$2 and id=$3', [
    role.id,
    tenantId,
    userId,
  ])
  await refreshPermissions(tenantId)
  return role.id
}

async function auditRows(tenantId: string, entityId?: string) {
  const result = await pg.query<{
    id: string
    tenant_id: string
    user_id: string | null
    action: string
    entity_type: string
    entity_id: string | null
    description: string | null
    metadata: Record<string, unknown> | null
    created_at: Date
  }>(
    entityId
      ? `select id, tenant_id, user_id, action, entity_type, entity_id, description, metadata,
           created_at AT TIME ZONE 'UTC' as created_at
         from activity_logs where tenant_id=$1 and entity_id=$2 order by created_at asc, id asc`
      : `select id, tenant_id, user_id, action, entity_type, entity_id, description, metadata,
           created_at AT TIME ZONE 'UTC' as created_at
         from activity_logs where tenant_id=$1 order by created_at asc, id asc`,
    entityId ? [tenantId, entityId] : [tenantId],
  )
  return result.rows
}

async function platformCountByName(tenantId: string, nameKey: string): Promise<number> {
  const result = await pg.query<{ count: number }>(
    'select count(*)::int as count from restaurant_delivery_platforms where tenant_id=$1 and name_key=$2',
    [tenantId, nameKey],
  )
  return result.rows[0]?.count ?? 0
}

async function branchConfig(tenantId: string, platformId: string, branchId: string) {
  const result = await pg.query<{
    enabled: boolean
    commission_bps: number
    revision: number
  }>(
    `select enabled, commission_bps, revision from restaurant_delivery_platform_branches
      where tenant_id=$1 and platform_id=$2 and branch_id=$3`,
    [tenantId, platformId, branchId],
  )
  return result.rows[0] ?? null
}

async function platformState(tenantId: string, platformId: string) {
  const parent = await pg.query<{ name: string; active: boolean; revision: number }>(
    'select name, active, revision from restaurant_delivery_platforms where tenant_id=$1 and id=$2',
    [tenantId, platformId],
  )
  const branches = await pg.query<{
    branch_id: string
    enabled: boolean
    commission_bps: number
    revision: number
  }>(
    `select branch_id, enabled, commission_bps, revision
       from restaurant_delivery_platform_branches
      where tenant_id=$1 and platform_id=$2 order by branch_id`,
    [tenantId, platformId],
  )
  return { parent: parent.rows[0] ?? null, branches: branches.rows }
}

async function clearingAccountId(tenantId: string): Promise<string | null> {
  const result = await pg.query<{ platform_clearing_account_id: string | null }>(
    'select platform_clearing_account_id from accounting_settings where tenant_id=$1',
    [tenantId],
  )
  return result.rows[0]?.platform_clearing_account_id ?? null
}

async function addAccount(
  tenantId: string,
  input: {
    name: string
    rootType: string
    accountType: string
    isGroup?: boolean
    isActive?: boolean
  },
): Promise<string> {
  const suffix = crypto.randomUUID().slice(0, 8)
  const result = await pg.query<{ id: string }>(
    `insert into chart_of_accounts
       (tenant_id, name, account_number, root_type, account_type, is_group, currency, is_active)
     values ($1, $2, $3, $4, $5, $6, 'KWD', $7) returning id`,
    [
      tenantId,
      input.name,
      `T-${suffix}`,
      input.rootType,
      input.accountType,
      input.isGroup ?? false,
      input.isActive ?? true,
    ],
  )
  return result.rows[0].id
}

async function resetDatabase(): Promise<void> {
  const tenants = [f.a.tenantId, f.b.tenantId]
  await pg.query('delete from activity_logs where tenant_id = any($1::uuid[])', [tenants])
  // Only the platform orders these tests seed reference a platform branch
  // (ro_delivery_platform_branch_fk); ordinary fixture orders stay untouched.
  await pg.query(
    'delete from restaurant_orders where tenant_id = any($1::uuid[]) and delivery_platform_id is not null',
    [tenants],
  )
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
  f = await seedDeliveryPlatformFixture(pg, '-s2settings')

  systemManagerId = (await pg.query<{ id: string }>(
    `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
     values ($1, 'Platform system manager', $2, 'fixture', 'system_manager', 'company') returning id`,
    [f.a.tenantId, `platform-system-${f.suffix}@example.test`],
  )).rows[0].id
  accountsManagerId = (await pg.query<{ id: string }>(
    `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
     values ($1, 'Platform accounts manager', $2, 'fixture', 'accounts_manager', 'company') returning id`,
    [f.a.tenantId, `platform-accounts-${f.suffix}@example.test`],
  )).rows[0].id

  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
}, 120000)

beforeEach(async () => {
  jest.clearAllMocks()
  await resetDatabase()
  actAsOwnerA()
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  __resetAppRoleCheckForTests()
  await pg?.close()
})

describe('delivery platform owner settings routes (T014)', () => {
  it('lists only the caller tenant and hides foreign platforms and branches', async () => {
    actAsOwnerA()
    const listA = await listPlatforms()
    expect(listA.status).toBe(200)
    expect(listA.headers.get('cache-control')).toBe('private, no-store')
    const bodyA = await listA.json()

    expect(bodyA.branches.map((branch: { id: string }) => branch.id)).toEqual(
      expect.arrayContaining([f.a1.branchId, f.a2.branchId]),
    )
    expect(bodyA.branches.map((branch: { id: string }) => branch.id)).not.toContain(f.b1.branchId)
    expect(bodyA.platforms.map((platform: { name: string }) => platform.name).sort())
      .toEqual(['Deliveroo', 'Talabat'])

    const talabatA = bodyA.platforms.find((platform: { id: string }) => platform.id === catalog.platforms.aTalabat.id)
    expect(talabatA).toMatchObject({
      id: catalog.platforms.aTalabat.id,
      name: 'Talabat',
      active: true,
      revision: 1,
    })
    expect(talabatA.branches).toEqual(expect.arrayContaining([
      { branchId: f.a1.branchId, enabled: true, commissionPercent: '20.00', revision: 1 },
      { branchId: f.a2.branchId, enabled: true, commissionPercent: '22.50', revision: 1 },
    ]))
    expect(JSON.stringify(bodyA)).not.toContain(f.b.tenantId)
    expect(JSON.stringify(bodyA)).not.toContain(catalog.platforms.bTalabat.id)

    const foreignUpdate = await updatePlatform(catalog.platforms.bTalabat.id, {
      expectedRevision: 1,
      name: 'Stolen platform',
    })
    expect(foreignUpdate.status).toBe(404)
    expect(await foreignUpdate.json()).toMatchObject({ code: 'PLATFORM_NOT_FOUND' })
    expect(await platformState(f.b.tenantId, catalog.platforms.bTalabat.id)).toMatchObject({
      parent: { name: 'Talabat', active: true, revision: 1 },
    })

    actAs(f.b.tenantId, f.b.slug, f.b.roles.owner)
    const listB = await listPlatforms()
    expect(listB.status).toBe(200)
    expect(listB.headers.get('cache-control')).toBe('private, no-store')
    const bodyB = await listB.json()
    expect(bodyB.platforms.map((platform: { id: string }) => platform.id))
      .toEqual([catalog.platforms.bTalabat.id])
    expect(bodyB.platforms[0].branches).toEqual(expect.arrayContaining([
      { branchId: f.b1.branchId, enabled: true, commissionPercent: '20.00', revision: 1 },
      { branchId: f.b2.branchId, enabled: true, commissionPercent: '22.50', revision: 1 },
    ]))
    expect(JSON.stringify(bodyB)).not.toContain(catalog.platforms.aTalabat.id)
  })

  it('requires a freshly verified genuine owner inside a restaurant tenant', async () => {
    actAsOwnerA()
    const owner = f.a.roles.owner

    await pg.query("update tenants set business_type='retail' where id=$1", [f.a.tenantId])
    for (const call of [
      () => listPlatforms(),
      () => createPlatform({ name: 'Ineligible Platform', branches: [] }),
      () => updatePlatform(catalog.platforms.aTalabat.id, { expectedRevision: 1, name: 'Ineligible' }),
      () => putAccountingSettings({ platformClearingAccountId: f.a.accounts.receivable }),
    ]) {
      const resolved = await call()
      expect(resolved.status).toBe(400)
      expect(await resolved.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    }
    expect(await platformCountByName(f.a.tenantId, 'ineligible platform')).toBe(0)
    await pg.query("update tenants set business_type='restaurant' where id=$1", [f.a.tenantId])

    for (const role of ['manager', 'cashier', 'chef', 'waiter', 'system_manager', 'accounts_manager']) {
      await pg.query(
        `with upsert as (
           update role_permission_overrides set is_granted=true
            where tenant_id=$1 and role=$2::user_role and permission_key='manageSettings' returning 1
         )
         insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
         select $1, $2::user_role, 'manageSettings', true
          where not exists (select 1 from upsert)`,
        [f.a.tenantId, role],
      )
    }
    await refreshPermissions(f.a.tenantId)

    const roleUsers: Array<[string, FixtureRoleLike]> = [
      ['manager', f.a.roles.manager],
      ['cashier', f.a.roles.cashier],
      ['chef', f.a.roles.chef],
      ['waiter', f.a.roles.waiter],
      ['system_manager', { id: systemManagerId, role: 'system_manager' }],
      ['accounts_manager', { id: accountsManagerId, role: 'accounts_manager' }],
    ]
    for (const [role, user] of roleUsers) {
      actAs(f.a.tenantId, f.a.slug, user, { role })
      for (const call of [
        () => listPlatforms(),
        () => createPlatform({ name: `Forbidden ${role}`, branches: [] }),
        () => updatePlatform(catalog.platforms.aTalabat.id, { expectedRevision: 1, name: `Forbidden ${role}` }),
      ]) {
        const resolved = await call()
        expect(resolved.status).toBe(403)
        expect(await resolved.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
      }
    }
    expect(await platformCountByName(f.a.tenantId, 'forbidden manager')).toBe(0)
    expect(await platformCountByName(f.a.tenantId, 'forbidden waiter')).toBe(0)

    const customRoleId = await createCustomRole(f.a.tenantId, 'owner', owner.id, 'owner-based')
    actAs(f.a.tenantId, f.a.slug, owner, { role: 'owner', customRoleId })
    for (const call of [
      () => listPlatforms(),
      () => createPlatform({ name: 'Custom owner platform', branches: [] }),
      () => updatePlatform(catalog.platforms.aTalabat.id, { expectedRevision: 1, name: 'Custom owner' }),
      () => putAccountingSettings({ platformClearingAccountId: f.a.accounts.receivable }),
    ]) {
      const resolved = await call()
      expect(resolved.status).toBe(403)
      expect(await resolved.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
    }

    const clearingBeforeRevoke = await clearingAccountId(f.a.tenantId)
    const accountingAuditsBeforeRevoke = (await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length
    const [settingsBeforeRevoke] = (await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows
    expect(settingsBeforeRevoke).toBeTruthy()

    await pg.query('update users set custom_role_id=null where tenant_id=$1 and id=$2', [f.a.tenantId, owner.id])
    await refreshPermissions(f.a.tenantId)
    await pg.query('update users set is_active=false where tenant_id=$1 and id=$2', [f.a.tenantId, owner.id])
    // The DB row is inactive while the stale session still carries the owner
    // grant. The loaded scope is empty, so the company guard answers both the
    // platform field and an ordinary PUT before any body read with the scope
    // reason and the platform settings code.
    actAs(f.a.tenantId, f.a.slug, owner, { role: 'owner', businessType: 'restaurant' })
    for (const call of [
      () => listPlatforms(),
      () => createPlatform({ name: 'Revoked owner platform', branches: [] }),
      () => updatePlatform(catalog.platforms.aTalabat.id, { expectedRevision: 1, name: 'Revoked owner' }),
    ]) {
      const resolved = await call()
      expect(resolved.status).toBe(403)
      expect(await resolved.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
    }
    const revokedClearingRequest = jsonRequest('/api/accounting/settings', 'PUT', {
      platformClearingAccountId: f.a.accounts.receivable,
    })
    const revokedClearing = await PUTAccountingSettings(revokedClearingRequest)
    expect(revokedClearing.status).toBe(403)
    const clearingDenial = await revokedClearing.json()
    expect(clearingDenial).toMatchObject({
      reason: 'COMPANY_SCOPE_REQUIRED',
      code: 'PLATFORM_SETTINGS_FORBIDDEN',
    })
    expect(revokedClearingRequest.bodyUsed).toBe(false)

    const revokedOrdinaryRequest = jsonRequest('/api/accounting/settings', 'PUT', {
      autoPostSales: !settingsBeforeRevoke.auto_post_sales,
    })
    const revokedOrdinary = await PUTAccountingSettings(revokedOrdinaryRequest)
    expect(revokedOrdinary.status).toBe(403)
    expect(await revokedOrdinary.json()).toEqual(clearingDenial)
    expect(revokedOrdinaryRequest.bodyUsed).toBe(false)

    expect(await clearingAccountId(f.a.tenantId)).toBe(clearingBeforeRevoke)
    expect((await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows).toEqual([{ auto_post_sales: settingsBeforeRevoke.auto_post_sales }])
    expect((await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length).toBe(accountingAuditsBeforeRevoke)
    expect(await platformCountByName(f.a.tenantId, 'revoked owner platform')).toBe(0)
    await pg.query('update users set is_active=true where tenant_id=$1 and id=$2', [f.a.tenantId, owner.id])
  })

  it('creates a complete platform, adds a branch and disables the platform', async () => {
    actAsOwnerA()
    const created = await createPlatform({
      name: 'Full Lifecycle',
      active: true,
      branches: [
        { branchId: f.a1.branchId, enabled: true, commissionPercent: '18.25' },
      ],
    })
    expect(created.status).toBe(201)
    const createdBody = await created.json()
    expect(createdBody).toMatchObject({
      name: 'Full Lifecycle',
      active: true,
      revision: 1,
    })
    expect(createdBody.branches).toEqual([
      expect.objectContaining({
        branchId: f.a1.branchId,
        enabled: true,
        commissionPercent: '18.25',
        revision: 1,
      }),
    ])

    const added = await updatePlatform(createdBody.id, {
      expectedRevision: 1,
      branches: [{
        branchId: f.a2.branchId,
        enabled: true,
        commissionPercent: '9.50',
      }],
    })
    expect(added.status).toBe(200)
    expect(await added.json()).toMatchObject({ revision: 2 })
    expect(await branchConfig(f.a.tenantId, createdBody.id, f.a2.branchId)).toMatchObject({
      enabled: true,
      commission_bps: 950,
      revision: 1,
    })

    const disabled = await updatePlatform(createdBody.id, {
      expectedRevision: 2,
      active: false,
    })
    expect(disabled.status).toBe(200)
    expect(await disabled.json()).toMatchObject({ active: false, revision: 3 })
    expect((await platformState(f.a.tenantId, createdBody.id)).parent).toMatchObject({
      active: false,
      revision: 3,
    })
    expect(await auditRows(f.a.tenantId, createdBody.id)).toHaveLength(3)
  })

  it('refuses a duplicate rename and treats a malformed platform id as not found', async () => {
    actAsOwnerA()
    const before = await platformState(f.a.tenantId, catalog.platforms.aTalabat.id)
    const auditCount = (await auditRows(f.a.tenantId)).length

    const duplicate = await updatePlatform(catalog.platforms.aTalabat.id, {
      expectedRevision: 1,
      name: '  DELIVEROO  ',
    })
    expect(duplicate.status).toBe(409)
    expect(await duplicate.json()).toMatchObject({ code: 'PLATFORM_ALREADY_EXISTS' })
    expect(await platformState(f.a.tenantId, catalog.platforms.aTalabat.id)).toEqual(before)
    expect((await auditRows(f.a.tenantId)).length).toBe(auditCount)

    const malformed = await updatePlatform('not-a-uuid', {
      expectedRevision: 1,
      name: 'Never Created',
    })
    expect(malformed.status).toBe(404)
    expect(await malformed.json()).toMatchObject({ code: 'PLATFORM_NOT_FOUND' })
    expect((await auditRows(f.a.tenantId)).length).toBe(auditCount)
  })

  it('authorizes before validating malformed bodies on platform settings writes', async () => {
    await pg.query(
      `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
       values ($1, 'manager'::user_role, 'manageSettings', true)`,
      [f.a.tenantId],
    )
    await refreshPermissions(f.a.tenantId)
    actAs(f.a.tenantId, f.a.slug, f.a.roles.manager)

    const malformedCreate = await POSTPlatform(
      rawJsonRequest('/api/restaurant/delivery-platforms', 'POST', '{"name":'),
    )
    expect(malformedCreate.status).toBe(403)
    expect(await malformedCreate.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })

    const invalidCreate = await createPlatform({ name: '', branches: [] })
    expect(invalidCreate.status).toBe(403)
    expect(await invalidCreate.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })

    const malformedUpdate = await PUTPlatform(
      rawJsonRequest(
        `/api/restaurant/delivery-platforms/${catalog.platforms.aTalabat.id}`,
        'PUT',
        '{"expectedRevision":',
      ),
      { params: Promise.resolve({ id: catalog.platforms.aTalabat.id }) },
    )
    expect(malformedUpdate.status).toBe(403)
    expect(await malformedUpdate.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })

    const invalidUpdate = await updatePlatform('not-a-uuid', {
      expectedRevision: 1,
      name: 'Unauthorized',
    })
    expect(invalidUpdate.status).toBe(403)
    expect(await invalidUpdate.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })

    await pg.query("update tenants set business_type='retail' where id=$1", [f.a.tenantId])
    try {
      actAsOwnerA()
      const ineligible = await POSTPlatform(
        rawJsonRequest('/api/restaurant/delivery-platforms', 'POST', '{not-json'),
      )
      expect(ineligible.status).toBe(400)
      expect(await ineligible.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query("update tenants set business_type='restaurant' where id=$1", [f.a.tenantId])
    }
  })

  it('offers only active restaurant branches in the owner catalogue', async () => {
    actAsOwnerA()

    await pg.query('update branches set is_active=false where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a2.branchId,
    ])
    try {
      const disabled = await listPlatforms()
      expect(disabled.status).toBe(200)
      const body = await disabled.json()
      expect(body.branches.map((branch: { id: string }) => branch.id)).not.toContain(f.a2.branchId)
      expect(body.branches.map((branch: { id: string }) => branch.id)).toContain(f.a1.branchId)
    } finally {
      await pg.query('update branches set is_active=true where tenant_id=$1 and id=$2', [
        f.a.tenantId,
        f.a2.branchId,
      ])
    }

    await pg.query('update activities set is_active=false where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a.activityId,
    ])
    try {
      const inactive = await listPlatforms()
      expect(inactive.status).toBe(200)
      const body = await inactive.json()
      expect(body.branches).toEqual([])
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
      const nonRestaurant = await listPlatforms()
      expect(nonRestaurant.status).toBe(200)
      const body = await nonRestaurant.json()
      expect(body.branches).toEqual([])
    } finally {
      await pg.query("update activities set business_type='restaurant' where tenant_id=$1 and id=$2", [
        f.a.tenantId,
        f.a.activityId,
      ])
    }
  })

  it('accepts arbitrary names and refuses canonical duplicates including inactive platforms', async () => {
    actAsOwnerA()
    const created = await createPlatform({
      name: '  Karak   Xpress  ',
      active: true,
      branches: [{ branchId: f.a1.branchId, enabled: true, commissionPercent: '0' }],
    })
    expect(created.status).toBe(201)
    const createdBody = await created.json()
    expect(createdBody).toMatchObject({
      name: 'Karak Xpress',
      active: true,
      revision: 1,
    })
    expect(createdBody.branches).toEqual([
      expect.objectContaining({
        branchId: f.a1.branchId,
        enabled: true,
        commissionPercent: '0.00',
        revision: 1,
      }),
    ])
    expect((await pg.query(
      'select name, name_key from restaurant_delivery_platforms where tenant_id=$1 and id=$2',
      [f.a.tenantId, createdBody.id],
    )).rows).toEqual([{ name: 'Karak Xpress', name_key: 'karak xpress' }])

    const arabic = await createPlatform({ name: '  طلبات   محلي ', branches: [] })
    expect(arabic.status).toBe(201)
    expect((await arabic.json())).toMatchObject({ name: 'طلبات محلي', active: true, revision: 1 })

    const disabled = await updatePlatform(catalog.platforms.aDeliveroo.id, {
      expectedRevision: 1,
      active: false,
    })
    expect(disabled.status).toBe(200)

    const auditsBefore = (await auditRows(f.a.tenantId)).length
    for (const name of [' talabat ', '  TALABAT  ', ' karak   xpress ', '  DELIVEROO  ']) {
      const duplicate = await createPlatform({ name, branches: [] })
      expect(duplicate.status).toBe(409)
      expect(await duplicate.json()).toMatchObject({ code: 'PLATFORM_ALREADY_EXISTS' })
    }
    expect((await auditRows(f.a.tenantId)).length).toBe(auditsBefore)
  })

  it('accepts 0/20/22.50/100 rates and refuses raw malformed values on POST and PUT', async () => {
    actAsOwnerA()
    const accepted: Array<[string, string, number]> = [
      ['0', '0.00', 0],
      ['20', '20.00', 2000],
      ['22.50', '22.50', 2250],
      ['100', '100.00', 10000],
    ]
    for (const [raw, canonical, bps] of accepted) {
      const response = await createPlatform({
        name: `Rate ${raw}`,
        branches: [{ branchId: f.a1.branchId, enabled: true, commissionPercent: raw }],
      })
      expect(response.status).toBe(201)
      const body = await response.json()
      expect(body.branches).toEqual([
        expect.objectContaining({
          branchId: f.a1.branchId,
          commissionPercent: canonical,
          revision: 1,
        }),
      ])
      expect((await branchConfig(f.a.tenantId, body.id, f.a1.branchId))?.commission_bps).toBe(bps)
    }

    const invalidRates: Array<[string, unknown]> = [
      ["'-1'", '-1'],
      ["'100.01'", '100.01'],
      ["'1.001'", '1.001'],
      ["''", ''],
      ['null', null],
      ['number 100.01', 100.01],
    ]
    const auditsBeforePost = (await auditRows(f.a.tenantId)).length
    for (const [label, raw] of invalidRates) {
      const response = await createPlatform({
        name: `Invalid ${label}`,
        branches: [{ branchId: f.a1.branchId, enabled: true, commissionPercent: raw }],
      })
      expect(response.status).toBe(400)
      const body = await response.json()
      expect(body.code).toBe('PLATFORM_RATE_INVALID')
      expect(body.code).not.toBe('VALIDATION_FAILED')
      expect(await platformCountByName(f.a.tenantId, `invalid ${label}`.toLowerCase())).toBe(0)
    }
    expect((await auditRows(f.a.tenantId)).length).toBe(auditsBeforePost)

    const beforeBranch = await branchConfig(f.a.tenantId, catalog.platforms.aTalabat.id, f.a1.branchId)
    const auditsBeforePut = (await auditRows(f.a.tenantId)).length
    for (const [label, raw] of invalidRates) {
      const response = await updatePlatform(catalog.platforms.aTalabat.id, {
        expectedRevision: 1,
        branches: [{
          branchId: f.a1.branchId,
          expectedRevision: 1,
          commissionPercent: raw,
        }],
      })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'PLATFORM_RATE_INVALID' })
      expect(await branchConfig(f.a.tenantId, catalog.platforms.aTalabat.id, f.a1.branchId))
        .toEqual(beforeBranch)
    }
    expect((await auditRows(f.a.tenantId)).length).toBe(auditsBeforePut)
    expect((await platformState(f.a.tenantId, catalog.platforms.aTalabat.id)).parent?.revision).toBe(1)
  })

  it('enforces AC-081: first writer wins and a stale owner cannot overwrite accepted values', async () => {
    actAsOwnerA()
    const firstRead = await (await listPlatforms()).json()
    const talabatRead = firstRead.platforms.find(
      (platform: { id: string }) => platform.id === catalog.platforms.aTalabat.id,
    )
    expect(talabatRead.revision).toBe(1)
    expect(talabatRead.branches).toEqual(expect.arrayContaining([
      expect.objectContaining({ branchId: f.a1.branchId, revision: 1 }),
      expect.objectContaining({ branchId: f.a2.branchId, revision: 1 }),
    ]))

    const first = await updatePlatform(catalog.platforms.aTalabat.id, {
      expectedRevision: 1,
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 1,
        commissionPercent: '21.00',
      }],
    })
    expect(first.status).toBe(200)
    const firstBody = await first.json()
    expect(firstBody).toMatchObject({
      id: catalog.platforms.aTalabat.id,
      revision: 2,
      name: 'Talabat',
    })
    expect(firstBody.branches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        branchId: f.a1.branchId,
        revision: 2,
        commissionPercent: '21.00',
      }),
      expect.objectContaining({
        branchId: f.a2.branchId,
        revision: 1,
        commissionPercent: '22.50',
      }),
    ]))
    expect((await branchConfig(f.a.tenantId, catalog.platforms.aTalabat.id, f.a1.branchId))).toMatchObject({
      revision: 2,
      commission_bps: 2100,
    })
    expect((await branchConfig(f.a.tenantId, catalog.platforms.aTalabat.id, f.a2.branchId))).toMatchObject({
      revision: 1,
      commission_bps: 2250,
    })

    const acceptedState = await platformState(f.a.tenantId, catalog.platforms.aTalabat.id)
    const acceptedAudits = await auditRows(f.a.tenantId, catalog.platforms.aTalabat.id)
    expect(acceptedAudits).toHaveLength(1)

    const staleBranch = await updatePlatform(catalog.platforms.aTalabat.id, {
      expectedRevision: 1,
      branches: [{
        branchId: f.a2.branchId,
        expectedRevision: 1,
        commissionPercent: '23.00',
      }],
    })
    expect(staleBranch.status).toBe(409)
    expect(await staleBranch.json()).toMatchObject({ code: 'CONFLICT' })

    const staleParent = await updatePlatform(catalog.platforms.aTalabat.id, {
      expectedRevision: 1,
      name: 'Talabat Stale',
      active: false,
    })
    expect(staleParent.status).toBe(409)
    expect(await staleParent.json()).toMatchObject({ code: 'CONFLICT' })

    const staleChild = await updatePlatform(catalog.platforms.aTalabat.id, {
      expectedRevision: 2,
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 1,
        commissionPercent: '24.00',
      }],
    })
    expect(staleChild.status).toBe(409)
    expect(await staleChild.json()).toMatchObject({ code: 'CONFLICT' })

    expect(await platformState(f.a.tenantId, catalog.platforms.aTalabat.id)).toEqual(acceptedState)
    expect(await auditRows(f.a.tenantId, catalog.platforms.aTalabat.id)).toHaveLength(acceptedAudits.length)
  })

  it('accepts a new branch without expectedRevision, refuses stale existing rows and invalid branches', async () => {
    actAsOwnerA()
    const deliveroo = catalog.platforms.aDeliveroo

    for (const extra of [{}, { expectedRevision: null }, { expectedRevision: 0 }]) {
      const stale = await updatePlatform(deliveroo.id, {
        expectedRevision: 1,
        branches: [{
          branchId: f.a1.branchId,
          commissionPercent: '16.00',
          ...extra,
        }],
      })
      expect(stale.status).toBe(409)
      expect(await stale.json()).toMatchObject({ code: 'CONFLICT' })
    }

    const added = await updatePlatform(deliveroo.id, {
      expectedRevision: 1,
      branches: [{
        branchId: f.a2.branchId,
        enabled: true,
        commissionPercent: '12.5',
      }],
    })
    expect(added.status).toBe(200)
    const addedBody = await added.json()
    expect(addedBody).toMatchObject({ id: deliveroo.id, revision: 2, name: 'Deliveroo' })
    expect(addedBody.branches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        branchId: f.a2.branchId,
        enabled: true,
        commissionPercent: '12.50',
        revision: 1,
      }),
      expect.objectContaining({
        branchId: f.a1.branchId,
        enabled: true,
        commissionPercent: '15.00',
        revision: 1,
      }),
    ]))
    expect(await branchConfig(f.a.tenantId, deliveroo.id, f.a2.branchId)).toMatchObject({
      revision: 1,
      commission_bps: 1250,
    })

    const omittedKept = await updatePlatform(deliveroo.id, {
      expectedRevision: 2,
      name: 'Deliveroo Prime',
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 1,
        commissionPercent: '16.00',
      }],
    })
    expect(omittedKept.status).toBe(200)
    const omittedBody = await omittedKept.json()
    expect(omittedBody).toMatchObject({ name: 'Deliveroo Prime', revision: 3 })
    expect(omittedBody.branches).toEqual(expect.arrayContaining([
      expect.objectContaining({ branchId: f.a1.branchId, commissionPercent: '16.00', revision: 2 }),
      expect.objectContaining({ branchId: f.a2.branchId, commissionPercent: '12.50', revision: 1 }),
    ]))

    const auditsBeforeInvalid = (await auditRows(f.a.tenantId)).length
    const missingBranchId = crypto.randomUUID()

    await pg.query('update branches set is_active=false where tenant_id=$1 and id=$2', [f.a.tenantId, f.a2.branchId])
    try {
      const disabled = await createPlatform({
        name: 'Bad Disabled Branch',
        branches: [{ branchId: f.a2.branchId, enabled: true, commissionPercent: '10.00' }],
      })
      expect(disabled.status).toBe(400)
      expect(await disabled.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query('update branches set is_active=true where tenant_id=$1 and id=$2', [f.a.tenantId, f.a2.branchId])
    }

    await pg.query('update activities set is_active=false where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a.activityId,
    ])
    try {
      const inactiveActivity = await createPlatform({
        name: 'Bad Inactive Activity',
        branches: [{ branchId: f.a1.branchId, enabled: true, commissionPercent: '10.00' }],
      })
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
      const nonRestaurantBranch = await createPlatform({
        name: 'Bad Non Restaurant Branch',
        branches: [{ branchId: f.a1.branchId, enabled: true, commissionPercent: '10.00' }],
      })
      expect(nonRestaurantBranch.status).toBe(400)
      expect(await nonRestaurantBranch.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query("update activities set business_type='restaurant' where tenant_id=$1 and id=$2", [
        f.a.tenantId,
        f.a.activityId,
      ])
    }

    for (const [label, branchId] of [
      ['foreign', f.b1.branchId],
      ['missing', missingBranchId],
    ] as const) {
      const createResponse = await createPlatform({
        name: `Bad ${label} branch`,
        branches: [{ branchId, enabled: true, commissionPercent: '10.00' }],
      })
      expect(createResponse.status).toBe(400)
      expect(await createResponse.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
      expect(await platformCountByName(f.a.tenantId, `bad ${label} branch`)).toBe(0)

      const updateResponse = await updatePlatform(catalog.platforms.aTalabat.id, {
        expectedRevision: 1,
        branches: [{
          branchId,
          enabled: true,
          commissionPercent: '10.00',
        }],
      })
      expect(updateResponse.status).toBe(400)
      expect(await updateResponse.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    }
    expect((await platformState(f.a.tenantId, catalog.platforms.aTalabat.id)).parent?.revision).toBe(1)
    expect((await auditRows(f.a.tenantId)).length).toBe(auditsBeforeInvalid)

    actAs(f.a.tenantId, f.a.slug, f.a.roles.cashier)
    for (const branchId of [f.b1.branchId, missingBranchId]) {
      const response = await availablePlatforms(branchId)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    }

    await pg.query('update branches set is_active=false where tenant_id=$1 and id=$2', [f.a.tenantId, f.a2.branchId])
    try {
      const response = await availablePlatforms(f.a2.branchId)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query('update branches set is_active=true where tenant_id=$1 and id=$2', [f.a.tenantId, f.a2.branchId])
    }

    await pg.query('insert into user_scopes (tenant_id, user_id, branch_id) values ($1,$2,$3)', [
      f.a.tenantId,
      f.a.roles.cashier.id,
      f.a1.branchId,
    ])
    await pg.query("update users set access_mode='scoped' where tenant_id=$1 and id=$2", [
      f.a.tenantId,
      f.a.roles.cashier.id,
    ])
    actAs(f.a.tenantId, f.a.slug, f.a.roles.cashier)
    const ownBranch = await availablePlatforms(f.a1.branchId)
    expect(ownBranch.status).toBe(200)
    expect((await ownBranch.json()).map((item: { id: string }) => item.id)).toEqual(
      expect.arrayContaining([catalog.platforms.aTalabat.id, catalog.platforms.aDeliveroo.id]),
    )
    const otherBranch = await availablePlatforms(f.a2.branchId)
    expect(otherBranch.status).toBe(403)
    expect(await otherBranch.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
  })

  it('disables a branch without stranding an open order and refuses new entry as inactive', async () => {
    actAsOwnerA()
    const orderId = await insertPlatformOrderRow(pg, {
      tenantId: f.a.tenantId,
      branchId: f.a1.branchId,
      orderNo: 'RO-PLAT-OPEN-1',
      platformId: catalog.platforms.aTalabat.id,
      platformReference: 'TB-OPEN-0001',
      platformNameSnapshot: 'Talabat',
      commissionBps: 2000,
      createdBy: f.a.roles.cashier.id,
      status: 'open',
    })

    const disabled = await updatePlatform(catalog.platforms.aTalabat.id, {
      expectedRevision: 1,
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 1,
        enabled: false,
      }],
    })
    expect(disabled.status).toBe(200)
    expect(await disabled.json()).toMatchObject({
      id: catalog.platforms.aTalabat.id,
      revision: 2,
      branches: expect.arrayContaining([
        expect.objectContaining({ branchId: f.a1.branchId, enabled: false, revision: 2 }),
        expect.objectContaining({ branchId: f.a2.branchId, enabled: true, revision: 1 }),
      ]),
    })

    const availableA1 = await availablePlatforms(f.a1.branchId)
    expect(availableA1.status).toBe(200)
    expect(await availableA1.json()).toEqual([
      { id: catalog.platforms.aDeliveroo.id, name: 'Deliveroo' },
    ])

    const order = await pg.query<{
      platform_commission_bps: number
      platform_name_snapshot: string
      status: string
      platform_reference: string
    }>(
      `select platform_commission_bps, platform_name_snapshot, status, platform_reference
         from restaurant_orders where tenant_id=$1 and id=$2`,
      [f.a.tenantId, orderId],
    )
    expect(order.rows).toEqual([{
      platform_commission_bps: 2000,
      platform_name_snapshot: 'Talabat',
      status: 'open',
      platform_reference: 'TB-OPEN-0001',
    }])

    const ownerSession = sessionFor(f.a.tenantId, f.a.slug, f.a.roles.owner)
    async function assertEntryInactive(branchId: string) {
      let caught: unknown
      try {
        await withTenant(ownerSession as unknown as Parameters<typeof withTenant>[0], async (db) => {
          await requireActiveDeliveryPlatform(db, {
            tenantId: f.a.tenantId,
            scope: scopeOf(ownerSession),
            platformId: catalog.platforms.aTalabat.id,
            branchId,
          })
        })
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(AbortWrite)
      const response = (caught as AbortWrite).response
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'PLATFORM_INACTIVE' })
    }

    await assertEntryInactive(f.a1.branchId)
    const activeBranch = await withTenant(
      ownerSession as unknown as Parameters<typeof withTenant>[0],
      async (db) => requireActiveDeliveryPlatform(db, {
        tenantId: f.a.tenantId,
        scope: scopeOf(ownerSession),
        platformId: catalog.platforms.aTalabat.id,
        branchId: f.a2.branchId,
      }),
    )
    expect(activeBranch).toMatchObject({ id: catalog.platforms.aTalabat.id, active: true })

    const parentDisabled = await updatePlatform(catalog.platforms.aTalabat.id, {
      expectedRevision: 2,
      active: false,
    })
    expect(parentDisabled.status).toBe(200)
    await assertEntryInactive(f.a2.branchId)
    const availableA2 = await availablePlatforms(f.a2.branchId)
    expect(await availableA2.json()).toEqual([])
  })

  it('keeps a saved platform order snapshot while new branch rates drive new estimates (AC-006)', async () => {
    actAsOwnerA()
    const savedOrderId = await insertPlatformOrderRow(pg, {
      tenantId: f.a.tenantId,
      branchId: f.a1.branchId,
      orderNo: 'RO-PLAT-AC006-1',
      platformId: catalog.platforms.aTalabat.id,
      platformReference: 'TB-AC006-0001',
      platformNameSnapshot: 'Talabat',
      commissionBps: 2000,
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      createdBy: f.a.roles.cashier.id,
    })
    const readOrderSnapshot = async () => (await pg.query<{
      delivery_platform_id: string
      platform_reference: string
      platform_name_snapshot: string
      platform_origin: string
      platform_commission_bps: number
      platform_policy_revision: number
      platform_currency: string
      platform_accepted_at: string
      total: string
    }>(
      `select delivery_platform_id, platform_reference, platform_name_snapshot, platform_origin,
              platform_commission_bps, platform_policy_revision, platform_currency,
              platform_accepted_at::text as platform_accepted_at, total::text as total
         from restaurant_orders
        where tenant_id=$1 and id=$2`,
      [f.a.tenantId, savedOrderId],
    )).rows[0]

    const saved = await readOrderSnapshot()
    expect(saved).toMatchObject({
      delivery_platform_id: catalog.platforms.aTalabat.id,
      platform_reference: 'TB-AC006-0001',
      platform_name_snapshot: 'Talabat',
      platform_origin: 'manual',
      platform_commission_bps: 2000,
      platform_policy_revision: 1,
      platform_currency: 'KWD',
      total: '10.000',
    })
    expect(percentOf(saved.total, String(saved.platform_commission_bps / 100), saved.platform_currency)).toBe('2.000')
    expect(await branchConfig(f.a.tenantId, catalog.platforms.aTalabat.id, f.a1.branchId)).toMatchObject({
      enabled: true,
      commission_bps: 2000,
      revision: 1,
    })

    const updated = await updatePlatform(catalog.platforms.aTalabat.id, {
      expectedRevision: 1,
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 1,
        commissionPercent: '25.00',
      }],
    })
    expect(updated.status).toBe(200)
    expect(await updated.json()).toMatchObject({
      id: catalog.platforms.aTalabat.id,
      revision: 2,
      branches: expect.arrayContaining([
        expect.objectContaining({
          branchId: f.a1.branchId,
          enabled: true,
          commissionPercent: '25.00',
          revision: 2,
        }),
        expect.objectContaining({
          branchId: f.a2.branchId,
          enabled: true,
          commissionPercent: '22.50',
          revision: 1,
        }),
      ]),
    })

    const persistedBranch = await branchConfig(
      f.a.tenantId,
      catalog.platforms.aTalabat.id,
      f.a1.branchId,
    )
    expect(persistedBranch).toMatchObject({
      enabled: true,
      commission_bps: 2500,
      revision: 2,
    })

    const after = await readOrderSnapshot()
    expect(after).toEqual(saved)
    if (!persistedBranch) throw new Error('Missing updated platform branch')
    expect(percentOf(
      after.total,
      String(persistedBranch.commission_bps / 100),
      after.platform_currency,
    )).toBe('2.500')

    const audits = await auditRows(f.a.tenantId, catalog.platforms.aTalabat.id)
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      tenant_id: f.a.tenantId,
      user_id: f.a.roles.owner.id,
      action: 'update',
      entity_type: 'delivery_platform',
      entity_id: catalog.platforms.aTalabat.id,
      metadata: {
        branchIds: [f.a1.branchId],
        before: expect.objectContaining({
          revision: 1,
          branches: expect.arrayContaining([
            expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2000 }),
          ]),
        }),
        after: expect.objectContaining({
          revision: 2,
          branches: expect.arrayContaining([
            expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2500 }),
          ]),
        }),
      },
    })
  })

  it('writes complete configuration audit evidence and rolls back when audit insertion fails', async () => {
    actAsOwnerA()
    const createdResponse = await createPlatform({
      name: 'Audit Platform',
      active: true,
      branches: [
        { branchId: f.a1.branchId, enabled: true, commissionPercent: '20.00' },
        { branchId: f.a2.branchId, enabled: false, commissionPercent: '22.50' },
      ],
    })
    expect(createdResponse.status).toBe(201)
    const created = await createdResponse.json()

    const createdAudit = await auditRows(f.a.tenantId, created.id)
    expect(createdAudit).toHaveLength(1)
    expect(createdAudit[0]).toMatchObject({
      tenant_id: f.a.tenantId,
      user_id: f.a.roles.owner.id,
      action: 'create',
      entity_type: 'delivery_platform',
      entity_id: created.id,
      metadata: {
        before: null,
        after: expect.objectContaining({
          name: 'Audit Platform',
          active: true,
          revision: 1,
          branches: expect.arrayContaining([
            expect.objectContaining({ branchId: f.a1.branchId, enabled: true, commissionBps: 2000 }),
            expect.objectContaining({ branchId: f.a2.branchId, enabled: false, commissionBps: 2250 }),
          ]),
        }),
        branchIds: expect.arrayContaining([f.a1.branchId, f.a2.branchId]),
      },
    })
    expect(Number.isFinite(Date.prototype.getTime.call(createdAudit[0].created_at))).toBe(true)
    expect(createdAudit[0].description ?? '').not.toMatch(/%|\b20(?:\.00)?\b|\b22(?:\.50)?\b/)

    const updated = await updatePlatform(created.id, {
      expectedRevision: 1,
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 1,
        commissionPercent: '25.00',
      }],
    })
    expect(updated.status).toBe(200)
    const updatedAudit = await auditRows(f.a.tenantId, created.id)
    expect(updatedAudit).toHaveLength(2)
    const updateRow = updatedAudit.find((row) => row.action === 'update')
    expect(updateRow).toMatchObject({
      tenant_id: f.a.tenantId,
      user_id: f.a.roles.owner.id,
      action: 'update',
      entity_type: 'delivery_platform',
      entity_id: created.id,
      metadata: {
        branchIds: [f.a1.branchId],
        before: expect.objectContaining({
          revision: 1,
          branches: expect.arrayContaining([
            expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2000 }),
          ]),
        }),
        after: expect.objectContaining({
          revision: 2,
          branches: expect.arrayContaining([
            expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2500 }),
          ]),
        }),
      },
    })
    expect(updateRow?.description ?? '').not.toMatch(/%|\b25(?:\.00)?\b/)

    await pg.query('revoke insert on activity_logs from app_user')
    try {
      const failedUpdate = await updatePlatform(created.id, {
        expectedRevision: 2,
        branches: [{
          branchId: f.a1.branchId,
          expectedRevision: 2,
          commissionPercent: '30.00',
        }],
      })
      expect(failedUpdate.status).toBe(500)

      const failedCreate = await createPlatform({
        name: 'Rollback Platform',
        branches: [{ branchId: f.a1.branchId, enabled: true, commissionPercent: '10.00' }],
      })
      expect(failedCreate.status).toBe(500)
    } finally {
      await pg.query('grant insert on activity_logs to app_user')
    }

    expect(await platformState(f.a.tenantId, created.id)).toMatchObject({
      parent: { revision: 2 },
      branches: expect.arrayContaining([
        expect.objectContaining({ branch_id: f.a1.branchId, commission_bps: 2500, revision: 2 }),
      ]),
    })
    expect(await auditRows(f.a.tenantId, created.id)).toHaveLength(2)
    expect(await platformCountByName(f.a.tenantId, 'rollback platform')).toBe(0)
    expect((await pg.query(
      'select count(*)::int as count from restaurant_delivery_platform_branches where tenant_id=$1 and platform_id not in (select id from restaurant_delivery_platforms where tenant_id=$1)',
      [f.a.tenantId],
    )).rows).toEqual([{ count: 0 }])

    const retried = await updatePlatform(created.id, {
      expectedRevision: 2,
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 2,
        commissionPercent: '30.00',
      }],
    })
    expect(retried.status).toBe(200)
    expect(await branchConfig(f.a.tenantId, created.id, f.a1.branchId)).toMatchObject({
      commission_bps: 3000,
      revision: 3,
    })
    expect(await auditRows(f.a.tenantId, created.id)).toHaveLength(3)
  })

  it('stores complete commission audit metadata while redacting it from unapproved activity-log readers', async () => {
    actAsOwnerA()
    const createdResponse = await createPlatform({
      name: 'Confidential Platform',
      branches: [{ branchId: f.a1.branchId, enabled: true, commissionPercent: '20.00' }],
    })
    expect(createdResponse.status).toBe(201)
    const created = await createdResponse.json()

    const stored = await auditRows(f.a.tenantId, created.id)
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({
      metadata: {
        after: expect.objectContaining({
          branches: expect.arrayContaining([
            expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2000 }),
          ]),
        }),
      },
    })

    actAs(f.a.tenantId, f.a.slug, f.a.roles.manager)
    const managerLogsResponse = await getActivityLogs('?entityType=delivery_platform&limit=50')
    expect(managerLogsResponse.status).toBe(200)
    expect(managerLogsResponse.headers.get('cache-control')).toBe('private, no-store')
    expect(JSON.stringify(await managerLogsResponse.json())).toMatch(/commissionBps/)

    actAs(f.a.tenantId, f.a.slug, { id: systemManagerId, role: 'system_manager' })
    const redacted = await getActivityLogs('?entityType=delivery_platform&limit=50')
    expect(redacted.status).toBe(200)
    const redactedBody = await redacted.json() as { logs: Array<Record<string, unknown>> }
    expect(redactedBody.logs.some((log) => log.entityId === created.id)).toBe(true)
    expect(JSON.stringify(redactedBody)).not.toMatch(/commissionBps|commissionPercent|commission|bps/i)

    expect(await auditRows(f.a.tenantId, created.id)).toHaveLength(1)
  })

  it('protects delivery platform before/after commission metadata in document activity by authority and tenant', async () => {
    actAsOwnerA()
    const createdResponse = await createPlatform({
      name: 'Document Activity Platform',
      branches: [{ branchId: f.a1.branchId, enabled: true, commissionPercent: '20.00' }],
    })
    expect(createdResponse.status).toBe(201)
    const created = await createdResponse.json()
    const updatedResponse = await updatePlatform(created.id, {
      expectedRevision: 1,
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 1,
        commissionPercent: '25.00',
      }],
    })
    expect(updatedResponse.status).toBe(200)

    const stored = await auditRows(f.a.tenantId, created.id)
    expect(stored).toHaveLength(2)
    expect(stored.find((row) => row.action === 'update')).toMatchObject({
      metadata: {
        before: expect.objectContaining({
          branches: expect.arrayContaining([
            expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2000 }),
          ]),
        }),
        after: expect.objectContaining({
          branches: expect.arrayContaining([
            expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2500 }),
          ]),
        }),
      },
    })

    // A company-wide staff reader without commercial authority still passes
    // documentInScope for the unknown document type; metadata must be withheld.
    actAs(f.a.tenantId, f.a.slug, { id: systemManagerId, role: 'system_manager' })
    const redacted = await getDocumentActivity('delivery_platform', created.id)
    expect(redacted.status).toBe(200)
    expect(redacted.headers.get('cache-control')).toBe('private, no-store')
    const redactedLogs = await redacted.json() as Array<{
      action: string
      metadata: Record<string, unknown> | null
    }>
    expect(redactedLogs.map((log) => log.action).sort()).toEqual(['create', 'update'])
    expect(JSON.stringify(redactedLogs)).not.toMatch(
      /commissionBps|commissionPercent|commission|bps|"before"|"after"/i,
    )
    for (const log of redactedLogs) {
      if (log.metadata !== null) {
        expect(log.metadata).not.toHaveProperty('before')
        expect(log.metadata).not.toHaveProperty('after')
        expect(JSON.stringify(log.metadata)).not.toMatch(
          /commissionBps|commissionPercent|2000|2500/i,
        )
      }
    }

    actAs(f.a.tenantId, f.a.slug, f.a.roles.manager)
    const managerRead = await getDocumentActivity('delivery_platform', created.id)
    expect(managerRead.status).toBe(200)
    expect(managerRead.headers.get('cache-control')).toBe('private, no-store')
    expect(JSON.stringify(await managerRead.json())).toMatch(/commissionBps/)

    actAsOwnerA()
    const ownerRead = await getDocumentActivity('delivery_platform', created.id)
    expect(ownerRead.status).toBe(200)
    expect(ownerRead.headers.get('cache-control')).toBe('private, no-store')
    const ownerLogs = await ownerRead.json() as Array<{
      action: string
      metadata: Record<string, unknown> | null
    }>
    expect(ownerLogs).toHaveLength(2)
    expect(ownerLogs.find((log) => log.action === 'create')?.metadata).toMatchObject({
      after: expect.objectContaining({
        branches: expect.arrayContaining([
          expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2000 }),
        ]),
      }),
    })
    expect(ownerLogs.find((log) => log.action === 'update')?.metadata).toMatchObject({
      before: expect.objectContaining({
        branches: expect.arrayContaining([
          expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2000 }),
        ]),
      }),
      after: expect.objectContaining({
        branches: expect.arrayContaining([
          expect.objectContaining({ branchId: f.a1.branchId, commissionBps: 2500 }),
        ]),
      }),
    })
    expect(JSON.stringify(ownerLogs)).toMatch(/commissionBps/)

    actAs(f.b.tenantId, f.b.slug, f.b.roles.owner)
    const foreign = await getDocumentActivity('delivery_platform', created.id)
    expect(foreign.status).toBe(200)
    expect(foreign.headers.get('cache-control')).toBe('private, no-store')
    expect(await foreign.json()).toEqual([])

    actAs(f.a.tenantId, f.a.slug, { id: systemManagerId, role: 'system_manager' })
    const direct = await getActivityLogs('?entityType=delivery_platform&limit=50')
    expect(direct.status).toBe(200)
    expect(JSON.stringify(await direct.json())).not.toMatch(
      /commissionBps|commissionPercent|commission|bps|"before"|"after"/i,
    )
    expect(await auditRows(f.a.tenantId, created.id)).toHaveLength(2)
  })

  it('protects accounting clearing audit metadata in activity-logs and document-activity', async () => {
    actAsOwnerA()
    const clearingBefore = await clearingAccountId(f.a.tenantId)
    expect((await putAccountingSettings({ platformClearingAccountId: null })).status).toBe(200)
    expect((await putAccountingSettings({
      platformClearingAccountId: f.a.accounts.receivable,
    })).status).toBe(200)
    const markerBefore = `keep-before-${crypto.randomUUID()}`
    const markerAfter = `keep-after-${crypto.randomUUID()}`
    await pg.query(
      `insert into activity_logs (tenant_id, user_id, action, entity_type, entity_id, metadata)
       values ($1, $2, 'update', 'accounting_settings', $3, $4::jsonb)`,
      [
        f.a.tenantId,
        f.a.roles.owner.id,
        f.a.accountingSettingsId,
        JSON.stringify({
          before: { platformClearingAccountId: null, auditMarker: markerBefore },
          after: { platformClearingAccountId: f.a.accounts.receivable, auditMarker: markerAfter },
        }),
      ],
    )
    try {
      const stored = (await auditRows(f.a.tenantId, f.a.accountingSettingsId))
        .filter((row) => row.entity_type === 'accounting_settings')
      expect(stored).toHaveLength(3)
      const markerRow = stored.find((row) => JSON.stringify(row.metadata).includes(markerBefore))
      expect(markerRow?.metadata).toMatchObject({
        before: { platformClearingAccountId: null, auditMarker: markerBefore },
        after: { platformClearingAccountId: f.a.accounts.receivable, auditMarker: markerAfter },
      })
      const storedMetadata = JSON.stringify(stored.map((row) => row.metadata))
      expect(storedMetadata).toContain('"platformClearingAccountId":null')
      expect(storedMetadata).toContain(f.a.accounts.platformClearing)
      expect(storedMetadata).toContain(f.a.accounts.receivable)

      await pg.query(
        `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
         values ($1, 'manager'::user_role, 'viewReports', true)`,
        [f.a.tenantId],
      )
      await refreshPermissions(f.a.tenantId)

      const bothReaders = async () => {
        const activity = await getActivityLogs('?entityType=accounting_settings&limit=50')
        const document = await getDocumentActivity('accounting_settings', f.a.accountingSettingsId)
        return { activity, document }
      }

      actAsOwnerA()
      const ownerReads = await bothReaders()
      expect(ownerReads.activity.status).toBe(200)
      expect(ownerReads.activity.headers.get('cache-control')).toBe('private, no-store')
      expect(ownerReads.document.status).toBe(200)
      expect(ownerReads.document.headers.get('cache-control')).toBe('private, no-store')
      const ownerActivityBody = await ownerReads.activity.json() as {
        logs: Array<{ metadata?: Record<string, unknown> | null }>
      }
      const ownerDocumentLogs = await ownerReads.document.json() as Array<{
        metadata?: Record<string, unknown> | null
      }>
      expect(ownerActivityBody.logs).toHaveLength(3)
      expect(ownerDocumentLogs).toHaveLength(3)
      for (const logs of [ownerActivityBody.logs, ownerDocumentLogs]) {
        const serialized = JSON.stringify(logs)
        expect(serialized).toContain('platformClearingAccountId')
        expect(serialized).toContain(f.a.accounts.receivable)
        expect(serialized).toContain(f.a.accounts.platformClearing)
        expect(serialized).toContain(markerBefore)
        expect(serialized).toContain(markerAfter)
      }

      const deniedActors: Array<[string, () => void]> = [
        ['manager-reporting', () => actAs(f.a.tenantId, f.a.slug, f.a.roles.manager)],
        ['system_manager', () => actAs(f.a.tenantId, f.a.slug, { id: systemManagerId, role: 'system_manager' })],
        ['cashier', () => actAs(f.a.tenantId, f.a.slug, f.a.roles.cashier)],
      ]
      for (const [label, become] of deniedActors) {
        become()
        const reads = await bothReaders()
        if (label === 'cashier') {
          expect(reads.activity.status).toBe(403)
          expect(JSON.stringify(await reads.activity.json())).not.toContain('platformClearingAccountId')
        } else {
          expect(reads.activity.status).toBe(200)
          expect(reads.activity.headers.get('cache-control')).toBe('private, no-store')
          const body = await reads.activity.json() as { logs: Array<Record<string, unknown>> }
          expect(body.logs).toHaveLength(3)
          const serialized = JSON.stringify(body.logs)
          expect(serialized).not.toContain('platformClearingAccountId')
          expect(serialized).not.toContain(f.a.accounts.receivable)
          expect(serialized).not.toContain(f.a.accounts.platformClearing)
          expect(serialized).toContain(markerBefore)
          expect(serialized).toContain(markerAfter)
        }
        expect(reads.document.status).toBe(200)
        expect(reads.document.headers.get('cache-control')).toBe('private, no-store')
        const documentSerialized = JSON.stringify(await reads.document.json())
        expect(documentSerialized).not.toContain('platformClearingAccountId')
        expect(documentSerialized).not.toContain(f.a.accounts.receivable)
        expect(documentSerialized).not.toContain(f.a.accounts.platformClearing)
        expect(documentSerialized).toContain(markerBefore)
        expect(documentSerialized).toContain(markerAfter)
      }

      actAs(f.b.tenantId, f.b.slug, f.b.roles.owner)
      const foreignReads = await bothReaders()
      expect(foreignReads.activity.status).toBe(200)
      expect(foreignReads.activity.headers.get('cache-control')).toBe('private, no-store')
      const foreignActivityBody = await foreignReads.activity.json()
      expect(foreignActivityBody).toMatchObject({ logs: [] })
      expect(foreignReads.document.status).toBe(200)
      expect(foreignReads.document.headers.get('cache-control')).toBe('private, no-store')
      const foreignDocumentBody = await foreignReads.document.json()
      expect(foreignDocumentBody).toEqual([])
      expect(JSON.stringify(foreignActivityBody)).not.toContain(markerBefore)
      expect(JSON.stringify(foreignDocumentBody)).not.toContain(markerAfter)

      actAsOwnerA()
      await pg.query('revoke select on role_permission_overrides from app_user')
      try {
        const unreadableReads = await bothReaders()
        for (const response of [unreadableReads.activity, unreadableReads.document]) {
          expect([200, 503]).toContain(response.status)
          const text = JSON.stringify(await response.json())
          expect(text).not.toContain('platformClearingAccountId')
          expect(text).not.toContain(f.a.accounts.receivable)
          expect(text).not.toContain(f.a.accounts.platformClearing)
          if (response.status === 200) {
            expect(response.headers.get('cache-control')).toBe('private, no-store')
          }
        }
      } finally {
        await pg.query('grant select on role_permission_overrides to app_user')
      }
    } finally {
      // Restore the fixture's initial mapping for subsequent tests.
      actAsOwnerA()
      await putAccountingSettings({ platformClearingAccountId: clearingBefore })
    }
    expect(await clearingAccountId(f.a.tenantId)).toBe(clearingBefore)
    expect((await auditRows(f.a.tenantId, f.a.accountingSettingsId))
      .filter((row) => row.entity_type === 'accounting_settings')).toHaveLength(4)
  })

  it('denies roles missing manageAccounting before parsing a restaurant clearing PUT without mutation', async () => {
    const setRoleOverride = async (role: string, permission: string, granted: boolean) => {
      await pg.query(
        'delete from role_permission_overrides where tenant_id=$1 and role=$2::user_role and permission_key=$3',
        [f.a.tenantId, role, permission],
      )
      await pg.query(
        `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
         values ($1, $2::user_role, $3, $4)`,
        [f.a.tenantId, role, permission, granted],
      )
    }
    for (const role of ['system_manager', 'cashier', 'chef', 'waiter', 'manager']) {
      await setRoleOverride(role, 'manageSettings', true)
    }
    await setRoleOverride('manager', 'manageAccounting', false)
    await refreshPermissions(f.a.tenantId)

    const initialClearing = await clearingAccountId(f.a.tenantId)
    const [settingsBefore] = (await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows
    const auditsBefore = (await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length
    const actors: Array<[string, FixtureRoleLike]> = [
      ['system_manager', { id: systemManagerId, role: 'system_manager' }],
      ['cashier', f.a.roles.cashier],
      ['chef', f.a.roles.chef],
      ['waiter', f.a.roles.waiter],
      ['manager', f.a.roles.manager],
    ]

    for (const [role, user] of actors) {
      actAs(f.a.tenantId, f.a.slug, user, { role })
      const clearingRequest = jsonRequest('/api/accounting/settings', 'PUT', {
        platformClearingAccountId: f.a.accounts.receivable,
      })
      const clearingResponse = await PUTAccountingSettings(clearingRequest)
      expect(clearingResponse.status).toBe(403)
      const clearingBody = await clearingResponse.json() as Record<string, unknown>
      expect(clearingBody).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
      expect(JSON.stringify(clearingBody)).not.toContain(f.a.accounts.receivable)
      expect(clearingRequest.bodyUsed).toBe(false)

      const ordinaryRequest = jsonRequest('/api/accounting/settings', 'PUT', {
        autoPostSales: !settingsBefore.auto_post_sales,
      })
      const ordinaryResponse = await PUTAccountingSettings(ordinaryRequest)
      expect(ordinaryResponse.status).toBe(403)
      expect(ordinaryRequest.bodyUsed).toBe(false)
    }

    actAs(f.a.tenantId, f.a.slug, { id: systemManagerId, role: 'system_manager' })
    const malformedRequest = rawJsonRequest(
      '/api/accounting/settings',
      'PUT',
      '{"platformClearingAccountId":',
    )
    const malformedResponse = await PUTAccountingSettings(malformedRequest)
    expect(malformedResponse.status).toBe(403)
    expect(await malformedResponse.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
    expect(malformedRequest.bodyUsed).toBe(false)

    expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)
    expect((await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows).toEqual([{ auto_post_sales: settingsBefore.auto_post_sales }])
    expect((await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length).toBe(auditsBefore)
  })

  it('keeps a non-restaurant early manageAccounting denial generic without platform code or body read', async () => {
    const initialClearing = await clearingAccountId(f.a.tenantId)
    const [settingsBefore] = (await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows
    const auditsBefore = (await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length

    await pg.query("update tenants set business_type='retail' where id=$1", [f.a.tenantId])
    try {
      actAs(f.a.tenantId, f.a.slug, { id: systemManagerId, role: 'system_manager' }, { businessType: 'retail' })
      const request = jsonRequest('/api/accounting/settings', 'PUT', {
        platformClearingAccountId: f.a.accounts.receivable,
      })
      const response = await PUTAccountingSettings(request)
      expect(response.status).toBe(403)
      const body = await response.json() as Record<string, unknown>
      expect(body).toMatchObject({ error: 'Insufficient permissions' })
      expect(body).not.toHaveProperty('code')
      expect(JSON.stringify(body)).not.toContain('PLATFORM_SETTINGS_FORBIDDEN')
      expect(request.bodyUsed).toBe(false)
    } finally {
      await pg.query("update tenants set business_type='restaurant' where id=$1", [f.a.tenantId])
    }

    expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)
    expect((await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows).toEqual([{ auto_post_sales: settingsBefore.auto_post_sales }])
    expect((await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length).toBe(auditsBefore)
  })

  it('passes through 503 for unreadable non-owner restaurant overrides before reading the body', async () => {
    const initialClearing = await clearingAccountId(f.a.tenantId)
    const [settingsBefore] = (await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows
    const auditsBefore = (await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length

    actAs(f.a.tenantId, f.a.slug, { id: systemManagerId, role: 'system_manager' })
    invalidatePermissionCache(f.a.tenantId)
    try {
      const request = jsonRequest('/api/accounting/settings', 'PUT', {
        platformClearingAccountId: f.a.accounts.receivable,
      })
      const response = await PUTAccountingSettings(request)
      expect(response.status).toBe(503)
      const body = await response.json() as Record<string, unknown>
      expect(body).toEqual({ error: 'Permissions are temporarily unavailable' })
      expect(body).not.toHaveProperty('code')
      expect(request.bodyUsed).toBe(false)
    } finally {
      await refreshPermissions(f.a.tenantId)
    }

    expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)
    expect((await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows).toEqual([{ auto_post_sales: settingsBefore.auto_post_sales }])
    expect((await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length).toBe(auditsBefore)
  })

  it('authorizes a raw platform clearing field before accounting schema validation and locks', async () => {
    const mapping = await clearingAccountId(f.a.tenantId)
    const audits = async () =>
      (await auditRows(f.a.tenantId)).filter((row) => row.entity_type === 'accounting_settings').length
    const initialAudits = await audits()

    for (const bad of ['not-a-uuid', null, '']) {
      actAs(f.a.tenantId, f.a.slug, f.a.roles.manager)
      const manager = await putAccountingSettings({ platformClearingAccountId: bad })
      expect(manager.status).toBe(403)
      expect(await manager.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
      expect(await clearingAccountId(f.a.tenantId)).toBe(mapping)
      expect(await audits()).toBe(initialAudits)

      actAs(f.a.tenantId, f.a.slug, { id: accountsManagerId, role: 'accounts_manager' })
      const accountsManager = await putAccountingSettings({ platformClearingAccountId: bad })
      expect(accountsManager.status).toBe(403)
      expect(await accountsManager.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
    }

    actAs(f.a.tenantId, f.a.slug, f.a.roles.manager)
    const beforeValidation = await putAccountingSettings({
      platformClearingAccountId: 'not-a-uuid',
      autoPostSales: 'not-a-boolean',
    })
    expect(beforeValidation.status).toBe(403)
    expect(await beforeValidation.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })

    actAs(f.a.tenantId, f.a.slug, f.a.roles.scopedManager)
    const scoped = await putAccountingSettings({ platformClearingAccountId: 'not-a-uuid' })
    expect(scoped.status).toBe(403)
    const scopedDenial = await scoped.json()
    expect(scopedDenial).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    expect(scopedDenial).not.toHaveProperty('code')

    await pg.query("update tenants set business_type='retail' where id=$1", [f.a.tenantId])
    try {
      actAsOwnerA()
      const ineligible = await putAccountingSettings({ platformClearingAccountId: 'not-a-uuid' })
      expect(ineligible.status).toBe(400)
      expect(await ineligible.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
    } finally {
      await pg.query("update tenants set business_type='restaurant' where id=$1", [f.a.tenantId])
    }

    actAsOwnerA()
    await pg.query('revoke select on role_permission_overrides from app_user')
    try {
      const unreadable = await putAccountingSettings({ platformClearingAccountId: '' })
      expect(unreadable.status).toBe(503)
      expect(await unreadable.json()).toMatchObject({
        error: 'Permissions are temporarily unavailable',
      })
    } finally {
      await pg.query('grant select on role_permission_overrides to app_user')
    }

    for (const malformed of ['not-a-uuid']) {
      const invalid = await putAccountingSettings({ platformClearingAccountId: malformed })
      expect(invalid.status).toBe(400)
      expect(JSON.stringify(await invalid.json())).not.toMatch(
        /PLATFORM_SETTINGS_FORBIDDEN|PLATFORM_INELIGIBLE|Permissions are temporarily unavailable/,
      )
    }
    expect(await clearingAccountId(f.a.tenantId)).toBe(mapping)
    expect(await audits()).toBe(initialAudits)
  })

  it('treats an owner empty clearing value as a legacy no-op and explicit null as a clear', async () => {
    const audits = async () =>
      (await auditRows(f.a.tenantId)).filter((row) => row.entity_type === 'accounting_settings').length
    const initialAudits = await audits()
    const mapping = await clearingAccountId(f.a.tenantId)
    expect(mapping).not.toBeNull()

    actAsOwnerA()
    const empty = await putAccountingSettings({ platformClearingAccountId: '' })
    expect(empty.status).toBe(200)
    expect(await clearingAccountId(f.a.tenantId)).toBe(mapping)
    expect(await audits()).toBe(initialAudits)

    const cleared = await putAccountingSettings({ platformClearingAccountId: null })
    expect(cleared.status).toBe(200)
    expect(await clearingAccountId(f.a.tenantId)).toBeNull()
    expect(await audits()).toBe(initialAudits + 1)
  })

  it('sets and explicitly clears the platform clearing account with owner redaction and audit', async () => {
    actAsOwnerA()
    expect(await clearingAccountId(f.a.tenantId)).toBe(f.a.accounts.platformClearing)

    const cleared = await putAccountingSettings({ platformClearingAccountId: null })
    expect(cleared.status).toBe(200)
    expect(await cleared.json()).toMatchObject({ platformClearingAccountId: null })
    expect(await clearingAccountId(f.a.tenantId)).toBeNull()

    const set = await putAccountingSettings({
      platformClearingAccountId: f.a.accounts.receivable,
    })
    expect(set.status).toBe(200)
    expect(await set.json()).toMatchObject({
      platformClearingAccountId: f.a.accounts.receivable,
    })
    expect(await clearingAccountId(f.a.tenantId)).toBe(f.a.accounts.receivable)

    const audits = (await auditRows(f.a.tenantId)).filter(
      (row) => row.entity_type === 'accounting_settings',
    )
    expect(audits).toHaveLength(2)
    expect(audits[0]).toMatchObject({
      tenant_id: f.a.tenantId,
      user_id: f.a.roles.owner.id,
      action: 'update',
      entity_type: 'accounting_settings',
      metadata: {
        before: { platformClearingAccountId: f.a.accounts.platformClearing },
        after: { platformClearingAccountId: null },
      },
    })
    expect(audits[1]).toMatchObject({
      tenant_id: f.a.tenantId,
      user_id: f.a.roles.owner.id,
      action: 'update',
      entity_type: 'accounting_settings',
      metadata: {
        before: { platformClearingAccountId: null },
        after: { platformClearingAccountId: f.a.accounts.receivable },
      },
    })
    expect(await clearingAccountId(f.b.tenantId)).toBeNull()
  })

  it('refuses invalid clearing accounts, hides the mapping from non-owners and fails closed at 503', async () => {
    actAsOwnerA()
    const initialClearing = await clearingAccountId(f.a.tenantId)
    const fixedAssetId = await addAccount(f.a.tenantId, {
      name: 'Platform Fixed Asset',
      rootType: 'asset',
      accountType: 'fixed_asset',
    })
    const groupId = await addAccount(f.a.tenantId, {
      name: 'Platform Group Asset',
      rootType: 'asset',
      accountType: 'current_asset',
      isGroup: true,
    })
    const inactiveId = await addAccount(f.a.tenantId, {
      name: 'Platform Inactive Asset',
      rootType: 'asset',
      accountType: 'current_asset',
      isActive: false,
    })
    const temporaryId = await addAccount(f.a.tenantId, {
      name: 'Platform Temporary Asset',
      rootType: 'asset',
      accountType: 'temporary',
    })

    const invalidIds = [
      f.a.accounts.income,
      f.a.accounts.cash,
      f.a.accounts.bank,
      f.a.accounts.stock,
      fixedAssetId,
      groupId,
      inactiveId,
      f.b.accounts.platformClearing,
    ]
    const auditsBefore = (await auditRows(f.a.tenantId)).length
    for (const accountId of invalidIds) {
      const response = await putAccountingSettings({ platformClearingAccountId: accountId })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'INVALID_PLATFORM_CLEARING_ACCOUNT' })
      expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)
    }
    expect((await auditRows(f.a.tenantId)).length).toBe(auditsBefore)

    const temporaryAccepted = await putAccountingSettings({ platformClearingAccountId: temporaryId })
    expect(temporaryAccepted.status).toBe(200)
    expect(await clearingAccountId(f.a.tenantId)).toBe(temporaryId)
    await putAccountingSettings({ platformClearingAccountId: initialClearing })

    actAs(f.a.tenantId, f.a.slug, f.a.roles.manager)
    const managerGet = await getAccountingSettings()
    expect(managerGet.status).toBe(200)
    expect(await managerGet.json()).not.toHaveProperty('platformClearingAccountId')

    const managerOther = await putAccountingSettings({ autoPostSales: false })
    expect(managerOther.status).toBe(200)
    expect(await managerOther.json()).not.toHaveProperty('platformClearingAccountId')
    expect((await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows).toEqual([{ auto_post_sales: false }])
    expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)

    const managerClearing = await putAccountingSettings({
      platformClearingAccountId: f.a.accounts.receivable,
    })
    expect(managerClearing.status).toBe(403)
    expect(await managerClearing.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
    expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)

    actAs(f.a.tenantId, f.a.slug, { id: accountsManagerId, role: 'accounts_manager' })
    const accountsGet = await getAccountingSettings()
    expect(accountsGet.status).toBe(200)
    expect(await accountsGet.json()).not.toHaveProperty('platformClearingAccountId')
    const accountsOther = await putAccountingSettings({ autoPostSales: true })
    expect(accountsOther.status).toBe(200)
    expect(await accountsOther.json()).not.toHaveProperty('platformClearingAccountId')
    const accountsClearing = await putAccountingSettings({
      platformClearingAccountId: f.a.accounts.receivable,
    })
    expect(accountsClearing.status).toBe(403)
    expect(await accountsClearing.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
    expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)

    const owner = f.a.roles.owner
    const customRoleId = await createCustomRole(f.a.tenantId, 'owner', owner.id, 'owner-accounting')
    actAs(f.a.tenantId, f.a.slug, owner, { role: 'owner', customRoleId })
    const customGet = await getAccountingSettings()
    expect(customGet.status).toBe(200)
    expect(await customGet.json()).not.toHaveProperty('platformClearingAccountId')
    const customClearing = await putAccountingSettings({
      platformClearingAccountId: f.a.accounts.receivable,
    })
    expect(customClearing.status).toBe(403)
    expect(await customClearing.json()).toMatchObject({ code: 'PLATFORM_SETTINGS_FORBIDDEN' })
    expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)

    const accountingAuditsBeforeStaleOwner = (await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length
    const [settingsBeforeStaleOwner] = (await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows
    expect(settingsBeforeStaleOwner).toBeTruthy()

    await pg.query('update users set custom_role_id=null where tenant_id=$1 and id=$2', [f.a.tenantId, owner.id])
    await refreshPermissions(f.a.tenantId)
    await pg.query('update users set is_active=false where tenant_id=$1 and id=$2', [f.a.tenantId, owner.id])
    // Inactive DB owner: stale session grant remains, loaded scope is empty.
    // The company guard rejects the platform field and an ordinary PUT before
    // reading either body, carrying both the scope reason and platform code.
    actAs(f.a.tenantId, f.a.slug, owner, { role: 'owner', businessType: 'restaurant' })
    const revokedClearingRequest = jsonRequest('/api/accounting/settings', 'PUT', {
      platformClearingAccountId: f.a.accounts.receivable,
    })
    const revokedClearing = await PUTAccountingSettings(revokedClearingRequest)
    expect(revokedClearing.status).toBe(403)
    const clearingDenial = await revokedClearing.json()
    expect(clearingDenial).toMatchObject({
      reason: 'COMPANY_SCOPE_REQUIRED',
      code: 'PLATFORM_SETTINGS_FORBIDDEN',
    })
    expect(revokedClearingRequest.bodyUsed).toBe(false)

    const revokedOrdinaryRequest = jsonRequest('/api/accounting/settings', 'PUT', {
      autoPostSales: !settingsBeforeStaleOwner.auto_post_sales,
    })
    const revokedOrdinary = await PUTAccountingSettings(revokedOrdinaryRequest)
    expect(revokedOrdinary.status).toBe(403)
    expect(await revokedOrdinary.json()).toEqual(clearingDenial)
    expect(revokedOrdinaryRequest.bodyUsed).toBe(false)

    expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)
    expect((await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows).toEqual([{ auto_post_sales: settingsBeforeStaleOwner.auto_post_sales }])
    expect((await auditRows(f.a.tenantId))
      .filter((row) => row.entity_type === 'accounting_settings').length).toBe(accountingAuditsBeforeStaleOwner)
    await pg.query('update users set is_active=true where tenant_id=$1 and id=$2', [f.a.tenantId, owner.id])

    await pg.query("update tenants set business_type='retail' where id=$1", [f.a.tenantId])
    try {
      actAs(f.a.tenantId, f.a.slug, owner, { role: 'owner', businessType: 'restaurant' })
      const ineligibleGet = await getAccountingSettings()
      expect(ineligibleGet.status).toBe(200)
      expect(await ineligibleGet.json()).not.toHaveProperty('platformClearingAccountId')
      const ineligiblePut = await putAccountingSettings({
        platformClearingAccountId: f.a.accounts.receivable,
      })
      expect(ineligiblePut.status).toBe(400)
      expect(await ineligiblePut.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
      expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)
    } finally {
      await pg.query("update tenants set business_type='restaurant' where id=$1", [f.a.tenantId])
    }

    await refreshPermissions(f.a.tenantId)
    actAs(f.a.tenantId, f.a.slug, owner, { role: 'owner', businessType: 'restaurant' })
    await pg.query('revoke select on role_permission_overrides from app_user')
    try {
      const unavailable = await putAccountingSettings({
        platformClearingAccountId: f.a.accounts.receivable,
      })
      expect(unavailable.status).toBe(503)
      expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)
    } finally {
      await pg.query('grant select on role_permission_overrides to app_user')
    }
  })

  it('preserves a stored clearing mapping when legacy PUTs omit it or the stored account became ineligible', async () => {
    const accountingAudits = async (tenantId: string) =>
      (await auditRows(tenantId)).filter((row) => row.entity_type === 'accounting_settings')

    actAsOwnerA()
    const initial = f.a.accounts.platformClearing
    expect(await clearingAccountId(f.a.tenantId)).toBe(initial)
    const [before] = (await pg.query<{ auto_post_sales: boolean }>(
      'select auto_post_sales from accounting_settings where tenant_id=$1',
      [f.a.tenantId],
    )).rows
    const initialAudits = (await accountingAudits(f.a.tenantId)).length

    try {
      const legacy = await putAccountingSettings({ autoPostSales: false })
      expect(legacy.status).toBe(200)
      expect(await legacy.json()).toMatchObject({ platformClearingAccountId: initial })
      expect(await clearingAccountId(f.a.tenantId)).toBe(initial)
      expect((await accountingAudits(f.a.tenantId)).length).toBe(initialAudits)

      await pg.query(
        'update chart_of_accounts set is_active=false where tenant_id=$1 and id=$2',
        [f.a.tenantId, initial],
      )

      const legacyWhileIneligible = await putAccountingSettings({ autoPostSales: true })
      expect(legacyWhileIneligible.status).toBe(200)
      expect(await clearingAccountId(f.a.tenantId)).toBe(initial)
      expect((await accountingAudits(f.a.tenantId)).length).toBe(initialAudits)

      const resubmitted = await putAccountingSettings({
        platformClearingAccountId: initial,
      })
      expect(resubmitted.status).toBe(200)
      expect(await clearingAccountId(f.a.tenantId)).toBe(initial)
      expect((await accountingAudits(f.a.tenantId)).length).toBe(initialAudits)

      const changed = await putAccountingSettings({
        platformClearingAccountId: f.a.accounts.receivable,
      })
      expect(changed.status).toBe(200)
      expect(await clearingAccountId(f.a.tenantId)).toBe(f.a.accounts.receivable)
      expect((await accountingAudits(f.a.tenantId)).length).toBe(initialAudits + 1)
    } finally {
      await pg.query(
        'update chart_of_accounts set is_active=true where tenant_id=$1 and id=$2',
        [f.a.tenantId, initial],
      )
      await pg.query(
        'update accounting_settings set auto_post_sales=$2 where tenant_id=$1',
        [f.a.tenantId, before.auto_post_sales],
      )
    }
  })

  it('writes no clearing audit for an unchanged mapping, a repeated clear, or first creation with null', async () => {
    const accountingAudits = async (tenantId: string) =>
      (await auditRows(tenantId)).filter((row) => row.entity_type === 'accounting_settings')

    actAsOwnerA()
    const initialClearing = await clearingAccountId(f.a.tenantId)
    expect(initialClearing).not.toBeNull()
    const initialAudits = (await accountingAudits(f.a.tenantId)).length

    const unchanged = await putAccountingSettings({ platformClearingAccountId: initialClearing })
    expect(unchanged.status).toBe(200)
    expect(await clearingAccountId(f.a.tenantId)).toBe(initialClearing)
    expect((await accountingAudits(f.a.tenantId)).length).toBe(initialAudits)

    const cleared = await putAccountingSettings({ platformClearingAccountId: null })
    expect(cleared.status).toBe(200)
    expect(await clearingAccountId(f.a.tenantId)).toBeNull()
    const afterClear = (await accountingAudits(f.a.tenantId)).length
    expect(afterClear).toBe(initialAudits + 1)

    const clearedAgain = await putAccountingSettings({ platformClearingAccountId: null })
    expect(clearedAgain.status).toBe(200)
    expect(await clearingAccountId(f.a.tenantId)).toBeNull()
    expect((await accountingAudits(f.a.tenantId)).length).toBe(afterClear)

    actAs(f.b.tenantId, f.b.slug, f.b.roles.owner)
    const [originalSettings] = (await pg.query<Record<string, unknown>>(
      'select * from accounting_settings where tenant_id=$1',
      [f.b.tenantId],
    )).rows
    expect(originalSettings).toBeTruthy()
    await pg.query('delete from accounting_settings where tenant_id=$1', [f.b.tenantId])
    try {
      const created = await putAccountingSettings({
        platformClearingAccountId: null,
        autoPostSales: true,
      })
      expect(created.status).toBe(200)
      expect(await clearingAccountId(f.b.tenantId)).toBeNull()
      expect(await accountingAudits(f.b.tenantId)).toHaveLength(0)
    } finally {
      await pg.query('delete from accounting_settings where tenant_id=$1', [f.b.tenantId])
      const columns = Object.keys(originalSettings)
      const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ')
      await pg.query(
        `insert into accounting_settings (${columns.map((column) => `"${column}"`).join(', ')}) values (${placeholders})`,
        columns.map((column) => originalSettings[column]),
      )
    }
  })

  it('keeps an ordinary accounting PUT omitting the clearing mapping working while authority is unreadable', async () => {
    actAsOwnerA()
    const initial = await clearingAccountId(f.a.tenantId)
    const audits = async () =>
      (await auditRows(f.a.tenantId)).filter((row) => row.entity_type === 'accounting_settings').length
    const initialAudits = await audits()
    await pg.query('revoke select on role_permission_overrides from app_user')
    try {
      const legacy = await putAccountingSettings({ autoPostSales: false })
      expect(legacy.status).toBe(200)
      const body = await legacy.json() as Record<string, unknown>
      expect(body).not.toHaveProperty('platformClearingAccountId')
      expect(await clearingAccountId(f.a.tenantId)).toBe(initial)
      expect(await audits()).toBe(initialAudits)
    } finally {
      await pg.query('grant select on role_permission_overrides to app_user')
    }
  })

  // Spec 023 T014 regression (FR-002, AC-002, AC-007): the plan's "active
  // eligible restaurant branches only" rule binds both projections of the
  // owner catalogue — the GET read and the freshly read platform a successful
  // PUT returns. A branch that leaves the eligible set vanishes from both,
  // while its stored terms stay durable and no configuration write may target
  // it anymore.
  it('keeps GET and successful PUT branch visibility in agreement for a configured branch that became inactive and preserves its durable rate', async () => {
    actAsOwnerA()
    const platformId = catalog.platforms.aTalabat.id

    await pg.query('update branches set is_active=false where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a2.branchId,
    ])
    try {
      const catalogueResponse = await listPlatforms()
      expect(catalogueResponse.status).toBe(200)
      const catalogue = await catalogueResponse.json()
      expect(catalogue.branches.map((branch: { id: string }) => branch.id)).toEqual([f.a1.branchId])
      const catalogueTalabat = catalogue.platforms.find(
        (platform: { id: string }) => platform.id === platformId,
      )
      expect(catalogueTalabat.branches).toEqual([
        { branchId: f.a1.branchId, enabled: true, commissionPercent: '20.00', revision: 1 },
      ])

      const renamed = await updatePlatform(platformId, {
        expectedRevision: 1,
        name: 'Talabat GCC',
      })
      expect(renamed.status).toBe(200)
      const renamedBody = await renamed.json()
      expect(renamedBody).toMatchObject({ id: platformId, name: 'Talabat GCC', revision: 2 })
      expect(renamedBody.branches.map((branch: { branchId: string }) => branch.branchId))
        .toEqual([f.a1.branchId])
      expect(renamedBody.branches).toEqual([
        { branchId: f.a1.branchId, enabled: true, commissionPercent: '20.00', revision: 1 },
      ])

      const rateEdit = await updatePlatform(platformId, {
        expectedRevision: 2,
        branches: [{
          branchId: f.a1.branchId,
          expectedRevision: 1,
          commissionPercent: '21.00',
        }],
      })
      expect(rateEdit.status).toBe(200)
      const rateEditBody = await rateEdit.json()
      expect(rateEditBody.branches.map((branch: { branchId: string }) => branch.branchId))
        .toEqual([f.a1.branchId])
      expect(rateEditBody.branches).toEqual([
        { branchId: f.a1.branchId, enabled: true, commissionPercent: '21.00', revision: 2 },
      ])

      // The deactivated branch keeps its accepted terms untouched by both
      // successful writes (AC-007 durability).
      expect(await branchConfig(f.a.tenantId, platformId, f.a2.branchId)).toEqual({
        enabled: true,
        commission_bps: 2250,
        revision: 1,
      })
      const persisted = await platformState(f.a.tenantId, platformId)
      expect(persisted.parent).toMatchObject({ name: 'Talabat GCC', active: true, revision: 3 })
      expect(persisted.branches).toEqual(expect.arrayContaining([
        { branch_id: f.a1.branchId, enabled: true, commission_bps: 2100, revision: 2 },
        { branch_id: f.a2.branchId, enabled: true, commission_bps: 2250, revision: 1 },
      ]))
      expect(persisted.branches).toHaveLength(2)

      const acceptedAudits = await auditRows(f.a.tenantId, platformId)
      expect(acceptedAudits).toHaveLength(2)

      for (const write of [
        { branchId: f.a2.branchId, expectedRevision: 1, commissionPercent: '30.00' },
        { branchId: f.a2.branchId, enabled: true, commissionPercent: '30.00' },
      ]) {
        const refused = await updatePlatform(platformId, {
          expectedRevision: 3,
          branches: [write],
        })
        expect(refused.status).toBe(400)
        expect(await refused.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
        expect(await branchConfig(f.a.tenantId, platformId, f.a2.branchId)).toEqual({
          enabled: true,
          commission_bps: 2250,
          revision: 1,
        })
        expect((await platformState(f.a.tenantId, platformId)).parent).toMatchObject({ revision: 3 })
        expect(await auditRows(f.a.tenantId, platformId)).toHaveLength(acceptedAudits.length)
      }
    } finally {
      await pg.query('update branches set is_active=true where tenant_id=$1 and id=$2', [
        f.a.tenantId,
        f.a2.branchId,
      ])
    }

    // Reactivating the branch exposes the same durable row again, unchanged.
    const afterReactivation = await listPlatforms()
    expect(afterReactivation.status).toBe(200)
    const afterBody = await afterReactivation.json()
    const talabatAfter = afterBody.platforms.find(
      (platform: { id: string }) => platform.id === platformId,
    )
    expect(talabatAfter.branches).toEqual(expect.arrayContaining([
      { branchId: f.a1.branchId, enabled: true, commissionPercent: '21.00', revision: 2 },
      { branchId: f.a2.branchId, enabled: true, commissionPercent: '22.50', revision: 1 },
    ]))
    expect(afterBody.branches.map((branch: { id: string }) => branch.id)).toEqual(
      expect.arrayContaining([f.a1.branchId, f.a2.branchId]),
    )
  })

  // Spec 023 T014 regression (FR-001, AC-008): eligibility is judged per
  // branch activity, not per tenant. An ineligible activity removes every
  // branch from both projections of a restaurant tenant, while a merely
  // disabled assignment on an eligible branch stays listed and administrable.
  it('hides inactive-activity and non-restaurant branches from GET and successful PUT alike while a valid disabled assignment stays visible', async () => {
    actAsOwnerA()
    const platformId = catalog.platforms.aTalabat.id

    await pg.query('update activities set is_active=false where tenant_id=$1 and id=$2', [
      f.a.tenantId,
      f.a.activityId,
    ])
    try {
      const inactiveActivity = await listPlatforms()
      expect(inactiveActivity.status).toBe(200)
      const inactiveBody = await inactiveActivity.json()
      expect(inactiveBody.branches).toEqual([])
      expect(inactiveBody.platforms.find(
        (platform: { id: string }) => platform.id === platformId,
      ).branches).toEqual([])
      const renamed = await updatePlatform(platformId, {
        expectedRevision: 1,
        name: 'Talabat Paused Activity',
      })
      expect(renamed.status).toBe(200)
      expect((await renamed.json()).branches).toEqual([])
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
      const nonRestaurant = await listPlatforms()
      expect(nonRestaurant.status).toBe(200)
      const nonRestaurantBody = await nonRestaurant.json()
      expect(nonRestaurantBody.branches).toEqual([])
      expect(nonRestaurantBody.platforms.find(
        (platform: { id: string }) => platform.id === platformId,
      ).branches).toEqual([])
      const renamed = await updatePlatform(platformId, {
        expectedRevision: 2,
        name: 'Talabat Retail Activity',
      })
      expect(renamed.status).toBe(200)
      expect((await renamed.json()).branches).toEqual([])
    } finally {
      await pg.query("update activities set business_type='restaurant' where tenant_id=$1 and id=$2", [
        f.a.tenantId,
        f.a.activityId,
      ])
    }

    // A disabled assignment on an active eligible branch is a valid owner
    // decision, not an eligibility loss: it stays visible and editable.
    const disabledAssignment = await updatePlatform(platformId, {
      expectedRevision: 3,
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 1,
        enabled: false,
      }],
    })
    expect(disabledAssignment.status).toBe(200)
    expect((await disabledAssignment.json()).branches).toEqual(expect.arrayContaining([
      { branchId: f.a1.branchId, enabled: false, commissionPercent: '20.00', revision: 2 },
      { branchId: f.a2.branchId, enabled: true, commissionPercent: '22.50', revision: 1 },
    ]))
    const catalogueResponse = await listPlatforms()
    expect(catalogueResponse.status).toBe(200)
    const catalogue = await catalogueResponse.json()
    expect(catalogue.platforms.find(
      (platform: { id: string }) => platform.id === platformId,
    ).branches).toEqual(expect.arrayContaining([
      { branchId: f.a1.branchId, enabled: false, commissionPercent: '20.00', revision: 2 },
      { branchId: f.a2.branchId, enabled: true, commissionPercent: '22.50', revision: 1 },
    ]))

    const reEnabled = await updatePlatform(platformId, {
      expectedRevision: 4,
      branches: [{
        branchId: f.a1.branchId,
        expectedRevision: 2,
        enabled: true,
      }],
    })
    expect(reEnabled.status).toBe(200)
    expect((await reEnabled.json()).branches).toEqual(expect.arrayContaining([
      { branchId: f.a1.branchId, enabled: true, commissionPercent: '20.00', revision: 3 },
    ]))
  })
})
