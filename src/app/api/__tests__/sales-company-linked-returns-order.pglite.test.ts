/** @jest-environment node */

/**
 * Station 1.9c.ii (review round 3, BLOCK): the answer of a company person
 * lists the returns of an invoice in the order PR A (#132) answered them.
 *
 * The money that is still due on a sale is reduced by what the returns took
 * down, so the list reads the refunds of the returns. Reading them with a
 * `LEFT JOIN refunds` inside the query of the returns changed the order the
 * rows come back in, and the list hands the rows out in that order: a client
 * that kept the order of PR A would see another order for the same invoice.
 *
 * The company answer therefore runs the query of PR A unchanged, and the
 * refunds are read for the scoped answer only.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { and, eq, inArray, ne } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

/** Every statement the route ran on the database. */
const statements: string[] = []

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
import { withTenant, withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { GET as listSales } from '@/app/api/sales/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111191'
const OWNER_ID = '22222222-2222-4222-8222-222222222291'
const ACT_ID = '33333333-3333-4333-8333-333333333391'
const BRANCH_A = '44444444-4444-4444-8444-444444444491'
const BRANCH_B = '44444444-4444-4444-8444-444444444492'
const WH_A = '55555555-5555-4555-8555-555555555591'
const WH_B = '55555555-5555-4555-8555-555555555592'
const SALE_A = 'a1000000-0000-4000-8000-000000000091'

/**
 * The returns of the invoice, in the order they are written: the order of
 * their ids is not the order they were written in.
 */
const RETURNS = [
  { id: 'b1000000-0000-4000-8000-000000000005', invoiceNo: 'RTN-5', branchId: BRANCH_B, refunds: 2 },
  { id: 'b1000000-0000-4000-8000-000000000003', invoiceNo: 'RTN-3', branchId: BRANCH_A, refunds: 1 },
  { id: 'b1000000-0000-4000-8000-000000000001', invoiceNo: 'RTN-1', branchId: BRANCH_A, refunds: 2 },
  { id: 'b1000000-0000-4000-8000-000000000004', invoiceNo: 'RTN-4', branchId: BRANCH_B, refunds: 0 },
  { id: 'b1000000-0000-4000-8000-000000000002', invoiceNo: 'RTN-2', branchId: BRANCH_A, refunds: 1 },
]

function actAs(userId: string, role: 'owner' | 'manager' = 'owner') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@rtnorder.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'rtn-order-test',
      tenantName: 'Return Order Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

/** The order PR A (#132) answers the returns of the invoice in. */
async function prALinkedReturnsOrder(): Promise<string[]> {
  const session = await mockAuthWithCompany()
  return withTenant(session, async (db) => {
    const rows = await withScopeElevated(db as unknown as ScopeElevationClient, () =>
      db
        .select({
          id: schema.sales.id,
          invoiceNo: schema.sales.invoiceNo,
          total: schema.sales.total,
          returnAgainst: schema.sales.returnAgainst,
          branchId: schema.sales.branchId,
        })
        .from(schema.sales)
        .where(
          and(
            eq(schema.sales.isReturn, true),
            ne(schema.sales.status, 'void'),
            inArray(schema.sales.returnAgainst, [SALE_A]),
          ),
        ),
    )
    return rows.filter((row) => row.returnAgainst).map((row) => row.id)
  })
}

describe('Station 1.9c.ii (review round 3, BLOCK): the linked returns of a company answer (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    // Every statement that reaches the database is recorded, whatever client
    // of the pool ran it.
    const runQuery = pglite.query.bind(pglite)
    pglite.query = ((text: string, params?: unknown[], options?: unknown) => {
      if (typeof text === 'string') statements.push(text)
      return runQuery(text, params as never, options as never)
    }) as unknown as typeof pglite.query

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
        name: 'Return Order Co',
        slug: 'rtn-order-test',
        email: 'owner@rtnorder.test',
        currency: 'KWD',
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
      await tx.insert(schema.users).values({
        id: OWNER_ID,
        tenantId: TENANT_ID,
        email: 'owner@rtnorder.test',
        passwordHash: 'h',
        fullName: 'Owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
      })

      await tx.insert(schema.sales).values({
        id: SALE_A,
        tenantId: TENANT_ID,
        invoiceNo: 'INV-A-100',
        branchId: BRANCH_A,
        warehouseId: WH_A,
        subtotal: '100.000',
        total: '100.000',
        paidAmount: '100.000',
        status: 'completed',
        isReturn: false,
      })

      for (const item of RETURNS) {
        await tx.insert(schema.sales).values({
          id: item.id,
          tenantId: TENANT_ID,
          invoiceNo: item.invoiceNo,
          branchId: item.branchId,
          warehouseId: item.branchId === BRANCH_A ? WH_A : WH_B,
          subtotal: '-10.000',
          total: '-10.000',
          paidAmount: '-10.000',
          status: 'completed',
          isReturn: true,
          originalBranchId: BRANCH_A,
          returnAgainst: SALE_A,
        })
      }

      // The refunds of the returns, written after every return: the query
      // that joins them reads the rows of two tables.
      for (const item of RETURNS) {
        for (let index = 0; index < item.refunds; index++) {
          await tx.insert(schema.refunds).values({
            tenantId: TENANT_ID,
            saleId: item.id,
            branchId: item.branchId,
            originalSaleId: SALE_A,
            amount: '5.000',
            method: 'cash',
            reason: `Return ${item.invoiceNo}`,
          })
        }
      }
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    statements.length = 0
    actAs(OWNER_ID, 'owner')
  })

  it('answers a company person the returns of an invoice in the order of PR A', async () => {
    const expected = await prALinkedReturnsOrder()
    expect(expected).toHaveLength(RETURNS.length)

    statements.length = 0
    const res = await listSales(new NextRequest('http://localhost/api/sales'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      data: Array<{
        id: string
        linkedReturns: Array<{ id: string; invoiceNo: string; total: string }>
      }>
    }

    const saleRow = body.data.find((sale) => sale.id === SALE_A)
    expect(saleRow).toBeDefined()
    expect(saleRow?.linkedReturns.map((row) => row.id)).toEqual(expected)
  })

  it('never reads the refunds for the answer of a company person', async () => {
    const res = await listSales(new NextRequest('http://localhost/api/sales'))
    expect(res.status).toBe(200)

    // The query of PR A is the only read of the returns: the refunds are the
    // money of the scoped answer.
    expect(statements.filter((text) => text.includes('"refunds"'))).toEqual([])
  })
})
