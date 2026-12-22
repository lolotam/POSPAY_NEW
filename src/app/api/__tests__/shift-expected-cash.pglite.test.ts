/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * F3: verifies the owner-approved shift expected-cash rule across a realistic POS shift
 * built through the real route handlers (and records the before/after comparison).
 */

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import type { PaymentMethod } from '@/lib/db/schema'


type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const OPENING_ENTRY_ID = '55555555-5555-4555-8555-555555555555'
/** The second shift of the cashier: the drawer of the collector. */
const COLLECTOR_SHIFT_ID = '55555555-5555-4555-8555-555555555556'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_IDS = [
  '77777777-7777-4777-8777-777777777771',
  '77777777-7777-4777-8777-777777777772',
  '77777777-7777-4777-8777-777777777773',
] as const

const LEDGER = {
  settingsId: '88888888-8888-4888-8888-888888888880',
  fiscalYearId: '88888888-8888-4888-8888-888888888881',
  accounts: {
    receivable: '99999999-9999-4999-8999-999999999991',
    income: '99999999-9999-4999-8999-999999999992',
    cash: '99999999-9999-4999-8999-999999999993',
    payable: '99999999-9999-4999-8999-999999999994',
    advance: '99999999-9999-4999-8999-999999999995',
    giftCard: '99999999-9999-4999-8999-999999999996',
    cashOverShort: '99999999-9999-4999-8999-999999999997',
  },
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const { setRequestScope, COMPANY_SCOPE } = jest.requireActual<
    typeof import('@/lib/branches/scope')
  >('@/lib/branches/scope')
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (session: object, cb: (tx: unknown) => Promise<unknown>) => {
      setRequestScope(session, COMPANY_SCOPE)
      return cb(getTestDb())
    }),
    withTenantTransaction: jest.fn(
      async (session: object, cb: (tx: unknown) => Promise<unknown>) => {
        setRequestScope(session, COMPANY_SCOPE)
        return getTestDb().transaction(async (tx) => {
          // The real transaction of a tenant carries the company of the
          // request and the branch scope of that company. The close route
          // reads the permission of the company from that context (the fresh
          // gate of the close, fix round 3), and the scope of the branch is
          // the setting the real transaction sets as well
          // (withTenantTransaction: app.tenant_id and app.branch_ids).
          await tx.execute(sql`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`)
          await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)
          return cb(tx)
        }) as never
      }
    ),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { moneyText } from '@/lib/utils/money-values'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { GET as getPosOpeningEntry } from '@/app/api/pos-opening-entries/[id]/route'
