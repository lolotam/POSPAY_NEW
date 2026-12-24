/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getSalesByStaffRoute } from '@/app/api/reports/sales-by-staff/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111114321'
const ACT_ID = 'aaaa1111-1111-4111-8111-111111114321'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111114321'
const BRANCH_B = 'bbbb2222-2222-4222-8222-111111114322'

const STAFF_1 = '10000000-0000-4000-8000-000000000101'
const STAFF_2 = '10000000-0000-4000-8000-000000000102'
const STAFF_3 = '10000000-0000-4000-8000-000000000103'

const SALE_VOID = '50000000-0000-4000-8000-000000000001'
const SALE_SPLIT = '50000000-0000-4000-8000-000000000002'
const SALE_UNASSIGNED = '50000000-0000-4000-8000-000000000003'
const SALE_INCLUSIVE = '50000000-0000-4000-8000-000000000004'
const RETURN_INCLUSIVE = '50000000-0000-4000-8000-000000000005'
const SALE_BRANCH_B = '50000000-0000-4000-8000-000000000006'

const SI_VOID = '60000000-0000-4000-8000-000000000001'
const SI_SPLIT = '60000000-0000-4000-8000-000000000002'
const SI_UNASSIGNED = '60000000-0000-4000-8000-000000000003'
const SI_INCLUSIVE = '60000000-0000-4000-8000-000000000004'
const SI_RETURN_INCLUSIVE = '60000000-0000-4000-8000-000000000005'
const SI_BRANCH_B = '60000000-0000-4000-8000-000000000006'

function actAs(userId: string, role: 'owner' | 'manager' = 'owner', mode: 'company' | 'scoped' = 'company') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: 'report@salon.test',
      name: 'Report User',
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'salon-report',
      tenantName: 'Salon Report',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

interface ReportRow {
  userId: string | null
  staffName: string | null
  lines: number
  quantity: number
  soldLines: number
  returnedLines: number
  soldQuantity: number
  returnedQuantity: number
  // Money is decimal text at the decimals of the currency.
  netSales: string
  returns: string
  netAfterReturns: string
}

interface ReportBody {
  data: ReportRow[]
  totals: {
    lines: number
    quantity: number
    soldLines: number
    returnedLines: number
    soldQuantity: number
    returnedQuantity: number
    netSales: string
    returns: string
    netAfterReturns: string
  }
}

