/** @jest-environment node */
jest.mock('server-only', () => ({}), { virtual: true })

/**
 * The ledger integrity of the cancellations (station 4.6, delta 2).
 *
 * The GL reversal of a cancellation used to be swallowed: the route caught
 * the failure, carried on and committed, so the ledger kept the movement of a
 * voucher that the cancellation had undone, and the caller was told that the
 * cancellation had happened.
 *
 * The suite drives the four routes that reverse a ledger (the cancel of a
 * work order, the forfeit of a layaway, the cancel of a payroll run and the
 * void of a sale) with the vouchers of TWO open fiscal years in the same
 * transaction, and asserts:
 *
 *   - the whole reversal is written: the years and the accounts of the
 *     transaction are locked in one order, and a year that appears late is
 *     locked when it appears (the plan of the locks of the ledger);
 *   - a forced failure of the ledger rolls the transaction back: the status
 *     rows keep their state, the stock does not move, and no half-written
 *     ledger row survives.
 *
 * The order of the locks of TWO sessions is proved by the suite of the
 * interleaving on a real PostgreSQL server
 * (src/lib/accounting/__tests__/salon-4-6-gl-multi-year.pg.test.ts).
 */

import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

jest.setTimeout(900_000)

let pglite: PGliteType

/**
 * The statements of the session, in the order they ran.
 *
 * The order of the locks of the ledger is read from them: a fiscal year is
 * locked with a KEY SHARE, an account with a NO KEY UPDATE, and the closing
 * of a year takes the row of the year with FOR UPDATE. A transaction that
 * writes two years must lock BOTH of them before its first account, or it
 * waits for the closing of the second year while it holds an account, and
 * the closing waits for the account (P1 of the review of PR 168).
 */
const mockRecordedSql: string[] = []

/**
 * The parameters of every recorded statement, in the order the statements ran.
 *
 * The values a statement carries are parameters, not text: the year a lock
 * takes is read from the parameters of the statement that locks it, and not
 * from its shape.
 */
const mockRecordedParams: unknown[][] = []

