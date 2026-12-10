/** @jest-environment node */

/**
 * Station 1.9b.i (B12, section 4.8):
 * `GET /api/sales` computes `returnStatus` (`partial` / `full`) for an in-scope
 * Branch A sale using `withScopeElevated` so a return made in Branch B is counted,
 * WITHOUT leaking the Branch B return row into `linkedReturns` or into the sales list.
 * A company-wide twin sees both `returnStatus` and the Branch B return row.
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

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listSales } from '@/app/api/sales/route'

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

const SALE_A = 'a1000000-0000-4000-8000-000000000001'
const RETURN_B = 'b1000000-0000-4000-8000-000000000002'
const SALE_B = 'b2000000-0000-4000-8000-000000000002'

function actAs(userId: string, role: 'owner' | 'manager' = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@rtnstatus.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'rtn-status-test',
      tenantName: 'Return Status Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

describe('Station 1.9b.i (B12): cross-branch returnStatus on GET /api/sales (PGlite)', () => {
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
        name: 'Return Status Co',
        slug: 'rtn-status-test',
        email: 'owner@rtnstatus.test',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@rtnstatus.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@rtnstatus.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })

      await tx.insert(schema.sales).values([
        {
          id: SALE_A,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-A-100',
          branchId: BRANCH_A,
          warehouseId: WH_A,
          subtotal: '50.000',
          total: '50.000',
          paidAmount: '50.000',
          status: 'completed',
          isReturn: false,
        },
        {
          id: RETURN_B,
          tenantId: TENANT_ID,
          invoiceNo: 'RTN-B-100',
          branchId: BRANCH_B,
          warehouseId: WH_B,
          subtotal: '-50.000',
          total: '-50.000',
          paidAmount: '-50.000',
          status: 'completed',
          isReturn: true,
          originalBranchId: BRANCH_A,
          returnAgainst: SALE_A,
        },
        {
          id: SALE_B,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-B-200',
          branchId: BRANCH_B,
          warehouseId: WH_B,
          subtotal: '75.000',
          total: '75.000',
          paidAmount: '75.000',
          status: 'completed',
          isReturn: false,
        },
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

  it('A-scoped sales list shows returnStatus="full" for return in Branch B without leaking Branch B rows or linkedReturns', async () => {
    actAs(USER_A, 'manager')
    const resA = await listSales(new NextRequest('http://localhost/api/sales'))
    expect(resA.status).toBe(200)
    const bodyA = (await resA.json()) as {
      data: Array<{
        id: string
        invoiceNo: string
        returnStatus: string
        linkedReturns: Array<{ id: string; invoiceNo: string }>
      }>
      pagination: { total: number }
    }

    expect(bodyA.pagination.total).toBe(1)
    expect(bodyA.data.map((s) => s.id)).toEqual([SALE_A])
    expect(bodyA.data[0].returnStatus).toBe('full')
    expect(bodyA.data[0].linkedReturns).toEqual([])

    // Company twin sees all 3 rows and sees RETURN_B inside linkedReturns
    actAs(OWNER_ID, 'owner')
    const resCompany = await listSales(new NextRequest('http://localhost/api/sales'))
    expect(resCompany.status).toBe(200)
    const bodyCompany = (await resCompany.json()) as {
      data: Array<{
        id: string
        returnStatus: string
        linkedReturns: Array<{ id: string; invoiceNo: string }>
      }>
      pagination: { total: number }
    }
    expect(bodyCompany.pagination.total).toBe(3)
    const saleARow = bodyCompany.data.find((s) => s.id === SALE_A)
    expect(saleARow?.returnStatus).toBe('full')
    expect(saleARow?.linkedReturns.map((r) => r.id)).toEqual([RETURN_B])
  })
})
