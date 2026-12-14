/** @jest-environment node */

/**
 * QA (auto service): `GET /api/warehouses?userOnly=true` lists the warehouses a
 * person works from. The owner (or anyone who manages the inventory) works
 * from every active warehouse, assigned or not; a cashier only from the
 * warehouses assigned to them.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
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
  ...jest.requireActual('@/lib/db/storage-quota'),
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  ...jest.requireActual('@/lib/websocket/broadcast'),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listWarehouses } from '@/app/api/warehouses/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222c1'
const CASHIER_ID = '22222222-2222-4222-8222-2222222222c2'
const NEW_CASHIER_ID = '22222222-2222-4222-8222-2222222222c3'
const ACT_ID = '33333333-3333-4333-8333-3333333333c1'
const BRANCH_ID = '44444444-4444-4444-8444-4444444444c1'
const WH_MAIN = '55555555-5555-4555-8555-5555555555c1'
const WH_SECOND = '55555555-5555-4555-8555-5555555555c2'
const WH_INACTIVE = '55555555-5555-4555-8555-5555555555c3'

function actAs(userId: string, role: 'owner' | 'cashier') {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: userId, accountId: null, email: `${userId}@wh.test`, name: 'Person', role,
      tenantId: TENANT_ID, tenantSlug: 'wh-test', tenantName: 'WH Co', businessType: 'auto_service',
      aiEnabled: false, isSuperAdmin: false, isOwner: role === 'owner', mode: 'company' as const,
    },
  })
  ;(resolveUserIdRequired as jest.Mock).mockResolvedValue(userId)
}

async function idsOf(query: string): Promise<{ ids: string[]; total?: number }> {
  const res = await listWarehouses(new NextRequest(`http://localhost/api/warehouses?${query}`))
  expect(res.status).toBe(200)
  const body = (await res.json()) as Array<{ id: string }> | { data: Array<{ id: string }>; pagination: { total: number } }
  if (Array.isArray(body)) return { ids: body.map((w) => w.id).sort() }
  return { ids: body.data.map((w) => w.id).sort(), total: body.pagination.total }
}

describe('the warehouses a person works from (userOnly, PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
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
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({ id: TENANT_ID, name: 'WH Co', slug: 'wh-test', email: 'owner@wh.test' })
      await tx.insert(schema.activities).values({ id: ACT_ID, tenantId: TENANT_ID, name: 'Main', businessType: 'auto_service', isDefault: true, isActive: true })
      await tx.insert(schema.branches).values({ id: BRANCH_ID, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Main', code: 'BR-M', isDefault: true, isActive: true })
      await tx.insert(schema.warehouses).values([
        { id: WH_MAIN, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'Main WH', code: 'WH-M', isDefault: true, isActive: true },
        { id: WH_SECOND, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'Second WH', code: 'WH-S', isDefault: false, isActive: true },
        { id: WH_INACTIVE, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'Old WH', code: 'WH-O', isDefault: false, isActive: false },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@wh.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: CASHIER_ID, tenantId: TENANT_ID, email: 'cashier@wh.test', passwordHash: 'h', fullName: 'Cashier', role: 'cashier', accessMode: 'company', isActive: true },
        { id: NEW_CASHIER_ID, tenantId: TENANT_ID, email: 'new@wh.test', passwordHash: 'h', fullName: 'New Cashier', role: 'cashier', accessMode: 'company', isActive: true },
      ])
      // The owner has no assignment at all, as in every company created before
      // this fix; the cashier is assigned to the second warehouse only.
      await tx.insert(schema.userWarehouses).values({ tenantId: TENANT_ID, userId: CASHIER_ID, warehouseId: WH_SECOND })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('the owner sees every active warehouse without any assignment', async () => {
    actAs(OWNER_ID, 'owner')
    expect((await idsOf('all=true&userOnly=true')).ids).toEqual([WH_MAIN, WH_SECOND].sort())
    expect(await idsOf('userOnly=true&page=1&pageSize=10')).toEqual({ ids: [WH_MAIN, WH_SECOND].sort(), total: 2 })
  })

  it('a cashier sees only the warehouses assigned to them', async () => {
    actAs(CASHIER_ID, 'cashier')
    expect((await idsOf('all=true&userOnly=true')).ids).toEqual([WH_SECOND])
    expect(await idsOf('userOnly=true&page=1&pageSize=10')).toEqual({ ids: [WH_SECOND], total: 1 })
  })

  it('a cashier with no assignment sees none', async () => {
    actAs(NEW_CASHIER_ID, 'cashier')
    expect((await idsOf('all=true&userOnly=true')).ids).toEqual([])
    expect(await idsOf('userOnly=true&page=1&pageSize=10')).toEqual({ ids: [], total: 0 })
  })
})
