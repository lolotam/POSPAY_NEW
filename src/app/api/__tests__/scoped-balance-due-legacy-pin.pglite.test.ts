/** @jest-environment node */

/**
 * Station 1.9c.ii (payments lead): the amount that is still due on a sale is
 * a property of the sale, never of the branches of the person who reads it.
 *
 * The fixture is a legacy invoice of branch A whose money of the header was
 * pinned as a row by its first collection, plus a payment of that invoice that
 * was taken in branch B:
 *
 *   total of the sale                  100.000
 *   LEGACY_HEADER pin row (branch A)    60.000  the row the first collection writes
 *   receipt of branch A                 20.000  the person may see it
 *   payment of branch B                 10.000  the person may not see it
 *
 * What is still due is 10.000 for everybody: the money of the invoice is
 * counted, whatever branch took it. A person of branch A that reads 20.000
 * collects money that was already collected, so the balance of the list, of
 * the sale and of its payments has to be the balance of the company.
 *
 * The payment of branch B is a state the schema refuses today: the composite
 * foreign key of `payments` ties a payment row to the branch of its sale.
 * The fixture builds it with the trigger of that key disabled, because the
 * read of the money of a sale must not depend on a constraint of the schema.
 * The elevated read of the sale and of its payments exists for exactly this
 * case ("a payment made from another branch", station 3.4, decision D4).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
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
  auth: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getSale } from '@/app/api/sales/[id]/route'
import { GET as getSalePayments } from '@/app/api/sales/[id]/payments/route'
import { GET as listSales } from '@/app/api/sales/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111d1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222d1'
const USER_A = '22222222-2222-4222-8222-2222222222d2'
const ACT_ID = '33333333-3333-4333-8333-3333333333d1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444d1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444d2'
const WH_A = '55555555-5555-4555-8555-5555555555d1'
const WH_B = '55555555-5555-4555-8555-5555555555d2'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666d1'
const SALE_LEGACY_PINNED = '77777777-7777-4777-8777-7777777777d1'
const SALE_BRANCH_B = '77777777-7777-4777-8777-7777777777d2'

function actAs(userId: string, role: 'owner' | 'manager' | 'cashier') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@legacy-pin.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'legacy-pin',
      tenantName: 'Legacy Pin',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function detailReq(id: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${id}`, { method: 'GET' })
}

function paymentsReq(id: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${id}/payments`, { method: 'GET' })
}

function listReq(query = 'all=true'): NextRequest {
  return new NextRequest(`http://localhost/api/sales?${query}`, { method: 'GET' })
}

interface MoneyBody {
  totalPaid?: string
  balanceDue?: string
  paidAmountInScope?: string
  paidAmount?: string
  settledOutsideScope?: boolean
  payments?: Array<{ amount: string; reference: string | null }>
  sale?: { paidAmountInScope?: string; paidAmount?: string }
}

describe('Station 1.9c.ii (payments lead): the balance still due is the balance of the sale (PGlite)', () => {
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
        name: 'Legacy Pin',
        slug: 'legacy-pin',
        email: 'owner@legacy-pin.test',
        currency: 'KWD',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@legacy-pin.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@legacy-pin.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Customer',
        balance: '0.000',
      })

      // The legacy invoice of branch A. It carried 60.000 of money on its
      // header before the tenders existed, and its first collection pinned
      // that money as a row of its own (the reserved reference, no receiver)
      // and took 20.000 more: the header of the sale is rewritten to 80.000.
      await tx.insert(schema.sales).values([
        {
          id: SALE_LEGACY_PINNED,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-A-1',
          subtotal: '100.000',
          total: '100.000',
          paidAmount: '80.000',
          status: 'partial',
          customerId: CUSTOMER_ID,
        },
        // A sale of branch B with its own money: the person of branch A never
        // sees it.
        {
          id: SALE_BRANCH_B,
          tenantId: TENANT_ID,
          branchId: BRANCH_B,
          warehouseId: WH_B,
          invoiceNo: 'INV-B-1',
          subtotal: '50.000',
          total: '50.000',
          paidAmount: '50.000',
          status: 'completed',
          customerId: CUSTOMER_ID,
        },
      ])

      await tx.insert(schema.payments).values([
        // The row that pins the money the header carried: the first collection
        // of the legacy invoice writes it in the branch of the invoice.
        {
          tenantId: TENANT_ID,
          saleId: SALE_LEGACY_PINNED,
          branchId: BRANCH_A,
          amount: '60.000',
          appliedAmount: '60.000',
          method: 'cash',
          reference: 'LEGACY_HEADER',
          receivedBy: null,
        },
        // The receipt of the first collection, in branch A.
        {
          tenantId: TENANT_ID,
          saleId: SALE_LEGACY_PINNED,
          branchId: BRANCH_A,
          amount: '20.000',
          appliedAmount: '20.000',
          method: 'cash',
          receivedBy: USER_A,
        },
        // The money of the invoice that was taken in branch B.
        {
          tenantId: TENANT_ID,
          saleId: SALE_BRANCH_B,
          branchId: BRANCH_B,
          amount: '50.000',
          appliedAmount: '50.000',
          method: 'cash',
          receivedBy: OWNER_ID,
        },
      ])
    })

    // The payment of the invoice of branch A that was taken in branch B. The
    // composite foreign key of `payments` ties a payment row to the branch
    // of its sale, so the state is built with the trigger of that key
    // disabled: the read of the money of a sale counts every row of the sale,
    // and it must not depend on a constraint of the schema.
    await withoutTenant(async (tx) => {
      await tx.execute(sql.raw('ALTER TABLE "payments" DISABLE TRIGGER ALL'))
      try {
        await tx.insert(schema.payments).values({
          tenantId: TENANT_ID,
          saleId: SALE_LEGACY_PINNED,
          branchId: BRANCH_B,
          amount: '10.000',
          appliedAmount: '10.000',
          method: 'cash',
          receivedBy: OWNER_ID,
        })
      } finally {
        await tx.execute(sql.raw('ALTER TABLE "payments" ENABLE TRIGGER ALL'))
      }
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('answers the branch-scoped person the balance that is still due, whatever branch took the money', async () => {
    // The balance of the company: the real one, the money of the invoice
    // counted whatever branch took it.
    actAs(OWNER_ID, 'owner')
    const companyDetailRes = await getSale(detailReq(SALE_LEGACY_PINNED), {
      params: Promise.resolve({ id: SALE_LEGACY_PINNED }),
    })
    expect(companyDetailRes.status).toBe(200)
    const companyDetail = (await companyDetailRes.json()) as MoneyBody
    // 100.000 - 60.000 (pin row) - 20.000 (receipt) - 10.000 (branch B).
    expect(Number(companyDetail.balanceDue)).toBe(10)
    expect(Number(companyDetail.totalPaid)).toBe(90)

    const companyPaymentsRes = await getSalePayments(paymentsReq(SALE_LEGACY_PINNED), {
      params: Promise.resolve({ id: SALE_LEGACY_PINNED }),
    })
    expect(companyPaymentsRes.status).toBe(200)
    const companyPayments = (await companyPaymentsRes.json()) as MoneyBody
    expect(Number(companyPayments.balanceDue)).toBe(10)

    // The person of branch A reads the same balance on the sale and on its
    // payments.
    actAs(USER_A, 'manager')
    const scopedDetailRes = await getSale(detailReq(SALE_LEGACY_PINNED), {
      params: Promise.resolve({ id: SALE_LEGACY_PINNED }),
    })
    expect(scopedDetailRes.status).toBe(200)
    const scopedDetail = (await scopedDetailRes.json()) as MoneyBody
    expect(Number(scopedDetail.balanceDue)).toBe(Number(companyDetail.balanceDue))

    const scopedPaymentsRes = await getSalePayments(paymentsReq(SALE_LEGACY_PINNED), {
      params: Promise.resolve({ id: SALE_LEGACY_PINNED }),
    })
    expect(scopedPaymentsRes.status).toBe(200)
    const scopedPayments = (await scopedPaymentsRes.json()) as MoneyBody
    expect(Number(scopedPayments.balanceDue)).toBe(Number(companyDetail.balanceDue))

    // The list answers the same balance: the list is the screen the cashier
    // works with, so a balance that is bigger than the real one is money the
    // cashier collects twice.
    const listRes = await listSales(listReq())
    expect(listRes.status).toBe(200)
    const rows = (await listRes.json()) as Array<Record<string, unknown>>
    const row = rows.find((r) => r.id === SALE_LEGACY_PINNED)
    expect(row).toBeDefined()
    expect(Number(row!.balanceDue)).toBe(Number(companyDetail.balanceDue))
  })

  it('never gives the branch-scoped person the money of the pin row nor the payment of another branch', async () => {
    actAs(USER_A, 'manager')

    const detailRes = await getSale(detailReq(SALE_LEGACY_PINNED), {
      params: Promise.resolve({ id: SALE_LEGACY_PINNED }),
    })
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as MoneyBody
    // The receipt of branch A only: the pin row is the money of the header
    // and the payment of branch B is not money of the person.
    expect(Number(detail.paidAmountInScope)).toBe(20)
    expect(Number(detail.totalPaid)).toBe(20)
    expect(detail.settledOutsideScope).toBe(true)
    expect(detail.payments).toHaveLength(1)
    expect(detail.payments![0].reference).toBeNull()

    const paymentsRes = await getSalePayments(paymentsReq(SALE_LEGACY_PINNED), {
      params: Promise.resolve({ id: SALE_LEGACY_PINNED }),
    })
    expect(paymentsRes.status).toBe(200)
    const payments = (await paymentsRes.json()) as MoneyBody
    expect(Number(payments.sale?.paidAmountInScope)).toBe(20)
    expect(Number(payments.totalPaid)).toBe(20)
    expect(payments.payments).toHaveLength(1)
    expect(payments.payments!.some((row) => row.reference === 'LEGACY_HEADER')).toBe(false)

    const listRes = await listSales(listReq())
    expect(listRes.status).toBe(200)
    const rows = (await listRes.json()) as Array<Record<string, unknown>>
    const row = rows.find((r) => r.id === SALE_LEGACY_PINNED)
    expect(row).toBeDefined()
    expect(Number(row!.paidAmountInScope)).toBe(20)
    // The sale of branch B is not the list of the person.
    expect(rows.some((r) => r.id === SALE_BRANCH_B)).toBe(false)
  })

  it('answers the company person the answer of today, unchanged', async () => {
    actAs(OWNER_ID, 'owner')

    const listRes = await listSales(listReq())
    expect(listRes.status).toBe(200)
    const rows = (await listRes.json()) as Array<Record<string, unknown>>
    const row = rows.find((r) => r.id === SALE_LEGACY_PINNED)
    expect(row).toBeDefined()
    // The header of the sale is answered to the company, and the list of a
    // company person carries no balance from the server.
    expect(row!.paidAmount).toBe('80.000')
    expect(row!.paidAmountInScope).toBeUndefined()
    expect(row!.balanceDue).toBeUndefined()
    // The sale of branch B is in the list of the company.
    expect(rows.some((r) => r.id === SALE_BRANCH_B)).toBe(true)

    const detailRes = await getSale(detailReq(SALE_LEGACY_PINNED), {
      params: Promise.resolve({ id: SALE_LEGACY_PINNED }),
    })
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as MoneyBody
    expect(detail.paidAmount).toBe('80.000')
    expect(detail.paidAmountInScope).toBeUndefined()
    expect(Number(detail.totalPaid)).toBe(90)
    expect(Number(detail.balanceDue)).toBe(10)
    // Every row of the sale is answered to the company: the pin row and the
    // payment of branch B as well.
    expect(detail.payments).toHaveLength(3)
  })
})
