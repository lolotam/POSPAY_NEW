/** @jest-environment node */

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
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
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

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { POST as createSale } from '@/app/api/sales/route'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444'
const ITEM_ID = '55555555-5555-4555-8555-555555555555'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'sales-return-store',
      tenantName: 'Sales Return Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

describe('POST /api/sales returns derive refunds from stored amounts (PGlite)', () => {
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
    // Station 4.5: the unnumbered draft of the station
    // (docs/pospay/specs/salon-4-5-migration.draft.sql) is applied on top of the
    // journal, because schema.ts declares its columns and its tables.
    await applySalon45Draft(pglite)


    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Sales Return Store',
      slug: 'sales-return-store',
      email: 'sales-return@example.com',
      currency: 'SAR',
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
    await testDb.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Walk-in Credit Customer',
      balance: '0.00',
    })
    await testDb.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Bolt Pack',
      sku: 'BOLT-1',
      sellingPrice: '0.33',
      costPrice: '0.10',
      trackStock: false,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)
    await testDb.delete(schema.refunds)
    await testDb.delete(schema.customerCreditTransactions)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.sales)
    await testDb
      .update(schema.customers)
      .set({ balance: '0.00' })
      .where(eq(schema.customers.id, CUSTOMER_ID))
  })

  it('derives three 1-unit returns on a 3-unit SAR 1.00 line as 0.33, 0.33, 0.34 ignoring client refundAmount', async () => {
    const [originalSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        invoiceNo: 'INV-000001',
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        subtotal: '1.00',
        discountAmount: '0.00',
        taxAmount: '0.00',
        total: '1.00',
        paidAmount: '1.00',
        paymentMethod: 'cash',
        status: 'completed',
        isReturn: false,
        createdBy: USER_ID,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: originalSale.id,
      itemId: ITEM_ID,
      itemName: 'Bolt Pack',
      quantity: '3.000',
      unitPrice: '0.33',
      discount: '0.00',
      taxAmount: '0.00',
      taxRate: '0',
      total: '1.00',
    })

    const returnedSaleIds: string[] = []
    for (let i = 0; i < 3; i++) {
      const req = new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [
            {
              itemId: ITEM_ID,
              name: 'Bolt Pack',
              quantity: -1,
              unitPrice: 0.33,
            },
          ],
          subtotal: 0.33,
          discount: 0,
          tax: 0,
          total: 0.33,
          isReturn: true,
          returnAgainst: originalSale.id,
          refundAmount: 0.33,
          refundMethod: 'credit',
        }),
      })
      const res = await createSale(req)
      expect(res.status).toBe(200)
      const body = (await res.json()) as { id: string; total: string }
      returnedSaleIds.push(body.id)
    }

    const refundRows = await testDb.select().from(schema.refunds)
    expect(refundRows.map((r) => r.amount)).toEqual(['0.330', '0.330', '0.340'])

    const creditTxns = await testDb.select().from(schema.customerCreditTransactions)
    expect(creditTxns.map((t) => t.amount)).toEqual(['0.330', '0.330', '0.340'])

    const [customer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('1.000')

    // A 4th return against the fully returned sale is rejected.
    const extraReq = new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Bolt Pack',
            quantity: -1,
            unitPrice: 0.33,
          },
        ],
        subtotal: 0.33,
        discount: 0,
        tax: 0,
        total: 0.33,
        isReturn: true,
        returnAgainst: originalSale.id,
        refundAmount: 0.33,
        refundMethod: 'credit',
      }),
    })
    const extraRes = await createSale(extraReq)
    expect(extraRes.status).toBe(400)
  })

  it('prorates stored sale discount and exclusive tax and assigns final remainder on cash refunds', async () => {
    const [originalSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        invoiceNo: 'INV-000002',
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        subtotal: '3.00',
        discountAmount: '1.00',
        taxAmount: '0.15',
        total: '2.15',
        paidAmount: '2.15',
        paymentMethod: 'cash',
        status: 'completed',
        isReturn: false,
        createdBy: USER_ID,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: originalSale.id,
      itemId: ITEM_ID,
      itemName: 'Bolt Pack',
      quantity: '3.000',
      unitPrice: '1.00',
      discount: '0.00',
      taxAmount: '0.15',
      taxRate: '5',
      taxBreakdown: [
        { taxName: 'VAT', rate: 5, amount: '0.15', accountId: null, includedInPrice: false },
      ],
      total: '3.00',
    })

    for (let i = 0; i < 3; i++) {
      const req = new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [
            {
              itemId: ITEM_ID,
              name: 'Bolt Pack',
              quantity: -1,
              unitPrice: 1.0,
            },
          ],
          subtotal: 0.5,
          discount: 0,
          tax: 0,
          total: 0.5,
          isReturn: true,
          returnAgainst: originalSale.id,
          refundAmount: 0.5,
          refundMethod: 'cash',
        }),
      })
      const res = await createSale(req)
      expect(res.status).toBe(200)
    }

    const refundRows = await testDb.select().from(schema.refunds)
    // Per 1 unit: line = 1.00, prorated discount = 0.33, 0.33, 0.34, tax = 0.05 -> 0.72, 0.72, 0.71 = 2.15
    expect(refundRows.map((r) => r.amount)).toEqual(['0.720', '0.720', '0.710'])

    const paymentRows = await testDb.select().from(schema.payments)
    expect(paymentRows.map((p) => p.amount)).toEqual(['-0.720', '-0.720', '-0.710'])
  })
})
