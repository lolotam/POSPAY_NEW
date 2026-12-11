/** @jest-environment node */

/**
 * Station 1.9c.ii, Part B (R-B3): the write path of a payment of a sale.
 *
 * The cap of an overpayment and the new status of the sale are computed on
 * the real money of the sale, whatever the scope of the person is: a scoped
 * cashier can never collect what another branch already settled. The write
 * itself, the status of the sale and the rows of the ledger are the same for
 * a scoped person and for a company person.
 *
 * Every case also reads the sale back as the scoped person: the write and the
 * read of the same sale have to agree on the money of the branches of the
 * person and on the amount that is really still due.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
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
import { GET as getSalePayments, POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'
import { GET as getSale } from '@/app/api/sales/[id]/route'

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
const SALE_1 = '77777777-7777-4777-8777-7777777777d1'
const SALE_2 = '77777777-7777-4777-8777-7777777777d2'
const RETURN_1 = '77777777-7777-4777-8777-7777777777d3'
const RETURN_2 = '77777777-7777-4777-8777-7777777777d4'
const SALE_3 = '77777777-7777-4777-8777-7777777777d5'
const SALE_4 = '77777777-7777-4777-8777-7777777777d6'
const SALE_5 = '77777777-7777-4777-8777-7777777777d7'
const ENTRY_1 = '88888888-8888-4888-8888-8888888888d1'
const ENTRY_2 = '88888888-8888-4888-8888-8888888888d2'
const FISCAL_YEAR_ID = '99999999-9999-4999-8999-9999999999d1'
const SETTINGS_ID = '99999999-9999-4999-8999-9999999999d2'
const POS_PROFILE_ID = '99999999-9999-4999-8999-9999999999d3'
const SHIFT_OWNER_ID = '99999999-9999-4999-8999-9999999999d4'
const SHIFT_USER_A_ID = '99999999-9999-4999-8999-9999999999d5'

const ACCOUNTS = {
  receivable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaad01',
  income: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaad02',
  cash: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaad03',
  cardBank: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaad04',
  payable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaad05',
}

function actAs(userId: string, role: 'owner' | 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@write-scope.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'write-scope',
      tenantName: 'Write Scope',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function postReq(id: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${id}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function getReq(id: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${id}/payments`, { method: 'GET' })
}

function detailReq(id: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${id}`, { method: 'GET' })
}

/** The rows of the ledger a payment of the sale wrote. */
async function ledgerRowsOf(paymentId: string) {
  const rows = await withoutTenant(async (tx) =>
    tx
      .select({
        accountId: schema.glEntries.accountId,
        debit: schema.glEntries.debit,
        credit: schema.glEntries.credit,
      })
      .from(schema.glEntries)
      .where(and(
        eq(schema.glEntries.voucherType, 'payment'),
        eq(schema.glEntries.voucherId, paymentId),
      )),
  )
  return [...rows].sort((a, b) => `${a.accountId}${a.debit}${a.credit}`.localeCompare(`${b.accountId}${b.debit}${b.credit}`))
}

