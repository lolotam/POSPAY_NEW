/** @jest-environment node */
/**
 * F8B tenant-isolation closure: the raw `db` helpers of the allowlist, the routes
 * that delegate their tenant transaction, the tables created after 2026-12-06 and
 * the login checks of WSR-004.
 *
 * Every statement of a company that runs in a tenant transaction runs on a real
 * migrated PGlite under the forced RLS of `app_user` (DATABASE_APP_ROLE = app_user).
 * The raw `db` client (permission-cache, file-cleanup) opens no tenant transaction:
 * it runs on the owner session, as the privileged pool does in production, so its
 * isolation rests on its own tenant predicate alone. The superuser connection
 * (`pglite.query`) seeds the rows and answers the ground truth only.
 *
 * ORDERING RULE: the PGlite session becomes the `pospay_tenant` login in the last
 * test and can never become `postgres` again, so `SET SESSION AUTHORIZATION` is
 * written only in Test 4.2 and Group 4 stays the last describe of this file.
 */
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import type { PoolClient } from 'pg'
import { NextRequest } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { authWithCompany, type CompanySession } from '@/lib/auth'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { activityLogs, posOfflineDevices, restaurantCustomerDisplays, restaurantOrders } from '@/lib/db/schema'
import { assertUnprivilegedLogin, PRIVILEGED_LOGIN_CHECK } from '@/lib/db/login-checks'
import { withTenant, withTenantTransaction, type TenantSessionContext } from '@/lib/db/tenant-context'
import { loadCompanyMembership, loadCompanyTenant } from '@/lib/company/screen-context'
import {
  arePermissionOverridesUnknown,
  getCachedCustomRoles,
  getCustomRoleBaseRole,
  getCustomRolePermission,
  getPermissionOverride,
  invalidatePermissionCache,
  loadPermissionsForRequest,
  resetPermissionCacheForTests,
} from '@/lib/auth/permission-cache'
import { logActivityTx } from '@/lib/utils/activity-log'
import { deleteFilesByDocument } from '@/lib/utils/file-cleanup'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { POST as resumeOrder } from '@/app/api/restaurant-orders/[id]/resume/route'
import { GET as listDevices } from '@/app/api/pos/offline/devices/route'
import { GET as listReviews } from '@/app/api/pos/offline/reviews/route'
import { GET as readReview } from '@/app/api/pos/offline/reviews/[reviewId]/route'
import { GET as readDepositLink } from '@/app/api/service-appointments/[id]/deposit/payment-link/route'
import { POST as revokeDisplay } from '@/app/api/restaurant-customer-displays/[id]/revoke/route'

// `pgliteAsPool` answers `connect` only. The raw `db` client (permission-cache,
// file-cleanup) calls `getSharedPool().query(...)` directly, so the shared pool
// carries a `query` that runs on the same single PGlite connection.
let testPool: ReturnType<typeof pgliteAsPool>
function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}
jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => getTestPool(),
  getSharedPool: () => ({
    connect: async () => getTestPool().connect(),
    query: async (...args: Parameters<Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>['query']>) =>
      (await getTestPool().connect()).query(...args),
  }),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))
jest.mock('@/lib/files/storage-lifecycle', () => ({
  deleteObjectIfUnreferenced: jest.fn(async () => ({ deleted: false, kept: true })),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  invalidateStorageCache: jest.fn(),
  requireQuota: jest.fn(async () => null),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.setTimeout(120000)

type Fixture = Awaited<ReturnType<typeof seedRestaurantFixture>>
type AuditDb = Awaited<ReturnType<typeof createMigratedPglite>>
type Site = { tenantId: string; branchId: string; actor: string }

const HOST = 'kitchen-a.test'
const ORIGIN = 'https://' + HOST
const AUDIT_ENTITY = 'f8b_isolation_audit'
const DEVICE_LABEL_B = 'F8B Counter B'
const DISPLAY_LABEL_B = 'F8B Lobby B'
const CUSTOMER_NAME_B = 'F8B Customer B'

const savedEnv = {
  appRole: process.env.DATABASE_APP_ROLE,
  baseDomain: process.env.NEXT_PUBLIC_BASE_DOMAIN,
}

let pglite: AuditDb
let f: Fixture
let sessionA: TenantSessionContext
let sessionB: TenantSessionContext
let companyA: CompanySession
// Shared by Group 3 and by the last test of Group 4.
let deviceAId: string
let deviceBId: string

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXT_PUBLIC_BASE_DOMAIN = 'test'
  pglite = await createMigratedPglite()
  testPool = pgliteAsPool(pglite)
  f = await seedRestaurantFixture(pglite)
  sessionA = { user: { id: f.cashier, tenantId: f.a.tenantId, accountId: null } }
  sessionB = { user: { id: f.foreign, tenantId: f.b.tenantId, accountId: null } }
  companyA = {
    user: {
      id: f.cashier,
      accountId: null,
      email: 'cashier@kitchen-a.test',
      name: 'Cashier',
      role: 'owner',
      tenantId: f.a.tenantId,
      tenantSlug: 'kitchen-a',
      tenantName: 'kitchen-a',
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company',
      sessionToken: 'tok-a',
      sessionVersion: 0,
    },
  }
}, 120000)

afterAll(async () => {
  for (const [key, value] of [
    ['DATABASE_APP_ROLE', savedEnv.appRole],
    ['NEXT_PUBLIC_BASE_DOMAIN', savedEnv.baseDomain],
  ] as const) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await pglite.close()
})

// A fresh process for the permission cache before every test: the fail-closed
// `attempted` state of one company never reaches the route tests of another group.
beforeEach(() => {
  resetPermissionCacheForTests()
  jest.mocked(authWithCompany).mockResolvedValue(companyA)
})
afterEach(() => {
  resetPermissionCacheForTests()
})

/** A 64-character lowercase hex digest (the shape of every `*_digest` column). */
const hex64 = (text: string) => createHash('sha256').update(text).digest('hex')

/** Rows as the superuser sees them: the ground truth, never the statement under test. */
async function groundTruth<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  return (await pglite.query<Row>(text, params)).rows
}

