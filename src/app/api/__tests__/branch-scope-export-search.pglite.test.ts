/** @jest-environment node */

/**
 * Station 1.9b.i (B8, B9, section 4.8):
 * - B8 (`/api/export`):
 *   - Branch-stamped datasets (`sales`, `work-orders`) and warehouse-derived datasets
 *     (`sales-orders`) return only Branch A rows for an A-scoped user, and both A + B
 *     for a company-wide twin.
 *   - Company-only datasets (`customers`, `items`, `activity-logs`) answer 403
 *     `COMPANY_SCOPE_REQUIRED` for a scoped user (never an empty file).
 * - B9 (`/api/search`):
 *   - Returns Branch A `sales`, `workOrders`, `estimates`, `purchaseOrders`, `warehouses`
 *     and shared master data (`customers`), never Branch B operational rows.
 *   - Company-wide twin finds both A and B rows.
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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as exportData } from '@/app/api/export/route'
import { GET as searchGlobal } from '@/app/api/search/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const USER_A = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'
const CUST_ID = '66666666-6666-4666-8666-666666666661'
const SUP_ID = '66666666-6666-4666-8666-666666666662'

function actAs(userId: string, role: 'owner' | 'manager' = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@exp.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'exp-test',
      tenantName: 'Export Search Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

describe('Station 1.9b.i (B8, B9): scoped export and global search (PGlite)', () => {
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
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Export Co',
        slug: 'exp-test',
        email: 'owner@exp.test',
        businessType: 'auto_service',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'AlphaHub A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'AlphaHub B', code: 'WH-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@exp.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@exp.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.customers).values({
        id: CUST_ID,
        tenantId: TENANT_ID,
        name: 'Alpha Customer',
      })
      await tx.insert(schema.suppliers).values({
        id: SUP_ID,
        tenantId: TENANT_ID,
        name: 'Alpha Supplier',
      })

      await tx.insert(schema.sales).values([
        { id: 'a1000000-0000-4000-8000-000000000001', tenantId: TENANT_ID, invoiceNo: 'AlphaSale-A', branchId: BRANCH_A, warehouseId: WH_A, subtotal: '10.000', total: '10.000', status: 'completed' },
        { id: 'b1000000-0000-4000-8000-000000000002', tenantId: TENANT_ID, invoiceNo: 'AlphaSale-B', branchId: BRANCH_B, warehouseId: WH_B, subtotal: '20.000', total: '20.000', status: 'completed' },
      ])
      await tx.insert(schema.workOrders).values([
        { id: 'a2000000-0000-4000-8000-000000000001', tenantId: TENANT_ID, orderNo: 'AlphaWO-A', branchId: BRANCH_A },
        { id: 'b2000000-0000-4000-8000-000000000002', tenantId: TENANT_ID, orderNo: 'AlphaWO-B', branchId: BRANCH_B },
      ])
      await tx.insert(schema.salesOrders).values([
        { id: 'a3000000-0000-4000-8000-000000000001', tenantId: TENANT_ID, orderNo: 'AlphaSO-A', warehouseId: WH_A, customerId: CUST_ID },
        { id: 'b3000000-0000-4000-8000-000000000002', tenantId: TENANT_ID, orderNo: 'AlphaSO-B', warehouseId: WH_B, customerId: CUST_ID },
      ])
      await tx.insert(schema.insuranceEstimates).values([
        { id: 'a4000000-0000-4000-8000-000000000001', tenantId: TENANT_ID, estimateNo: 'AlphaEst-A', warehouseId: WH_A },
        { id: 'b4000000-0000-4000-8000-000000000002', tenantId: TENANT_ID, estimateNo: 'AlphaEst-B', warehouseId: WH_B },
      ])
      await tx.insert(schema.purchaseOrders).values([
        { id: 'a5000000-0000-4000-8000-000000000001', tenantId: TENANT_ID, orderNo: 'AlphaPO-A', branchId: BRANCH_A, warehouseId: WH_A, supplierId: SUP_ID },
        { id: 'b5000000-0000-4000-8000-000000000002', tenantId: TENANT_ID, orderNo: 'AlphaPO-B', branchId: BRANCH_B, warehouseId: WH_B, supplierId: SUP_ID },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  it('export filters branch and warehouse datasets to in-scope rows and refuses company-only datasets with 403 COMPANY_SCOPE_REQUIRED (B8)', async () => {
    for (const entity of ['sales', 'work-orders', 'sales-orders']) {
      actAs(USER_A, 'manager')
      const resA = await exportData(new NextRequest(`http://localhost/api/export?entity=${entity}&format=csv`))
      expect(resA.status).toBe(200)
      expect(resA.headers.get('X-Row-Count')).toBe('1')
      const csvA = await resA.text()
      expect(csvA).toContain('-A')
      expect(csvA).not.toContain('-B')

      actAs(OWNER_ID, 'owner')
      const resAll = await exportData(new NextRequest(`http://localhost/api/export?entity=${entity}&format=csv`))
      expect(resAll.status).toBe(200)
      expect(resAll.headers.get('X-Row-Count')).toBe('2')
      const csvAll = await resAll.text()
      expect(csvAll).toContain('-A')
      expect(csvAll).toContain('-B')
    }

    for (const companyOnlyEntity of ['customers', 'items', 'activity-logs']) {
      actAs(USER_A, 'manager')
      const resDenied = await exportData(new NextRequest(`http://localhost/api/export?entity=${companyOnlyEntity}&format=csv`))
      expect(resDenied.status).toBe(403)
      expect(await resDenied.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      actAs(OWNER_ID, 'owner')
      const resAllowed = await exportData(new NextRequest(`http://localhost/api/export?entity=${companyOnlyEntity}&format=csv`))
      expect(resAllowed.status).toBe(200)
    }
  })

  it('global search returns Branch A operational hits plus shared master data, never Branch B operational hits (B9)', async () => {
    type SearchGroup = Array<{ id: string; type: string; title: string }>
    type SearchBody = {
      results: {
        customers: SearchGroup
        sales: SearchGroup
        workOrders: SearchGroup
        estimates: SearchGroup
        purchaseOrders: SearchGroup
      }
    }

    actAs(USER_A, 'manager')
    const resA = await searchGlobal(new NextRequest('http://localhost/api/search?q=Alpha'))
    expect(resA.status).toBe(200)
    const bodyA = (await resA.json()) as SearchBody
    expect(bodyA.results.customers.map((r) => r.title)).toContain('Alpha Customer')
    expect(bodyA.results.sales.map((r) => r.title)).toEqual(['AlphaSale-A'])
    expect(bodyA.results.workOrders.map((r) => r.title)).toEqual(['AlphaWO-A'])
    expect(bodyA.results.estimates.map((r) => r.title)).toEqual(['AlphaEst-A'])
    expect(bodyA.results.purchaseOrders.map((r) => r.title)).toEqual(['AlphaPO-A'])

    actAs(OWNER_ID, 'owner')
    const resAll = await searchGlobal(new NextRequest('http://localhost/api/search?q=Alpha'))
    expect(resAll.status).toBe(200)
    const bodyAll = (await resAll.json()) as SearchBody
    expect(bodyAll.results.sales.map((r) => r.title).sort()).toEqual(['AlphaSale-A', 'AlphaSale-B'])
    expect(bodyAll.results.workOrders.map((r) => r.title).sort()).toEqual(['AlphaWO-A', 'AlphaWO-B'])
    expect(bodyAll.results.estimates.map((r) => r.title).sort()).toEqual(['AlphaEst-A', 'AlphaEst-B'])
    expect(bodyAll.results.purchaseOrders.map((r) => r.title).sort()).toEqual(['AlphaPO-A', 'AlphaPO-B'])
  })
})