describe('Station 1.9c.ii: the write path of a payment of a sale (PGlite)', () => {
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
        name: 'Write Scope',
        slug: 'write-scope',
        email: 'owner@write-scope.test',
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
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@write-scope.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@write-scope.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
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

      // Owner decision B (2026-12-11): a cash collection taken later is
      // refused unless the collector has an open shift in the branch of the
      // invoice, and the money lands in the drawer of that shift. Both
      // collectors of this suite work in branch A, where every invoice of the
      // fixture lives, so each of them has a shift that is open there. What
      // the suite checks is the write path of the payment itself, so the
      // shift is the state the rule asks for and nothing else changes.
      await tx.insert(schema.posProfiles).values({
        id: POS_PROFILE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_A,
        name: 'Branch A POS',
        warehouseId: WH_A,
      })
      await tx.insert(schema.posOpeningEntries).values([
        {
          id: SHIFT_OWNER_ID,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          posProfileId: POS_PROFILE_ID,
          userId: OWNER_ID,
          entryNumber: 'OPEN-W-1',
          status: 'open',
          openingTime: new Date('2026-12-10T08:00:00Z'),
        },
        {
          id: SHIFT_USER_A_ID,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          posProfileId: POS_PROFILE_ID,
          userId: USER_A,
          entryNumber: 'OPEN-W-2',
          status: 'open',
          openingTime: new Date('2026-12-10T08:00:00Z'),
        },
      ])

      await tx.insert(schema.fiscalYears).values({
        id: FISCAL_YEAR_ID,
        tenantId: TENANT_ID,
        name: '2020-2035',
        startDate: '2020-01-01',
        endDate: '2035-12-31',
        isClosed: false,
      })
      await tx.insert(schema.chartOfAccounts).values([
        { id: ACCOUNTS.receivable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
        { id: ACCOUNTS.income, tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
        { id: ACCOUNTS.cash, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
        { id: ACCOUNTS.cardBank, tenantId: TENANT_ID, currency: 'KWD', name: 'Card Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
        // A payment of a sale is refused before it writes when the company has
        // no payable account, whatever the scope of the person is.
        { id: ACCOUNTS.payable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
      ])
      await tx.insert(schema.accountingSettings).values({
        id: SETTINGS_ID,
        tenantId: TENANT_ID,
        defaultReceivableAccountId: ACCOUNTS.receivable,
        defaultIncomeAccountId: ACCOUNTS.income,
        defaultCashAccountId: ACCOUNTS.cash,
        defaultBankAccountId: ACCOUNTS.cardBank,
        defaultPayableAccountId: ACCOUNTS.payable,
        currentFiscalYearId: FISCAL_YEAR_ID,
        autoPostSales: true,
      })
      await tx.insert(schema.modesOfPayment).values([
        { tenantId: TENANT_ID, name: 'Cash', type: 'cash', methodKey: 'cash', defaultAccountId: ACCOUNTS.cash, isEnabled: true, sortOrder: 1 },
        { tenantId: TENANT_ID, name: 'Card', type: 'bank', methodKey: 'card', defaultAccountId: ACCOUNTS.cardBank, isEnabled: true, sortOrder: 2 },
      ])

      // Two twin sales of branch A: 40.000 paid at the counter, 10.000 by a
      // voucher, and a return of 30.000 that was posted in branch B. What is
      // really still due is 100 - 40 - 10 - 30 = 20.
      for (const [saleId, returnId, entryId, invoiceNo] of [
        [SALE_1, RETURN_1, ENTRY_1, 'INV-W-1'],
        [SALE_2, RETURN_2, ENTRY_2, 'INV-W-2'],
      ] as const) {
        await tx.insert(schema.sales).values([
          {
            id: saleId,
            tenantId: TENANT_ID,
            branchId: BRANCH_A,
            warehouseId: WH_A,
            invoiceNo,
            subtotal: '100.000',
            total: '100.000',
            paidAmount: '40.000',
            status: 'partial',
            customerId: CUSTOMER_ID,
          },
          {
            id: returnId,
            tenantId: TENANT_ID,
            branchId: BRANCH_B,
            warehouseId: WH_B,
            invoiceNo: `RET-${invoiceNo}`,
            subtotal: '-30.000',
            total: '-30.000',
            paidAmount: '0.000',
            status: 'completed',
            isReturn: true,
            returnAgainst: saleId,
            originalBranchId: BRANCH_A,
            customerId: CUSTOMER_ID,
          },
        ])
        await tx.insert(schema.payments).values({
          tenantId: TENANT_ID,
          saleId,
          branchId: BRANCH_A,
          amount: '40.000',
          method: 'cash',
          receivedBy: OWNER_ID,
        })
        await tx.insert(schema.paymentEntries).values({
          id: entryId,
          tenantId: TENANT_ID,
          entryNumber: `PE-${invoiceNo}`,
          paymentType: 'receive',
          postingDate: '2026-12-10',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          totalAllocatedAmount: '10.000',
          unallocatedAmount: '0.000',
          writeOffAmount: '0.000',
          status: 'submitted',
          createdBy: OWNER_ID,
        })
        await tx.insert(schema.paymentEntryReferences).values({
          tenantId: TENANT_ID,
          paymentEntryId: entryId,
          referenceType: 'sale',
          referenceId: saleId,
          totalAmount: '10.000',
          outstandingAmount: '0.000',
          allocatedAmount: '10.000',
        })
      }

      // Two old sales of branch A whose money is on the header only: they
      // carry no payment row at all, so the money of the header is money a
      // scoped person does not read.
      for (const [saleId, invoiceNo] of [
        [SALE_3, 'INV-W-3'],
        [SALE_4, 'INV-W-4'],
        [SALE_5, 'INV-W-5'],
      ] as const) {
        await tx.insert(schema.sales).values({
          id: saleId,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo,
          subtotal: '100.000',
          total: '100.000',
          paidAmount: '60.000',
          status: 'partial',
          customerId: CUSTOMER_ID,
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
  })

  it('refuses an overpayment that only the narrowed figure of the person would allow', async () => {
    actAs(USER_A, 'manager')

    // The money of the branches of the person says 50.000 is still due; the
    // real money says 20.000. A payment of 30.000 is refused.
    const res = await addSalePayment(postReq(SALE_1, { amount: 30, method: 'cash' }), {
      params: Promise.resolve({ id: SALE_1 }),
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { code?: string; remainingBalance?: string }
    expect(body.code).toBe('OVERPAYMENT')
    expect(Number(body.remainingBalance)).toBe(20)

    // The refused write changed nothing, and the read of the same sale keeps
    // the money of the branches of the person apart from the real balance.
    const read = await getSalePayments(getReq(SALE_1), { params: Promise.resolve({ id: SALE_1 }) })
    expect(read.status).toBe(200)
    const readBody = (await read.json()) as {
      sale: Record<string, unknown>
      totalPaid: string
      balanceDue: string
      scope?: { mode: string; partial: boolean }
    }
    expect(readBody.scope).toEqual({ mode: 'scoped', partial: true })
    expect(readBody.sale.paidAmount).toBeUndefined()
    expect(Number(readBody.sale.paidAmountInScope)).toBe(40)
    expect(Number(readBody.totalPaid)).toBe(50)
    expect(Number(readBody.balanceDue)).toBe(20)
  })

  it('never answers a scoped person the aggregate paid of the sale it just collected', async () => {
    // The real money of the sale after the collection is 80.000: the 60.000
    // of the header of an old sale and the 20.000 that was just collected.
    // The answer of a scoped person carries the money of their own branches
    // only; the cap, the status and the ledger still run on the real money.
    actAs(USER_A, 'manager')
    const scopedRes = await addSalePayment(postReq(SALE_3, { amount: 20, method: 'cash' }), {
      params: Promise.resolve({ id: SALE_3 }),
    })
    expect(scopedRes.status).toBe(200)
    const scopedBody = (await scopedRes.json()) as {
      totalPaid: number
      balanceDue: number
      status: string
      scope?: unknown
    }
    expect(Number(scopedBody.totalPaid)).toBe(20)
    expect(Number(scopedBody.balanceDue)).toBe(20)
    expect(scopedBody.status).toBe('partial')
    expect(scopedBody.scope).toEqual({ mode: 'scoped', partial: true })

    actAs(OWNER_ID, 'owner')
    const companyRes = await addSalePayment(postReq(SALE_4, { amount: 20, method: 'cash' }), {
      params: Promise.resolve({ id: SALE_4 }),
    })
    expect(companyRes.status).toBe(200)
    const companyBody = (await companyRes.json()) as { totalPaid: number; scope?: unknown }
    expect(Number(companyBody.totalPaid)).toBe(80)
    expect(companyBody.scope).toBeUndefined()
  })

  it('writes the same status and the same ledger rows for a scoped person and for a company person', async () => {
    actAs(USER_A, 'manager')
    const scopedRes = await addSalePayment(postReq(SALE_1, { amount: 20, method: 'cash' }), {
      params: Promise.resolve({ id: SALE_1 }),
    })
    expect(scopedRes.status).toBe(200)
    const scopedBody = (await scopedRes.json()) as { status: string; balanceDue: number }

    actAs(OWNER_ID, 'owner')
    const companyRes = await addSalePayment(postReq(SALE_2, { amount: 20, method: 'cash' }), {
      params: Promise.resolve({ id: SALE_2 }),
    })
    expect(companyRes.status).toBe(200)
    const companyBody = (await companyRes.json()) as { status: string; balanceDue: number }

    // The same answer, whatever the scope of the person is.
    expect(scopedBody.status).toBe(companyBody.status)
    expect(scopedBody.status).toBe('completed')
    expect(scopedBody.balanceDue).toBe(companyBody.balanceDue)

    const [scopedSale, companySale] = await withoutTenant(async (tx) => [
      (await tx.select().from(schema.sales).where(eq(schema.sales.id, SALE_1)))[0],
      (await tx.select().from(schema.sales).where(eq(schema.sales.id, SALE_2)))[0],
    ])
    expect(scopedSale.status).toBe(companySale.status)
    expect(scopedSale.paidAmount).toBe(companySale.paidAmount)

    const scopedPayment = (
      await withoutTenant(async (tx) =>
        tx.select().from(schema.payments).where(eq(schema.payments.saleId, SALE_1)),
      )
    ).find((row) => row.amount === '20.000')
    const companyPayment = (
      await withoutTenant(async (tx) =>
        tx.select().from(schema.payments).where(eq(schema.payments.saleId, SALE_2)),
      )
    ).find((row) => row.amount === '20.000')

    expect(scopedPayment).toBeDefined()
    expect(companyPayment).toBeDefined()
    expect(await ledgerRowsOf(scopedPayment!.id)).toEqual(await ledgerRowsOf(companyPayment!.id))
    expect(await ledgerRowsOf(scopedPayment!.id)).not.toHaveLength(0)

    // The read of the sale the scoped person just paid follows the same rule:
    // the money of their branch, and the real balance.
    actAs(USER_A, 'manager')
    const read = await getSalePayments(getReq(SALE_1), { params: Promise.resolve({ id: SALE_1 }) })
    const readBody = (await read.json()) as {
      totalPaid: string
      balanceDue: string
      scope?: { mode: string; partial: boolean }
    }
    expect(readBody.scope).toEqual({ mode: 'scoped', partial: true })
    expect(Number(readBody.totalPaid)).toBe(70)
    expect(Number(readBody.balanceDue)).toBe(0)
  })

  it('answers a scoped person no row of the header money after the first collection', async () => {
    // The first collection of an old sale pins the money of its header as a
    // payment row of the branch of the invoice, so the scope lets the row
    // through. It is the money of every branch: the answer of a scoped person
    // leaves it out of the money of their branches, so it leaves it out of the
    // rows as well.
    actAs(USER_A, 'manager')
    const res = await addSalePayment(postReq(SALE_5, { amount: 20, method: 'cash' }), {
      params: Promise.resolve({ id: SALE_5 }),
    })
    expect(res.status).toBe(200)

    // The write path wrote the row of the header: the reserved reference and
    // no receiver, which no receipt of a person carries.
    const written = await withoutTenant(async (tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.saleId, SALE_5)),
    )
    const pinRow = written.find((row) => row.reference === 'LEGACY_HEADER')
    expect(pinRow).toBeDefined()
    expect(pinRow!.receivedBy).toBeNull()

    const paymentsRes = await getSalePayments(getReq(SALE_5), { params: Promise.resolve({ id: SALE_5 }) })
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
    // The real amount that is still due: 100 - 60 - 20.
    expect(Number(paymentsBody.balanceDue)).toBe(20)

    const detailRes = await getSale(detailReq(SALE_5), { params: Promise.resolve({ id: SALE_5 }) })
    expect(detailRes.status).toBe(200)
    const detailBody = (await detailRes.json()) as {
      payments: Array<{ amount: string; reference: string | null }>
      paidAmountInScope: string
      balanceDue: string
    }
    expect(detailBody.payments).toHaveLength(1)
    expect(detailBody.payments[0].reference).toBeNull()
    expect(Number(detailBody.paidAmountInScope)).toBe(20)
    expect(Number(detailBody.balanceDue)).toBe(20)

    // The company person reads the answer of today: both rows and the same
    // real balance.
    actAs(OWNER_ID, 'owner')
    const companyPayments = await getSalePayments(getReq(SALE_5), { params: Promise.resolve({ id: SALE_5 }) })
    const companyPaymentsBody = (await companyPayments.json()) as {
      payments: Array<{ amount: string }>
      totalPaid: string
      balanceDue: string
    }
    expect(companyPaymentsBody.payments).toHaveLength(2)
    expect(Number(companyPaymentsBody.totalPaid)).toBe(80)
    expect(Number(companyPaymentsBody.balanceDue)).toBe(20)

    const companyDetail = await getSale(detailReq(SALE_5), { params: Promise.resolve({ id: SALE_5 }) })
    const companyDetailBody = (await companyDetail.json()) as {
      payments: Array<{ amount: string }>
      balanceDue: string
    }
    expect(companyDetailBody.payments).toHaveLength(2)
    expect(Number(companyDetailBody.balanceDue)).toBe(20)
  })
})