/** A request of the owner of Tenant A on its own origin. */
function apiRequest(method: 'GET' | 'POST', routePath: string, options: { body?: unknown; key?: string } = {}) {
  const headers: Record<string, string> = { host: HOST, origin: ORIGIN }
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  if (options.key) headers['Idempotency-Key'] = options.key
  return new NextRequest(ORIGIN + routePath, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })
}

async function seedOfflineRegister(
  site: { tenantId: string; branchId: string; posProfileId: string; actor: string },
  label: string,
  receiptPrefix: string,
) {
  const [branch] = await groundTruth<{ activity_id: string }>(
    'select activity_id from branches where tenant_id=$1 and id=$2', [site.tenantId, site.branchId])
  if (!branch) throw new Error('the offline register site has no branch')
  const deviceId = crypto.randomUUID()
  await pglite.query(`insert into pos_offline_devices
    (id,tenant_id,branch_id,activity_id,pos_profile_id,label,receipt_prefix,public_key,key_thumbprint,enrolled_by)
    values ($1,$2,$3,$4,$5,$6,$7,'{}'::jsonb,$8,$9)`, [
    deviceId, site.tenantId, site.branchId, branch.activity_id, site.posProfileId,
    label, receiptPrefix, hex64(deviceId), site.actor,
  ])
  return deviceId
}

/** An enabled policy and one pending display, as the registration route leaves them. */
async function seedPendingDisplay(site: Site, label: string) {
  await pglite.query(`insert into restaurant_customer_display_policies(tenant_id,branch_id,enabled,updated_by)
    values($1,$2,true,$3)`, [site.tenantId, site.branchId, site.actor])
  const displayId = crypto.randomUUID()
  await pglite.query(`insert into restaurant_customer_displays
    (tenant_id,branch_id,id,label,created_by,authorization_generation,pairing_digest,pairing_expires_at)
    values($1,$2,$3,$4,$5,1,$6,now()+interval '1 hour')`, [
    site.tenantId, site.branchId, displayId, label, site.actor, hex64(displayId),
  ])
  return displayId
}

describe('Group 1 — allowlist closure invariants (tenant-isolation-allowlist.json)', () => {
  interface Allowlist {
    routes: Record<string, string>
    rawDbModules: Record<string, string>
    withoutTenantCallers: Record<string, string>
  }
  const fixture = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'src', '__tests__', 'fixtures', 'tenant-isolation-allowlist.json'), 'utf8'),
  ) as Allowlist
  const modules = Object.entries(fixture.rawDbModules)

  it('audits at least 39 raw-db modules', () => {
    expect(Object.keys(fixture.rawDbModules).length).toBeGreaterThanOrEqual(39)
  })

  it('leaves no raw-db module unreviewed', () => {
    const unreviewed = modules.filter(([, reason]) => reason.trim().toLowerCase() === 'unreviewed')
    expect(unreviewed).toEqual([])
    expect(modules.filter(([, reason]) => reason === 'unreviewed')).toEqual([])
  })

  it('gives every raw-db module a non-empty trimmed reason', () => {
    expect(modules.length).toBeGreaterThan(0)
    for (const [key, reason] of modules) {
      expect(typeof reason).toBe('string')
      expect(reason.length).toBeGreaterThan(0)
      expect(reason).toBe(reason.trim())
      expect(key.length).toBeGreaterThan(0)
    }
  })

  it('names only files that exist on disk', () => {
    const missing = Object.keys(fixture.rawDbModules)
      .filter((key) => !fs.existsSync(path.join(process.cwd(), key)))
    expect(missing).toEqual([])
  })

  it('keeps the swept attendance and leave modules out of the allowlist', () => {
    const serialized = JSON.stringify(fixture)
    expect(serialized).not.toMatch(/attendance/i)
    expect(serialized).not.toMatch(/leave_overtime|leave\/approval-grants/)
  })
})