describe('GET /api/reports/sales-by-staff (station 4.3, PGlite)', () => {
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

    const reportDate = new Date('2026-06-15T12:00:00.000Z')

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Salon Report',
        slug: 'salon-report',
        email: 'report@salon.test',
        businessType: 'salon',
        currency: 'KWD',
        taxRate: '5',
        taxInclusive: true,
      })

      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Salon',
        businessType: 'salon',
        isDefault: true,
        isActive: true,
      })

      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'B', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.users).values([
        { id: STAFF_1, tenantId: TENANT_ID, email: 's1@r.test', passwordHash: 'h', fullName: 'Zainab', role: 'owner', accessMode: 'company', isActive: true },
        { id: STAFF_2, tenantId: TENANT_ID, email: 's2@r.test', passwordHash: 'h', fullName: 'Mona', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: STAFF_3, tenantId: TENANT_ID, email: 's3@r.test', passwordHash: 'h', fullName: 'Sara', role: 'cashier', accessMode: 'company', isActive: true },
      ])

      // STAFF_2 can only see BRANCH_B
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: STAFF_2,
        branchId: BRANCH_B,
        activityId: null,
      })

      await tx.insert(schema.sales).values([
        // 1. Void sale -> must be excluded completely
        {
          id: SALE_VOID,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-VOID',
          total: '50.000',
          status: 'void',
          isReturn: false,
          createdAt: reportDate,
        },
        // 2. 3-way split line: 0.010 KWD (10 fils) over STAFF_1, STAFF_2, STAFF_3
        //    shares 3334 / 3333 / 3333 -> 4 fils to STAFF_1, 3 fils to STAFF_2, 3 fils to STAFF_3
        {
          id: SALE_SPLIT,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-SPLIT',
          total: '0.010',
          status: 'completed',
          isReturn: false,
          createdAt: reportDate,
        },
        // 3. Unassigned line (no performers) -> Not assigned row
        {
          id: SALE_UNASSIGNED,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-UNASSIGNED',
          total: '5.000',
          status: 'completed',
          isReturn: false,
          createdAt: reportDate,
        },
        // 4. Tax-inclusive sale: total 10.500, inclusive tax 0.500 -> net = 10.000
        {
          id: SALE_INCLUSIVE,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-INC',
          total: '10.500',
          taxAmount: '0.500',
          status: 'completed',
          isReturn: false,
          createdAt: reportDate,
        },
        // 5. Tax-inclusive return of line 4: total -10.500, positive taxAmount 0.500 -> net = -10.000 (nets to 0!)
        {
          id: RETURN_INCLUSIVE,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          originalBranchId: BRANCH_A,
          returnAgainst: SALE_INCLUSIVE,
          invoiceNo: 'RET-INC',
          total: '10.500',
          taxAmount: '0.500',
          status: 'completed',
          isReturn: true,
          createdAt: reportDate,
        },
        // 6. Branch B sale for branch filter / scope check
        {
          id: SALE_BRANCH_B,
          tenantId: TENANT_ID,
          branchId: BRANCH_B,
          invoiceNo: 'INV-B',
          total: '20.000',
          status: 'completed',
          isReturn: false,
          createdAt: reportDate,
        },
      ])

      await tx.insert(schema.saleItems).values([
        {
          id: SI_VOID,
          tenantId: TENANT_ID,
          saleId: SALE_VOID,
          itemName: 'Void Service',
          quantity: '1.000',
          unitPrice: '50.000',
          total: '50.000',
        },
        {
          id: SI_SPLIT,
          tenantId: TENANT_ID,
          saleId: SALE_SPLIT,
          itemName: 'Mini Trim',
          quantity: '1.000',
          unitPrice: '0.010',
          total: '0.010',
        },
        {
          id: SI_UNASSIGNED,
          tenantId: TENANT_ID,
          saleId: SALE_UNASSIGNED,
          itemName: 'Walk-in Wash',
          quantity: '2.000',
          unitPrice: '2.500',
          total: '5.000',
        },
        {
          id: SI_INCLUSIVE,
          tenantId: TENANT_ID,
          saleId: SALE_INCLUSIVE,
          itemName: 'Keratin',
          quantity: '1.000',
          unitPrice: '10.500',
          taxAmount: '0.500',
          taxBreakdown: [{ taxName: 'VAT', rate: 5, amount: 0.5, accountId: null, includedInPrice: true }],
          total: '10.500',
        },
        {
          id: SI_RETURN_INCLUSIVE,
          tenantId: TENANT_ID,
          saleId: RETURN_INCLUSIVE,
          itemName: 'Keratin',
          quantity: '-1.000',
          unitPrice: '10.500',
          taxAmount: '0.500',
          taxBreakdown: [{ taxName: 'VAT', rate: 5, amount: 0.5, accountId: null, includedInPrice: true }],
          total: '-10.500',
          originalSaleItemId: SI_INCLUSIVE,
        },
        {
          id: SI_BRANCH_B,
          tenantId: TENANT_ID,
          saleId: SALE_BRANCH_B,
          itemName: 'Color B',
          quantity: '1.000',
          unitPrice: '20.000',
          total: '20.000',
        },
      ])

      await tx.insert(schema.saleItemPerformers).values([
        // Void line performer (must not appear in report)
        { tenantId: TENANT_ID, saleItemId: SI_VOID, userId: STAFF_1, shareBps: 10000 },
        // 3-way split (3334 / 3333 / 3333)
        { tenantId: TENANT_ID, saleItemId: SI_SPLIT, userId: STAFF_3, shareBps: 3333 },
        { tenantId: TENANT_ID, saleItemId: SI_SPLIT, userId: STAFF_2, shareBps: 3333 },
        { tenantId: TENANT_ID, saleItemId: SI_SPLIT, userId: STAFF_1, shareBps: 3334 },
        // Tax-inclusive sale & return assigned to STAFF_3 (split 50/50 or 100% -> 100% to STAFF_3)
        { tenantId: TENANT_ID, saleItemId: SI_INCLUSIVE, userId: STAFF_3, shareBps: 10000 },
        { tenantId: TENANT_ID, saleItemId: SI_RETURN_INCLUSIVE, userId: STAFF_3, shareBps: 10000 },
        // Branch B sale -> STAFF_2
        { tenantId: TENANT_ID, saleItemId: SI_BRANCH_B, userId: STAFF_2, shareBps: 10000 },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('excludes void sales, includes Not assigned row, splits lines with exact fils remainder, nets inclusive-tax returns to 0, and counts shared lines once in totals', async () => {
    actAs(STAFF_1, 'owner', 'company')
    const res = await getSalesByStaffRoute(
      new NextRequest(
        `http://localhost/api/reports/sales-by-staff?fromDate=2026-06-01&toDate=2026-06-30&branchId=${BRANCH_A}`,
      ),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as ReportBody

    const byUser = new Map(body.data.map((row) => [row.userId, row]))

    // Void sale (50.000 on STAFF_1) is excluded; STAFF_1 only gets 0.004 from the 3-way split of 0.010.
    expect(byUser.get(STAFF_1)).toEqual({
      userId: STAFF_1,
      staffName: 'Zainab',
      lines: 1,
      quantity: 1,
      soldLines: 1,
      returnedLines: 0,
      soldQuantity: 1,
      returnedQuantity: 0,
      netSales: '0.004',
      returns: '0.000',
      netAfterReturns: '0.004',
    })

    // STAFF_2 gets 0.003 on BRANCH_A (BRANCH_B sale excluded by branchId filter).
    expect(byUser.get(STAFF_2)).toEqual({
      userId: STAFF_2,
      staffName: 'Mona',
      lines: 1,
      quantity: 1,
      soldLines: 1,
      returnedLines: 0,
      soldQuantity: 1,
      returnedQuantity: 0,
      netSales: '0.003',
      returns: '0.000',
      netAfterReturns: '0.003',
    })

    // STAFF_3 gets 0.003 from split + 10.000 inclusive-tax sale + -10.000 inclusive-tax return -> netAfterReturns 0.003.
    expect(byUser.get(STAFF_3)).toEqual({
      userId: STAFF_3,
      staffName: 'Sara',
      lines: 3,
      quantity: 1, // 1 (split) + 1 (keratin) + -1 (return)
      soldLines: 2, // the split line and the keratin line
      returnedLines: 1, // the keratin return
      soldQuantity: 2, // 1 (split) + 1 (keratin)
      returnedQuantity: -1, // the returned keratin line keeps its sign
      netSales: '10.003',
      returns: '-10.000',
      netAfterReturns: '0.003',
    })

    // Not assigned row (SI_UNASSIGNED: qty 2, net 5.000)
    expect(byUser.get(null)).toEqual({
      userId: null,
      staffName: null,
      lines: 1,
      quantity: 2,
      soldLines: 1,
      returnedLines: 0,
      soldQuantity: 2,
      returnedQuantity: 0,
      netSales: '5.000',
      returns: '0.000',
      netAfterReturns: '5.000',
    })

    // Totals: 4 non-void lines in BRANCH_A (SI_SPLIT counted once, NOT 3 times!).
    // Quantity: 1 (split) + 2 (unassigned) + 1 (inclusive) + -1 (return) = 3.
    expect(body.totals).toEqual({
      lines: 4,
      quantity: 3,
      soldLines: 3,
      returnedLines: 1,
      soldQuantity: 4,
      returnedQuantity: -1,
      netSales: '15.010',
      returns: '-10.000',
      netAfterReturns: '5.010',
    })
  })

  it('enforces caller branch scope even when branchId=all', async () => {
    actAs(STAFF_2, 'manager', 'scoped')
    const res = await getSalesByStaffRoute(
      new NextRequest(
        'http://localhost/api/reports/sales-by-staff?fromDate=2026-06-01&toDate=2026-06-30&branchId=all',
      ),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as ReportBody
    // STAFF_2 only has access to BRANCH_B (20.000)
    expect(body.totals).toEqual({
      lines: 1,
      quantity: 1,
      soldLines: 1,
      returnedLines: 0,
      soldQuantity: 1,
      returnedQuantity: 0,
      netSales: '20.000',
      returns: '0.000',
      netAfterReturns: '20.000',
    })
    expect(body.data).toEqual([
      {
        userId: STAFF_2,
        staffName: 'Mona',
        lines: 1,
        quantity: 1,
        soldLines: 1,
        returnedLines: 0,
        soldQuantity: 1,
        returnedQuantity: 0,
        netSales: '20.000',
        returns: '0.000',
        netAfterReturns: '20.000',
      },
    ])
  })

  it('sorts body.data numerically descending by netAfterReturns with Not assigned last', async () => {
    const orderDate = new Date('2026-07-15T12:00:00.000Z')
    const SALE_ORDER_9 = '50000000-0000-4000-8000-000000000011'
    const SALE_ORDER_15 = '50000000-0000-4000-8000-000000000012'
    const SALE_ORDER_2 = '50000000-0000-4000-8000-000000000013'
    const SALE_ORDER_UNASSIGNED = '50000000-0000-4000-8000-000000000014'

    const SI_ORDER_9 = '60000000-0000-4000-8000-000000000011'
    const SI_ORDER_15 = '60000000-0000-4000-8000-000000000012'
    const SI_ORDER_2 = '60000000-0000-4000-8000-000000000013'
    const SI_ORDER_UNASSIGNED = '60000000-0000-4000-8000-000000000014'

    await withoutTenant(async (tx) => {
      await tx.insert(schema.sales).values([
        {
          id: SALE_ORDER_9,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-ORD-9',
          total: '9.000',
          status: 'completed',
          isReturn: false,
          createdAt: orderDate,
        },
        {
          id: SALE_ORDER_15,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-ORD-15',
          total: '15.010',
          status: 'completed',
          isReturn: false,
          createdAt: orderDate,
        },
        {
          id: SALE_ORDER_2,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-ORD-2',
          total: '2.000',
          status: 'completed',
          isReturn: false,
          createdAt: orderDate,
        },
        {
          id: SALE_ORDER_UNASSIGNED,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-ORD-UNASSIGNED',
          total: '50.000',
          status: 'completed',
          isReturn: false,
          createdAt: orderDate,
        },
      ])

      await tx.insert(schema.saleItems).values([
        {
          id: SI_ORDER_9,
          tenantId: TENANT_ID,
          saleId: SALE_ORDER_9,
          itemName: 'Order 9',
          quantity: '1.000',
          unitPrice: '9.000',
          total: '9.000',
        },
        {
          id: SI_ORDER_15,
          tenantId: TENANT_ID,
          saleId: SALE_ORDER_15,
          itemName: 'Order 15.010',
          quantity: '1.000',
          unitPrice: '15.010',
          total: '15.010',
        },
        {
          id: SI_ORDER_2,
          tenantId: TENANT_ID,
          saleId: SALE_ORDER_2,
          itemName: 'Order 2',
          quantity: '1.000',
          unitPrice: '2.000',
          total: '2.000',
        },
        {
          id: SI_ORDER_UNASSIGNED,
          tenantId: TENANT_ID,
          saleId: SALE_ORDER_UNASSIGNED,
          itemName: 'Order Unassigned',
          quantity: '1.000',
          unitPrice: '50.000',
          total: '50.000',
        },
      ])

      await tx.insert(schema.saleItemPerformers).values([
        { tenantId: TENANT_ID, saleItemId: SI_ORDER_9, userId: STAFF_1, shareBps: 10000 },
        { tenantId: TENANT_ID, saleItemId: SI_ORDER_15, userId: STAFF_2, shareBps: 10000 },
        { tenantId: TENANT_ID, saleItemId: SI_ORDER_2, userId: STAFF_3, shareBps: 10000 },
      ])
    })

    actAs(STAFF_1, 'owner', 'company')
    const res = await getSalesByStaffRoute(
      new NextRequest(
        `http://localhost/api/reports/sales-by-staff?fromDate=2026-07-01&toDate=2026-07-31&branchId=${BRANCH_A}`,
      ),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as ReportBody

    // Numerically descending (15.010 > 9.000 > 2.000, opposite of lexical '9.000' > '2.000' > '15.010'),
    // with Not assigned last even though its 50.000 exceeds every staff row.
    expect(
      body.data.map((row) => ({ userId: row.userId, netAfterReturns: row.netAfterReturns })),
    ).toEqual([
      { userId: STAFF_2, netAfterReturns: '15.010' },
      { userId: STAFF_1, netAfterReturns: '9.000' },
      { userId: STAFF_3, netAfterReturns: '2.000' },
      { userId: null, netAfterReturns: '50.000' },
    ])
  })

  it('returns 400 on invalid date format or fromDate > toDate', async () => {
    actAs(STAFF_1, 'owner', 'company')

    const badFormat = await getSalesByStaffRoute(
      new NextRequest('http://localhost/api/reports/sales-by-staff?fromDate=not-a-date&toDate=2026-06-30'),
    )
    expect(badFormat.status).toBe(400)

    const reversed = await getSalesByStaffRoute(
      new NextRequest('http://localhost/api/reports/sales-by-staff?fromDate=2026-06-30&toDate=2026-06-01'),
    )
    expect(reversed.status).toBe(400)
  })

  it('returns 400 when fromDate is not a real calendar date (2026-13-01 or 2026-02-30)', async () => {
    actAs(STAFF_1, 'owner', 'company')

    const badMonth = await getSalesByStaffRoute(
      new NextRequest('http://localhost/api/reports/sales-by-staff?fromDate=2026-13-01&toDate=2026-12-31'),
    )
    expect(badMonth.status).toBe(400)

    const badDay = await getSalesByStaffRoute(
      new NextRequest('http://localhost/api/reports/sales-by-staff?fromDate=2026-02-30&toDate=2026-03-01'),
    )
    expect(badDay.status).toBe(400)
  })

  it('includes a sale at toDate 23:59:59.500 and excludes a sale at next day 00:00:00.000', async () => {
    const SALE_EOD = '50000000-0000-4000-8000-000000000031'
    const SALE_NEXT_DAY = '50000000-0000-4000-8000-000000000032'
    const SI_EOD = '60000000-0000-4000-8000-000000000031'
    const SI_NEXT_DAY = '60000000-0000-4000-8000-000000000032'

    await withoutTenant(async (tx) => {
      await tx.insert(schema.sales).values([
        {
          id: SALE_EOD,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-EOD',
          total: '12.000',
          status: 'completed',
          isReturn: false,
          createdAt: new Date('2026-09-30T20:59:59.500Z'),
        },
        {
          id: SALE_NEXT_DAY,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          invoiceNo: 'INV-NEXT-DAY',
          total: '30.000',
          status: 'completed',
          isReturn: false,
          createdAt: new Date('2026-09-30T21:00:00.000Z'),
        },
      ])

      await tx.insert(schema.saleItems).values([
        {
          id: SI_EOD,
          tenantId: TENANT_ID,
          saleId: SALE_EOD,
          itemName: 'Late Service',
          quantity: '1.000',
          unitPrice: '12.000',
          total: '12.000',
        },
        {
          id: SI_NEXT_DAY,
          tenantId: TENANT_ID,
          saleId: SALE_NEXT_DAY,
          itemName: 'Next Day Service',
          quantity: '1.000',
          unitPrice: '30.000',
          total: '30.000',
        },
      ])

      await tx.insert(schema.saleItemPerformers).values([
        { tenantId: TENANT_ID, saleItemId: SI_EOD, userId: STAFF_1, shareBps: 10000 },
        { tenantId: TENANT_ID, saleItemId: SI_NEXT_DAY, userId: STAFF_1, shareBps: 10000 },
      ])
    })

    actAs(STAFF_1, 'owner', 'company')
    const res = await getSalesByStaffRoute(
      new NextRequest(
        `http://localhost/api/reports/sales-by-staff?fromDate=2026-09-01&toDate=2026-09-30&branchId=${BRANCH_A}`,
      ),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as ReportBody

    expect(body.totals.lines).toBe(1)
    expect(body.totals.netSales).toBe('12.000')
    expect(body.data).toHaveLength(1)
    expect(body.data[0].userId).toBe(STAFF_1)
    expect(body.data[0].netSales).toBe('12.000')
  })

  it('reads the net of a legacy line from the amounts of its own sale, so the tax setting of the company does not move it', async () => {
    const legacyDate = new Date('2026-08-10T12:00:00.000Z')
    const SALE_LEGACY = '50000000-0000-4000-8000-000000000021'
    const SI_LEGACY = '60000000-0000-4000-8000-000000000021'

    await withoutTenant(async (tx) => {
      // The tax was inside the price: the total of the sale is its subtotal.
      await tx.insert(schema.sales).values({
        id: SALE_LEGACY,
        tenantId: TENANT_ID,
        branchId: BRANCH_A,
        invoiceNo: 'INV-LEGACY',
        subtotal: '10.500',
        discountAmount: '0.000',
        taxAmount: '0.500',
        total: '10.500',
        status: 'completed',
        isReturn: false,
        createdAt: legacyDate,
      })
      await tx.insert(schema.saleItems).values({
        id: SI_LEGACY,
        tenantId: TENANT_ID,
        saleId: SALE_LEGACY,
        itemName: 'Legacy Treatment',
        quantity: '1.000',
        unitPrice: '10.500',
        taxAmount: '0.500',
        // No breakdown: the line was written before the breakdown was stored.
        total: '10.500',
      })
      await tx.insert(schema.saleItemPerformers).values({
        tenantId: TENANT_ID,
        saleItemId: SI_LEGACY,
        userId: STAFF_1,
        shareBps: 10000,
      })
    })

    actAs(STAFF_1, 'owner', 'company')
    const url =
      `http://localhost/api/reports/sales-by-staff?fromDate=2026-08-01&toDate=2026-08-31&branchId=${BRANCH_A}`

    const firstRes = await getSalesByStaffRoute(new NextRequest(url))
    expect(firstRes.status).toBe(200)
    const firstBody = (await firstRes.json()) as ReportBody
    const firstRow = firstBody.data.find((row) => row.userId === STAFF_1)
    // The tax of 0.500 was inside the price of the line, so the net is 10.000.
    expect(firstRow?.netSales).toBe('10.000')
    expect(firstBody.totals.netSales).toBe('10.000')

    // The setting of the company changes: the net of a line of the past does
    // not move with it.
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.tenants)
        .set({ taxInclusive: false })
        .where(eq(schema.tenants.id, TENANT_ID))
    })

    const secondRes = await getSalesByStaffRoute(new NextRequest(url))
    expect(secondRes.status).toBe(200)
    const secondBody = (await secondRes.json()) as ReportBody
    const secondRow = secondBody.data.find((row) => row.userId === STAFF_1)
    expect(secondRow?.netSales).toBe('10.000')
    expect(secondBody.totals.netSales).toBe('10.000')

    // The setting of the company is put back as it was.
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.tenants)
        .set({ taxInclusive: true })
        .where(eq(schema.tenants.id, TENANT_ID))
    })
  })
})