import { POST as closePosShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { PUT as updatePosClosingEntry } from '@/app/api/pos-closing-entries/[id]/route'
import { POST as postCustomerCredit } from '@/app/api/customers/[id]/credit/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'kwd-pos-store',
      tenantName: 'KWD POS Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seedLedger() {
  await testDb.insert(schema.fiscalYears).values({
    id: LEDGER.fiscalYearId,
    tenantId: TENANT_ID,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })

  const { receivable, income, cash, payable, advance, giftCard, cashOverShort } = LEDGER.accounts
  const accounts: Omit<typeof schema.chartOfAccounts.$inferInsert, 'tenantId'>[] = [
    { id: receivable, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: income, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { id: cash, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: payable, name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
    { id: advance, name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
    { id: giftCard, name: 'Gift Card Liability', accountNumber: '2400', rootType: 'liability', accountType: 'current_liability' },
    { id: cashOverShort, name: 'Cash Over/Short', accountNumber: '5200', rootType: 'expense', accountType: 'expense_account' },
  ]
  await testDb
    .insert(schema.chartOfAccounts)
    .values(accounts.map((account) => ({ ...account, tenantId: TENANT_ID, currency: 'KWD' })))

  await testDb.insert(schema.accountingSettings).values({
    id: LEDGER.settingsId,
    tenantId: TENANT_ID,
    defaultReceivableAccountId: receivable,
    defaultIncomeAccountId: income,
    defaultCashAccountId: cash,
    defaultPayableAccountId: payable,
    defaultAdvanceReceivedAccountId: advance,
    defaultGiftCardLiabilityAccountId: giftCard,
    defaultCashOverShortAccountId: cashOverShort,
    currentFiscalYearId: LEDGER.fiscalYearId,
    autoPostSales: true,
  })
}

async function seedOpeningEntry(
  balances: Array<{ paymentMethod: PaymentMethod; openingAmount: string }>
) {
  await testDb.insert(schema.posOpeningEntries).values({
    id: OPENING_ENTRY_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber: 'OPEN-000001',
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date(2026, 2, 15, 8, 0, 0, 0),
  })

  if (balances.length > 0) {
    await testDb.insert(schema.posOpeningBalances).values(
      balances.map((balance) => ({
        tenantId: TENANT_ID,
        openingEntryId: OPENING_ENTRY_ID,
        paymentMethod: balance.paymentMethod,
        openingAmount: balance.openingAmount,
      }))
    )
  }
}

/**
 * A second open shift of the cashier: the drawer of the collector.
 *
 * Owner decision B (2026-12-11): the cash of a later collection counts in
 * the drawer of the collector, so a shift that was closed cannot take it.
 */
async function seedCollectorShift() {
  await testDb.insert(schema.posOpeningEntries).values({
    id: COLLECTOR_SHIFT_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber: 'OPEN-000002',
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date(2026, 2, 15, 16, 0, 0, 0),
  })
}

interface CartLineInput {
  itemId: string
  name: string
  quantity: number
  unitPrice: number
}

interface PosSaleInput {
  cartItems: CartLineInput[]
  total: number
  paymentMethod: PaymentMethod
  amountPaid: number
  creditAmount?: number
  addOverpaymentToCredit?: boolean
  customerId?: string
  customerName?: string
}

interface PosReturnInput {
  returnAgainst: string
  cartItems: CartLineInput[]
  refundMethod?: 'cash' | 'card' | 'credit'
  total: number
  customerId?: string
}

interface StepOutcome {
  status: number
  id?: string
  error?: string
}

function buildSalePayload(input: PosSaleInput): Record<string, unknown> {
  const lines = input.cartItems.map((ci) => {
    const lineTotal = ci.quantity * ci.unitPrice
    return {
      itemId: ci.itemId,
      name: ci.name,
      quantity: ci.quantity,
      unitPrice: moneyText(ci.unitPrice, 'KWD'),
      total: moneyText(lineTotal, 'KWD'),
    }
  })
  const totalText = moneyText(input.total, 'KWD')
  return {
    customerId: input.customerId,
    customerName: input.customerName,
    warehouseId: WAREHOUSE_ID,
    costCenterId: null,
    posOpeningEntryId: OPENING_ENTRY_ID,
    cartItems: lines,
    paymentMethod: input.paymentMethod,
    subtotal: totalText,
    discount: moneyText(0, 'KWD'),
    tax: moneyText(0, 'KWD'),
    total: totalText,
    amountPaid: input.amountPaid,
    creditAmount: input.creditAmount ?? 0,
    addOverpaymentToCredit: input.addOverpaymentToCredit ?? false,
  }
}

function buildPosStyleReturnPayload(input: PosReturnInput): Record<string, unknown> {
  const lines = input.cartItems.map((ci) => {
    const returnQty = -Math.abs(ci.quantity)
    const lineTotal = -Math.abs(ci.quantity * ci.unitPrice)
    return {
      itemId: ci.itemId,
      name: ci.name,
      quantity: returnQty,
      unitPrice: ci.unitPrice,
      total: lineTotal,
    }
  })
  const signedTotal = -Math.abs(input.total)
  const refundAmount = Math.abs(input.total)
  return {
    customerId: input.customerId,
    warehouseId: WAREHOUSE_ID,
    costCenterId: null,
    posOpeningEntryId: OPENING_ENTRY_ID,
    cartItems: lines,
    paymentMethod: input.refundMethod,
    subtotal: signedTotal,
    discount: 0,
    tax: 0,
    total: signedTotal,
    amountPaid: 0,
    creditAmount: 0,
    addOverpaymentToCredit: input.refundMethod === 'credit',
    isReturn: true,
    returnAgainst: input.returnAgainst,
    refundAmount,
    refundMethod: input.refundMethod,
  }
}

function buildLinkedReturnPayload(input: PosReturnInput): Record<string, unknown> {
  const lines = input.cartItems.map((ci) => ({
    itemId: ci.itemId,
    name: ci.name,
    quantity: -Math.abs(ci.quantity),
    unitPrice: ci.unitPrice,
  }))
  const positiveTotal = Math.abs(input.total)
  const payload: Record<string, unknown> = {
    customerId: input.customerId,
    warehouseId: WAREHOUSE_ID,
    posOpeningEntryId: OPENING_ENTRY_ID,
    cartItems: lines,
    subtotal: positiveTotal,
    discount: 0,
    tax: 0,
    total: positiveTotal,
    isReturn: true,
    returnAgainst: input.returnAgainst,
    refundAmount: positiveTotal,
  }
  if (input.refundMethod !== undefined) {
    payload.refundMethod = input.refundMethod
  }
  return payload
}

async function submitSale(body: Record<string, unknown>, idempotencyKey?: string): Promise<StepOutcome> {
  const response = await createSale(
    new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      body: JSON.stringify(body),
    })
  )
  const json = (await response.json()) as { id?: string; error?: string }
  return {
    status: response.status,
    id: json.id,
    error: json.error,
  }
}

async function submitLaterPayment(
  saleId: string,
  amount: number,
  method: PaymentMethod
): Promise<StepOutcome> {
  const response = await addSalePayment(
    new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount, method }),
    }),
    { params: Promise.resolve({ id: saleId }) }
  )
  const json = (await response.json()) as { id?: string; error?: string }
  return {
    status: response.status,
    id: json.id,
    error: json.error,
  }
}