describe('Group 2 — audited rawDbModules helpers: tenant transactions under the forced RLS of app_user, raw db on the owner session', () => {
  let customRoleA: string
  let customRoleB: string
  let sharedDocId: string
  let fileAId: string
  let fileBId: string
  let fileUrlA: string
  let fileUrlB: string

  beforeAll(async () => {
    customRoleA = crypto.randomUUID()
    customRoleB = crypto.randomUUID()
    for (const [tenantId, customRoleId, manageSales, createSales] of [
      [f.a.tenantId, customRoleA, false, true],
      [f.b.tenantId, customRoleB, true, false],
    ] as const) {
      await pglite.query(`insert into custom_roles(id,tenant_id,name,slug,base_role)
        values($1,$2,$3,$4,'cashier')`, [customRoleId, tenantId, 'F8B desk ' + customRoleId, 'f8b-' + customRoleId])
      await pglite.query(`insert into role_permission_overrides(tenant_id,role,permission_key,is_granted)
        values($1,'cashier','manageSales',$2)`, [tenantId, manageSales])
      await pglite.query(`insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted)
        values($1,$2,'createSales',$3)`, [tenantId, customRoleId, createSales])
    }
    // The same synthetic document id in both companies: only the tenant bounds the delete.
    sharedDocId = crypto.randomUUID()
    fileAId = crypto.randomUUID()
    fileBId = crypto.randomUUID()
    fileUrlA = 'private/f8b/' + fileAId + '.pdf'
    fileUrlB = 'private/f8b/' + fileBId + '.pdf'
    for (const [fileId, tenantId, url, uploader] of [
      [fileAId, f.a.tenantId, fileUrlA, f.cashier],
      [fileBId, f.b.tenantId, fileUrlB, f.foreign],
    ] as const) {
      // file_size and file_type: chk_file_has_metadata (0026) requires both on a non-folder row.
      await pglite.query(`insert into files(id,tenant_id,file_name,file_url,file_size,file_type,attached_to_type,attached_to_id,uploaded_by)
        values($1,$2,'f8b-shared.txt',$3,10,'text/plain','item',$4,$5)`, [fileId, tenantId, url, sharedDocId, uploader])
    }
  })

  describe('permission-cache', () => {
    beforeEach(() => {
      resetPermissionCacheForTests()
    })
    afterEach(() => {
      resetPermissionCacheForTests()
    })

    it('loads the overrides and the custom roles of each company, never those of the other one', async () => {
      // Ground truth: both companies own two overrides and one custom role.
      expect(await groundTruth(`select tenant_id, count(*)::int as overrides from role_permission_overrides
        group by tenant_id order by tenant_id`)).toEqual(expect.arrayContaining([
          { tenant_id: f.a.tenantId, overrides: 2 },
          { tenant_id: f.b.tenantId, overrides: 2 },
        ]))

      // A company that was never attempted answers the system defaults, not a guess.
      expect(arePermissionOverridesUnknown(f.a.tenantId)).toBe(false)
      expect(getPermissionOverride(f.a.tenantId, 'cashier', 'manageSales')).toBeUndefined()

      await expect(loadPermissionsForRequest(f.a.tenantId)).resolves.toBe(true)
      await expect(loadPermissionsForRequest(f.b.tenantId)).resolves.toBe(true)

      expect(getPermissionOverride(f.a.tenantId, 'cashier', 'manageSales')).toBe(false)
      expect(getPermissionOverride(f.b.tenantId, 'cashier', 'manageSales')).toBe(true)
      expect(getPermissionOverride(f.a.tenantId, 'owner', 'manageSales')).toBeUndefined()

      expect(getCustomRolePermission(f.a.tenantId, customRoleA, 'createSales')).toBe(true)
      expect(getCustomRolePermission(f.a.tenantId, customRoleB, 'createSales')).toBeUndefined()
      expect(getCustomRolePermission(f.b.tenantId, customRoleB, 'createSales')).toBe(false)
      expect(getCustomRolePermission(f.b.tenantId, customRoleA, 'createSales')).toBeUndefined()

      expect(getCustomRoleBaseRole(f.a.tenantId, customRoleA)).toBe('cashier')
      expect(getCustomRoleBaseRole(f.a.tenantId, customRoleB)).toBeUndefined()
      expect(getCustomRoleBaseRole(f.b.tenantId, customRoleB)).toBe('cashier')
      expect(getCustomRoleBaseRole(f.b.tenantId, customRoleA)).toBeUndefined()

      expect(getCachedCustomRoles(f.a.tenantId).map((role) => role.id)).toEqual([customRoleA])
      expect(getCachedCustomRoles(f.b.tenantId).map((role) => role.id)).toEqual([customRoleB])
      expect(arePermissionOverridesUnknown(f.a.tenantId)).toBe(false)
      expect(arePermissionOverridesUnknown(f.b.tenantId)).toBe(false)
    })

    it('invalidates the cache of one company and keeps the cached overrides of the other one', async () => {
      await expect(loadPermissionsForRequest(f.a.tenantId)).resolves.toBe(true)
      await expect(loadPermissionsForRequest(f.b.tenantId)).resolves.toBe(true)

      invalidatePermissionCache(f.a.tenantId)

      // Tenant A is attempted without a usable entry: unknown, so fail closed.
      expect(arePermissionOverridesUnknown(f.a.tenantId)).toBe(true)
      expect(getPermissionOverride(f.a.tenantId, 'cashier', 'manageSales')).toBeUndefined()
      expect(getCustomRolePermission(f.a.tenantId, customRoleA, 'createSales')).toBeUndefined()
      expect(getCustomRoleBaseRole(f.a.tenantId, customRoleA)).toBeUndefined()
      expect(getCachedCustomRoles(f.a.tenantId)).toEqual([])

      // Tenant B was not touched.
      expect(arePermissionOverridesUnknown(f.b.tenantId)).toBe(false)
      expect(getPermissionOverride(f.b.tenantId, 'cashier', 'manageSales')).toBe(true)
      expect(getCustomRolePermission(f.b.tenantId, customRoleB, 'createSales')).toBe(false)
      expect(getCustomRoleBaseRole(f.b.tenantId, customRoleB)).toBe('cashier')
      expect(getCachedCustomRoles(f.b.tenantId).map((role) => role.id)).toEqual([customRoleB])

      // A reload heals Tenant A, with its own rows again.
      await expect(loadPermissionsForRequest(f.a.tenantId)).resolves.toBe(true)
      expect(arePermissionOverridesUnknown(f.a.tenantId)).toBe(false)
      expect(getPermissionOverride(f.a.tenantId, 'cashier', 'manageSales')).toBe(false)
      expect(getCustomRolePermission(f.a.tenantId, customRoleA, 'createSales')).toBe(true)
      expect(getCustomRolePermission(f.a.tenantId, customRoleB, 'createSales')).toBeUndefined()
    })
  })

  it('deleteFilesByDocument removes the rows of one company only, for a document id another company shares', async () => {
    jest.mocked(deleteObjectIfUnreferenced).mockClear()
    expect(await groundTruth('select id from files where attached_to_id=$1', [sharedDocId]))
      .toEqual(expect.arrayContaining([{ id: fileAId }, { id: fileBId }]))

    const result = await deleteFilesByDocument(f.a.tenantId, 'item', sharedDocId, 'kitchen-a')

    expect(result).toEqual({ deleted: 0, skipped: 1, errors: [] })
    expect(jest.mocked(deleteObjectIfUnreferenced)).toHaveBeenCalledTimes(1)
    expect(jest.mocked(deleteObjectIfUnreferenced))
      .toHaveBeenCalledWith(f.a.tenantId, fileUrlA, 'kitchen-a', 'files.delete_document:item')

    // The row of Tenant B is the only one left, exactly as it was seeded.
    expect(await groundTruth('select id from files where attached_to_id=$1', [sharedDocId]))
      .toEqual([{ id: fileBId }])
    expect(await groundTruth(`select tenant_id,file_name,file_url,is_private,is_folder,attached_to_type
      from files where id=$1`, [fileBId])).toEqual([{
        tenant_id: f.b.tenantId, file_name: 'f8b-shared.txt', file_url: fileUrlB,
        is_private: false, is_folder: false, attached_to_type: 'item',
      }])
  })

  it('logActivityTx writes and reads inside the transaction of its own company only', async () => {
    const markerA = crypto.randomUUID()
    const markerB = crypto.randomUUID()
    await withTenant(sessionA, (db) => logActivityTx(db, {
      tenantId: f.a.tenantId, userId: f.cashier, action: 'create',
      entityType: AUDIT_ENTITY, entityId: markerA, description: 'tenant A audit row',
    }))
    await withTenant(sessionB, (db) => logActivityTx(db, {
      tenantId: f.b.tenantId, userId: f.foreign, action: 'create',
      entityType: AUDIT_ENTITY, entityId: markerB, description: 'tenant B audit row',
    }))

    const visible = (session: TenantSessionContext) => withTenant(session, async (db) =>
      (await db.select({ entityId: activityLogs.entityId }).from(activityLogs)
        .where(eq(activityLogs.entityType, AUDIT_ENTITY))).map((row) => row.entityId))
    expect(await visible(sessionA)).toEqual([markerA])
    expect(await visible(sessionB)).toEqual([markerB])

    expect(
      (await groundTruth<{ entity_id: string }>(
        'select entity_id from activity_logs where entity_type=$1 order by entity_id',
        [AUDIT_ENTITY],
      )).map((row) => row.entity_id),
    ).toEqual([markerA, markerB].sort())
  })

  it('logActivityTx cannot write a row of another company from inside a tenant transaction', async () => {
    const smuggled = crypto.randomUUID()
    await expect(withTenant(sessionA, (db) => logActivityTx(db, {
      tenantId: f.b.tenantId, userId: f.foreign, action: 'create', entityType: AUDIT_ENTITY, entityId: smuggled,
    }))).rejects.toMatchObject({
      cause: { code: '42501', message: expect.stringMatching(/row-level security/i) },
    })
    expect(await groundTruth('select id from activity_logs where entity_id=$1', [smuggled])).toEqual([])
  })

  it('loadCompanyTenant returns the company of the session only when the slug names that company', async () => {
    await expect(loadCompanyTenant({ tenantId: f.a.tenantId, slug: 'kitchen-a' }))
      .resolves.toMatchObject({ id: f.a.tenantId, slug: 'kitchen-a' })
    await expect(loadCompanyTenant({ tenantId: f.a.tenantId, slug: 'kitchen-b' })).resolves.toBeNull()
    await expect(loadCompanyTenant({ tenantId: f.b.tenantId, slug: 'kitchen-a' })).resolves.toBeNull()
  })

  it('loadCompanyMembership returns an active member of the company of the session only', async () => {
    await expect(loadCompanyMembership({ tenantId: f.a.tenantId, userId: f.cashier }))
      .resolves.toEqual({ id: f.cashier, role: 'owner' })
    await expect(loadCompanyMembership({ tenantId: f.a.tenantId, userId: f.foreign })).resolves.toBeNull()
    await expect(loadCompanyMembership({ tenantId: f.b.tenantId, userId: f.foreign }))
      .resolves.toEqual({ id: f.foreign, role: 'owner' })
  })
})