jest.mock('@/lib/db/pool', () => {
  const textOf = (q: unknown): string =>
    typeof q === 'string' ? q : String((q as { text?: string } | null)?.text ?? '')
  const paramsOf = (q: unknown, v?: unknown[]): unknown[] =>
    Array.isArray(v) ? v : (q as { values?: unknown[] } | null)?.values ?? []
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      connect: async () => {
        const client = await pool.connect()
        const original = client.query.bind(client)
        return {
          ...client,
          query: async (q: unknown, v?: unknown[]) => {
            mockRecordedSql.push(textOf(q))
            mockRecordedParams.push(paramsOf(q, v))
            return original(q as string, v)
          },
        }
      },
      query: async (q: unknown, v?: unknown[]) => {
        const client = await pool.connect()
        try {
          mockRecordedSql.push(textOf(q))
          mockRecordedParams.push(paramsOf(q, v))
          return await client.query(q as string, v)
        } finally {
          client.release()
        }
      },
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

let mockCompanySession: unknown = null

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(async () => mockCompanySession),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
  auditSaleIntegrity: jest.fn(),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { PUT as updateWorkOrder } from '@/app/api/work-orders/[id]/route'
import { POST as forfeitLayaway } from '@/app/api/layaways/[id]/forfeit/route'
import { POST as cancelPayrollRun } from '@/app/api/payroll-runs/[id]/cancel/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTIVITY_ID = '11111111-1111-4111-8111-111111111112'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'
const ITEM_ID = '99999999-9999-4999-8999-999999999999'
const EMPLOYEE_PROFILE_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01'

/** The first open year: the voucher of the first reversal. */
const FY2025 = '77777777-7777-4777-8777-777777777701'
/** The second open year: the voucher of the second reversal. */
const FY2026 = '77777777-7777-4777-8777-777777777702'
/** A closed year: the forced failure of the ledger. */
const FY2027_CLOSED = '77777777-7777-4777-8777-777777777703'

const ACCOUNT_A = '88888888-8888-4888-8888-888888888801'
const ACCOUNT_B = '88888888-8888-4888-8888-888888888802'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'gl-cancel',
      tenantName: 'GL Cancel Company',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

/** A voucher of two legs, in the year the caller names. */
async function seedVoucher(
  voucherType: string,
  voucherId: string,
  postingDate: string,
  fiscalYearId: string,
): Promise<void> {
  await db.insert(schema.glEntries).values([
    {
      tenantId: TENANT_ID,
      postingDate,
      accountId: ACCOUNT_A,
      debit: '10.000',
      credit: '0.000',
      voucherType,
      voucherId,
      voucherNumber: 'V-1',
      fiscalYearId,
    },
    {
      tenantId: TENANT_ID,
      postingDate,
      accountId: ACCOUNT_B,
      debit: '0.000',
      credit: '10.000',
      voucherType,
      voucherId,
      voucherNumber: 'V-1',
      fiscalYearId,
    },
  ])
}

/**
 * The reversal legs of a voucher (the rows the writer marked).
 *
 * @param voucherType - The type of the voucher
 * @param voucherId - The id of the voucher, when the caller names it
 */
async function reversalLegs(voucherType: string, voucherId?: string): Promise<number> {
  const rows = await db
    .select({ remarks: schema.glEntries.remarks, voucherId: schema.glEntries.voucherId })
    .from(schema.glEntries)
    .where(eq(schema.glEntries.voucherType, voucherType))
  return rows.filter(
    (row) => row.remarks?.startsWith('Reversal:') && (!voucherId || row.voucherId === voucherId),
  ).length
}

/** The legs of a voucher (the rows the writer wrote, reversals apart). */
async function voucherLegs(voucherType: string, voucherId?: string): Promise<number> {
  const rows = await db
    .select({ remarks: schema.glEntries.remarks, voucherId: schema.glEntries.voucherId })
    .from(schema.glEntries)
    .where(eq(schema.glEntries.voucherType, voucherType))
  return rows.filter(
    (row) =>
      !row.remarks?.startsWith('Reversal:') && (!voucherId || row.voucherId === voucherId),
  ).length
}

/** The stock movements of the company. */
async function stockMovementCount(): Promise<number> {
  const rows = await db
    .select({ id: schema.stockMovements.id })
    .from(schema.stockMovements)
    .where(eq(schema.stockMovements.tenantId, TENANT_ID))
  return rows.length
}

/**
 * Every fiscal year of the transaction is locked before its first account.
 *
 * The order of the locks is the safety net against the closing of a year: the
 * closing takes the row of the year and then the accounts, so a transaction
 * that takes an account and then the row of a year would wait for the closing
 * while the closing waits for the account (P1 of the review of PR 168).
 */
function expectYearsLockedBeforeAccounts(): void {
  const years = mockRecordedSql
    .map((text, index) => ({ text, index }))
    .filter(({ text }) => /fiscal_years/i.test(text) && /for key share/i.test(text))
    .map(({ index }) => index)
  const firstAccount = mockRecordedSql.findIndex(
    (text) => /chart_of_accounts/i.test(text) && /for no key update/i.test(text),
  )

  expect(years.length).toBeGreaterThan(0)
  expect(firstAccount).toBeGreaterThanOrEqual(0)
  for (const year of years) {
    expect(year).toBeLessThan(firstAccount)
  }
}

/**
 * Forgets the statements of the session, and their parameters with them.
 *
 * The two arrays are read side by side, so they are emptied together: a
 * statement without its parameters would name the wrong year.
 */
function resetRecordedSql(): void {
  mockRecordedSql.length = 0
  mockRecordedParams.length = 0
}

/**
 * The fiscal years the transaction locked, read from the parameters of the
 * statements that lock a year.
 *
 * A year is locked with a KEY SHARE, and the year it is comes from the
 * parameters of the statement: the statement is the same for every year, and
 * only its parameter names the year.
 */
function lockedFiscalYearIds(): string[] {
  return mockRecordedSql
    .map((text, index) => ({ text, params: mockRecordedParams[index] }))
    .filter(({ text }) => /fiscal_years/i.test(text) && /for key share/i.test(text))
    .flatMap(({ params }) => {
      // The lock of the years is scoped to the tenant (R36): the tenant id is
      // a parameter of every lock, and it is not a year.
      const values = params.map((value) => String(value))
      expect(values).toContain(TENANT_ID)
      return values.filter((value) => value !== TENANT_ID)
    })
}

function jsonRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function postRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('the ledger integrity of the cancellations (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'GL Cancel Company',
      slug: 'gl-cancel',
      email: 'owner@example.com',
      currency: 'KWD',
      businessType: 'auto_service',
    })
    await db.insert(schema.activities).values({
      id: ACTIVITY_ID,
      tenantId: TENANT_ID,
      name: 'auto_service',
      businessType: 'auto_service',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: ACTIVITY_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Owner',
      role: 'owner',
    })
    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main POS',
      warehouseId: WAREHOUSE_ID,
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
    await db.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
    })
    await db.insert(schema.posOpeningEntries).values({
      id: SHIFT_ID,
      tenantId: TENANT_ID,
      entryNumber: 'SHIFT-0001',
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
      warehouseId: WAREHOUSE_ID,
      branchId: BRANCH_ID,
      status: 'open',
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Tracked Part',
      sku: 'PART-1',
      costPrice: '5.000',
      sellingPrice: '10.000',
      trackStock: true,
      trackSerialNumbers: false,
    })
    await db.insert(schema.employeeProfiles).values({
      id: EMPLOYEE_PROFILE_ID,
      tenantId: TENANT_ID,
      userId: USER_ID,
      employeeCode: 'EMP-1',
      employmentType: 'full_time',
      employmentStatus: 'active',
    })
    await db.insert(schema.chartOfAccounts).values([
      {
        id: ACCOUNT_A,
        tenantId: TENANT_ID,
        name: 'Expense of the voucher',
        accountNumber: '5101',
        rootType: 'expense',
        accountType: 'expense_account',
        isGroup: false,
        currency: 'KWD',
        balance: '0.000',
        isActive: true,
      },
      {
        id: ACCOUNT_B,
        tenantId: TENANT_ID,
        name: 'Income of the voucher',
        accountNumber: '4101',
        rootType: 'income',
        accountType: 'income_account',
        isGroup: false,
        currency: 'KWD',
        balance: '0.000',
        isActive: true,
      },
    ])
    await db.insert(schema.fiscalYears).values([
      {
        id: FY2025,
        tenantId: TENANT_ID,
        name: '2025',
        startDate: '2025-01-01',
        endDate: '2025-12-31',
        isClosed: false,
      },
      {
        id: FY2026,
        tenantId: TENANT_ID,
        name: '2026',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        isClosed: false,
      },
      {
        id: FY2027_CLOSED,
        tenantId: TENANT_ID,
        name: '2027',
        startDate: '2027-01-01',
        endDate: '2027-12-31',
        isClosed: true,
      },
    ])
    await db.insert(schema.accountingSettings).values({
      tenantId: TENANT_ID,
      autoPostSales: true,
      autoPostPurchases: false,
      currentFiscalYearId: FY2026,
      defaultAdvanceReceivedAccountId: ACCOUNT_A,
      defaultIncomeAccountId: ACCOUNT_B,
      defaultCashAccountId: ACCOUNT_A,
    })
  }, 600_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    mockCompanySession = buildSession()
  })

  it('cancels a work order whose ledger sits in two open years, and writes both reversals', async () => {
    const workOrderId = randomUUID()
    await db.insert(schema.workOrders).values({
      id: workOrderId,
      tenantId: TENANT_ID,
      orderNo: 'WO-000901',
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      status: 'in_progress',
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      createdBy: USER_ID,
    })
    await seedVoucher('work_order_part', workOrderId, '2025-06-30', FY2025)
    await seedVoucher('work_order_invoice', workOrderId, '2026-02-28', FY2026)

    resetRecordedSql()
    const response = await updateWorkOrder(
      jsonRequest(`http://localhost/api/work-orders/${workOrderId}`, {
        status: 'cancelled',
        cancellationReason: 'The customer changed the plan',
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )

    expect(response?.status).toBe(200)
    // Both reversals are written: the year of 2025 and the year of 2026.
    expect(await reversalLegs('work_order_part')).toBe(2)
    expect(await reversalLegs('work_order_invoice')).toBe(2)
    // The two years are locked before the first account of the transaction.
    expectYearsLockedBeforeAccounts()

    const [workOrder] = await db
      .select()
      .from(schema.workOrders)
      .where(eq(schema.workOrders.id, workOrderId))
    expect(workOrder.status).toBe('cancelled')
  })

  it('forfeits a layaway whose deposit sits in one year and whose forfeit posts in another, and keeps the receipts', async () => {
    const layawayId = randomUUID()
    const receiptAt = new Date('2025-06-30T09:00:00.000Z')
    await db.insert(schema.layaways).values({
      id: layawayId,
      tenantId: TENANT_ID,
      layawayNo: 'LW-000901',
      // A forfeit is for a layaway the customer has not paid in full: a
      // layaway that is paid in full is cancelled to store credit instead.
      customerId: CUSTOMER_ID,
      subtotal: '12.000',
      taxAmount: '0.000',
      total: '12.000',
      depositAmount: '10.000',
      paidAmount: '10.000',
      balanceDue: '2.000',
      status: 'active',
      createdBy: USER_ID,
      createdAt: receiptAt,
      updatedAt: receiptAt,
    })
    // The receipt of the layaway, and the advance leg the ledger wrote for
    // it: the leg that carries the party of the customer is the advance, and
    // the leg of the drawer carries no party.
    const advanceAccountId = '88888888-8888-4888-8888-888888888803'
    await db.insert(schema.chartOfAccounts).values({
      id: advanceAccountId,
      tenantId: TENANT_ID,
      name: 'Customer Advances',
      accountNumber: '2300',
      rootType: 'liability',
      accountType: 'current_liability',
      isGroup: false,
      currency: 'KWD',
      balance: '0.000',
      isActive: true,
    })
    await db.insert(schema.layawayPayments).values({
      tenantId: TENANT_ID,
      layawayId,
      amount: '10.000',
      paymentMethod: 'cash',
      receivedBy: USER_ID,
      createdAt: receiptAt,
    })
    await db.insert(schema.glEntries).values([
      {
        tenantId: TENANT_ID,
        postingDate: '2025-06-30',
        accountId: ACCOUNT_A,
        debit: '10.000',
        credit: '0.000',
        voucherType: 'layaway_payment',
        voucherId: layawayId,
        voucherNumber: 'LW-000901',
        fiscalYearId: FY2025,
      },
      {
        tenantId: TENANT_ID,
        postingDate: '2025-06-30',
        accountId: advanceAccountId,
        debit: '0.000',
        credit: '10.000',
        partyType: 'customer',
        partyId: CUSTOMER_ID,
        voucherType: 'layaway_payment',
        voucherId: layawayId,
        voucherNumber: 'LW-000901',
        fiscalYearId: FY2025,
      },
    ])

    resetRecordedSql()
    const request = postRequest(`http://localhost/api/layaways/${layawayId}/forfeit`, {
      refundPercentage: 0,
      reason: 'The customer did not come back',
    })
    // Hold the application's posting date in the open 2026 fixture. The database and timers stay live.
    jest.useFakeTimers({
      now: new Date('2026-06-30T12:00:00.000Z'),
      doNotFake: [
        'nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval',
        'clearInterval', 'queueMicrotask', 'performance', 'hrtime',
      ],
    })
    const response = await forfeitLayaway(request, { params: Promise.resolve({ id: layawayId }) })
      .finally(() => jest.useRealTimers())

    expect(response?.status).toBe(200)
    // The deposit of 2025 is NOT reversed: the money never left the drawer,
    // and the ledger of the receipts stays as it is (station layaway cash,
    // R07). The forfeit of 2026 is posted on top of it.
    expect(await reversalLegs('layaway_payment')).toBe(0)
    expect(await voucherLegs('layaway_forfeit', layawayId)).toBe(2)
    // The year of the forfeit is locked before the first account of the
    // transaction.
    expectYearsLockedBeforeAccounts()
    // ONLY the year of the forfeit is locked: the deposit of 2025 sits in the
    // ledger and the forfeiture never touches it, so its year is not locked
    // at all.
    const lockedYears = lockedFiscalYearIds()
    expect(lockedYears).toEqual([FY2026])

    const entries = await db.select({
      postingDate: schema.glEntries.postingDate,
      fiscalYearId: schema.glEntries.fiscalYearId,
      debit: schema.glEntries.debit,
      credit: schema.glEntries.credit,
    }).from(schema.glEntries).where(and(
      eq(schema.glEntries.voucherType, 'layaway_forfeit'),
      eq(schema.glEntries.voucherId, layawayId),
    )).orderBy(schema.glEntries.debit)
    expect(entries).toEqual([
      { postingDate: '2026-06-30', fiscalYearId: FY2026, debit: '0.000', credit: '10.000' },
      { postingDate: '2026-06-30', fiscalYearId: FY2026, debit: '10.000', credit: '0.000' },
    ])

    const [layaway] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, layawayId))
    expect(layaway.status).toBe('forfeited')
  })

  it('cancels a payroll run whose ledger sits in two open years, and writes both reversals', async () => {
    const runId = randomUUID()
    const slipId = randomUUID()
    await db.insert(schema.payrollRuns).values({
      id: runId,
      tenantId: TENANT_ID,
      runNo: 'PR-000901',
      payrollMonth: 6,
      payrollYear: 2026,
      status: 'completed',
      processedAt: new Date(),
      processedBy: USER_ID,
    })
    await db.insert(schema.salarySlips).values({
      id: slipId,
      tenantId: TENANT_ID,
      slipNo: 'SLIP-000901',
      payrollRunId: runId,
      employeeProfileId: EMPLOYEE_PROFILE_ID,
      userId: USER_ID,
      employeeName: 'Owner',
      payrollMonth: 6,
      payrollYear: 2026,
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      baseSalary: '10.000',
      grossPay: '10.000',
      netPay: '10.000',
      status: 'submitted',
      submittedAt: new Date(),
      submittedBy: USER_ID,
    })
    await seedVoucher('payroll_run', runId, '2025-06-30', FY2025)
    await seedVoucher('salary_slip', slipId, '2026-02-28', FY2026)

    resetRecordedSql()
    const response = await cancelPayrollRun(
      postRequest(`http://localhost/api/payroll-runs/${runId}/cancel`, {
        cancellationReason: 'The run was wrong',
      }),
      { params: Promise.resolve({ id: runId }) },
    )

    expect(response?.status).toBe(200)
    expect(await reversalLegs('payroll_run')).toBe(2)
    expect(await reversalLegs('salary_slip')).toBe(2)
    // The two years are locked before the first account of the transaction.
    expectYearsLockedBeforeAccounts()

    const [run] = await db
      .select()
      .from(schema.payrollRuns)
      .where(eq(schema.payrollRuns.id, runId))
    expect(run.status).toBe('cancelled')
  })

  it('voids a sale whose ledger sits in two open years, and writes both reversals', async () => {
    const saleId = randomUUID()
    await db.insert(schema.sales).values({
      id: saleId,
      tenantId: TENANT_ID,
      invoiceNo: 'INV-000901',
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      branchId: BRANCH_ID,
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      paidAmount: '10.000',
      status: 'completed',
      createdBy: USER_ID,
    })
    await seedVoucher('sale', saleId, '2025-06-30', FY2025)
    await seedVoucher('payment', saleId, '2026-02-28', FY2026)

    resetRecordedSql()
    const response = await voidSale(
      jsonRequest(`http://localhost/api/sales/${saleId}`, { voidReason: 'The customer returned it' }),
      { params: Promise.resolve({ id: saleId }) },
    )

    expect(response?.status).toBe(200)
    expect(await reversalLegs('sale')).toBe(2)
    expect(await reversalLegs('payment')).toBe(2)
    // The two years are locked before the first account of the transaction.
    expectYearsLockedBeforeAccounts()

    const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(sale.status).toBe('void')
  })

  it('rolls the cancel of a work order back when the ledger refuses the reversal', async () => {
    const workOrderId = randomUUID()
    const saleId = randomUUID()
    await db.insert(schema.workOrders).values({
      id: workOrderId,
      tenantId: TENANT_ID,
      orderNo: 'WO-000902',
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      status: 'invoiced',
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      createdBy: USER_ID,
    })
    await db.insert(schema.sales).values({
      id: saleId,
      tenantId: TENANT_ID,
      invoiceNo: 'INV-000902',
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      branchId: BRANCH_ID,
      workOrderId,
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      paidAmount: '10.000',
      status: 'completed',
      createdBy: USER_ID,
    })
    await db.insert(schema.workOrderParts).values({
      tenantId: TENANT_ID,
      workOrderId,
      itemId: ITEM_ID,
      quantity: '2.000',
      unitPrice: '5.000',
      total: '10.000',
    })
    await db.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      currentStock: '5.000',
      minStock: '0.000',
    })
    // The year of the WIP is closed: the reversal cannot be written.
    await seedVoucher('work_order_part', workOrderId, '2027-01-15', FY2027_CLOSED)

    const response = await updateWorkOrder(
      jsonRequest(`http://localhost/api/work-orders/${workOrderId}`, {
        status: 'cancelled',
        cancellationReason: 'The customer changed the plan',
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )

    // The route answers an error, and nothing is committed.
    expect(response?.status).toBeGreaterThanOrEqual(500)

    const [workOrder] = await db
      .select()
      .from(schema.workOrders)
      .where(eq(schema.workOrders.id, workOrderId))
    expect(workOrder.status).toBe('invoiced')

    const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(sale.status).toBe('completed')

    // The stock did not move, and no movement was written.
    const [stock] = await db
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('5.000')
    expect(await stockMovementCount()).toBe(0)

    // No ledger row of the cancellation survived.
    expect(await reversalLegs('work_order_part', workOrderId)).toBe(0)
  })

  it('rolls the cancel of a payroll run back when the ledger refuses the reversal', async () => {
    const runId = randomUUID()
    const slipId = randomUUID()
    await db.insert(schema.payrollRuns).values({
      id: runId,
      tenantId: TENANT_ID,
      runNo: 'PR-000902',
      payrollMonth: 6,
      payrollYear: 2026,
      status: 'completed',
      processedAt: new Date(),
      processedBy: USER_ID,
    })
    await db.insert(schema.salarySlips).values({
      id: slipId,
      tenantId: TENANT_ID,
      slipNo: 'SLIP-000902',
      payrollRunId: runId,
      employeeProfileId: EMPLOYEE_PROFILE_ID,
      userId: USER_ID,
      employeeName: 'Owner',
      payrollMonth: 6,
      payrollYear: 2026,
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      baseSalary: '10.000',
      grossPay: '10.000',
      netPay: '10.000',
      status: 'submitted',
      submittedAt: new Date(),
      submittedBy: USER_ID,
    })
    // The year of the run is closed: the reversal cannot be written.
    await seedVoucher('payroll_run', runId, '2027-01-15', FY2027_CLOSED)

    const response = await cancelPayrollRun(
      postRequest(`http://localhost/api/payroll-runs/${runId}/cancel`, {
        cancellationReason: 'The run was wrong',
      }),
      { params: Promise.resolve({ id: runId }) },
    )

    expect(response?.status).toBeGreaterThanOrEqual(500)

    const [run] = await db
      .select()
      .from(schema.payrollRuns)
      .where(eq(schema.payrollRuns.id, runId))
    expect(run.status).toBe('completed')

    const [slip] = await db
      .select()
      .from(schema.salarySlips)
      .where(eq(schema.salarySlips.id, slipId))
    expect(slip.status).toBe('submitted')

    expect(await reversalLegs('payroll_run', runId)).toBe(0)
  })

  it('rolls the forfeit of a layaway back when the ledger refuses the voucher', async () => {
    const layawayId = randomUUID()
    await db.insert(schema.layaways).values({
      id: layawayId,
      tenantId: TENANT_ID,
      layawayNo: 'LW-000902',
      // A forfeit is for a layaway the customer has not paid in full: a
      // layaway that is paid in full is cancelled to store credit instead.
      customerId: CUSTOMER_ID,
      subtotal: '12.000',
      taxAmount: '0.000',
      total: '12.000',
      depositAmount: '10.000',
      paidAmount: '10.000',
      balanceDue: '2.000',
      status: 'active',
      createdBy: USER_ID,
    })
    // The receipts of the layaway sit in a closed year: they are never
    // reversed, so the closed year does not stop the forfeiture.
    // The receipt of the layaway, and the advance leg the ledger wrote for
    // it: the leg that carries the party of the customer is the advance, and
    // the leg of the drawer carries no party.
    const advanceAccountId = '88888888-8888-4888-8888-888888888804'
    await db.insert(schema.chartOfAccounts).values({
      id: advanceAccountId,
      tenantId: TENANT_ID,
      name: 'Customer Advances',
      accountNumber: '2301',
      rootType: 'liability',
      accountType: 'current_liability',
      isGroup: false,
      currency: 'KWD',
      balance: '0.000',
      isActive: true,
    })
    await db.insert(schema.layawayPayments).values({
      tenantId: TENANT_ID,
      layawayId,
      amount: '10.000',
      paymentMethod: 'cash',
      receivedBy: USER_ID,
    })
    await db.insert(schema.glEntries).values([
      {
        tenantId: TENANT_ID,
        postingDate: '2027-01-15',
        accountId: ACCOUNT_A,
        debit: '10.000',
        credit: '0.000',
        voucherType: 'layaway_payment',
        voucherId: layawayId,
        voucherNumber: 'LW-000902',
        fiscalYearId: FY2027_CLOSED,
      },
      {
        tenantId: TENANT_ID,
        postingDate: '2027-01-15',
        accountId: advanceAccountId,
        debit: '0.000',
        credit: '10.000',
        partyType: 'customer',
        partyId: CUSTOMER_ID,
        voucherType: 'layaway_payment',
        voucherId: layawayId,
        voucherNumber: 'LW-000902',
        fiscalYearId: FY2027_CLOSED,
      },
    ])

    // The year of the forfeiture is closed: the voucher of the forfeiture
    // cannot be written.
    await db
      .update(schema.accountingSettings)
      .set({ currentFiscalYearId: FY2027_CLOSED })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))

    // The ledger and the money of the customer before the forfeiture.
    const rowsBefore = (
      await db.select({ id: schema.glEntries.id }).from(schema.glEntries)
        .where(eq(schema.glEntries.tenantId, TENANT_ID))
    ).length
    const [customerBefore] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))

    const response = await forfeitLayaway(
      postRequest(`http://localhost/api/layaways/${layawayId}/forfeit`, {
        // A partial refund: the store credit is written before the voucher,
        // so the rollback has something of the customer to roll back.
        refundPercentage: 30,
        reason: 'The customer did not come back',
      }),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBeGreaterThanOrEqual(500)

    const [layaway] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, layawayId))
    expect(layaway.status).toBe('active')

    expect(await reversalLegs('layaway_payment', layawayId)).toBe(0)
    // The forfeit itself was not posted either.
    expect(await voucherLegs('layaway_forfeit', layawayId)).toBe(0)

    // The store credit of the refund rolled back with the voucher: the money
    // of the customer, the credit transactions and the ledger are as they
    // were before the forfeiture.
    const [customerAfter] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customerAfter.balance).toBe(customerBefore.balance)
    const creditTxns = await db
      .select()
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.tenantId, TENANT_ID))
    expect(creditTxns).toHaveLength(0)
    const rowsAfter = (
      await db.select({ id: schema.glEntries.id }).from(schema.glEntries)
        .where(eq(schema.glEntries.tenantId, TENANT_ID))
    ).length
    expect(rowsAfter).toBe(rowsBefore)

    // The company posts in 2026 again.
    await db
      .update(schema.accountingSettings)
      .set({ currentFiscalYearId: FY2026 })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))
  })
})