async function submitVoid(saleId: string): Promise<StepOutcome> {
  const response = await voidSale(
    new NextRequest(`http://localhost/api/sales/${saleId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ voidReason: 'Test void' }),
    }),
    { params: Promise.resolve({ id: saleId }) }
  )
  const json = (await response.json()) as { id?: string; error?: string }
  return {
    status: response.status,
    id: json.id,
    error: json.error,
  }
}

async function fetchShiftScreen(openingEntryId: string) {
  const response = await getPosOpeningEntry(
    new NextRequest(`http://localhost/api/pos-opening-entries/${openingEntryId}`),
    { params: Promise.resolve({ id: openingEntryId }) }
  )
  const body = (await response.json()) as {
    closingEntry: Record<string, unknown> | null
    sales: Array<Record<string, unknown>>
    calculatedTotals: {
      totalSales: number
      totalReturns: number
      netSales: number
      totalTransactions: number
    }
    paymentMethodBreakdown: {
      openingBalances: Record<string, number>
      salesByMethod: Record<string, {
        sales: number
        returns: number
        netSales: number
        transactionCount: number
      }>
      expectedAmounts: Record<string, number>
      varianceByMethod: Record<string, number>
      totalVariance: number
    }
  }
  return { status: response.status, body }
}

async function closeShift(
  openingEntryId: string,
  actualAmounts: Array<{ paymentMethod: PaymentMethod; amount: number | string }>
) {
  const response = await closePosShift(
    new NextRequest(`http://localhost/api/pos-opening-entries/${openingEntryId}/close`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actualAmounts }),
    }),
    { params: Promise.resolve({ id: openingEntryId }) }
  )
  const body = (await response.json()) as {
    error?: string
    discrepancies?: string[]
    closingEntry?: { id: string }
    summary?: {
      totalSales: number
      totalReturns: number
      netSales: number
      totalTransactions: number
      totalVariance: number
    }
    reconciliation?: Array<{ paymentMethod: string; expectedAmount: string }>
  }
  return { status: response.status, body }
}

