/** @jest-environment node */

/**
 * F3: verifies the owner-approved shift expected-cash rule across a realistic POS shift
 * built through the real route handlers (and records the before/after comparison).
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import type { PaymentMethod } from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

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
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(
      async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(tx) as never)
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
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { moneyText } from '@/lib/utils/money-values'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { GET as getPosOpeningEntry } from '@/app/api/pos-opening-entries/[id]/route'
import { POST as closePosShift } from '@/app/api/pos-opening-entries/[id]/close/route'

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
    entryNumber: 'OPEN-000001',
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date(2026, 2, 15, 8, 0, 0, 0),
  })

  await testDb.insert(schema.posOpeningBalances).values(
    balances.map((balance) => ({
      tenantId: TENANT_ID,
      openingEntryId: OPENING_ENTRY_ID,
      paymentMethod: balance.paymentMethod,
      openingAmount: balance.openingAmount,
    }))
  )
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
  refundMethod: 'cash' | 'card' | 'credit'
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
  return {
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
    refundMethod: input.refundMethod,
  }
}

async function submitSale(body: Record<string, unknown>): Promise<StepOutcome> {
  const response = await createSale(
    new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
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
    paymentMethodBreakdown: {
      expectedAmounts: Record<string, number>
    }
  }
  return { status: response.status, body }
}

async function closeShift(
  openingEntryId: string,
  actualAmounts: Array<{ paymentMethod: PaymentMethod; amount: number }>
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
    reconciliation?: Array<{ paymentMethod: string; expectedAmount: string }>
  }
  return { status: response.status, body }
}

describe('POS shift expected cash scenario (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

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
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })

    await testDb.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      name: 'Main POS',
      warehouseId: WAREHOUSE_ID,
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
          })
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
          })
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

  it('refuses a POS-shaped return request with negative subtotal and total (follow-up)', async () => {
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

    // Follow-up: src/app/c/[slug]/pos/page.tsx completeSale sends negative subtotal/total in return mode,
    // which createSaleSchema (.min(0)) currently rejects with 400 'Validation failed'.
    const posReturn = await submitSale(
      buildPosStyleReturnPayload({
        returnAgainst: originalSale.id!,
        cartItems: [{ itemId: ITEM_IDS[0], name: 'Item 1', quantity: 1, unitPrice: 5 }],
        refundMethod: 'cash',
        total: 5,
      })
    )
    expect(posReturn.status).toBe(400)
    expect(posReturn.error).toBe('Validation failed')
  })
})
