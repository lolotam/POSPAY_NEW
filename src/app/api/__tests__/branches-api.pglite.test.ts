/** @jest-environment node */

/**
 * Station 1.7 run 2: Activities & branches API, hierarchy rules, assignment
 * locking/atomicity, writer propagation/guards, tenant isolation, and
 * commit-gated broadcasts against an in-process PGlite database with RLS.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { reserveFixture, seedBookingCompany } from '@/lib/appointments/booking/test-support/fixtures'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { GET as listActivities, POST as createActivity } from '@/app/api/activities/route'
import { PATCH as updateActivity } from '@/app/api/activities/[id]/route'
import { GET as listBranches, POST as createBranch } from '@/app/api/branches/route'
import { PATCH as updateBranch } from '@/app/api/branches/[id]/route'
import {
  GET as getBranchAssignments,
  PATCH as patchBranchAssignments,
} from '@/app/api/branches/[id]/assignments/route'
import { POST as createWarehouse } from '@/app/api/warehouses/route'
import { POST as createPosProfile } from '@/app/api/pos-profiles/route'
import { PUT as updatePosProfile } from '@/app/api/pos-profiles/[id]/route'
import { POST as openPosShift } from '@/app/api/pos-opening-entries/route'
import { POST as closePosShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { PUT as updatePosClosingEntry } from '@/app/api/pos-closing-entries/[id]/route'
import { PUT as updateTenant } from '@/app/api/tenant/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const USER_A = '33333333-3333-4333-8333-333333333331'
const USER_B = '33333333-3333-4333-8333-333333333332'
const COST_CENTER_A = '44444444-4444-4444-8444-444444444441'
const ITEM_A = '55555555-5555-4555-8555-555555555551'

const ACT_A_DEFAULT = 'aaaa1111-1111-4111-8111-111111111111'
const ACT_B_DEFAULT = 'bbbb1111-1111-4111-8111-111111111111'
const BRANCH_A_DEFAULT = 'aaaa2222-2222-4222-8222-222222222221'
const BRANCH_B_DEFAULT = 'bbbb2222-2222-4222-8222-222222222221'

function buildSession(
  tenantId: string,
  role: 'owner' | 'system_manager' | 'manager' | 'cashier' = 'owner',
  userId = tenantId === TENANT_A ? USER_A : USER_B
) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: `${role}@example.com`,
      name: `${role} user`,
      role,
      tenantId,
      tenantSlug: tenantId === TENANT_A ? 'tenant-a' : 'tenant-b',
      tenantName: tenantId === TENANT_A ? 'Tenant A' : 'Tenant B',
      businessType: tenantId === TENANT_A ? 'retail' : 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

async function seedBaselineHierarchy() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.posClosingReconciliation)
    await tx.delete(schema.posClosingEntries)
    await tx.delete(schema.posOpeningBalances)
    await tx.delete(schema.posOpeningEntries)
    await tx.delete(schema.stockMovements)
    await tx.delete(schema.posProfileUsers)
    await tx.delete(schema.posProfilePaymentMethods)
    await tx.delete(schema.posProfiles)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)

    await tx
      .update(schema.tenants)
      .set({ businessType: 'retail', timezone: 'Asia/Kuwait', taxRate: '0', taxInclusive: false })
      .where(eq(schema.tenants.id, TENANT_A))
    await tx
      .update(schema.tenants)
      .set({ businessType: 'restaurant', timezone: 'Asia/Riyadh' })
      .where(eq(schema.tenants.id, TENANT_B))

    await tx.insert(schema.activities).values([
      {
        id: ACT_A_DEFAULT,
        tenantId: TENANT_A,
        name: 'Zulu Retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
      {
        id: ACT_B_DEFAULT,
        tenantId: TENANT_B,
        name: 'Tenant B Restaurant',
        businessType: 'restaurant',
        isDefault: true,
        isActive: true,
      },
    ])

    await tx.insert(schema.branches).values([
      {
        id: BRANCH_A_DEFAULT,
        tenantId: TENANT_A,
        activityId: ACT_A_DEFAULT,
        name: 'Zulu Main Branch',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_B_DEFAULT,
        tenantId: TENANT_B,
        activityId: ACT_B_DEFAULT,
        name: 'Tenant B Main',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      },
    ])
  })
}

async function createExtraActivity(
  name: string,
  businessType: 'retail' | 'restaurant' | 'supermarket' | 'auto_service' | 'dealership' = 'restaurant'
) {
  const res = await createActivity(
    makeRequest('http://localhost/api/activities', 'POST', { name, businessType })
  )
  expect(res.status).toBe(201)
  return (await res.json()) as { id: string; name: string; businessType: string }
}

async function createExtraBranch(
  activityId: string,
  name: string,
  code: string,
  extra?: { timezone?: string }
) {
  const res = await createBranch(
    makeRequest('http://localhost/api/branches', 'POST', {
      activityId,
      name,
      code,
      ...extra,
    })
  )
  expect(res.status).toBe(201)
  return (await res.json()) as { id: string; name: string; code: string; activityId: string }
}

async function createWarehouseViaApi(name: string, code: string) {
  const res = await createWarehouse(
    makeRequest('http://localhost/api/warehouses', 'POST', { name, code })
  )
  expect(res.status).toBe(200)
  return (await res.json()) as { id: string; branchId: string | null; code: string }
}

async function createProfileViaApi(name: string, warehouseId: string, userIds = [USER_A]) {
  const res = await createPosProfile(
    makeRequest('http://localhost/api/pos-profiles', 'POST', {
      name,
      warehouseId,
      costCenterId: COST_CENTER_A,
      userIds,
    })
  )
  expect(res.status).toBe(200)
  return (await res.json()) as { id: string; branchId: string | null; warehouseId: string | null }
}

describe('Station 1.7 activities, branches, assignments, writers & isolation (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_A,
          name: 'Tenant A Co',
          slug: 'tenant-a',
          email: 'owner-a@example.com',
          businessType: 'retail',
          currency: 'KWD',
        },
        {
          id: TENANT_B,
          name: 'Tenant B Co',
          slug: 'tenant-b',
          email: 'owner-b@example.com',
          businessType: 'restaurant',
          currency: 'SAR',
        },
      ])

      await tx.insert(schema.users).values([
        {
          id: USER_A,
          tenantId: TENANT_A,
          email: 'owner-a@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Owner A',
          role: 'owner',
        },
        {
          id: USER_B,
          tenantId: TENANT_B,
          email: 'owner-b@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Owner B',
          role: 'owner',
        },
      ])

      await tx.insert(schema.costCenters).values({
        id: COST_CENTER_A,
        tenantId: TENANT_A,
        name: 'Main Cost Center',
      })

      await tx.insert(schema.items).values({
        id: ITEM_A,
        tenantId: TENANT_A,
        name: 'Stocked Item',
        costPrice: '1.000',
        sellingPrice: '2.000',
      })
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A, 'owner'))
    mockResolveUserIdRequired.mockResolvedValue(USER_A)
    await seedBaselineHierarchy()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('restricts output to active restaurant branches and preserves omitted values', async () => {
    const patch = (id:string, fields:object) => updateBranch(makeRequest('http://localhost/api/branches/'+id,'PATCH',fields),idParams(id))
    const fields = {kitchenOutput:'cashier_kds'}
    expect((await patch(BRANCH_A_DEFAULT, fields)).ok).toBe(false)
    expect((await patch(BRANCH_B_DEFAULT, fields)).status).toBe(404)
    const cafe = await createExtraActivity('Cafe')
    const site = await createExtraBranch(cafe.id,'Cafe','CF')
    expect((await patch(site.id,{...fields,makeDefault:true})).status).toBe(400)
    expect((await patch(site.id,fields)).status).toBe(200)
    expect(await (await patch(site.id,{name:'Deli'})).json()).toMatchObject(fields)
    expect((await patch(site.id,{deactivate:true})).ok).toBe(true)
    expect((await patch(site.id,fields)).ok).toBe(false)
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B,'cashier'))
    expect((await patch(BRANCH_B_DEFAULT,fields)).status).toBe(403)
  })

  // ==================== 1. AUTH & PERMISSIONS ====================

  describe('1. Auth and manageTenant permission', () => {
    const hierarchyEndpoints: Array<{
      name: string
      call: () => Promise<Response>
      /**
       * The status a person with `manageUsers` and the company scope gets.
       *
       * Station 1.9 (fix round 1, item 7): the read of the hierarchy needs
       * `manageTenant`, OR `manageUsers` AND the company scope. The write of
       * the hierarchy always needs `manageTenant`, so it stays 403.
       */
      manageUsersStatus: number
    }> = [
      {
        name: 'GET /api/activities',
        call: () => listActivities(makeRequest('http://localhost/api/activities', 'GET')),
        manageUsersStatus: 200,
      },
      {
        name: 'POST /api/activities',
        call: () =>
          createActivity(
            makeRequest('http://localhost/api/activities', 'POST', {
              name: 'Cafe',
              businessType: 'restaurant',
            })
          ),
        manageUsersStatus: 403,
      },
      {
        name: 'PATCH /api/activities/[id]',
        call: () =>
          updateActivity(
            makeRequest(`http://localhost/api/activities/${ACT_A_DEFAULT}`, 'PATCH', {
              name: 'Renamed',
            }),
            idParams(ACT_A_DEFAULT)
          ),
        manageUsersStatus: 403,
      },
      {
        name: 'GET /api/branches',
        call: () => listBranches(makeRequest('http://localhost/api/branches', 'GET')),
        manageUsersStatus: 200,
      },
      {
        name: 'POST /api/branches',
        call: () =>
          createBranch(
            makeRequest('http://localhost/api/branches', 'POST', {
              activityId: ACT_A_DEFAULT,
              name: 'North',
              code: 'NORTH',
            })
          ),
        manageUsersStatus: 403,
      },
      {
        name: 'PATCH /api/branches/[id]',
        call: () =>
          updateBranch(
            makeRequest(`http://localhost/api/branches/${BRANCH_A_DEFAULT}`, 'PATCH', {
              name: 'Renamed Branch',
            }),
            idParams(BRANCH_A_DEFAULT)
          ),
        manageUsersStatus: 403,
      },
      {
        name: 'GET /api/branches/[id]/assignments',
        call: () =>
          getBranchAssignments(
            makeRequest(`http://localhost/api/branches/${BRANCH_A_DEFAULT}/assignments`, 'GET'),
            idParams(BRANCH_A_DEFAULT)
          ),
        manageUsersStatus: 403,
      },
      {
        name: 'PATCH /api/branches/[id]/assignments',
        call: () =>
          patchBranchAssignments(
            makeRequest(`http://localhost/api/branches/${BRANCH_A_DEFAULT}/assignments`, 'PATCH', {
              warehouseIds: [],
              posProfileIds: [],
            }),
            idParams(BRANCH_A_DEFAULT)
          ),
        manageUsersStatus: 403,
      },
    ]

    it.each(hierarchyEndpoints)(
      '$name returns 401 without session and $manageUsersStatus for a manageUsers role',
      async ({ call, manageUsersStatus }) => {
        mockAuthWithCompany.mockResolvedValueOnce(null)
        expect((await call()).status).toBe(401)

        // Station 1.9 (fix round 1, item 7): the read of the hierarchy is open
        // to a person who manages the staff and works in every branch; the write
        // of the hierarchy stays reserved to the owner of the company.
        mockAuthWithCompany.mockResolvedValueOnce(buildSession(TENANT_A, 'system_manager'))
        expect((await call()).status).toBe(manageUsersStatus)
      }
    )

    it.each([
      {
        name: 'GET /api/activities',
        call: () => listActivities(makeRequest('http://localhost/api/activities', 'GET')),
      },
      {
        name: 'GET /api/branches',
        call: () => listBranches(makeRequest('http://localhost/api/branches', 'GET')),
      },
    ])('$name returns 403 for a role without manageUsers', async ({ call }) => {
      mockAuthWithCompany.mockResolvedValueOnce(buildSession(TENANT_A, 'cashier'))
      expect((await call()).status).toBe(403)
    })
  })

  // ==================== 2. ACTIVITIES ====================

  describe('2. Activities rules and lifecycle', () => {
    it('lists default first, sorts remaining by name, and hides inactive unless includeInactive=true', async () => {
      const alpha = await createExtraActivity('Alpha Cafe', 'restaurant')
      const beta = await createExtraActivity('Beta Mart', 'supermarket')
      const deactRes = await updateActivity(
        makeRequest(`http://localhost/api/activities/${beta.id}`, 'PATCH', { deactivate: true }),
        idParams(beta.id)
      )
      expect(deactRes.status).toBe(200)

      const activeRes = await listActivities(makeRequest('http://localhost/api/activities', 'GET'))
      expect(activeRes.status).toBe(200)
      const activeList = (await activeRes.json()) as Array<{ id: string; name: string }>
      expect(activeList.map((a) => a.id)).toEqual([ACT_A_DEFAULT, alpha.id])

      const allRes = await listActivities(
        makeRequest('http://localhost/api/activities?includeInactive=true', 'GET')
      )
      expect(allRes.status).toBe(200)
      const allList = (await allRes.json()) as Array<{ id: string; isActive: boolean }>
      expect(allList.map((a) => a.id)).toEqual([ACT_A_DEFAULT, alpha.id, beta.id])
      expect(allList.find((a) => a.id === beta.id)?.isActive).toBe(false)
    })

    it('creates an active non-default activity (201) and rejects duplicate names with 409', async () => {
      const createRes = await createActivity(
        makeRequest('http://localhost/api/activities', 'POST', {
          name: '  Workshop  ',
          nameAr: '  ورشة  ',
          businessType: 'auto_service',
        })
      )
      expect(createRes.status).toBe(201)
      const created = (await createRes.json()) as typeof schema.activities.$inferSelect
      expect(created).toMatchObject({
        tenantId: TENANT_A,
        name: 'Workshop',
        nameAr: 'ورشة',
        businessType: 'auto_service',
        isDefault: false,
        isActive: true,
      })

      mockLogAndBroadcast.mockClear()
      const dupRes = await createActivity(
        makeRequest('http://localhost/api/activities', 'POST', {
          name: 'Workshop',
          businessType: 'retail',
        })
      )
      expect(dupRes.status).toBe(409)
      expect(await dupRes.json()).toMatchObject({ reason: 'ACTIVITY_NAME_TAKEN' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('renames an activity and rejects renaming to an existing name', async () => {
      const second = await createExtraActivity('Bakery', 'restaurant')

      const renameRes = await updateActivity(
        makeRequest(`http://localhost/api/activities/${second.id}`, 'PATCH', {
          name: 'Artisan Bakery',
          nameAr: 'مخبز',
        }),
        idParams(second.id)
      )
      expect(renameRes.status).toBe(200)
      expect(await renameRes.json()).toMatchObject({
        id: second.id,
        name: 'Artisan Bakery',
        nameAr: 'مخبز',
      })

      const conflictRes = await updateActivity(
        makeRequest(`http://localhost/api/activities/${second.id}`, 'PATCH', {
          name: 'Zulu Retail',
        }),
        idParams(second.id)
      )
      expect(conflictRes.status).toBe(409)
      expect(await conflictRes.json()).toMatchObject({ reason: 'ACTIVITY_NAME_TAKEN' })
    })

    it('makeDefault moves default flag, syncs tenants.business_type, and is a no-op when repeated', async () => {
      const cafe = await createExtraActivity('Cafe', 'restaurant')
      mockLogAndBroadcast.mockClear()

      const makeDefaultRes = await updateActivity(
        makeRequest(`http://localhost/api/activities/${cafe.id}`, 'PATCH', { makeDefault: true }),
        idParams(cafe.id)
      )
      expect(makeDefaultRes.status).toBe(200)
      expect(await makeDefaultRes.json()).toMatchObject({ id: cafe.id, isDefault: true })
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)

      const [oldDefault] = await withoutTenant((tx) =>
        tx.select().from(schema.activities).where(eq(schema.activities.id, ACT_A_DEFAULT))
      )
      const [tenantRow] = await withoutTenant((tx) =>
        tx.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_A))
      )
      expect(oldDefault.isDefault).toBe(false)
      expect(tenantRow.businessType).toBe('restaurant')

      mockLogAndBroadcast.mockClear()
      const repeatRes = await updateActivity(
        makeRequest(`http://localhost/api/activities/${cafe.id}`, 'PATCH', { makeDefault: true }),
        idParams(cafe.id)
      )
      expect(repeatRes.status).toBe(200)
      expect(await repeatRes.json()).toMatchObject({ id: cafe.id, isDefault: true })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('blocks deactivating default, last active, or activity with active branches; allows plain deactivation', async () => {
      // 1. Default activity -> 409
      const defaultRes = await updateActivity(
        makeRequest(`http://localhost/api/activities/${ACT_A_DEFAULT}`, 'PATCH', {
          deactivate: true,
        }),
        idParams(ACT_A_DEFAULT)
      )
      expect(defaultRes.status).toBe(409)
      expect(await defaultRes.json()).toMatchObject({ reason: 'ACTIVITY_IS_DEFAULT' })

      // 2. Activity with an active branch -> 409; once branch deactivated -> ok
      const secondary = await createExtraActivity('Garage', 'auto_service')
      const garageBranch = await createExtraBranch(secondary.id, 'Garage Site 1', 'GAR1')

      const hasBranchRes = await updateActivity(
        makeRequest(`http://localhost/api/activities/${secondary.id}`, 'PATCH', {
          deactivate: true,
        }),
        idParams(secondary.id)
      )
      expect(hasBranchRes.status).toBe(409)
      expect(await hasBranchRes.json()).toMatchObject({ reason: 'ACTIVITY_HAS_ACTIVE_BRANCHES' })

      const branchDeactRes = await updateBranch(
        makeRequest(`http://localhost/api/branches/${garageBranch.id}`, 'PATCH', {
          deactivate: true,
        }),
        idParams(garageBranch.id)
      )
      expect(branchDeactRes.status).toBe(200)

      const plainDeactRes = await updateActivity(
        makeRequest(`http://localhost/api/activities/${secondary.id}`, 'PATCH', {
          deactivate: true,
        }),
        idParams(secondary.id)
      )
      expect(plainDeactRes.status).toBe(200)
      expect(await plainDeactRes.json()).toMatchObject({ id: secondary.id, isActive: false })

      // 3. Last active activity guard (non-default sole active row) -> 409 LAST_ACTIVE_ACTIVITY
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.branches)
          .set({ isActive: false })
          .where(eq(schema.branches.id, BRANCH_A_DEFAULT))
        await tx
          .update(schema.activities)
          .set({ isDefault: false })
          .where(eq(schema.activities.id, ACT_A_DEFAULT))
      })
      const lastActiveRes = await updateActivity(
        makeRequest(`http://localhost/api/activities/${ACT_A_DEFAULT}`, 'PATCH', {
          deactivate: true,
        }),
        idParams(ACT_A_DEFAULT)
      )
      expect(lastActiveRes.status).toBe(409)
      expect(await lastActiveRes.json()).toMatchObject({ reason: 'LAST_ACTIVE_ACTIVITY' })
    })
  })

  // ==================== 3. BRANCHES ====================

  describe('3. Branches validation, defaults and deactivation guards', () => {
    it('rejects inactive activity (409), invalid code >20 chars (400), invalid timezone (400), and normalizes code', async () => {
      const inactiveAct = await createExtraActivity('Temp', 'retail')
      await updateActivity(
        makeRequest(`http://localhost/api/activities/${inactiveAct.id}`, 'PATCH', {
          deactivate: true,
        }),
        idParams(inactiveAct.id)
      )

      const inactiveActRes = await createBranch(
        makeRequest('http://localhost/api/branches', 'POST', {
          activityId: inactiveAct.id,
          name: 'Branch X',
          code: 'BRX',
        })
      )
      expect(inactiveActRes.status).toBe(409)
      expect(await inactiveActRes.json()).toMatchObject({ reason: 'ACTIVITY_INACTIVE' })

      for (const invalidCode of ['123456789012345678901', 'ß'.repeat(20)]) {
        const longCodeRes = await createBranch(
          makeRequest('http://localhost/api/branches', 'POST', {
            activityId: ACT_A_DEFAULT,
            name: 'Too Long',
            code: invalidCode,
          })
        )
        expect(longCodeRes.status).toBe(400)
      }

      for (const invalidTz of ['Mars/Olympus', '+03:00']) {
        const badTzRes = await createBranch(
          makeRequest('http://localhost/api/branches', 'POST', {
            activityId: ACT_A_DEFAULT,
            name: 'Bad TZ',
            code: 'BADTZ',
            timezone: invalidTz,
          })
        )
        expect(badTzRes.status).toBe(400)
      }

      const okRes = await createBranch(
        makeRequest('http://localhost/api/branches', 'POST', {
          activityId: ACT_A_DEFAULT,
          name: '  Salmiya  ',
          code: '  salmiya-01  ',
          timezone: 'Asia/Kuwait',
        })
      )
      expect(okRes.status).toBe(201)
      expect(await okRes.json()).toMatchObject({
        name: 'Salmiya',
        code: 'SALMIYA-01',
        timezone: 'Asia/Kuwait',
        isDefault: false,
        isActive: true,
      })
    })

    it('rejects duplicate branch code in the same tenant (409) but allows same code in another tenant', async () => {
      await createExtraBranch(ACT_A_DEFAULT, 'Hawalli', 'HAW')

      const dupSameTenant = await createBranch(
        makeRequest('http://localhost/api/branches', 'POST', {
          activityId: ACT_A_DEFAULT,
          name: 'Hawalli 2',
          code: ' haw ',
        })
      )
      expect(dupSameTenant.status).toBe(409)
      expect(await dupSameTenant.json()).toMatchObject({ reason: 'BRANCH_CODE_TAKEN' })

      mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B, 'owner'))
      const sameCodeOtherTenant = await createBranch(
        makeRequest('http://localhost/api/branches', 'POST', {
          activityId: ACT_B_DEFAULT,
          name: 'Tenant B HAW',
          code: 'HAW',
        })
      )
      expect(sameCodeOtherTenant.status).toBe(201)
    })

    it('moves default branch with makeDefault and blocks deactivating default or last active branch', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')

      // Default cannot be deactivated
      const deactDefaultRes = await updateBranch(
        makeRequest(`http://localhost/api/branches/${BRANCH_A_DEFAULT}`, 'PATCH', {
          deactivate: true,
        }),
        idParams(BRANCH_A_DEFAULT)
      )
      expect(deactDefaultRes.status).toBe(409)
      expect(await deactDefaultRes.json()).toMatchObject({ reason: 'BRANCH_IS_DEFAULT' })

      // Move default to b2
      const makeDefaultRes = await updateBranch(
        makeRequest(`http://localhost/api/branches/${b2.id}`, 'PATCH', { makeDefault: true }),
        idParams(b2.id)
      )
      expect(makeDefaultRes.status).toBe(200)
      expect(await makeDefaultRes.json()).toMatchObject({ id: b2.id, isDefault: true })

      const [oldDefault] = await withoutTenant((tx) =>
        tx.select().from(schema.branches).where(eq(schema.branches.id, BRANCH_A_DEFAULT))
      )
      expect(oldDefault.isDefault).toBe(false)

      // Repeat makeDefault is no-op
      mockLogAndBroadcast.mockClear()
      const repeatDefaultRes = await updateBranch(
        makeRequest(`http://localhost/api/branches/${b2.id}`, 'PATCH', { makeDefault: true }),
        idParams(b2.id)
      )
      expect(repeatDefaultRes.status).toBe(200)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      // Last active branch guard (non-default sole active row)
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.branches)
          .set({ isActive: false })
          .where(eq(schema.branches.id, BRANCH_A_DEFAULT))
        await tx
          .update(schema.branches)
          .set({ isDefault: false })
          .where(eq(schema.branches.id, b2.id))
      })
      const lastActiveRes = await updateBranch(
        makeRequest(`http://localhost/api/branches/${b2.id}`, 'PATCH', { deactivate: true }),
        idParams(b2.id)
      )
      expect(lastActiveRes.status).toBe(409)
      expect(await lastActiveRes.json()).toMatchObject({ reason: 'LAST_ACTIVE_BRANCH' })
    })

    it('blocks branch deactivation while a profile has an open shift and allows it after closing the shift', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Shift Branch', 'SHB')
      const wh = await createWarehouseViaApi('Shift WH', 'SHWH')
      const profile = await createProfileViaApi('Shift Reg', wh.id)

      const moveRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [wh.id],
          posProfileIds: [profile.id],
        }),
        idParams(b2.id)
      )
      expect(moveRes.status).toBe(200)

      const openRes = await openPosShift(
        makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
          posProfileId: profile.id,
          openingBalances: [{ paymentMethod: 'cash', amount: 10 }],
        })
      )
      expect(openRes.status).toBe(200)
      const opening = (await openRes.json()) as { id: string }

      const blockedDeact = await updateBranch(
        makeRequest(`http://localhost/api/branches/${b2.id}`, 'PATCH', { deactivate: true }),
        idParams(b2.id)
      )
      expect(blockedDeact.status).toBe(409)
      expect(await blockedDeact.json()).toMatchObject({ reason: 'BRANCH_HAS_OPEN_SHIFT' })

      const closeRes = await closePosShift(
        makeRequest(`http://localhost/api/pos-opening-entries/${opening.id}/close`, 'POST', {
          actualAmounts: [{ paymentMethod: 'cash', amount: 10 }],
        }),
        idParams(opening.id)
      )
      expect(closeRes.status).toBe(200)

      const allowedDeact = await updateBranch(
        makeRequest(`http://localhost/api/branches/${b2.id}`, 'PATCH', { deactivate: true }),
        idParams(b2.id)
      )
      expect(allowedDeact.status).toBe(200)
      expect(await allowedDeact.json()).toMatchObject({ id: b2.id, isActive: false })
    })
  })

  // ==================== 4. ASSIGNMENTS ====================

  describe('4. Branch assignments and history / agreement rules', () => {
    it('moves an unused warehouse and profile together and treats repeated move as idempotent', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')
      const wh = await createWarehouseViaApi('WH Two', 'WH2')
      const profile = await createProfileViaApi('Reg Two', wh.id)

      mockLogAndBroadcast.mockClear()
      const moveRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [wh.id],
          posProfileIds: [profile.id],
        }),
        idParams(b2.id)
      )
      expect(moveRes.status).toBe(200)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(2)

      const [whRow] = await withoutTenant((tx) =>
        tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, wh.id))
      )
      const [profRow] = await withoutTenant((tx) =>
        tx.select().from(schema.posProfiles).where(eq(schema.posProfiles.id, profile.id))
      )
      expect(whRow.branchId).toBe(b2.id)
      expect(profRow.branchId).toBe(b2.id)

      // Repeat with uppercase UUIDs (even when resources have history) is a no-op, not 409
      await withoutTenant(async (tx) => {
        await tx.insert(schema.posOpeningEntries).values({
          tenantId: TENANT_A,
          branchId: BRANCH_A_DEFAULT,
          entryNumber: 'OPEN-IDEMP-1',
          posProfileId: profile.id,
          userId: USER_A,
          warehouseId: wh.id,
          status: 'closed',
        })
        await tx.insert(schema.stockMovements).values({
          tenantId: TENANT_A,
          branchId: BRANCH_A_DEFAULT,
          warehouseId: wh.id,
          itemId: ITEM_A,
          type: 'in',
          quantity: '1.000',
        })
      })
      mockLogAndBroadcast.mockClear()
      const repeatRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id.toUpperCase()}/assignments`, 'PATCH', {
          warehouseIds: [wh.id.toUpperCase()],
          posProfileIds: [profile.id.toUpperCase()],
        }),
        idParams(b2.id.toUpperCase())
      )
      expect(repeatRes.status).toBe(200)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('moves a register and a stock location with a closed shift, and refuses the batch when another register has an open shift', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')
      const whUsed = await createWarehouseViaApi('WH Used', 'WHU')
      const profClosed = await createProfileViaApi('Reg Closed', whUsed.id)
      const whUnused = await createWarehouseViaApi('WH Unused', 'WHN')
      const whOpen = await createWarehouseViaApi('WH Open', 'WHO')
      const profOpen = await createProfileViaApi('Reg Open', whOpen.id)

      await withoutTenant((tx) =>
        tx.insert(schema.posOpeningEntries).values({
          tenantId: TENANT_A,
          branchId: BRANCH_A_DEFAULT,
          entryNumber: 'OPEN-HIST-1',
          posProfileId: profClosed.id,
          userId: USER_A,
          warehouseId: whUsed.id,
          status: 'closed',
        })
      )
      await withoutTenant((tx) =>
        tx.insert(schema.posOpeningEntries).values({
          tenantId: TENANT_A,
          branchId: BRANCH_A_DEFAULT,
          entryNumber: 'OPEN-HIST-2',
          posProfileId: profOpen.id,
          userId: USER_A,
          warehouseId: whOpen.id,
          status: 'open',
        })
      )

      // Station 1.8 (K8): the rule of 1.7 that a register with history cannot
      // be moved is lifted. A closed shift does not block the move: the shift
      // keeps the branch it was written with.
      mockLogAndBroadcast.mockClear()
      const mixedRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [whUnused.id, whUsed.id],
          posProfileIds: [profClosed.id],
        }),
        idParams(b2.id)
      )
      expect(mixedRes.status).toBe(200)

      const [whUsedRow] = await withoutTenant((tx) =>
        tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, whUsed.id))
      )
      expect(whUsedRow.branchId).toBe(b2.id)

      // An open shift still blocks the move: the shift of a cashier cannot
      // change its site under them.
      mockLogAndBroadcast.mockClear()
      const refusedRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [whOpen.id],
          posProfileIds: [profOpen.id],
        }),
        idParams(b2.id)
      )
      expect(refusedRes.status).toBe(409)
      expect(await refusedRes.json()).toMatchObject({ reason: 'PROFILE_HAS_OPEN_SHIFT' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const [whOpenRow] = await withoutTenant((tx) =>
        tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, whOpen.id))
      )
      expect(whOpenRow.branchId).toBe(BRANCH_A_DEFAULT)
    })

    it('moves a stock location with stock movements: the history keeps the stamp it was written with', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')
      const whMoved = await createWarehouseViaApi('WH With Stock', 'WHSTK')
      const whClean = await createWarehouseViaApi('WH Clean', 'WHCLN')

      await withoutTenant((tx) =>
        tx.insert(schema.stockMovements).values({
          tenantId: TENANT_A,
          branchId: BRANCH_A_DEFAULT,
          warehouseId: whMoved.id,
          itemId: ITEM_A,
          type: 'in',
          quantity: '5.000',
        })
      )

      // Station 1.8 (K8): the rule of 1.7 that a stock location with history
      // cannot be moved is lifted.
      const mixedRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [whClean.id, whMoved.id],
          posProfileIds: [],
        }),
        idParams(b2.id)
      )
      expect(mixedRes.status).toBe(200)

      const [whMovedRow] = await withoutTenant((tx) =>
        tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, whMoved.id))
      )
      expect(whMovedRow.branchId).toBe(b2.id)

      // The movement keeps the branch it was written with.
      const [movRow] = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.stockMovements)
          .where(eq(schema.stockMovements.warehouseId, whMoved.id))
      )
      expect(movRow.branchId).toBe(BRANCH_A_DEFAULT)
    })

    it('refuses splitting a profile and its warehouse across different branches', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')
      const wh = await createWarehouseViaApi('WH Split', 'WHSPL')
      const profile = await createProfileViaApi('Reg Split', wh.id)

      const profileOnly = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [],
          posProfileIds: [profile.id],
        }),
        idParams(b2.id)
      )
      expect(profileOnly.status).toBe(409)
      expect(await profileOnly.json()).toMatchObject({ reason: 'BRANCH_MISMATCH' })

      const warehouseOnly = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [wh.id],
          posProfileIds: [],
        }),
        idParams(b2.id)
      )
      expect(warehouseOnly.status).toBe(409)
      expect(await warehouseOnly.json()).toMatchObject({ reason: 'BRANCH_MISMATCH' })

      const [whStillDefault] = await withoutTenant((tx) =>
        tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, wh.id))
      )
      expect(whStillDefault.branchId).toBe(BRANCH_A_DEFAULT)
    })

    it('moves a stock location whose shift is closed even after its register moves to another stock location', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')
      const whOld = await createWarehouseViaApi('WH Shift Hist', 'WHSH')
      const whNew = await createWarehouseViaApi('WH Replacement', 'WHRP')
      const profile = await createProfileViaApi('Reg Repointed', whOld.id)

      await withoutTenant((tx) =>
        tx.insert(schema.posOpeningEntries).values({
          tenantId: TENANT_A,
          branchId: BRANCH_A_DEFAULT,
          entryNumber: 'OPEN-WH-HIST-1',
          posProfileId: profile.id,
          userId: USER_A,
          warehouseId: whOld.id,
          status: 'closed',
        })
      )

      // Move profile to whNew on the same branch so whOld has no linked profiles anymore
      const repointRes = await updatePosProfile(
        makeRequest(`http://localhost/api/pos-profiles/${profile.id}`, 'PUT', {
          warehouseId: whNew.id,
        }),
        idParams(profile.id)
      )
      expect(repointRes.status).toBe(200)

      mockLogAndBroadcast.mockClear()
      const moveWhOld = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [whOld.id],
          posProfileIds: [],
        }),
        idParams(b2.id)
      )
      // Station 1.8 (K8): a closed shift does not block the move any more.
      expect(moveWhOld.status).toBe(200)

      const [whOldRow] = await withoutTenant((tx) =>
        tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, whOld.id))
      )
      expect(whOldRow.branchId).toBe(b2.id)

      // The shift keeps the branch it was written with.
      const [openRow] = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.posOpeningEntries)
          .where(eq(schema.posOpeningEntries.entryNumber, 'OPEN-WH-HIST-1'))
      )
      expect(openRow.branchId).toBe(BRANCH_A_DEFAULT)
    })

    it('rejects inactive destination branch (409) and foreign-tenant resource/branch IDs (404)', async () => {
      const inactiveBranch = await createExtraBranch(ACT_A_DEFAULT, 'Inactive B', 'INB')
      await updateBranch(
        makeRequest(`http://localhost/api/branches/${inactiveBranch.id}`, 'PATCH', {
          deactivate: true,
        }),
        idParams(inactiveBranch.id)
      )
      const whA = await createWarehouseViaApi('WH A', 'WHA')

      const inactiveDestRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${inactiveBranch.id}/assignments`, 'PATCH', {
          warehouseIds: [whA.id],
          posProfileIds: [],
        }),
        idParams(inactiveBranch.id)
      )
      expect(inactiveDestRes.status).toBe(409)
      expect(await inactiveDestRes.json()).toMatchObject({ reason: 'BRANCH_INACTIVE' })

      // Seed a Tenant B warehouse
      mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B, 'owner'))
      const whB = await createWarehouseViaApi('WH B', 'WHB')

      // Tenant A tries to move Tenant B's warehouse into Tenant A's INACTIVE branch -> 404 (ownership checked first)
      mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A, 'owner'))
      const foreignToInactiveRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${inactiveBranch.id}/assignments`, 'PATCH', {
          warehouseIds: [whA.id, whB.id],
          posProfileIds: [],
        }),
        idParams(inactiveBranch.id)
      )
      expect(foreignToInactiveRes.status).toBe(404)

      // Tenant A tries to move Tenant B's warehouse into Tenant A's active branch -> 404
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Active B2', 'ACTB2')
      const foreignWhRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [whA.id, whB.id],
          posProfileIds: [],
        }),
        idParams(b2.id)
      )
      expect(foreignWhRes.status).toBe(404)

      // Nothing moved
      const [whARow] = await withoutTenant((tx) =>
        tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, whA.id))
      )
      expect(whARow.branchId).toBe(BRANCH_A_DEFAULT)
    })
  })

  // ==================== 5. WRITERS & HIERARCHY LOCK ====================

  describe('5. Writers: warehouses, POS profiles, shift open and shift reopen', () => {
    it('assigns default branch to new warehouse and warehouse branch (or default) to new POS profile', async () => {
      const whDefault = await createWarehouseViaApi('Default WH', 'DWH')
      expect(whDefault.branchId).toBe(BRANCH_A_DEFAULT)

      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')
      const whBranch2 = await createWarehouseViaApi('Branch2 WH', 'B2WH')
      await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [whBranch2.id],
          posProfileIds: [],
        }),
        idParams(b2.id)
      )

      const profileOnB2 = await createProfileViaApi('Reg B2', whBranch2.id)
      expect(profileOnB2.branchId).toBe(b2.id)

      // Station 1.8: a register always sits on the branch of its own stock
      // location, and a stock location always carries a branch, so a register
      // can never fall back to the default branch of the company. The
      // register of the stock location of the other branch takes THAT branch.
      const whOnB2 = await createWarehouseViaApi('Branch2 WH 2', 'B2WH2')
      await patchBranchAssignments(
        makeRequest('http://localhost/api/branches/' + b2.id + '/assignments', 'PATCH', {
          warehouseIds: [whOnB2.id],
          posProfileIds: [],
        }),
        idParams(b2.id)
      )
      const profileOnB2Second = await createProfileViaApi('Reg B2 Second', whOnB2.id)
      expect(profileOnB2Second.branchId).toBe(b2.id)
    })

    it('moves a register to a stock location on another branch, and refuses it while the register has an open shift', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')
      const wh1 = await createWarehouseViaApi('WH One', 'WH1')
      const wh2 = await createWarehouseViaApi('WH Two', 'WH2')
      await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [wh2.id],
          posProfileIds: [],
        }),
        idParams(b2.id)
      )

      const profile = await createProfileViaApi('Reg One', wh1.id)
      mockLogAndBroadcast.mockClear()

      // Without history the register follows its stock location to the other
      // branch: the change of the stock location is a move of the register.
      const changeRes = await updatePosProfile(
        makeRequest(`http://localhost/api/pos-profiles/${profile.id}`, 'PUT', {
          warehouseId: wh2.id,
        }),
        idParams(profile.id)
      )
      expect(changeRes.status).toBe(200)

      const [profRow] = await withoutTenant((tx) =>
        tx.select().from(schema.posProfiles).where(eq(schema.posProfiles.id, profile.id))
      )
      expect(profRow.branchId).toBe(b2.id)
      expect(profRow.warehouseId).toBe(wh2.id)

      // An open shift still blocks the move: the shift of a cashier cannot
      // change its site under them (PROFILE_HAS_OPEN_SHIFT).
      await withoutTenant((tx) =>
        tx.insert(schema.posOpeningEntries).values({
          tenantId: TENANT_A,
          branchId: b2.id,
          entryNumber: 'OPEN-HIST-BRANCH',
          posProfileId: profile.id,
          userId: USER_A,
          warehouseId: wh2.id,
          status: 'open',
        })
      )

      mockLogAndBroadcast.mockClear()
      const refusedRes = await updatePosProfile(
        makeRequest(`http://localhost/api/pos-profiles/${profile.id}`, 'PUT', {
          warehouseId: wh1.id,
        }),
        idParams(profile.id)
      )
      expect(refusedRes.status).toBe(409)
      expect(await refusedRes.json()).toMatchObject({ reason: 'PROFILE_HAS_OPEN_SHIFT' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const [profStillOnB2] = await withoutTenant((tx) =>
        tx.select().from(schema.posProfiles).where(eq(schema.posProfiles.id, profile.id))
      )
      expect(profStillOnB2.warehouseId).toBe(wh2.id)
      expect(profStillOnB2.branchId).toBe(b2.id)
    })

    it.each([
      {
        label: 'missing default branch',
        patchBranch: { isDefault: false, isActive: true },
      },
      {
        label: 'inactive default branch',
        patchBranch: { isDefault: true, isActive: false },
      },
    ])('refuses POST /api/warehouses with 409 HIERARCHY_NOT_READY when tenant has $label', async ({ patchBranch }) => {
      await withoutTenant((tx) =>
        tx
          .update(schema.branches)
          .set(patchBranch)
          .where(eq(schema.branches.id, BRANCH_A_DEFAULT))
      )

      mockLogAndBroadcast.mockClear()
      const res = await createWarehouse(
        makeRequest('http://localhost/api/warehouses', 'POST', {
          name: 'Blocked WH',
          code: 'BLKWH',
        })
      )
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ reason: 'HIERARCHY_NOT_READY' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const rows = await withoutTenant((tx) =>
        tx.select().from(schema.warehouses).where(eq(schema.warehouses.tenantId, TENANT_A))
      )
      expect(rows).toHaveLength(0)
    })

    it('refuses creating a POS profile on a warehouse whose branch is inactive (409 BRANCH_INACTIVE) and inserts nothing', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')
      const wh = await createWarehouseViaApi('Branch2 WH', 'B2WH')
      await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [wh.id],
          posProfileIds: [],
        }),
        idParams(b2.id)
      )
      const deactRes = await updateBranch(
        makeRequest(`http://localhost/api/branches/${b2.id}`, 'PATCH', { deactivate: true }),
        idParams(b2.id)
      )
      expect(deactRes.status).toBe(200)

      mockLogAndBroadcast.mockClear()
      const res = await createPosProfile(
        makeRequest('http://localhost/api/pos-profiles', 'POST', {
          name: 'Blocked Reg',
          warehouseId: wh.id,
          costCenterId: COST_CENTER_A,
          userIds: [USER_A],
        })
      )
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ reason: 'BRANCH_INACTIVE' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const profiles = await withoutTenant((tx) =>
        tx.select().from(schema.posProfiles).where(eq(schema.posProfiles.tenantId, TENANT_A))
      )
      expect(profiles).toHaveLength(0)
    })

    it('returns 404 POS profile not found when opening a shift for an unknown profile', async () => {
      const res = await openPosShift(
        makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
          posProfileId: '99999999-9999-4999-8999-999999999999',
          openingBalances: [{ paymentMethod: 'cash', amount: 0 }],
        })
      )
      expect(res.status).toBe(404)
      expect(await res.json()).toMatchObject({ error: 'POS profile not found' })
    })

    it('refuses opening a shift when profile & warehouse disagree or branch is inactive (409)', async () => {
      const b2 = await createExtraBranch(ACT_A_DEFAULT, 'Branch Two', 'BR2')
      const wh1 = await createWarehouseViaApi('WH 1', 'WH1')
      const wh2 = await createWarehouseViaApi('WH 2', 'WH2')
      await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${b2.id}/assignments`, 'PATCH', {
          warehouseIds: [wh2.id],
          posProfileIds: [],
        }),
        idParams(b2.id)
      )

      // Profile on b2 but warehouse on default branch (simulated drift)
      const profMismatch = await createProfileViaApi('Drift Reg', wh2.id)
      await withoutTenant((tx) =>
        tx
          .update(schema.posProfiles)
          .set({ warehouseId: wh1.id })
          .where(eq(schema.posProfiles.id, profMismatch.id))
      )

      const mismatchRes = await openPosShift(
        makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
          posProfileId: profMismatch.id,
          openingBalances: [{ paymentMethod: 'cash', amount: 0 }],
        })
      )
      expect(mismatchRes.status).toBe(409)
      expect(await mismatchRes.json()).toMatchObject({ reason: 'BRANCH_MISMATCH' })

      // Profile + warehouse on b2, then b2 deactivated
      const profInactiveBranch = await createProfileViaApi('B2 Reg', wh2.id)
      const deactRes = await updateBranch(
        makeRequest(`http://localhost/api/branches/${b2.id}`, 'PATCH', { deactivate: true }),
        idParams(b2.id)
      )
      expect(deactRes.status).toBe(200)

      const inactiveRes = await openPosShift(
        makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
          posProfileId: profInactiveBranch.id,
          openingBalances: [{ paymentMethod: 'cash', amount: 0 }],
        })
      )
      expect(inactiveRes.status).toBe(409)
      expect(await inactiveRes.json()).toMatchObject({ reason: 'BRANCH_INACTIVE' })
    })

    it('refuses reopening a closed shift whose profile changed warehouse before any write', async () => {
      const wh1 = await createWarehouseViaApi('Shift WH 1', 'SWH1')
      const wh2 = await createWarehouseViaApi('Shift WH 2', 'SWH2')
      const profile = await createProfileViaApi('Shift Profile', wh1.id)

      const openRes = await openPosShift(
        makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
          posProfileId: profile.id,
          openingBalances: [{ paymentMethod: 'cash', amount: 25 }],
        })
      )
      expect(openRes.status).toBe(200)
      const opening = (await openRes.json()) as { id: string }

      // While shift is open, even moving to a same-branch warehouse is refused
      const midShiftMove = await updatePosProfile(
        makeRequest(`http://localhost/api/pos-profiles/${profile.id}`, 'PUT', {
          warehouseId: wh2.id,
        }),
        idParams(profile.id)
      )
      expect(midShiftMove.status).toBe(409)
      expect(await midShiftMove.json()).toMatchObject({ reason: 'PROFILE_HAS_OPEN_SHIFT' })

      const closeRes = await closePosShift(
        makeRequest(`http://localhost/api/pos-opening-entries/${opening.id}/close`, 'POST', {
          actualAmounts: [{ paymentMethod: 'cash', amount: 25 }],
        }),
        idParams(opening.id)
      )
      expect(closeRes.status).toBe(200)
      const closeBody = (await closeRes.json()) as { closingEntry: { id: string } }
      const closingId = closeBody.closingEntry.id

      // Shift is closed; move profile to another warehouse in the same branch
      const moveWhRes = await updatePosProfile(
        makeRequest(`http://localhost/api/pos-profiles/${profile.id}`, 'PUT', {
          warehouseId: wh2.id,
        }),
        idParams(profile.id)
      )
      expect(moveWhRes.status).toBe(200)

      mockLogAndBroadcast.mockClear()
      const reopenRes = await updatePosClosingEntry(
        makeRequest(`http://localhost/api/pos-closing-entries/${closingId}`, 'PUT', {
          status: 'cancelled',
          cancellationReason: 'Wrong count',
        }),
        idParams(closingId)
      )
      if (!reopenRes) throw new Error('Expected reopen response')
      expect(reopenRes.status).toBe(409)
      expect(await reopenRes.json()).toMatchObject({ reason: 'WAREHOUSE_MISMATCH' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      // Closing entry, opening entry, and reconciliation rows are untouched
      const [closingRow] = await withoutTenant((tx) =>
        tx.select().from(schema.posClosingEntries).where(eq(schema.posClosingEntries.id, closingId))
      )
      const [openingRow] = await withoutTenant((tx) =>
        tx.select().from(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, opening.id))
      )
      const reconRows = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.posClosingReconciliation)
          .where(eq(schema.posClosingReconciliation.closingEntryId, closingId))
      )
      expect(closingRow.status).toBe('submitted')
      expect(closingRow.cancellationReason).toBeNull()
      expect(openingRow.status).toBe('closed')
      expect(reconRows).toHaveLength(1)
    })

    it('refuses reopening a closed shift when the closing entry profile differs from the opening entry profile (409, nothing written)', async () => {
      const wh = await createWarehouseViaApi('Shared WH', 'SHRD')
      const profile1 = await createProfileViaApi('Reg One', wh.id)
      const profile2 = await createProfileViaApi('Reg Two', wh.id)

      const openRes = await openPosShift(
        makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
          posProfileId: profile1.id,
          openingBalances: [{ paymentMethod: 'cash', amount: 15 }],
        })
      )
      expect(openRes.status).toBe(200)
      const opening = (await openRes.json()) as { id: string }

      const closeRes = await closePosShift(
        makeRequest(`http://localhost/api/pos-opening-entries/${opening.id}/close`, 'POST', {
          actualAmounts: [{ paymentMethod: 'cash', amount: 15 }],
        }),
        idParams(opening.id)
      )
      expect(closeRes.status).toBe(200)
      const closeBody = (await closeRes.json()) as { closingEntry: { id: string } }
      const closingId = closeBody.closingEntry.id

      // Simulate corrupted closing entry pointing to another register
      await withoutTenant((tx) =>
        tx
          .update(schema.posClosingEntries)
          .set({ posProfileId: profile2.id })
          .where(eq(schema.posClosingEntries.id, closingId))
      )

      mockLogAndBroadcast.mockClear()
      const reopenRes = await updatePosClosingEntry(
        makeRequest(`http://localhost/api/pos-closing-entries/${closingId}`, 'PUT', {
          status: 'cancelled',
          cancellationReason: 'Wrong count',
        }),
        idParams(closingId)
      )
      if (!reopenRes) throw new Error('Expected reopen response')
      expect(reopenRes.status).toBe(409)
      expect(await reopenRes.json()).toMatchObject({ reason: 'PROFILE_MISMATCH' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const [closingRow] = await withoutTenant((tx) =>
        tx.select().from(schema.posClosingEntries).where(eq(schema.posClosingEntries.id, closingId))
      )
      const [openingRow] = await withoutTenant((tx) =>
        tx.select().from(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, opening.id))
      )
      const reconRows = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.posClosingReconciliation)
          .where(eq(schema.posClosingReconciliation.closingEntryId, closingId))
      )
      expect(closingRow.status).toBe('submitted')
      expect(closingRow.cancellationReason).toBeNull()
      expect(openingRow.status).toBe('closed')
      expect(reconRows).toHaveLength(1)
    })
  })

  // ==================== 6. PUT /api/tenant ====================

  describe('6. PUT /api/tenant businessType guard', () => {
    it('returns 400 when businessType is sent and still updates other tenant settings', async () => {
      mockLogAndBroadcast.mockClear()
      const rejected = await updateTenant(
        makeRequest('http://localhost/api/tenant', 'PUT', {
          businessType: 'restaurant',
          taxRate: 5,
        })
      )
      expect(rejected.status).toBe(400)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const [unchanged] = await withoutTenant((tx) =>
        tx.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_A))
      )
      expect(unchanged.businessType).toBe('retail')
      expect(Number(unchanged.taxRate)).toBe(0)

      const updated = await updateTenant(
        makeRequest('http://localhost/api/tenant', 'PUT', {
          timezone: 'Asia/Dubai',
          taxRate: 5,
          taxInclusive: true,
        })
      )
      expect(updated.status).toBe(200)
      expect(mockLogAndBroadcast).toHaveBeenCalledWith(TENANT_A, 'tenant', 'updated', TENANT_A)

      const [after] = await withoutTenant((tx) =>
        tx.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_A))
      )
      expect(after.timezone).toBe('Asia/Dubai')
      expect(Number(after.taxRate)).toBe(5)
      expect(after.taxInclusive).toBe(true)
      expect(after.businessType).toBe('retail')
    })
  })

  // ==================== 7. TENANT ISOLATION ====================

  describe('7. Cross-tenant isolation', () => {
    it('prevents tenant B from listing, reading or mutating tenant A activities and branches', async () => {
      mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B, 'owner'))

      const actList = await listActivities(
        makeRequest('http://localhost/api/activities?includeInactive=true', 'GET')
      )
      expect(actList.status).toBe(200)
      const actIds = ((await actList.json()) as Array<{ id: string }>).map((r) => r.id)
      expect(actIds).toEqual([ACT_B_DEFAULT])

      const branchList = await listBranches(
        makeRequest('http://localhost/api/branches?includeInactive=true', 'GET')
      )
      expect(branchList.status).toBe(200)
      const branchIds = ((await branchList.json()) as Array<{ id: string }>).map((r) => r.id)
      expect(branchIds).toEqual([BRANCH_B_DEFAULT])

      expect(
        (
          await getBranchAssignments(
            makeRequest(`http://localhost/api/branches/${BRANCH_A_DEFAULT}/assignments`, 'GET'),
            idParams(BRANCH_A_DEFAULT)
          )
        ).status
      ).toBe(404)

      expect(
        (
          await updateActivity(
            makeRequest(`http://localhost/api/activities/${ACT_A_DEFAULT}`, 'PATCH', {
              name: 'Hijacked',
            }),
            idParams(ACT_A_DEFAULT)
          )
        ).status
      ).toBe(404)

      expect(
        (
          await updateBranch(
            makeRequest(`http://localhost/api/branches/${BRANCH_A_DEFAULT}`, 'PATCH', {
              name: 'Hijacked Branch',
            }),
            idParams(BRANCH_A_DEFAULT)
          )
        ).status
      ).toBe(404)

      // Tenant A's rows remain unchanged
      const [actA] = await withoutTenant((tx) =>
        tx.select().from(schema.activities).where(eq(schema.activities.id, ACT_A_DEFAULT))
      )
      const [branchA] = await withoutTenant((tx) =>
        tx.select().from(schema.branches).where(eq(schema.branches.id, BRANCH_A_DEFAULT))
      )
      expect(actA.name).toBe('Zulu Retail')
      expect(branchA.name).toBe('Zulu Main Branch')
    })

    it('returns 404 when tenant B passes a valid warehouseId from tenant B to tenant A branch assignments', async () => {
      mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B, 'owner'))
      const whB = await createWarehouseViaApi('B WH', 'BWH')

      const foreignAssign = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${BRANCH_A_DEFAULT}/assignments`, 'PATCH', {
          warehouseIds: [whB.id],
          posProfileIds: [],
        }),
        idParams(BRANCH_A_DEFAULT)
      )
      expect(foreignAssign.status).toBe(404)
    })
  })

  // ==================== 8. BROADCASTS ONLY AFTER COMMIT ====================

  describe('8. Broadcasts only after commit', () => {
    it('emits broadcasts on committed activity/branch mutations and nothing on refused writes', async () => {
      mockLogAndBroadcast.mockClear()
      const act = await createExtraActivity('Bakery', 'restaurant')
      expect(mockLogAndBroadcast).toHaveBeenCalledWith(TENANT_A, 'activity', 'created', act.id)

      mockLogAndBroadcast.mockClear()
      const br = await createExtraBranch(act.id, 'Bakery Branch', 'BAK')
      expect(mockLogAndBroadcast).toHaveBeenCalledWith(TENANT_A, 'branch', 'created', br.id)

      mockLogAndBroadcast.mockClear()
      // Refused: deactivate activity with active branch
      const refused = await updateActivity(
        makeRequest(`http://localhost/api/activities/${act.id}`, 'PATCH', { deactivate: true }),
        idParams(act.id)
      )
      expect(refused.status).toBe(409)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      // Committed: rename branch
      const renamed = await updateBranch(
        makeRequest(`http://localhost/api/branches/${br.id}`, 'PATCH', { name: 'Bakery Main' }),
        idParams(br.id)
      )
      expect(renamed.status).toBe(200)
      expect(mockLogAndBroadcast).toHaveBeenCalledWith(TENANT_A, 'branch', 'updated', br.id)
    })
  })

  it.each(['scheduled', 'confirmed', 'arrived', 'completed', 'cancelled', 'no_show', 'expired', 'moved-out'] as const)(
    'deactivation checks only live reservations in the branch (%s)', async state => {
      const company = await seedBookingCompany(pglite.query.bind(pglite))
      await pglite.query("update users set role='owner' where id=$1", [company.actor])
      const status = state === 'expired' || state === 'moved-out' ? 'scheduled' : state
      const id = await reserveFixture(pglite.query.bind(pglite), company, { status })
      if (state === 'moved-out') {
        await pglite.query('update service_appointments set branch_id=$1 where id=$2', [company.west, id])
      } else {
        const day = state === 'expired' ? '2000-01-01' : '2099-01-01'
        await pglite.query(`update service_appointments set scheduled_date=$1, starts_at=($1::date + scheduled_time) at time zone 'UTC',
          blocked_until=(($1::date + scheduled_time) at time zone 'UTC') + interval '40 minutes' where id=$2`, [day, id])
      }
      try {
        mockAuthWithCompany.mockResolvedValue(buildSession(company.tenantId, 'owner', company.actor))
        const response = await updateBranch(makeRequest('http://localhost/api/branches/' + company.east, 'PATCH',
          { deactivate: true }), idParams(company.east))
        const blocked = ['scheduled', 'confirmed', 'arrived', 'completed'].includes(state)
        expect(response.status).toBe(blocked ? 409 : 200)
        if (blocked) expect(await response.json()).toMatchObject({ reason: 'BRANCH_HAS_LIVE_BOOKINGS' })
      } finally {
        await pglite.query('delete from service_appointments where tenant_id=$1 and id=$2', [company.tenantId, id])
      }
    }
  )
})
