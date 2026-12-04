/** @jest-environment node */

/**
 * PR 5: a sale, its lines and its payments keep every fil (FR-001, FR-010..FR-015,
 * FR-017, FR-019, SC-002, SC-003).
 *
 * The amounts are the ones two decimals cannot hold: 0.005, 1.235 and 10.999 KWD.
 * Everything is read back from the database, because that is where a digit is lost or
 * a fil is invented.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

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

const KWD_TENANT_ID = '11111111-1111-4111-8111-111111111111'
const SAR_TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333333'
const KWD_WAREHOUSE_ID = '44444444-4444-4444-8444-444444444444'
const SAR_WAREHOUSE_ID = '55555555-5555-4555-8555-555555555555'
const KWD_ITEM_IDS = [
  '66666666-6666-4666-8666-666666666666',
  '66666666-6666-4666-8666-666666666667',
  '66666666-6666-4666-8666-666666666668',
]
const SAR_ITEM_IDS = [
  '77777777-7777-4777-8777-777777777777',
  '77777777-7777-4777-8777-777777777778',
  '77777777-7777-4777-8777-777777777779',
]
const CUSTOMER_ID = '88888888-8888-4888-8888-888888888888'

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

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postSaleToGL: jest.fn(async () => null),
  postGiftCardSaleToGL: jest.fn(async () => null),
  postPaymentToGL: jest.fn(async () => null),
  postCreditPaymentToGL: jest.fn(async () => null),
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
import { POST as createSale } from '@/app/api/sales/route'
import { GET as getSalePayments, POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

function buildSession(tenantId: string) {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId,
      tenantSlug: 'money-store',
      tenantName: 'Money Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function saleRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** The three lines of the worked example: 0.005, 1.235 and 10.999. */
const FIL_LINE_PRICES = [0.005, 1.235, 10.999]

function filCart(itemIds: string[]) {
  return FIL_LINE_PRICES.map((unitPrice, index) => ({
    itemId: itemIds[index],
    name: `Line ${index + 1}`,
    quantity: 1,
    unitPrice,
  }))
}