describe('Group 3 — routes that delegate the tenant transaction, and the tables created after 2026-12-06', () => {
  let reviewBId: string
  let appointmentBId: string
  let displayAId: string
  let displayBId: string

  beforeAll(async () => {
    const siteA = { tenantId: f.a.tenantId, branchId: f.a1.branchId, actor: f.cashier }
    const siteB = { tenantId: f.b.tenantId, branchId: f.b1.branchId, actor: f.foreign }
    const registerB = { ...siteB, posProfileId: f.openings[3].posProfileId }

    deviceAId = await seedOfflineRegister(
      { ...siteA, posProfileId: f.openings[0].posProfileId }, 'F8B Counter A', 'F8BA0001')
    deviceBId = await seedOfflineRegister(registerB, DEVICE_LABEL_B, 'F8BB0002')

    // One credential, grant, action and review of Tenant B.
    const credentialBId = crypto.randomUUID()
    const grantBId = crypto.randomUUID()
    const actionBId = crypto.randomUUID()
    await pglite.query(`insert into pos_offline_credentials
      (id,tenant_id,branch_id,device_id,user_id,credential_id,public_key,algorithm,user_handle,rp_id,origin)
      values ($1,$2,$3,$4,$5,'f8b-credential-b',decode('01','hex'),-7,'f8b-handle-b','kitchen-b.test','https://kitchen-b.test')`,
    [credentialBId, siteB.tenantId, siteB.branchId, deviceBId, siteB.actor])
    await pglite.query(`insert into pos_offline_grants
      (id,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
      values ($1,$2,$3,$4,$5,$6,1,1,'f8b-signing-b',$7,'["line.add"]'::jsonb,5,now() + interval '1 hour')`,
    [grantBId, siteB.tenantId, siteB.branchId, deviceBId, siteB.actor, credentialBId, hex64('f8b grant b')])
    await pglite.query(`insert into pos_offline_actions
      (id,tenant_id,branch_id,device_id,grant_id,user_id,pos_profile_id,pos_opening_entry_id,warehouse_id,
       client_order_id,restaurant_order_id,device_sequence,idempotency_key,operation,origin,command_digest,
       request_body,depends_on,snapshot_id,captured_at,state)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,$12,'line.add','online',$13,'{}'::jsonb,'[]'::jsonb,$14,now(),'conflict')`,
    [actionBId, siteB.tenantId, siteB.branchId, deviceBId, grantBId, siteB.actor, registerB.posProfileId,
      f.openings[3].id, f.b1.warehouseId, crypto.randomUUID(), f.b1.order.id, crypto.randomUUID(),
      hex64('f8b action b'), crypto.randomUUID()])
    reviewBId = (await pglite.query<{ id: string }>(`insert into pos_offline_reviews
      (tenant_id,branch_id,action_id,category,reason_code,state)
      values($1,$2,$3,'conflict','F8B_STALE_ORDER','open') returning id`,
    [siteB.tenantId, siteB.branchId, actionBId])).rows[0].id

    // One customer and one appointment of Tenant B.
    const customerBId = crypto.randomUUID()
    appointmentBId = crypto.randomUUID()
    await pglite.query(`insert into customers(id,tenant_id,name,phone)
      values($1,$2,$3,'+96550000002')`, [customerBId, siteB.tenantId, CUSTOMER_NAME_B])
    await pglite.query(`insert into service_appointments
      (id,tenant_id,branch_id,staff_user_id,customer_id,created_by,
       status,scheduled_date,scheduled_time,time_zone,offset_minutes,starts_at,blocked_until,duration_minutes,buffer_minutes)
      values($1,$2,$3,$4,$5,$4,'scheduled','2027-01-05','09:00','UTC',0,'2027-01-05T09:00Z','2027-01-05T09:30Z',30,0)`,
    [appointmentBId, siteB.tenantId, siteB.branchId, siteB.actor, customerBId])

    // An enabled policy and one pending display in each company.
    displayAId = await seedPendingDisplay(siteA, 'F8B Lobby A')
    displayBId = await seedPendingDisplay(siteB, DISPLAY_LABEL_B)
  })

  describe('POST /api/restaurant-orders/[id]/resume (billCommand)', () => {
    const billVersion = (session: TenantSessionContext, orderId: string) => withTenant(session, async (db) => {
      const rows = await db.select({ updatedAt: restaurantOrders.updatedAt }).from(restaurantOrders)
        .where(eq(restaurantOrders.id, orderId))
      return rows.map((row) => row.updatedAt.toISOString())
    })
    const billFingerprint = (orderId: string) => groundTruth<{ updated_at: string; status: string }>(
      'select updated_at::text as updated_at, status from restaurant_orders where id=$1', [orderId])
    const resume = (orderId: string, body: { branchId: string; expectedUpdatedAt: string }) =>
      resumeOrder(apiRequest('POST', `/api/restaurant-orders/${orderId}/resume`, { body, key: crypto.randomUUID() }),
        { params: Promise.resolve({ id: orderId }) })

    it('lets the owner resume its own order (positive control)', async () => {
      const [versionA] = await billVersion(sessionA, f.a1.order.id)
      const response = await resume(f.a1.order.id, { branchId: f.a1.branchId, expectedUpdatedAt: versionA })
      expect([response.status, await response.json()])
        .toEqual([200, expect.objectContaining({ id: f.a1.order.id })])
      expect(await billVersion(sessionA, f.a1.order.id)).not.toEqual([versionA])
    })

    it('refuses the order of another company with its own branch or with the branch of that company', async () => {
      const fingerprintB = await billFingerprint(f.b1.order.id)
      expect(fingerprintB).toEqual([{ updated_at: expect.any(String), status: 'open' }])
      // The version Tenant B itself would send: a valid datetime for the strict body schema.
      const [foreignVersion] = await billVersion(sessionB, f.b1.order.id)
      expect(Date.parse(foreignVersion)).not.toBeNaN()

      for (const branchId of [f.a1.branchId, f.b1.branchId]) {
        const response = await resume(f.b1.order.id, { branchId, expectedUpdatedAt: foreignVersion })
        expect([403, 404]).toContain(response.status)
        const serialized = JSON.stringify(await response.json())
        expect(serialized).not.toContain(f.b1.order.id)
        expect(serialized).not.toContain(foreignVersion)
        expect(serialized).not.toContain(f.b1.branchId)
      }

      // Nothing of Tenant B moved.
      expect(await billFingerprint(f.b1.order.id)).toEqual(fingerprintB)
    })
  })

  describe('offline:authenticated routes', () => {
    it('lists only the registers of the company of the caller (positive control)', async () => {
      const response = await listDevices(apiRequest('GET', `/api/pos/offline/devices?branchId=${f.a1.branchId}`))
      const data = (await response.json()) as { devices: Array<{ deviceId: string; label: string }> }
      expect([response.status, data.devices.map((device) => device.deviceId)]).toEqual([200, [deviceAId]])
    })

    it('answers a branch of another company with no register and no leak', async () => {
      const response = await listDevices(apiRequest('GET', `/api/pos/offline/devices?branchId=${f.b1.branchId}`))
      expect([200, 403, 404]).toContain(response.status)
      const data = await response.json()
      if (response.status === 200) expect((data as { devices: unknown[] }).devices).toEqual([])
      const serialized = JSON.stringify(data)
      expect(serialized).not.toContain(deviceBId)
      expect(serialized).not.toContain(DEVICE_LABEL_B)
      expect(await groundTruth('select tenant_id from pos_offline_devices where id=$1', [deviceBId]))
        .toEqual([{ tenant_id: f.b.tenantId }])
    })

    it('lists the reviews of its own branch (positive control for the reviewer path)', async () => {
      const response = await listReviews(apiRequest('GET', `/api/pos/offline/reviews?branchId=${f.a1.branchId}`))
      const data = (await response.json()) as { results: unknown[] }
      expect([response.status, data.results]).toEqual([200, []])
    })

    it('answers the review of another company with the same 404 as a review that does not exist', async () => {
      const context = (reviewId: string) => ({ params: Promise.resolve({ reviewId }) })
      const foreign = await readReview(apiRequest('GET', `/api/pos/offline/reviews/${reviewBId}`), context(reviewBId))
      const foreignBody = await foreign.json()
      expect([foreign.status, foreignBody]).toEqual([404, { error: 'REGISTER_UNAVAILABLE' }])

      const missingId = crypto.randomUUID()
      const missing = await readReview(apiRequest('GET', `/api/pos/offline/reviews/${missingId}`), context(missingId))
      expect([missing.status, await missing.json()]).toEqual([404, foreignBody])

      const serialized = JSON.stringify(foreignBody)
      for (const secret of [reviewBId, deviceBId, DEVICE_LABEL_B, 'F8B_STALE_ORDER']) {
        expect(serialized).not.toContain(secret)
      }
      expect(await groundTruth('select tenant_id from pos_offline_reviews where id=$1', [reviewBId]))
        .toEqual([{ tenant_id: f.b.tenantId }])
    })
  })

  describe('DELEGATED_ROUTE_FACTORIES route GET /api/service-appointments/[id]/deposit/payment-link', () => {
    it('answers the deposit link of another company exactly as an appointment that does not exist', async () => {
      const context = (id: string) => ({ params: Promise.resolve({ id }) })
      const foreign = await readDepositLink(
        apiRequest('GET', `/api/service-appointments/${appointmentBId}/deposit/payment-link`), context(appointmentBId))
      const foreignBody = await foreign.json()
      expect([foreign.status, foreignBody]).toEqual([404, { code: 'NOT_FOUND' }])

      const missingId = crypto.randomUUID()
      const missing = await readDepositLink(
        apiRequest('GET', `/api/service-appointments/${missingId}/deposit/payment-link`), context(missingId))
      expect([missing.status, await missing.json()]).toEqual([404, foreignBody])
      expect(JSON.stringify(foreignBody)).not.toContain(CUSTOMER_NAME_B)

      expect(await groundTruth('select tenant_id,status from service_appointments where id=$1', [appointmentBId]))
        .toEqual([{ tenant_id: f.b.tenantId, status: 'scheduled' }])
    })
  })

  describe('CUSTOMER_DISPLAY_ROUTES POST /api/restaurant-customer-displays/[id]/revoke', () => {
    const revoke = (displayId: string, body: { branchId: string; expectedDeviceRevision: number }) =>
      revokeDisplay(apiRequest('POST', `/api/restaurant-customer-displays/${displayId}/revoke`, { body }),
        { params: Promise.resolve({ id: displayId }) })
    const displayB = () => groundTruth<{ label: string; device_revision: number; pending: boolean }>(
      `select label, device_revision::int as device_revision, revoked_at is null as pending
       from restaurant_customer_displays where id=$1`, [displayBId])

    it('refuses to revoke the display of another company with either branch', async () => {
      for (const branchId of [f.b1.branchId, f.a1.branchId]) {
        const response = await revoke(displayBId, { branchId, expectedDeviceRevision: 1 })
        expect([403, 404]).toContain(response.status)
        const serialized = JSON.stringify(await response.json())
        expect(serialized).not.toContain(DISPLAY_LABEL_B)
        expect(serialized).not.toContain('pairing')
      }
      expect(await displayB()).toEqual([{ label: DISPLAY_LABEL_B, device_revision: 1, pending: true }])
    })

    it('revokes the display of its own company (positive control)', async () => {
      const response = await revoke(displayAId, { branchId: f.a1.branchId, expectedDeviceRevision: 1 })
      expect([response.status, await response.json()]).toEqual([200, {
        id: displayAId, branchId: f.a1.branchId, label: 'F8B Lobby A', deviceRevision: 2, state: 'revoked',
      }])
      // Tenant B keeps its pending display.
      expect(await displayB()).toEqual([{ label: DISPLAY_LABEL_B, device_revision: 1, pending: true }])
    })
  })

  describe('table-level isolation on pos_offline_devices and restaurant_customer_displays', () => {
    it('selects only the rows of the company of the session', async () => {
      const seen = await withTenant(sessionA, async (db) => ({
        devices: (await db.select({ id: posOfflineDevices.id }).from(posOfflineDevices)).map((row) => row.id),
        displays: (await db.select({ id: restaurantCustomerDisplays.id }).from(restaurantCustomerDisplays))
          .map((row) => row.id),
      }))
      expect(seen.devices).toEqual([deviceAId])
      expect(seen.displays).toEqual([displayAId])
    })

    it('lets an update that names a row of another company touch nothing', async () => {
      const touched = await withTenant(sessionA, async (db) => [
        (await db.execute(sql`update pos_offline_devices set label = ${'F8B hijacked'} where id = ${deviceBId}`)).rowCount,
        (await db.execute(sql`update restaurant_customer_displays set label = ${'F8B hijacked'} where id = ${displayBId}`)).rowCount,
      ])
      expect(touched).toEqual([0, 0])
      expect(await groundTruth('select label from pos_offline_devices where id=$1', [deviceBId]))
        .toEqual([{ label: DEVICE_LABEL_B }])
      expect(await groundTruth(`select label, device_revision::int as device_revision from restaurant_customer_displays
        where id=$1`, [displayBId])).toEqual([{ label: DISPLAY_LABEL_B, device_revision: 1 }])
    })

    // Neither table grants DELETE to app_user (0171 and 0190 grant SELECT, INSERT
    // and a column list of UPDATE only). The statement is refused before a row is
    // read, which is stronger than touching zero rows.
    it('refuses a delete on both tables, so a row of another company can never be removed', async () => {
      const denied = { cause: { code: '42501', message: expect.stringMatching(/permission denied for table/i) } }
      await expect(withTenant(sessionA, async (db) =>
        db.execute(sql`delete from pos_offline_devices where id = ${deviceBId}`))).rejects.toMatchObject(denied)
      await expect(withTenant(sessionA, async (db) =>
        db.execute(sql`delete from restaurant_customer_displays where id = ${displayBId}`))).rejects.toMatchObject(denied)
      expect(await groundTruth('select id from pos_offline_devices where id=$1', [deviceBId]))
        .toEqual([{ id: deviceBId }])
      expect(await groundTruth('select id from restaurant_customer_displays where id=$1', [displayBId]))
        .toEqual([{ id: displayBId }])
    })

    it('refuses an insert that names another company as the tenant (42501, row-level security)', async () => {
      const denied = { cause: { code: '42501', message: expect.stringMatching(/row-level security/i) } }
      const [branchB] = await groundTruth<{ activity_id: string }>(
        'select activity_id from branches where tenant_id=$1 and id=$2', [f.b.tenantId, f.b1.branchId])
      if (!branchB) throw new Error('tenant B has no branch B1')

      await expect(withTenant(sessionA, async (db) => db.execute(sql`insert into pos_offline_devices
        (tenant_id,branch_id,activity_id,pos_profile_id,label,receipt_prefix,public_key,key_thumbprint,enrolled_by)
        values (${f.b.tenantId},${f.b1.branchId},${branchB.activity_id},${f.openings[3].posProfileId},
          'F8B smuggled','F8B00003','{}'::jsonb,${hex64('f8b smuggled device')},${f.foreign})`)))
        .rejects.toMatchObject(denied)
      await expect(withTenant(sessionA, async (db) => db.execute(sql`insert into restaurant_customer_displays
        (tenant_id,branch_id,label,created_by,authorization_generation,pairing_digest,pairing_expires_at)
        values (${f.b.tenantId},${f.b1.branchId},${'F8B smuggled'},${f.foreign},1,${hex64('f8b smuggled display')},
          now() + interval '1 hour')`))).rejects.toMatchObject(denied)

      expect(await groundTruth('select count(*)::int as n from pos_offline_devices where tenant_id=$1', [f.b.tenantId]))
        .toEqual([{ n: 1 }])
      expect(await groundTruth('select count(*)::int as n from restaurant_customer_displays where tenant_id=$1',
        [f.b.tenantId])).toEqual([{ n: 1 }])
    })
  })
})

