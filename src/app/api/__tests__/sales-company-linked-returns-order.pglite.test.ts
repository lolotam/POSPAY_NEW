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

/** Every statement the route ran on the database, with the parameters it bound. */
const captured: Array<{ text: string; params: unknown[] }> = []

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

/**
 * The amount and the reason of every refund of the fixture: no other row of
 * the fixture carries them, so a refund row that leaks into the answer of a
 * company person can be seen.
 */
const REFUND_AMOUNT = '4.321'
const REFUND_REASON = 'refund-row-of-the-page'

/** The refunds of the returns, in the order they are written. */
const REFUNDS = (() => {
  const rows: Array<{ id: string; returnId: string; branchId: string; invoiceNo: string }> = []
  for (const item of RETURNS) {
    for (let index = 0; index < item.refunds; index++) {
      rows.push({
        id: `c1000000-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}`,
        returnId: item.id,
        branchId: item.branchId,
        invoiceNo: item.invoiceNo,
      })
    }
  }
  return rows
})()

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

/** Every property of a JSON answer, with the path it sits at. */
function jsonEntries(
  node: unknown,
  path = '$',
  out: Array<{ path: string; key: string | null; value: unknown }> = [],
): Array<{ path: string; key: string | null; value: unknown }> {
  if (Array.isArray(node)) {
    node.forEach((child, index) => {
      out.push({ path: `${path}[${index}]`, key: null, value: child })
      jsonEntries(child, `${path}[${index}]`, out)
    })
    return out
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      out.push({ path: `${path}.${key}`, key, value })
      jsonEntries(value, `${path}.${key}`, out)
    }
  }
  return out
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
      if (typeof text === 'string') {
        statements.push(text)
        captured.push({ text, params: params ?? [] })
      }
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
      for (const refund of REFUNDS) {
        await tx.insert(schema.refunds).values({
          id: refund.id,
          tenantId: TENANT_ID,
          saleId: refund.returnId,
          branchId: refund.branchId,
          originalSaleId: SALE_A,
          amount: REFUND_AMOUNT,
          method: 'cash',
          reason: REFUND_REASON,
        })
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
    captured.length = 0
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

  it('reads the refunds of the page in a query of their own, and keeps the order of PR A', async () => {
    const expected = await prALinkedReturnsOrder()

    statements.length = 0
    const res = await listSales(new NextRequest('http://localhost/api/sales'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      data: Array<{
        id: string
        linkedReturns: Array<{ id: string; invoiceNo: string; total: string }>
      }>
    }

    // (a) Every statement that reads the returns of the page is the statement
    // of PR A: none of them joins the refunds. A `LEFT JOIN refunds` inside
    // the read of the returns moves the order of the rows, and the refunds
    // are read by a query of their own instead.
    const returnReads = statements.filter(
      (text) => /from "sales"/i.test(text) && text.includes('"return_against"'),
    )
    expect(returnReads.length).toBeGreaterThan(0)
    for (const text of returnReads) {
      expect(text).not.toMatch(/join\s+"refunds"/i)
    }

    // (b) The returns are answered in the order PR A answered them.
    const saleRow = body.data.find((sale) => sale.id === SALE_A)
    expect(saleRow).toBeDefined()
    expect(saleRow?.linkedReturns.map((row) => row.id)).toEqual(expected)

    // (c) The body of a company person carries no refund at all: no row of
    // the refunds table, no id of a refund and no amount of a refund anywhere
    // in the JSON, whatever the depth. The refunds are read for the balance
    // of the page only, so the balance is the one figure they may reach.
    const entries = jsonEntries(body)

    // The walk really reached the rows of the page, so the checks below are
    // not run over an empty answer.
    expect(entries.some((entry) => entry.path.endsWith('.balanceDue'))).toBe(true)

    const refundKeys = entries.filter(
      (entry) => entry.key !== null && /refund/i.test(entry.key),
    )
    expect(refundKeys.map((entry) => entry.path)).toEqual([])

    const texts = entries.filter(
      (entry): entry is { path: string; key: string | null; value: string } =>
        typeof entry.value === 'string',
    )
    // No row of the refunds table leaves the server.
    expect(
      texts.filter((entry) => entry.value.includes(REFUND_REASON)).map((entry) => entry.path),
    ).toEqual([])
    // No id of a refund leaves the server.
    expect(
      texts
        .filter((entry) => REFUNDS.some((refund) => entry.value.includes(refund.id)))
        .map((entry) => entry.path),
    ).toEqual([])
    // No amount of a refund leaves the server: `balanceDue` is the only field
    // a refund may change.
    expect(
      entries
        .filter((entry) =>
          !entry.path.endsWith('.balanceDue') &&
          (typeof entry.value === 'string' || typeof entry.value === 'number') &&
          String(entry.value) === REFUND_AMOUNT,
        )
        .map((entry) => entry.path),
    ).toEqual([])
  })

  it('reads the refunds of the page with the tenant of the person and one uuid[] of the ids of the returns', async () => {
    const res = await listSales(new NextRequest('http://localhost/api/sales'))
    expect(res.status).toBe(200)

    const refundReads = captured.filter(({ text }) => /from "refunds"/i.test(text))
    expect(refundReads).toHaveLength(1)
    const [{ text, params }] = refundReads

    // The tenant is filtered by the query itself and never by RLS alone
    // (WSR-012).
    expect(text).toMatch(/"refunds"\."tenant_id" = \$\d+/)
    expect(params).toContain(TENANT_ID)

    // The ids of the returns of the page travel as ONE `uuid[]` parameter,
    // the way `readSalePaymentAllocationsBatch` binds the ids of the sales of
    // a batch: a statement binds at most 65,535 parameters, so the number of
    // parameters never grows with the number of returns of the page.
    expect(text).toMatch(/"refunds"\."sale_id" = ANY\(\$\d+::uuid\[\]\)/i)
    expect(text).not.toMatch(/"refunds"\."sale_id" in \(/i)
    const ids = params.find((param) => Array.isArray(param)) as string[]
    expect([...ids].sort()).toEqual(RETURNS.map((item) => item.id).sort())
  })
})