describe('a sale of amounts two decimals cannot hold (PGlite)', () => {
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

    await testDb.insert(schema.tenants).values([
      {
        id: KWD_TENANT_ID,
        name: 'Money Store KWD',
        slug: 'money-store-kwd',
        email: 'money-kwd@example.com',
        currency: 'KWD',
      },
      {
        id: SAR_TENANT_ID,
        name: 'Money Store SAR',
        slug: 'money-store-sar',
        email: 'money-sar@example.com',
        currency: 'SAR',
      },
    ])

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: KWD_TENANT_ID,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      role: 'owner',
    })

    await testDb.insert(schema.warehouses).values([
      {
        id: KWD_WAREHOUSE_ID,
        tenantId: KWD_TENANT_ID,
        name: 'Main KWD',
        code: 'MAIN-KWD',
        isDefault: true,
      },
      {
        id: SAR_WAREHOUSE_ID,
        tenantId: SAR_TENANT_ID,
        name: 'Main SAR',
        code: 'MAIN-SAR',
        isDefault: true,
      },
    ])

    await testDb.insert(schema.items).values([
      ...KWD_ITEM_IDS.map((id, index) => ({
        id,
        tenantId: KWD_TENANT_ID,
        name: `KWD Item ${index + 1}`,
        sku: `KWD-${index + 1}`,
        sellingPrice: FIL_LINE_PRICES[index].toFixed(3),
        costPrice: '0.001',
        trackStock: false,
        trackSerialNumbers: false,
      })),
      ...SAR_ITEM_IDS.map((id, index) => ({
        id,
        tenantId: SAR_TENANT_ID,
        name: `SAR Item ${index + 1}`,
        sku: `SAR-${index + 1}`,
        sellingPrice: FIL_LINE_PRICES[index].toFixed(3),
        costPrice: '0.001',
        trackStock: false,
        trackSerialNumbers: false,
      })),
    ])

    await testDb.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: KWD_TENANT_ID,
      name: 'Credit Customer',
      balance: '5.000',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession(KWD_TENANT_ID))
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)

    await testDb.delete(schema.customerCreditTransactions)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.sales)
    await testDb
      .update(schema.customers)
      .set({ balance: '5.000' })
      .where(eq(schema.customers.id, CUSTOMER_ID))
  })

  it('stores the lines of a KWD sale and a total that is their exact sum', async () => {
    const response = await createSale(
      saleRequest({
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: filCart(KWD_ITEM_IDS),
        paymentMethod: 'cash',
        subtotal: 12.239,
        tax: 0,
        total: 12.239,
        amountPaid: 12.239,
      })
    )

    expect(response.status).toBe(200)

    const [storedSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, KWD_TENANT_ID))

    expect(storedSale.subtotal).toBe('12.239')
    expect(storedSale.total).toBe('12.239')
    expect(storedSale.paidAmount).toBe('12.239')
    expect(storedSale.status).toBe('completed')

    const storedLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, storedSale.id))

    // 0.005 + 1.235 + 10.999 is 12.239, to the fil.
    expect(storedLines.map((line) => line.total)).toEqual(['0.005', '1.235', '10.999'])
    expect(storedLines.map((line) => line.unitPrice)).toEqual(['0.005', '1.235', '10.999'])
  })

  it('stores a two-decimal currency with a zero third decimal on every amount', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(SAR_TENANT_ID))

    // A two-decimal company cannot enter 0.005: it enters the same three amounts at
    // its own decimals, 0.01, 1.24 and 11.00.
    const response = await createSale(
      saleRequest({
        warehouseId: SAR_WAREHOUSE_ID,
        cartItems: filCart(SAR_ITEM_IDS).map((line, index) => ({
          ...line,
          unitPrice: [0.01, 1.24, 11][index],
        })),
        paymentMethod: 'cash',
        subtotal: 12.25,
        tax: 0,
        total: 12.25,
        amountPaid: 12.25,
      })
    )

    expect(response.status).toBe(200)

    const [storedSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, SAR_TENANT_ID))
    const storedLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, storedSale.id))

    // 0.005 becomes 0.01, 1.235 becomes 1.24 and 10.999 becomes 11.00.
    expect(storedSale.subtotal).toBe('12.250')
    expect(storedSale.total).toBe('12.250')
    expect(storedLines.map((line) => line.total)).toEqual(['0.010', '1.240', '11.000'])

    for (const amount of [
      storedSale.subtotal,
      storedSale.total,
      ...storedLines.map((line) => line.total),
    ]) {
      // The column holds three decimals, so the last character is the third decimal.
      expect(amount.slice(-1)).toBe('0')
    }
  })

  it('refuses a third decimal for a two-decimal currency and writes nothing', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(SAR_TENANT_ID))

    const response = await createSale(
      saleRequest({
        warehouseId: SAR_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: SAR_ITEM_IDS[0],
            name: 'SAR Item 1',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
        paymentMethod: 'cash',
        subtotal: 1.235,
        tax: 0,
        total: 1.235,
        amountPaid: 1.235,
      })
    )

    expect(response.status).toBe(400)
    expect((await response.json()).error).toContain('SAR')

    const sales = await testDb.select().from(schema.sales)
    expect(sales).toHaveLength(0)
  })

  it('splits a payment into parts that add up to the total of the sale', async () => {
    const created = await createSale(
      saleRequest({
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[2],
            name: 'Line 3',
            quantity: 1,
            unitPrice: 10.999,
          },
        ],
        paymentMethod: 'cash',
        subtotal: 10.999,
        tax: 0,
        total: 10.999,
        amountPaid: 4,
      })
    )

    expect(created.status).toBe(200)
    const saleId = ((await created.json()) as { id: string }).id

    const [partiallyPaid] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, saleId))
    expect(partiallyPaid.status).toBe('partial')
    expect(partiallyPaid.paidAmount).toBe('4.000')

    const secondPart = await addSalePayment(
      new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 6.999, method: 'card' }),
      }),
      { params: Promise.resolve({ id: saleId }) }
    )

    expect(secondPart.status).toBe(200)
    const paymentBody = (await secondPart.json()) as {
      totalPaid: number
      balanceDue: number
      status: string
    }
    expect(paymentBody.totalPaid).toBe(10.999)
    expect(paymentBody.balanceDue).toBe(0)
    expect(paymentBody.status).toBe('completed')

    const paymentRows = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, saleId))

    // 4.000 + 6.999 is 10.999, the total of the sale.
    expect(paymentRows.map((payment) => payment.amount)).toEqual(['4.000', '6.999'])

    const [paidSale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(paidSale.total).toBe('10.999')
    expect(paidSale.paidAmount).toBe('10.999')
    expect(paidSale.status).toBe('completed')
  })

  it('leaves one fil outstanding when the payment is one fil short', async () => {
    const created = await createSale(
      saleRequest({
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[2],
            name: 'Line 3',
            quantity: 1,
            unitPrice: 10.999,
          },
        ],
        paymentMethod: 'cash',
        subtotal: 10.999,
        tax: 0,
        total: 10.999,
        amountPaid: 10.998,
      })
    )

    expect(created.status).toBe(200)
    const saleId = ((await created.json()) as { id: string }).id

    const [storedSale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(storedSale.status).toBe('partial')
    expect(storedSale.paidAmount).toBe('10.998')

    const outstanding = await getSalePayments(
      new NextRequest(`http://localhost/api/sales/${saleId}/payments`),
      { params: Promise.resolve({ id: saleId }) }
    )

    expect(outstanding.status).toBe(200)
    const outstandingBody = (await outstanding.json()) as { totalPaid: string; balanceDue: string }
    expect(outstandingBody.totalPaid).toBe('10.998')
    expect(outstandingBody.balanceDue).toBe('0.001')
  })

  it('takes the store credit of a customer and records it to the fil', async () => {
    const response = await createSale(
      saleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[1],
            name: 'Line 2',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
        paymentMethod: 'credit',
        subtotal: 1.235,
        tax: 0,
        total: 1.235,
        amountPaid: 0,
        creditAmount: 1.235,
      })
    )

    expect(response.status).toBe(200)

    // The credit that is taken keeps its third decimal: 1.235, not the 1.240 a
    // two-decimal rounding would leave behind.
    const creditRows = await testDb.select().from(schema.customerCreditTransactions)
    expect(creditRows).toHaveLength(1)
    expect(creditRows[0].type).toBe('use')
    expect(creditRows[0].amount).toBe('1.235')
    expect(creditRows[0].balanceAfter).toBe('3.765')

    const [customer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('3.765')
  })

  it('turns an overpayment into the credit of the customer, to the fil', async () => {
    const response = await createSale(
      saleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[2],
            name: 'Line 3',
            quantity: 1,
            unitPrice: 10.999,
          },
        ],
        paymentMethod: 'cash',
        subtotal: 10.999,
        tax: 0,
        total: 10.999,
        amountPaid: 12.235,
        addOverpaymentToCredit: true,
      })
    )

    expect(response.status).toBe(200)

    // 12.235 - 10.999 is 1.236: the overpayment keeps its third decimal.
    const creditRows = await testDb.select().from(schema.customerCreditTransactions)
    expect(creditRows).toHaveLength(1)
    expect(creditRows[0].type).toBe('overpayment')
    expect(creditRows[0].amount).toBe('1.236')
    expect(creditRows[0].balanceAfter).toBe('6.236')

    const [customer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('6.236')
  })
})
