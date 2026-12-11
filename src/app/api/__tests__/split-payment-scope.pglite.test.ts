/** @jest-environment node */

/**
 * Station 1.9c.ii, Part B (R-B1, R-B4, R-B8): what a scoped person reads on
 * the money of a sale.
 *
 * The fixture is a sale of branch A that carries money of another branch and a
 * voucher that covers an invoice of branch B as well:
 *
 *   total of the sale            100.000
 *   payment of branch A           40.000   the person may see it
 *   voucher allocated here        10.000   of a voucher of 40.000
 *   return posted in branch B    -30.000   takes the receivable of the sale down
 *
 * A payment row can never belong to another branch than its sale (the
 * composite foreign key of `payments` refuses it), so the money of another
 * branch on a sale is the return that was posted there and the voucher of the
 * company.
 *
 * A scoped person reads the rows of their own branches, the allocation of
 * this sale and the real amount that is still due. Everything that decomposes
 * the money by branch, tender or voucher is gone.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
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

const TENANT_ID = '11111111-1111-4111-8111-1111111111b1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222b1'
const USER_A = '22222222-2222-4222-8222-2222222222b2'
const ACT_ID = '33333333-3333-4333-8333-3333333333b1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444b1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444b2'
const WH_A = '55555555-5555-4555-8555-5555555555b1'
const WH_B = '55555555-5555-4555-8555-5555555555b2'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666b1'
const SALE_A = '77777777-7777-4777-8777-7777777777b1'
const SALE_B = '77777777-7777-4777-8777-7777777777b2'
const RETURN_B = '77777777-7777-4777-8777-7777777777b3'
const SALE_C = '77777777-7777-4777-8777-7777777777b4'
const RETURN_A = '77777777-7777-4777-8777-7777777777b5'
const SALE_LEGACY = '77777777-7777-4777-8777-7777777777b6'
const SALE_PINNED = '77777777-7777-4777-8777-7777777777b7'
const SALE_REFERENCE_TEXT = '77777777-7777-4777-8777-7777777777b8'
const SALE_APPLIED = '77777777-7777-4777-8777-7777777777b9'
const SALE_CREDIT = '77777777-7777-4777-8777-7777777777ba'
const RETURN_CREDIT = '77777777-7777-4777-8777-7777777777bb'
const PAYMENT_ENTRY = '88888888-8888-4888-8888-8888888888b1'

function actAs(userId: string, role: 'owner' | 'manager' | 'cashier') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@split-scope.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'split-scope',
      tenantName: 'Split Scope',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function paymentsReq(id: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${id}/payments`, { method: 'GET' })
}

function detailReq(id: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${id}`, { method: 'GET' })
}

describe('Station 1.9c.ii: the money of a sale for a scoped person (PGlite)', () => {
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
        name: 'Split Scope',
        slug: 'split-scope',
        email: 'owner@split-scope.test',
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
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@split-scope.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@split-scope.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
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

      // The sale of branch A, the invoice of branch B the voucher covers, and
      // the return that was posted in branch B against the sale of branch A.
      await tx.insert(schema.sales).values([
        {
          id: SALE_A,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-A-1',
          subtotal: '100.000',
          total: '100.000',
          paidAmount: '40.000',
          status: 'partial',
          customerId: CUSTOMER_ID,
        },
        {
          id: SALE_B,
          tenantId: TENANT_ID,
          branchId: BRANCH_B,
          warehouseId: WH_B,
          invoiceNo: 'INV-B-1',
          subtotal: '30.000',
          total: '30.000',
          paidAmount: '0.000',
          status: 'pending',
        },
        {
          id: RETURN_B,
          tenantId: TENANT_ID,
          branchId: BRANCH_B,
          warehouseId: WH_B,
          invoiceNo: 'RET-B-1',
          subtotal: '-30.000',
          total: '-30.000',
          paidAmount: '0.000',
          status: 'completed',
          isReturn: true,
          returnAgainst: SALE_A,
          // The branch of the sale the return answers: the check of the
          // origin fields wants the two together.
          originalBranchId: BRANCH_A,
          customerId: CUSTOMER_ID,
        },
      ])

      // A sale of branch A with a return that was posted in the same branch,
      // and an old sale whose money is on the header only: it carries no
      // payment row at all, so the money of its header is money a scoped
      // person does not read.
      await tx.insert(schema.sales).values([
        {
          id: SALE_C,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-A-2',
          subtotal: '100.000',
          total: '100.000',
          paidAmount: '40.000',
          status: 'partial',
          customerId: CUSTOMER_ID,
        },
        {
          id: RETURN_A,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'RET-A-2',
          subtotal: '-30.000',
          total: '-30.000',
          paidAmount: '0.000',
          status: 'completed',
          isReturn: true,
          returnAgainst: SALE_C,
          originalBranchId: BRANCH_A,
          customerId: CUSTOMER_ID,
        },
        {
          id: SALE_LEGACY,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-A-3',
          subtotal: '100.000',
          total: '100.000',
          paidAmount: '60.000',
          status: 'partial',
          customerId: CUSTOMER_ID,
        },
      ])

      // The fixtures of the review round 2 of station 1.9c.ii.
      //
      // A sale whose header money was pinned as a row by the first collection
      // (the row carries the reserved reference and no receiver), a sale with
      // a receipt of a cashier whose free reference is the reserved text, a
      // receipt of 6.000 of which 4.000 settled the invoice, and a credit
      // invoice of 100.000 that a return of 30.000 posted in branch B took
      // down.
      await tx.insert(schema.sales).values([
        {
          id: SALE_PINNED,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-A-4',
          subtotal: '100.000',
          total: '100.000',
          paidAmount: '60.000',
          status: 'partial',
          customerId: CUSTOMER_ID,
        },
        {
          id: SALE_REFERENCE_TEXT,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-A-5',
          subtotal: '50.000',
          total: '50.000',
          paidAmount: '10.000',
          status: 'partial',
          customerId: CUSTOMER_ID,
        },
        {
          id: SALE_APPLIED,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-A-6',
          subtotal: '10.000',
          total: '10.000',
          paidAmount: '4.000',
          status: 'partial',
          customerId: CUSTOMER_ID,
        },
        {
          id: SALE_CREDIT,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-A-7',
          subtotal: '100.000',
          total: '100.000',
          paidAmount: '0.000',
          status: 'pending',
          customerId: CUSTOMER_ID,
        },
        {
          id: RETURN_CREDIT,
          tenantId: TENANT_ID,
          branchId: BRANCH_B,
          warehouseId: WH_B,
          invoiceNo: 'RET-B-2',
          subtotal: '-30.000',
          total: '-30.000',
          paidAmount: '0.000',
          status: 'completed',
          isReturn: true,
          returnAgainst: SALE_CREDIT,
          originalBranchId: BRANCH_A,
          customerId: CUSTOMER_ID,
        },
      ])

      await tx.insert(schema.payments).values([
        {
          tenantId: TENANT_ID,
          saleId: SALE_A,
          branchId: BRANCH_A,
          amount: '40.000',
          method: 'cash',
          receivedBy: USER_A,
        },
        {
          tenantId: TENANT_ID,
          saleId: SALE_C,
          branchId: BRANCH_A,
          amount: '40.000',
          method: 'cash',
          receivedBy: USER_A,
        },
        // The row the first collection of an old sale writes: the money of the
        // header of the sale, with the reserved reference and no receiver.
        {
          tenantId: TENANT_ID,
          saleId: SALE_PINNED,
          branchId: BRANCH_A,
          amount: '60.000',
          appliedAmount: '60.000',
          method: 'cash',
          reference: 'LEGACY_HEADER',
          receivedBy: null,
        },
        // The receipt that was collected with it.
        {
          tenantId: TENANT_ID,
          saleId: SALE_PINNED,
          branchId: BRANCH_A,
          amount: '20.000',
          appliedAmount: '20.000',
          method: 'cash',
          reference: null,
          receivedBy: USER_A,
        },
        // A receipt of a cashier whose free reference is the reserved text: it
        // is money of the branch like any other.
        {
          tenantId: TENANT_ID,
          saleId: SALE_REFERENCE_TEXT,
          branchId: BRANCH_A,
          amount: '10.000',
          appliedAmount: null,
          method: 'cash',
          reference: 'LEGACY_HEADER',
          receivedBy: USER_A,
        },
        // A receipt of 6.000 of which 4.000 settled the invoice.
        {
          tenantId: TENANT_ID,
          saleId: SALE_APPLIED,
          branchId: BRANCH_A,
          amount: '6.000',
          appliedAmount: '4.000',
          method: 'cash',
          receivedBy: USER_A,
        },
      ])

      // A voucher of 40.000: 10.000 allocated to this sale, 30.000 to the
      // invoice of branch B.
      await tx.insert(schema.paymentEntries).values({
        id: PAYMENT_ENTRY,
        tenantId: TENANT_ID,
        entryNumber: 'PE-1',
        paymentType: 'receive',
        postingDate: '2026-12-10',
        partyType: 'customer',
        partyId: CUSTOMER_ID,
        paidAmount: '40.000',
        receivedAmount: '40.000',
        totalAllocatedAmount: '40.000',
        unallocatedAmount: '0.000',
        writeOffAmount: '0.000',
        status: 'submitted',
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.paymentEntryReferences).values([
        {
          tenantId: TENANT_ID,
          paymentEntryId: PAYMENT_ENTRY,
          referenceType: 'sale',
          referenceId: SALE_A,
          totalAmount: '10.000',
          outstandingAmount: '0.000',
          allocatedAmount: '10.000',
        },
        {
          tenantId: TENANT_ID,
          paymentEntryId: PAYMENT_ENTRY,
          referenceType: 'sale',
          referenceId: SALE_B,
          totalAmount: '30.000',
          outstandingAmount: '0.000',
          allocatedAmount: '30.000',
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

  it('answers a scoped person the rows of their branch, the allocation of this sale and the real balance', async () => {
    actAs(USER_A, 'manager')

    const res = await getSalePayments(paymentsReq(SALE_A), { params: Promise.resolve({ id: SALE_A }) })
    expect(res.status).toBe(200)

    const body = (await res.json()) as {
      sale: Record<string, unknown>
      payments: Array<{ amount: string }>
      paymentEntries: Array<Record<string, unknown>>
      journalEntryAllocations: unknown[]
      totalPaid: string
      balanceDue: string
      scope?: { mode: string; partial: boolean }
    }

    expect(body.payments).toHaveLength(1)
    expect(Number(body.payments[0].amount)).toBe(40)

    // The header of the sale is not answered; the sum of the rows the person
    // may see takes its place.
    expect(body.sale.paidAmount).toBeUndefined()
    expect(Number(body.sale.paidAmountInScope)).toBe(40)

    // The allocation to this sale stays, the total of the voucher does not:
    // the voucher covers an invoice of another branch.
    expect(body.paymentEntries).toHaveLength(1)
    expect(Number(body.paymentEntries[0].allocatedAmount)).toBe(10)
    expect(body.paymentEntries[0].paidAmount).toBeUndefined()

    // The money of the branches of the person and of this document.
    expect(Number(body.totalPaid)).toBe(50)
    // The amount that is still due is the real one: the return that was
    // posted in branch B took 30.000 of the receivable down.
    expect(Number(body.balanceDue)).toBe(20)

    expect(body.scope).toEqual({ mode: 'scoped', partial: true })
  })

  it('answers a company person the body of today, unchanged', async () => {
    actAs(OWNER_ID, 'owner')

    const res = await getSalePayments(paymentsReq(SALE_A), { params: Promise.resolve({ id: SALE_A }) })
    expect(res.status).toBe(200)

    const body = (await res.json()) as {
      sale: Record<string, unknown>
      payments: Array<{ amount: string }>
      paymentEntries: Array<Record<string, unknown>>
      totalPaid: string
      balanceDue: string
      scope?: unknown
    }

    expect(body.payments).toHaveLength(1)
    expect(body.sale.paidAmount).toBe('40.000')
    expect(body.sale.paidAmountInScope).toBeUndefined()
    expect(body.paymentEntries[0].paidAmount).toBe('40.000')
    expect(Number(body.totalPaid)).toBe(50)
    expect(Number(body.balanceDue)).toBe(20)
    expect(body.scope).toBeUndefined()
  })

  it('answers a scoped person who may post a return the plan of the return, and a cashier no plan at all', async () => {
    actAs(USER_A, 'manager')
    const managerRes = await getSale(detailReq(SALE_A), { params: Promise.resolve({ id: SALE_A }) })
    expect(managerRes.status).toBe(200)

    const managerBody = (await managerRes.json()) as Record<string, unknown>
    expect(managerBody.paidAmount).toBeUndefined()
    expect(Number(managerBody.paidAmountInScope)).toBe(40)
    expect(Number(managerBody.totalPaid)).toBe(50)
    expect(Number(managerBody.balanceDue)).toBe(20)
    expect(managerBody.scope).toEqual({ mode: 'scoped', partial: true })
    // A manager may post a return, so the plan stays: it carries the tenders
    // of the sale, which may belong to another branch.
    expect(managerBody.refundBasis).toBeDefined()
    expect(managerBody.returns).toBeDefined()

    actAs(USER_A, 'cashier')
    const cashierRes = await getSale(detailReq(SALE_A), { params: Promise.resolve({ id: SALE_A }) })
    expect(cashierRes.status).toBe(200)

    const cashierBody = (await cashierRes.json()) as Record<string, unknown>
    expect(cashierBody.scope).toEqual({ mode: 'scoped', partial: true })
    expect(Number(cashierBody.balanceDue)).toBe(20)
    expect(cashierBody.refundBasis).toBeUndefined()
    expect(cashierBody.refundableTenders).toBeUndefined()
    expect(cashierBody.refundableMoneyTotal).toBeUndefined()
    expect(cashierBody.returns).toBeUndefined()
  })

  it('never answers a scoped person the header of the sale in the list and in the POS search', async () => {
    // The list is what the screens of the sales and the search of the POS
    // read: the header of the sale is the sum of every branch, so a scoped
    // person never receives it.
    actAs(USER_A, 'manager')

    const searchRes = await listSales(new NextRequest('http://localhost/api/sales?search=INV-A-1&all=true'))
    expect(searchRes.status).toBe(200)
    const searchRows = (await searchRes.json()) as Array<Record<string, unknown>>
    const saleA = searchRows.find((row) => row.id === SALE_A)
    expect(saleA).toBeDefined()
    expect(saleA!.paidAmount).toBeUndefined()
    expect(Number(saleA!.paidAmountInScope)).toBe(40)

    const pageRes = await listSales(new NextRequest('http://localhost/api/sales?page=1&pageSize=50'))
    expect(pageRes.status).toBe(200)
    const page = (await pageRes.json()) as { data: Array<Record<string, unknown>>; scope?: unknown }
    expect(page.scope).toEqual({ mode: 'scoped', partial: true })
    expect(page.data.length).toBeGreaterThan(0)
    expect(page.data.every((row) => row.paidAmount === undefined)).toBe(true)

    actAs(OWNER_ID, 'owner')
    const companyRes = await listSales(new NextRequest('http://localhost/api/sales?search=INV-A-1&all=true'))
    const companyRows = (await companyRes.json()) as Array<Record<string, unknown>>
    const companySaleA = companyRows.find((row) => row.id === SALE_A)
    expect(companySaleA!.paidAmount).toBe('40.000')
    expect(companySaleA!.paidAmountInScope).toBeUndefined()
  })

  it('says that nothing was settled outside the scope for a return of the same branch and for a return of another branch', async () => {
    actAs(USER_A, 'manager')

    // A return is not money that was paid: the return that was posted in
    // branch B and the return that was posted in branch A both leave the flag
    // alone, whatever the amount that is still due is.
    for (const saleId of [SALE_A, SALE_C]) {
      const res = await getSalePayments(paymentsReq(saleId), { params: Promise.resolve({ id: saleId }) })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { settledOutsideScope?: boolean; scope?: unknown }
      expect(body.scope).toEqual({ mode: 'scoped', partial: true })
      expect(body.settledOutsideScope).toBe(false)
    }

    // The old sale carries its money on the header only: the person does not
    // read that money, so the server says a part of the sale was settled
    // outside what they see.
    const legacyRes = await getSalePayments(paymentsReq(SALE_LEGACY), { params: Promise.resolve({ id: SALE_LEGACY }) })
    expect(legacyRes.status).toBe(200)
    const legacy = (await legacyRes.json()) as {
      totalPaid: string
      balanceDue: string
      settledOutsideScope?: boolean
    }
    expect(Number(legacy.totalPaid)).toBe(0)
    expect(Number(legacy.balanceDue)).toBe(40)
    expect(legacy.settledOutsideScope).toBe(true)
  })

  it('answers a company person the detail of today, unchanged', async () => {
    actAs(OWNER_ID, 'owner')

    const res = await getSale(detailReq(SALE_A), { params: Promise.resolve({ id: SALE_A }) })
    expect(res.status).toBe(200)

    const body = (await res.json()) as Record<string, unknown>
    expect(body.paidAmount).toBe('40.000')
    expect(body.paidAmountInScope).toBeUndefined()
    expect(body.scope).toBeUndefined()
    expect(Number(body.totalPaid)).toBe(50)
    expect(Number(body.balanceDue)).toBe(20)
    expect(body.refundBasis).toBeDefined()
    expect(body.returns).toBeDefined()
  })

  it('never answers a scoped person the row that pins the money of the header', async () => {
    // The first collection of an old sale pins the money of its header as a
    // payment row of the branch of the invoice, so the scope lets the row
    // through. It is the money of every branch: the money of the branches of
    // the person leaves it out, so the rows of the answer leave it out too.
    actAs(USER_A, 'manager')

    const paymentsRes = await getSalePayments(paymentsReq(SALE_PINNED), {
      params: Promise.resolve({ id: SALE_PINNED }),
    })
    expect(paymentsRes.status).toBe(200)
    const paymentsBody = (await paymentsRes.json()) as {
      sale: Record<string, unknown>
      payments: Array<{ amount: string; reference: string | null }>
      totalPaid: string
      balanceDue: string
    }
    expect(paymentsBody.payments).toHaveLength(1)
    expect(Number(paymentsBody.payments[0].amount)).toBe(20)
    expect(paymentsBody.payments.some((row) => row.reference === 'LEGACY_HEADER')).toBe(false)
    expect(Number(paymentsBody.sale.paidAmountInScope)).toBe(20)
    expect(Number(paymentsBody.totalPaid)).toBe(20)
    // The amount that is still due is the real one: 100 - 60 - 20.
    expect(Number(paymentsBody.balanceDue)).toBe(20)

    const detailRes = await getSale(detailReq(SALE_PINNED), {
      params: Promise.resolve({ id: SALE_PINNED }),
    })
    expect(detailRes.status).toBe(200)
    const detailBody = (await detailRes.json()) as {
      payments: Array<{ amount: string; reference: string | null }>
      paidAmountInScope: string
      totalPaid: string
      balanceDue: string
    }
    expect(detailBody.payments).toHaveLength(1)
    expect(detailBody.payments[0].reference).toBeNull()
    expect(Number(detailBody.paidAmountInScope)).toBe(20)
    expect(Number(detailBody.totalPaid)).toBe(20)
    expect(Number(detailBody.balanceDue)).toBe(20)

    // The company person reads the answer of today: both rows, the money of
    // the company and the same real balance.
    actAs(OWNER_ID, 'owner')
    const companyPayments = await getSalePayments(paymentsReq(SALE_PINNED), {
      params: Promise.resolve({ id: SALE_PINNED }),
    })
    const companyPaymentsBody = (await companyPayments.json()) as {
      payments: Array<{ amount: string }>
      totalPaid: string
      balanceDue: string
    }
    expect(companyPaymentsBody.payments).toHaveLength(2)
    expect(Number(companyPaymentsBody.totalPaid)).toBe(80)
    expect(Number(companyPaymentsBody.balanceDue)).toBe(20)

    const companyDetail = await getSale(detailReq(SALE_PINNED), {
      params: Promise.resolve({ id: SALE_PINNED }),
    })
    const companyDetailBody = (await companyDetail.json()) as {
      payments: Array<{ amount: string }>
      totalPaid: string
      balanceDue: string
    }
    expect(companyDetailBody.payments).toHaveLength(2)
    expect(Number(companyDetailBody.totalPaid)).toBe(80)
    expect(Number(companyDetailBody.balanceDue)).toBe(20)
  })

  it('keeps the receipt of a cashier whose free reference is the reserved text', async () => {
    // The reference is free text: a receipt of a cashier that carries the
    // reserved words is a receipt of the branch and is never hidden.
    actAs(USER_A, 'manager')

    const res = await getSalePayments(paymentsReq(SALE_REFERENCE_TEXT), {
      params: Promise.resolve({ id: SALE_REFERENCE_TEXT }),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      sale: Record<string, unknown>
      payments: Array<{ amount: string; reference: string | null }>
      totalPaid: string
      balanceDue: string
      settledOutsideScope?: boolean
    }
    expect(body.payments).toHaveLength(1)
    expect(body.payments[0].reference).toBe('LEGACY_HEADER')
    expect(Number(body.sale.paidAmountInScope)).toBe(10)
    expect(Number(body.totalPaid)).toBe(10)
    expect(Number(body.balanceDue)).toBe(40)
    expect(body.settledOutsideScope).toBe(false)
  })

  it('answers the list the applied money of the branches and the real balance', async () => {
    actAs(USER_A, 'manager')

    const res = await listSales(new NextRequest('http://localhost/api/sales?all=true'))
    expect(res.status).toBe(200)
    const rows = (await res.json()) as Array<Record<string, unknown>>

    // The receipt is 6.000, of which 4.000 settled the invoice.
    const applied = rows.find((row) => row.id === SALE_APPLIED)
    expect(applied).toBeDefined()
    expect(Number(applied!.paidAmountInScope)).toBe(4)
    expect(Number(applied!.balanceDue)).toBe(6)

    // The credit invoice of 100.000 that a return of 30.000 took down: what is
    // still due is 70.000, whatever the branches of the person are.
    const credit = rows.find((row) => row.id === SALE_CREDIT)
    expect(credit).toBeDefined()
    expect(Number(credit!.paidAmountInScope)).toBe(0)
    expect(Number(credit!.balanceDue)).toBe(70)

    // A company person reads the answer of today: the header of the sale and
    // no balance from the server.
    actAs(OWNER_ID, 'owner')
    const companyRes = await listSales(new NextRequest('http://localhost/api/sales?all=true'))
    const companyRows = (await companyRes.json()) as Array<Record<string, unknown>>
    const companyApplied = companyRows.find((row) => row.id === SALE_APPLIED)
    expect(companyApplied!.paidAmount).toBe('4.000')
    expect(companyApplied!.paidAmountInScope).toBeUndefined()
    expect(companyApplied!.balanceDue).toBeUndefined()
  })

  it('says that a sale has an active return without handing the returns to a cashier', async () => {
    // A person who may not process a return never receives the returns, but
    // the server refuses the void of a sale that has one: the answer says it.
    actAs(USER_A, 'cashier')
    const res = await getSale(detailReq(SALE_A), { params: Promise.resolve({ id: SALE_A }) })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.returns).toBeUndefined()
    expect(body.hasActiveReturn).toBe(true)

    // The answer of a company person is the answer of PR A, unchanged.
    actAs(OWNER_ID, 'owner')
    const companyRes = await getSale(detailReq(SALE_A), { params: Promise.resolve({ id: SALE_A }) })
    const companyBody = (await companyRes.json()) as Record<string, unknown>
    expect(companyBody.returns).toBeDefined()
    expect(companyBody.hasActiveReturn).toBeUndefined()
  })
})