describe('POS shift expected cash scenario (PGlite)', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'KWD POS Store',
      slug: 'kwd-pos-store',
      email: 'kwd-pos@example.com',
      currency: 'KWD',
    })
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      role: 'owner',
    })

    await testDb.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })

    await testDb.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main POS',
      warehouseId: WAREHOUSE_ID,
    })

    // Station 1.8: the sale of a shift requires the cashier of the shift to be
    // assigned to the register of the shift (section 3 of the spec). The
    // fixture of this test opened the shift without that row, so the sale of
    // the shift was refused with PROFILE_USER_MISSING.
    await testDb.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
    })

    await testDb.insert(schema.items).values(
      ITEM_IDS.map((id, index) => ({
        id,
        tenantId: TENANT_ID,
        name: `Item ${index + 1}`,
        sku: `ITM-${index + 1}`,
        sellingPrice: '1.000',
        costPrice: '0.500',
        trackStock: false,
        trackSerialNumbers: false,
      }))
    )

    await testDb.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'POS Customer',
      balance: '5.000',
    })

    await seedLedger()
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)

    await testDb.delete(schema.glEntries)
    await testDb.delete(schema.posClosingReconciliation)
    await testDb.delete(schema.posClosingEntries)
    await testDb.delete(schema.refunds)
    await testDb.delete(schema.customerCreditTransactions)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.sales)
    await testDb.delete(schema.posOpeningBalances)
    await testDb.delete(schema.posOpeningEntries)
    await testDb.update(schema.chartOfAccounts).set({ balance: '0.000' })
    await testDb
      .update(schema.customers)
      .set({ balance: '5.000' })
      .where(eq(schema.customers.id, CUSTOMER_ID))
  })

  it('keeps a fully on-account bill out of the expected drawer',async()=>{
    await seedOpeningEntry([{paymentMethod:'cash',openingAmount:'20.000'}])
    const result=await submitSale(buildSalePayload({
      customerId:CUSTOMER_ID,customerName:'POS Customer',cartItems:[{itemId:ITEM_IDS[0],name:'Item 1',quantity:1,unitPrice:7}],
      total:7,paymentMethod:'credit',amountPaid:0,
    }))
    expect(result.status).toBe(200)
    expect((await fetchShiftScreen(OPENING_ENTRY_ID)).body.paymentMethodBreakdown.expectedAmounts.cash).toBe(20)
    expect(await testDb.select({paid:schema.sales.paidAmount}).from(schema.sales)).toEqual([{paid:'0.000'}])
  })

  it('F3 counts the cash retained from forty sales with change once at closure',async()=>{
    await seedOpeningEntry([{paymentMethod:'cash',openingAmount:'20.000'}])
    for(let i=0;i<40;i++){
      const total=i<35?0.9:0.85
      const result=await submitSale(buildSalePayload({cartItems:[{itemId:ITEM_IDS[0],name:'Item 1',quantity:1,unitPrice:total}],
        paymentMethod:'cash',amountPaid:1,total,addOverpaymentToCredit:false}))
      expect(result.status).toBe(200)
    }
    const screen=await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(screen.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(55.75)
    const closed=await closeShift(OPENING_ENTRY_ID,[{paymentMethod:'cash',amount:'55.750'}])
    expect(closed.status).toBe(200)
    expect(closed.body.summary?.totalVariance).toBe(0)
    expect(closed.body.summary?.totalTransactions).toBe(40)
  },180000)

  it('records expected cash per payment method across a full POS shift', async () => {
    await seedOpeningEntry([
      { paymentMethod: 'cash', openingAmount: '10.000' },
      { paymentMethod: 'card', openingAmount: '0.000' },
    ])

    // Step 1: Plain cash sale (total 5.000, cash tendered 5.000)
    const step1 = await submitSale(
      buildSalePayload({
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 5 }],
        total: 5,
        paymentMethod: 'cash',
        amountPaid: 5,
      })
    )

    // Step 2: Cash sale with change (total 3.250, cash tendered 5.000, addOverpaymentToCredit: false)
    const step2 = await submitSale(
      buildSalePayload({
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 3.25 }],
        total: 3.25,
        paymentMethod: 'cash',
        amountPaid: 5,
        addOverpaymentToCredit: false,
      })
    )

    // Step 3: Cash sale with overpayment kept as customer credit (total 2.000, tendered 3.000)
    const step3 = await submitSale(
      buildSalePayload({
        customerId: CUSTOMER_ID,
        customerName: 'POS Customer',
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 2 }],
        total: 2,
        paymentMethod: 'cash',
        amountPaid: 3,
        addOverpaymentToCredit: true,
      })
    )

    // Step 4: Store credit + cash (total 4.000, creditAmount 1.500, cash 2.500)
    const step4 = await submitSale(
      buildSalePayload({
        customerId: CUSTOMER_ID,
        customerName: 'POS Customer',
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 4 }],
        total: 4,
        paymentMethod: 'cash',
        amountPaid: 2.5,
        creditAmount: 1.5,
      })
    )

    // Step 5: Card sale (total 6.125, two lines totaling 6.125)
    const step5 = await submitSale(
      buildSalePayload({
        cartItems: [
          { itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 4 },
          { itemId: ITEM_IDS[1], name: 'Item 2', quantity: 1, unitPrice: 2.125 },
        ],
        total: 6.125,
        paymentMethod: 'card',
        amountPaid: 6.125,
      })
    )

    // Step 6: Sale on credit (total 7.000, amountPaid 0)
    const step6 = await submitSale(
      buildSalePayload({
        customerId: CUSTOMER_ID,
        customerName: 'POS Customer',
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 7 }],
        total: 7,
        paymentMethod: 'credit',
        amountPaid: 0,
      })
    )

    // Step 7: Partial cash payment (total 8.000, cash 3.000)
    const step7 = await submitSale(
      buildSalePayload({
        customerId: CUSTOMER_ID,
        customerName: 'POS Customer',
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 8 }],
        total: 8,
        paymentMethod: 'cash',
        amountPaid: 3,
      })
    )

    // Step 8: Later card payment on sale 7 (2.000 by card)
    const step8 = step7.id
      ? await submitLaterPayment(step7.id, 2, 'card')
      : { status: 0, error: 'Sale 7 not created' }

    // Step 9: Cash refund — linked return of sale 1 (whole line), money-returns payload shape
    const step9 = step1.id
      ? await submitSale(
          buildLinkedReturnPayload({
            returnAgainst: step1.id,
            cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 5 }],
            refundMethod: 'cash',
            total: 5,
          }), crypto.randomUUID()
        )
      : { status: 0, error: 'Sale 1 not created' }

    // Step 10: Store-credit refund — linked return of one line of sale 5, money-returns payload shape
    const step10 = step5.id
      ? await submitSale(
          buildLinkedReturnPayload({
            customerId: CUSTOMER_ID,
            returnAgainst: step5.id,
            cartItems: [{ itemId: ITEM_IDS[1], name: 'Item 2', quantity: 1, unitPrice: 2.125 }],
            refundMethod: 'credit',
            total: 2.125,
          }), crypto.randomUUID()
        )
      : { status: 0, error: 'Sale 5 not created' }

    // Step 11: Plain cash sale of 1.111, then void it
    const step11Sale = await submitSale(
      buildSalePayload({
        cartItems: [{ itemId: ITEM_IDS[2], name: 'Item 3', quantity: 1, unitPrice: 1.111 }],
        total: 1.111,
        paymentMethod: 'cash',
        amountPaid: 1.111,
      })
    )
    const step11Void = step11Sale.id
      ? await submitVoid(step11Sale.id)
      : { status: 0, error: 'Sale 11 not created' }

    const shiftScreen = await fetchShiftScreen(OPENING_ENTRY_ID)
    const closeResult = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 0 },
      { paymentMethod: 'card', amount: 0 },
    ])

    // Step 1: Plain cash sale accepted
    expect(step1.status).toBe(200)
    // Step 2: Cash sale with change accepted
    expect(step2.status).toBe(200)
    // Step 3: Cash sale with overpayment to customer credit accepted
    expect(step3.status).toBe(200)
    // Step 4: Store credit + cash sale accepted
    expect(step4.status).toBe(200)
    // Step 5: Card sale accepted
    expect(step5.status).toBe(200)
    // Step 6: Sale on credit accepted
    expect(step6.status).toBe(200)
    // Step 7: Partial cash sale accepted
    expect(step7.status).toBe(200)
    // Step 8: Later card payment on step 7 accepted
    expect(step8.status).toBe(200)
    // Step 9: Linked cash return accepted
    expect(step9.status).toBe(200)
    // Step 10: Linked store-credit return accepted (stored as paymentMethod='cash' by current route)
    expect(step10.status).toBe(200)
    // Step 11: Plain cash sale and void accepted
    expect(step11Sale.status).toBe(200)
    expect(step11Void.status).toBe(200)

    // Before -> After (owner-approved F3 rule, KWD, recorded on 8ec9954 before this change):
    // | Figure               | Before                                                         | After                                  |
    // | Shift screen, cash   | 26.236                                                         | 21.750                                 |
    // | Shift screen, card   | 6.125                                                          | 8.125                                  |
    // | Shift screen, credit | 7.000                                                          | 0.000                                  |
    // | Close                | 400: "Net sales mismatch", "Transaction count mismatch: 9 vs 10" | 200; expected cash 21.750, card 8.125  |

    // Shift screen GET /api/pos-opening-entries/[id]
    expect(shiftScreen.status).toBe(200)
    expect(shiftScreen.body.calculatedTotals.totalTransactions).toBe(9)
    expect(shiftScreen.body.closingEntry).toBeNull()
    for (const sale of shiftScreen.body.sales) {
      expect('payments' in sale).toBe(false)
    }
    expect(shiftScreen.body.paymentMethodBreakdown.expectedAmounts).toEqual({
      // Opening 10.000 + step 1 (5.000) + step 2 (3.250) + step 3 (3.000) + step 4 (2.500) + step 7 (3.000) - step 9 (5.000); step 10 credit refund = 0; step 11 voided = 0
      cash: 21.75,
      // Opening 0.000 + step 5 (6.125) + step 8 later card payment (2.000)
      card: 8.125,
      // No bank transfer sales in shift
      bank_transfer: 0,
      // Store credit is not drawer money: shows opening amount (0)
      credit: 0,
      // No gift card sales in shift
      gift_card: 0,
    })

    // Shift close POST /api/pos-opening-entries/[id]/close succeeds with exact kept amounts
    expect(closeResult.status).toBe(200)
    expect(closeResult.body.summary?.totalTransactions).toBe(9)
    expect(closeResult.body.reconciliation).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ paymentMethod: 'cash', expectedAmount: '21.750' }),
        expect.objectContaining({ paymentMethod: 'card', expectedAmount: '8.125' }),
      ])
    )

    // Stored pos_closing_reconciliation.expected_amount rows match exact decimal text
    const storedReconciliation = await testDb
      .select({
        paymentMethod: schema.posClosingReconciliation.paymentMethod,
        expectedAmount: schema.posClosingReconciliation.expectedAmount,
      })
      .from(schema.posClosingReconciliation)
    expect(storedReconciliation).toHaveLength(2)
    expect(storedReconciliation).toEqual(
      expect.arrayContaining([
        { paymentMethod: 'cash', expectedAmount: '21.750' },
        { paymentMethod: 'card', expectedAmount: '8.125' },
      ])
    )
  })

  it('counts a POS-shaped cash return once in the drawer', async () => {
    await seedOpeningEntry([
      { paymentMethod: 'cash', openingAmount: '10.000' },
      { paymentMethod: 'card', openingAmount: '0.000' },
    ])

    const originalSale = await submitSale(
      buildSalePayload({
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 5 }],
        total: 5,
        paymentMethod: 'cash',
        amountPaid: 5,
      })
    )
    expect(originalSale.status).toBe(200)

    // The POS sends a negative subtotal and total in return mode; a linked return is accepted.
    const posReturn = await submitSale(
      buildPosStyleReturnPayload({
        returnAgainst: originalSale.id!,
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 5 }],
        refundMethod: 'cash',
        total: 5,
      }), crypto.randomUUID()
    )
    expect(posReturn.status).toBe(200)

    // 10.000 opening + 5.000 sale - 5.000 refund, subtracted once
    const screenRes = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(screenRes.status).toBe(200)
    expect(screenRes.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(10)
  })

  it('refuses 400 when an opening method actual amount is missing, and closes 200 with bank_transfer sale without opening balance without storing a row for it', async () => {
    await seedOpeningEntry([
      { paymentMethod: 'cash', openingAmount: '10.000' },
      { paymentMethod: 'card', openingAmount: '0.000' },
    ])

    const bankSale = await submitSale(
      buildSalePayload({
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 12.5 }],
        total: 12.5,
        paymentMethod: 'bank_transfer',
        amountPaid: 12.5,
      })
    )
    expect(bankSale.status).toBe(200)

    // (a) Missing actual amount for opening method 'card' -> 400
    const missingClose = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 10 },
    ])
    expect(missingClose.status).toBe(400)

    // (b) Shift with bank_transfer sale and no bank_transfer opening balance closes 200 and stores no row for bank_transfer
    const validClose = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 10 },
      { paymentMethod: 'card', amount: 0 },
    ])
    expect(validClose.status).toBe(200)

    const storedRows = await testDb
      .select({
        paymentMethod: schema.posClosingReconciliation.paymentMethod,
        expectedAmount: schema.posClosingReconciliation.expectedAmount,
      })
      .from(schema.posClosingReconciliation)
    expect(storedRows).toHaveLength(2)
    expect(storedRows.map((r) => r.paymentMethod).sort()).toEqual(['card', 'cash'])
  })

  it('cannot change expected cash via manual customer credit adjustments or mismatched overpayment customerId', async () => {
    await seedOpeningEntry([
      { paymentMethod: 'cash', openingAmount: '10.000' },
    ])

    // Walk-in cash sale with change (total 2.000, tendered 5.000 -> change 3.000, kept 2.000)
    const walkInSale = await submitSale(
      buildSalePayload({
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 2 }],
        total: 2,
        paymentMethod: 'cash',
        amountPaid: 5,
        addOverpaymentToCredit: false,
      })
    )
    expect(walkInSale.status).toBe(200)

    // Customer sale with change (total 2.000, tendered 5.000 -> change 3.000, kept 2.000)
    const customerSale = await submitSale(
      buildSalePayload({
        customerId: CUSTOMER_ID,
        customerName: 'POS Customer',
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 2 }],
        total: 2,
        paymentMethod: 'cash',
        amountPaid: 5,
        addOverpaymentToCredit: false,
      })
    )
    expect(customerSale.status).toBe(200)

    // Attempt 1: manual credit route refuses type: 'overpayment'
    const overpaymentRes = await postCustomerCredit(
      new NextRequest(`http://localhost/api/customers/${CUSTOMER_ID}/credit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          amount: 3,
          type: 'overpayment',
          referenceType: 'sale',
          referenceId: customerSale.id,
        }),
      }),
      { params: Promise.resolve({ id: CUSTOMER_ID }) },
    )
    expect(overpaymentRes.status).toBe(400)

    // Attempt 2: manual adjustment attempting to attach referenceType='sale' & referenceId is forced to manual/null
    const manualRes = await postCustomerCredit(
      new NextRequest(`http://localhost/api/customers/${CUSTOMER_ID}/credit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          amount: 3,
          type: 'adjustment',
          referenceType: 'sale',
          referenceId: customerSale.id,
        }),
      }),
      { params: Promise.resolve({ id: CUSTOMER_ID }) },
    )
    expect(manualRes.status).toBe(200)

    // Attempt 3: even if a rogue overpayment row targets a walk-in sale or a different customerId, shift routes ignore it
    const otherCustomerId = '66666666-6666-4666-8666-666666666667'
    await testDb.insert(schema.customers).values({
      id: otherCustomerId,
      tenantId: TENANT_ID,
      name: 'Other Customer',
      balance: '0.000',
    })
    await testDb.insert(schema.customerCreditTransactions).values([
      {
        tenantId: TENANT_ID,
        customerId: CUSTOMER_ID,
        type: 'overpayment',
        amount: '3.000',
        balanceAfter: '11.000',
        referenceType: 'sale',
        referenceId: walkInSale.id!,
      },
      {
        tenantId: TENANT_ID,
        customerId: otherCustomerId,
        type: 'overpayment',
        amount: '3.000',
        balanceAfter: '3.000',
        referenceType: 'sale',
        referenceId: customerSale.id!,
      },
    ])

    // Expected cash remains 10.000 + 2.000 + 2.000 = 14.000
    const screenRes = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(screenRes.status).toBe(200)
    expect(screenRes.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(14)

    const closeRes = await closeShift(OPENING_ENTRY_ID, [{ paymentMethod: 'cash', amount: 14 }])
    expect(closeRes.status).toBe(200)
    expect(closeRes.body.reconciliation?.[0].expectedAmount).toBe('14.000')
  })

  it('subtracts a return with both a payment row and a refunds row once', async () => {
    await seedOpeningEntry([
      { paymentMethod: 'cash', openingAmount: '10.000' },
    ])

    const originalSale = await submitSale(
      buildSalePayload({
        cartItems: [
          { itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 5 },
          { itemId: ITEM_IDS[1], name: 'Item 2', quantity: 1, unitPrice: 3 },
        ],
        total: 8,
        paymentMethod: 'cash',
        amountPaid: 8,
      })
    )
    expect(originalSale.status).toBe(200)

    // Linked return with no refundMethod: the sales route treats it as cash and writes
    // both a -3.000 cash payment row and a refunds row; F3 counts the payment row only.
    const returnRes = await submitSale(
      buildLinkedReturnPayload({
        returnAgainst: originalSale.id!,
        cartItems: [{ itemId: ITEM_IDS[1], name: 'Item 2', quantity: 1, unitPrice: 3 }],
        total: 3,
      }), crypto.randomUUID()
    )
    expect(returnRes.status).toBe(200)

    const returnPayments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, returnRes.id!))
    expect(returnPayments.map((p) => [p.method, p.amount])).toEqual([['cash', '-3.000']])
    const returnRefunds = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, returnRes.id!))
    expect(returnRefunds).toHaveLength(1)

    const screenRes = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(screenRes.status).toBe(200)
    expect(screenRes.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(15)

    const closeRes = await closeShift(OPENING_ENTRY_ID, [{ paymentMethod: 'cash', amount: 15 }])
    expect(closeRes.status).toBe(200)
    expect(closeRes.body.reconciliation?.[0].expectedAmount).toBe('15.000')
  })

  it('shows the same expected cash as close for both the invoice and collector shifts', async () => {
    await seedOpeningEntry([{ paymentMethod: 'cash', openingAmount: '10.000' }])
    const sale = await submitSale(buildSalePayload({
      customerId: CUSTOMER_ID,
      cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 8 }],
      total: 8,
      paymentMethod: 'cash',
      amountPaid: 3,
    }))
    expect(sale.status).toBe(200)

    const firstDetail = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(firstDetail.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(13)
    const firstClose = await closeShift(OPENING_ENTRY_ID, [{ paymentMethod: 'cash', amount: 13 }])
    expect(firstClose.status).toBe(200)
    expect(firstClose.body.reconciliation?.[0].expectedAmount).toBe('13.000')

    await seedCollectorShift()
    const collection = await submitLaterPayment(sale.id!, 5, 'cash')
    expect(collection.status).toBe(200)

    const collectorDetail = await fetchShiftScreen(COLLECTOR_SHIFT_ID)
    expect(collectorDetail.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(5)
    const collectorClose = await closeShift(COLLECTOR_SHIFT_ID, [{ paymentMethod: 'cash', amount: 5 }])
    expect(collectorClose.status).toBe(200)
    expect(collectorClose.body.reconciliation?.[0].expectedAmount).toBe('5.000')

    const closedInvoiceDetail = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(closedInvoiceDetail.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(13)
    expect(closedInvoiceDetail.body.paymentMethodBreakdown.salesByMethod.cash.netSales).toBe(3)
    const closedCollectorDetail = await fetchShiftScreen(COLLECTOR_SHIFT_ID)
    expect(closedCollectorDetail.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(5)
    expect(closedCollectorDetail.body.paymentMethodBreakdown.salesByMethod.cash.netSales).toBe(5)
  })

  it('freezes closed shift screen across later payments and picks the active closing entry after cancel-and-reclose', async () => {
    await seedOpeningEntry([
      { paymentMethod: 'cash', openingAmount: '10.000' },
      { paymentMethod: 'card', openingAmount: '0.000' },
    ])

    const partialSale = await submitSale(
      buildSalePayload({
        customerId: CUSTOMER_ID,
        customerName: 'POS Customer',
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 8 }],
        total: 8,
        paymentMethod: 'cash',
        amountPaid: 3,
      })
    )
    expect(partialSale.status).toBe(200)

    const firstClose = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 13 },
      { paymentMethod: 'card', amount: 1 },
    ])
    expect(firstClose.status).toBe(200)
    const firstClosingId = firstClose.body.closingEntry!.id

    // Record a later card payment on the shift's sale AFTER closing
    const laterPayment = await submitLaterPayment(partialSale.id!, 5, 'card')
    expect(laterPayment.status).toBe(200)

    // Re-read closed shift screen: stored figures unchanged and response shape does not leak payments/reconciliation
    const closedScreen = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(closedScreen.status).toBe(200)
    expect(closedScreen.body.calculatedTotals).toEqual({
      totalSales: 8,
      totalReturns: 0,
      netSales: 8,
      totalTransactions: 1,
    })
    expect(closedScreen.body.paymentMethodBreakdown.expectedAmounts).toEqual({
      cash: 13,
      card: 0,
      bank_transfer: 0,
      credit: 0,
      gift_card: 0,
    })
    expect(closedScreen.body.paymentMethodBreakdown.salesByMethod.cash.netSales).toBe(3)
    expect(closedScreen.body.paymentMethodBreakdown.salesByMethod.card.netSales).toBe(0)
    expect(closedScreen.body.paymentMethodBreakdown.varianceByMethod.card).toBe(1)
    expect(closedScreen.body.paymentMethodBreakdown.totalVariance).toBe(1)
    expect(closedScreen.body.closingEntry).toBeTruthy()
    expect('reconciliation' in (closedScreen.body.closingEntry ?? {})).toBe(false)
    for (const sale of closedScreen.body.sales) {
      expect('payments' in sale).toBe(false)
    }

    // Cancel the closing entry and re-close: screen picks the new active closing entry
    const cancelRes = await updatePosClosingEntry(
      new NextRequest(`http://localhost/api/pos-closing-entries/${firstClosingId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: 'Recount' }),
      }),
      { params: Promise.resolve({ id: firstClosingId }) },
    )
    expect(cancelRes?.status).toBe(200)

    // Re-read after cancel and before re-closing: closingEntry is null and live figures are shown
    const reopenedScreen = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(reopenedScreen.status).toBe(200)
    expect(reopenedScreen.body.closingEntry).toBeNull()
    expect(reopenedScreen.body.paymentMethodBreakdown.expectedAmounts.card).toBe(5)
    expect(reopenedScreen.body.paymentMethodBreakdown.salesByMethod.card.netSales).toBe(5)
    expect(reopenedScreen.body.paymentMethodBreakdown.salesByMethod.card.transactionCount).toBe(1)
    expect(reopenedScreen.body.paymentMethodBreakdown.totalVariance).toBe(0)

    const secondClose = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 13 },
      { paymentMethod: 'card', amount: 5 },
    ])
    expect(secondClose.status).toBe(200)
    const secondClosingId = secondClose.body.closingEntry!.id
    expect(secondClosingId).not.toBe(firstClosingId)

    const reclosedScreen = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(reclosedScreen.status).toBe(200)
    expect(reclosedScreen.body.closingEntry?.id).toBe(secondClosingId)
    expect(reclosedScreen.body.paymentMethodBreakdown.expectedAmounts.card).toBe(5)
    expect(reclosedScreen.body.paymentMethodBreakdown.salesByMethod.card.netSales).toBe(5)
    expect(reclosedScreen.body.paymentMethodBreakdown.totalVariance).toBe(0)
  })

  it('validates close actualAmounts strictly, sums duplicate opening balances, and stores 13-integer-digit amounts', async () => {
    await seedOpeningEntry([
      { paymentMethod: 'cash', openingAmount: '5.000' },
      { paymentMethod: 'cash', openingAmount: '5.000' },
    ])

    // Duplicate method in actualAmounts -> 400
    const dupClose = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 5 },
      { paymentMethod: 'cash', amount: 5 },
    ])
    expect(dupClose.status).toBe(400)

    // Too many decimals for KWD -> 400 (not silently rounded)
    const tooManyDecimals = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 10.1234 },
    ])
    expect(tooManyDecimals.status).toBe(400)

    // 13-integer-digit amount fits numeric(16,3) and duplicate opening balances sum to 10.000 once
    const largeClose = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 1000000000000 },
    ])
    expect(largeClose.status).toBe(200)

    const storedRows = await testDb
      .select({
        paymentMethod: schema.posClosingReconciliation.paymentMethod,
        openingAmount: schema.posClosingReconciliation.openingAmount,
        expectedAmount: schema.posClosingReconciliation.expectedAmount,
        actualAmount: schema.posClosingReconciliation.actualAmount,
      })
      .from(schema.posClosingReconciliation)
    expect(storedRows).toEqual([
      {
        paymentMethod: 'cash',
        openingAmount: '10.000',
        expectedAmount: '10.000',
        actualAmount: '1000000000000.000',
      },
    ])
  })

  it('refuses 400 and writes nothing for actualAmounts that lose float precision or exceed safe-integer minor units', async () => {
    await seedOpeningEntry([
      { paymentMethod: 'cash', openingAmount: '10.000' },
    ])

    const impreciseFilString = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: '9000000000000.001' },
    ])
    expect(impreciseFilString.status).toBe(400)

    const impreciseFilNumber = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 9000000000000.001 },
    ])
    expect(impreciseFilNumber.status).toBe(400)

    const subFilPrecision = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: '9000000000000.0001' },
    ])
    expect(subFilPrecision.status).toBe(400)

    const unsafeMinorUnits = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: '9007199254740.992' },
    ])
    expect(unsafeMinorUnits.status).toBe(400)

    const closingEntries = await testDb.select().from(schema.posClosingEntries)
    const reconciliationRows = await testDb.select().from(schema.posClosingReconciliation)
    const [openingEntry] = await testDb
      .select({ status: schema.posOpeningEntries.status })
      .from(schema.posOpeningEntries)
      .where(eq(schema.posOpeningEntries.id, OPENING_ENTRY_ID))

    expect(closingEntries).toHaveLength(0)
    expect(reconciliationRows).toHaveLength(0)
    expect(openingEntry?.status).toBe('open')
  })

  it('reconciles cash alone with opening 0 when a shift is opened with no opening balances', async () => {
    await seedOpeningEntry([])

    const cashSale = await submitSale(
      buildSalePayload({
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 5 }],
        total: 5,
        paymentMethod: 'cash',
        amountPaid: 5,
      })
    )
    expect(cashSale.status).toBe(200)

    const bankSale = await submitSale(
      buildSalePayload({
        cartItems: [{ itemId: ITEM_IDS[1], name: 'Item 2', quantity: 1, unitPrice: 12.5 }],
        total: 12.5,
        paymentMethod: 'bank_transfer',
        amountPaid: 12.5,
      })
    )
    expect(bankSale.status).toBe(200)

    const shiftScreen = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(shiftScreen.status).toBe(200)
    expect(shiftScreen.body.paymentMethodBreakdown.openingBalances).toEqual({ cash: 0 })
    expect(shiftScreen.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(5)

    // Missing cash actualAmount is refused
    const missingCashClose = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'bank_transfer', amount: 12.5 },
    ])
    expect(missingCashClose.status).toBe(400)

    // Closing with expected inputs (cash alone) succeeds and stores one cash row
    const validClose = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: shiftScreen.body.paymentMethodBreakdown.expectedAmounts.cash },
    ])
    expect(validClose.status).toBe(200)

    const storedRows = await testDb
      .select({
        paymentMethod: schema.posClosingReconciliation.paymentMethod,
        openingAmount: schema.posClosingReconciliation.openingAmount,
        expectedAmount: schema.posClosingReconciliation.expectedAmount,
        actualAmount: schema.posClosingReconciliation.actualAmount,
      })
      .from(schema.posClosingReconciliation)
    expect(storedRows).toEqual([
      {
        paymentMethod: 'cash',
        openingAmount: '0.000',
        expectedAmount: '5.000',
        actualAmount: '5.000',
      },
    ])
  })

  it('computes real per-method sales/returns/transactionCount at closingTime and ignores later payments when closed', async () => {
    await seedOpeningEntry([
      { paymentMethod: 'cash', openingAmount: '10.000' },
    ])

    const cashSale = await submitSale(
      buildSalePayload({
        cartItems: [
          { itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 5 },
          { itemId: ITEM_IDS[1], name: 'Item 2', quantity: 1, unitPrice: 3 },
        ],
        total: 8,
        paymentMethod: 'cash',
        amountPaid: 8,
      })
    )
    expect(cashSale.status).toBe(200)

    const cashReturn = await submitSale(
      buildLinkedReturnPayload({
        returnAgainst: cashSale.id!,
        cartItems: [{ itemId: ITEM_IDS[1], name: 'Item 2', quantity: 1, unitPrice: 3 }],
        refundMethod: 'cash',
        total: 3,
      }), crypto.randomUUID()
    )
    expect(cashReturn.status).toBe(200)

    const creditSale = await submitSale(
      buildSalePayload({
        customerId: CUSTOMER_ID,
        customerName: 'POS Customer',
        cartItems: [{ itemId: ITEM_IDS[2], name: 'Item 3', quantity: 1, unitPrice: 5 }],
        total: 5,
        paymentMethod: 'credit',
        amountPaid: 0,
      })
    )
    expect(creditSale.status).toBe(200)

    const closeRes = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 15 },
    ])
    expect(closeRes.status).toBe(200)

    await new Promise((resolve) => setTimeout(resolve, 10))

    // The collector opens a second shift: the cash of a later collection
    // belongs to the drawer of the collector (owner decision B of
    // 2026-12-11), and the shift that was closed cannot take it.
    await seedCollectorShift()

    // Add a later cash payment after closing; closed snapshot breakdown must not include it
    const laterPayment = await submitLaterPayment(creditSale.id!, 2, 'cash')
    expect(laterPayment.status).toBe(200)

    const closedScreen = await fetchShiftScreen(OPENING_ENTRY_ID)
    expect(closedScreen.status).toBe(200)
    expect(closedScreen.body.paymentMethodBreakdown.salesByMethod.cash).toEqual({
      sales: 8,
      returns: 3,
      netSales: 5,
      transactionCount: 2,
    })
    expect(closedScreen.body.paymentMethodBreakdown.expectedAmounts.cash).toBe(15)
  })
})