describe('Group 4 — WSR-004 login checks on real PGlite', () => {
  /** The one statement the checks run, on the current session user of PGlite. */
  const loginClient = (): Pick<PoolClient, 'query'> => ({
    query: ((text: string) => pglite.query(text)) as unknown as PoolClient['query'],
  })

  // Runs while the session user is still `postgres`.
  it('Test 4.1 — the owner login is refused for tenant queries and passes the privileged check', async () => {
    await expect(assertUnprivilegedLogin(loginClient())).rejects.toThrow(/DATABASE_URL login can become/)

    const { rows } = await pglite.query<{ login: string; current_role: string; bypasses_rls: boolean }>(PRIVILEGED_LOGIN_CHECK)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ login: 'postgres', current_role: 'postgres', bypasses_rls: true })
    expect(rows[0].bypasses_rls).toBe(true)
    expect(rows[0].current_role).toBe(rows[0].login)
  })

  // MUST stay the very last test of the file: PGlite can never switch back to `postgres`.
  it('Test 4.2 — the tenant login passes, and an injected RESET ROLE stays under RLS', async () => {
    await pglite.exec('SET SESSION AUTHORIZATION pospay_tenant')
    await expect(assertUnprivilegedLogin(loginClient())).resolves.toBeUndefined()

    const seen = await withTenantTransaction(sessionA, async (db, client) => {
      const before = (await db.execute<{ session_user: string; current_user: string }>(
        sql`select session_user, current_user`)).rows[0]
      await client.query('RESET ROLE')
      const after = (await db.execute<{ current_user: string }>(sql`select current_user`)).rows[0]
      const orders = (await db.execute<{ id: string }>(sql`select id from restaurant_orders order by id`))
        .rows.map((row) => row.id)
      const devices = (await db.execute<{ id: string }>(sql`select id from pos_offline_devices order by id`))
        .rows.map((row) => row.id)
      return { sessionUser: before.session_user, beforeReset: before.current_user, afterReset: after.current_user, orders, devices }
    })

    expect(seen).toMatchObject({ sessionUser: 'pospay_tenant', beforeReset: 'app_user', afterReset: 'pospay_tenant' })
    expect(seen.orders).toEqual([f.a1.order.id, f.a2.order.id].sort())
    expect(seen.devices).toEqual([deviceAId])
    expect(seen.orders).not.toContain(f.b1.order.id)
    expect(seen.devices).not.toContain(deviceBId)
  })
})
