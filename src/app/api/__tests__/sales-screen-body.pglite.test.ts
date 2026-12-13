/** @jest-environment node */

/**
 * Station 2.7d (review round 1, P1-1): the route of the sale accepts the body
 * the screen of the invoice really sends.
 *
 * The screen of the invoice used to send a total without the value added tax
 * of the document: a line of 1.000 KWD with a 5% exclusive VAT was sent as
 * 1.000, and the route computed 1.050 and refused the invoice with
 * "Cart total mismatch".
 *
 * The body of this suite is the body the screen test captured, character for
 * character (`src/lib/pos/test-support/screen-sale-bodies.ts`), so the total
 * the screen shows is the total the route accepts.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { SCREEN_SALE_IDS, SCREEN_SERVER_PRICED_SALE_BODY, SCREEN_VAT_SALE_BODY } from '@/lib/pos/test-support/screen-sale-bodies'
import { computeReturnAmount } from '@/lib/sales/return-amount'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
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
    },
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
        return getTestDb().transaction((tx) => cb(tx) as never)
      },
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
import { POST as createSale } from '@/app/api/sales/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

/** The accounts of the ledger of the company. */
const ACCOUNTS = {
  receivable: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
  income: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
  cash: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3',
  payable: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
  advance: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd5',
}

const FISCAL_YEAR_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'
const FOREIGN_TENANT_ID = '11111111-1111-4111-8111-111111111112'
const FOREIGN_CUSTOMER_ID = '77777777-7777-4777-8777-777777777778'
const SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2'

function buildSession() {
  return {
    user: {
      id: SCREEN_SALE_IDS.userId,
      accountId: SCREEN_SALE_IDS.accountId,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: SCREEN_SALE_IDS.tenantId,
      tenantSlug: 'screen-store',
      tenantName: 'Screen Store',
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

describe('The route of the sale accepts the body of the screen of the invoice (PGlite, review round 1, P1-1)', () => {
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
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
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
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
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

    await testDb.insert(schema.accounts).values({
      id: SCREEN_SALE_IDS.accountId,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      phone: '+15550000001',
    })

    await testDb.insert(schema.tenants).values({
      id: SCREEN_SALE_IDS.tenantId,
      name: 'Screen Store',
      slug: 'screen-store',
      email: 'store@example.com',
      currency: 'KWD',
      businessType: 'retail',
    })

    await testDb.insert(schema.tenants).values({
      id: FOREIGN_TENANT_ID, name: 'Foreign Store', slug: 'foreign-store', email: 'foreign@example.com',
    })
    await testDb.insert(schema.customers).values({
      id: FOREIGN_CUSTOMER_ID, tenantId: FOREIGN_TENANT_ID, name: 'Foreign Exempt', taxExempt: true,
    })

    // Station 1.8: every operational row carries a branch stamp.
    await testDb.insert(schema.activities).values({
      id: SCREEN_SALE_IDS.activityId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: SCREEN_SALE_IDS.branchId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      activityId: SCREEN_SALE_IDS.activityId,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.users).values({
      id: SCREEN_SALE_IDS.userId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      role: 'owner',
    })

    await testDb.insert(schema.warehouses).values({
      id: SCREEN_SALE_IDS.warehouseId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      branchId: SCREEN_SALE_IDS.branchId,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })

    // The template of the company: a 5% value added tax that is not in the
    // price. The route prices the invoice with it when the screen sends no
    // breakdown, so the body of the screen before the fix is refused.
    await testDb.insert(schema.taxTemplates).values({
      id: SCREEN_SALE_IDS.taxTemplateId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      name: 'VAT 5%',
      isActive: true,
    })
    await testDb.insert(schema.taxTemplateItems).values({
      id: SCREEN_SALE_IDS.taxComponentId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      taxTemplateId: SCREEN_SALE_IDS.taxTemplateId,
      taxName: 'VAT',
      rate: '5',
      accountId: null,
      includedInPrice: false,
    })

    // The line of the screen: the item of the catalogue is priced at 1.000.
    await testDb.insert(schema.items).values({
      id: SCREEN_SALE_IDS.itemId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      name: 'Widget',
      sku: 'WDG-1',
      sellingPrice: '1.000',
      costPrice: '0.500',
      taxTemplateId: SCREEN_SALE_IDS.taxTemplateId,
      trackStock: false,
    })

    await testDb.insert(schema.customers).values({
      id: SCREEN_SALE_IDS.customerId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      name: 'John Doe',
      balance: '0.000',
    })

    // The register and the shift of the cashier: a sale that takes cash needs
    // an open shift (owner decision A of 2026-12-11).
    await testDb.insert(schema.posProfiles).values({
      id: SCREEN_SALE_IDS.posProfileId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      branchId: SCREEN_SALE_IDS.branchId,
      name: 'Main POS',
      warehouseId: SCREEN_SALE_IDS.warehouseId,
    })
    await testDb.insert(schema.posProfileUsers).values({
      tenantId: SCREEN_SALE_IDS.tenantId,
      posProfileId: SCREEN_SALE_IDS.posProfileId,
      userId: SCREEN_SALE_IDS.userId,
    })
    await testDb.insert(schema.posOpeningEntries).values({
      id: SCREEN_SALE_IDS.shiftId,
      tenantId: SCREEN_SALE_IDS.tenantId,
      branchId: SCREEN_SALE_IDS.branchId,
      entryNumber: 'OPEN-000001',
      posProfileId: SCREEN_SALE_IDS.posProfileId,
      userId: SCREEN_SALE_IDS.userId,
      warehouseId: SCREEN_SALE_IDS.warehouseId,
      status: 'open',
      openingTime: new Date(),
    })

    // The ledger of the company, so the route posts the sale with the real
    // posting code.
    await testDb.insert(schema.fiscalYears).values({
      id: FISCAL_YEAR_ID,
      tenantId: SCREEN_SALE_IDS.tenantId,
      name: '2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    await testDb.insert(schema.chartOfAccounts).values([
      {
        id: ACCOUNTS.receivable,
        tenantId: SCREEN_SALE_IDS.tenantId,
        name: 'Accounts Receivable',
        accountNumber: '1100',
        rootType: 'asset',
        accountType: 'receivable',
        currency: 'KWD',
      },
      {
        id: ACCOUNTS.income,
        tenantId: SCREEN_SALE_IDS.tenantId,
        name: 'Sales Revenue',
        accountNumber: '4100',
        rootType: 'income',
        accountType: 'income_account',
        currency: 'KWD',
      },
      {
        id: ACCOUNTS.cash,
        tenantId: SCREEN_SALE_IDS.tenantId,
        name: 'Cash',
        accountNumber: '1200',
        rootType: 'asset',
        accountType: 'cash',
        currency: 'KWD',
      },
      {
        id: ACCOUNTS.payable,
        tenantId: SCREEN_SALE_IDS.tenantId,
        name: 'Accounts Payable',
        accountNumber: '2100',
        rootType: 'liability',
        accountType: 'payable',
        currency: 'KWD',
      },
      {
        id: ACCOUNTS.advance,
        tenantId: SCREEN_SALE_IDS.tenantId,
        name: 'Customer Advances',
        accountNumber: '2300',
        rootType: 'liability',
        accountType: 'current_liability',
        currency: 'KWD',
      },
    ])
    await testDb.insert(schema.accountingSettings).values({
      id: SETTINGS_ID,
      tenantId: SCREEN_SALE_IDS.tenantId,
      defaultReceivableAccountId: ACCOUNTS.receivable,
      defaultIncomeAccountId: ACCOUNTS.income,
      defaultCashAccountId: ACCOUNTS.cash,
      defaultPayableAccountId: ACCOUNTS.payable,
      defaultAdvanceReceivedAccountId: ACCOUNTS.advance,
      currentFiscalYearId: FISCAL_YEAR_ID,
      defaultTaxTemplateId: SCREEN_SALE_IDS.taxTemplateId,
      autoPostSales: true,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockResolveUserIdRequired.mockResolvedValue(SCREEN_SALE_IDS.userId)

    await testDb.delete(schema.glEntries)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.sales)
  })

  it('accepts the body of the screen and writes the total of the screen', async () => {
    const response = await createSale(saleRequest({ ...SCREEN_VAT_SALE_BODY }))

    // The route never refuses the invoice of the screen with a mismatch.
    expect(response.status).toBe(200)

    const [sale] = await testDb.select().from(schema.sales)
    // The total of the screen is the total the route wrote.
    expect(sale.subtotal).toBe('1.000')
    expect(sale.taxAmount).toBe('0.050')
    expect(sale.total).toBe('1.050')

    const [line] = await testDb.select().from(schema.saleItems)
    expect(line.unitPrice).toBe('1.000')
    expect(line.total).toBe('1.000')
  })

  it('refuses forged VAT for a customer whose record is exempt', async () => {
    await testDb.update(schema.customers).set({ taxExempt: true }).where(eq(schema.customers.id, SCREEN_SALE_IDS.customerId))
    try {
      const response = await createSale(saleRequest({ ...SCREEN_VAT_SALE_BODY, taxExempt: false }))
      expect(response.status).toBe(400)
      expect(await testDb.select().from(schema.sales)).toHaveLength(0)

      const corrected = await createSale(saleRequest({
        ...SCREEN_VAT_SALE_BODY,
        taxExempt: false,
        tax: '0.000',
        total: '1.000',
      }))
      expect(corrected.status).toBe(200)
      const [sale] = await testDb.select().from(schema.sales)
      const [line] = await testDb.select().from(schema.saleItems)
      expect(sale).toMatchObject({ total: '1.000', taxAmount: '0.000', taxBreakdown: null })
      expect(line).toMatchObject({ taxAmount: '0.000', taxBreakdown: null })
    } finally {
      await testDb.update(schema.customers).set({ taxExempt: false }).where(eq(schema.customers.id, SCREEN_SALE_IDS.customerId))
    }
  })

  it('refuses a customer associated with a different tenant', async () => {
    const response = await createSale(saleRequest({ ...SCREEN_VAT_SALE_BODY, customerId: FOREIGN_CUSTOMER_ID }))
    expect(response.status).toBe(400)
    expect(await testDb.select().from(schema.sales)).toHaveLength(0)
  })

  it('refuses to reprice a checkout that collected cash against an unconfirmed total', async () => {
    const response = await createSale(saleRequest({
      ...SCREEN_SERVER_PRICED_SALE_BODY,
      total: '1.000',
      amountPaid: '1.000',
    }))
    expect(response.status).toBe(400)
    expect(await testDb.select().from(schema.sales)).toHaveLength(0)
  })

  it('refuses the body of the screen before the fix, the one without the tax', async () => {
    // The body of the screen before the fix: the tax of the document was
    // missing, so the route priced the invoice with its own template and
    // refused the total of the screen.
    const response = await createSale(
      saleRequest({
        ...SCREEN_VAT_SALE_BODY,
        tax: '0',
        taxBreakdown: undefined,
        total: '1.000',
      }),
    )

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Cart total mismatch. Please refresh and try again.')
  })

  /**
   * Review round 2, P1-2: the tax of a line is the tax of that line.
   *
   * A screen that sends only the tax of the document leaves the tax of the
   * lines at zero, and a partial return of a line then returns the line
   * without its tax: 1.000 instead of 1.050.
   */
  it('keeps the tax of the line in a partial return', async () => {
    // The body of a screen that sends only the tax of the document.
    const response = await createSale(
      saleRequest({
        ...SCREEN_VAT_SALE_BODY,
        cartItems: [
          // The lines of a screen that sends only the tax of the document:
          // the tax of the line is the tax the server computes.
          {
            itemId: SCREEN_SALE_IDS.itemId,
            name: 'Widget',
            quantity: 1,
            unitPrice: 1,
            discount: 0,
          },
          {
            itemId: SCREEN_SALE_IDS.itemId,
            name: 'Widget of the second row',
            quantity: 1,
            unitPrice: 1,
            discount: 0,
          },
        ],
        subtotal: '2.000',
        tax: '0.100',
        taxBreakdown: [
          {
            taxName: 'VAT',
            rate: 5,
            amount: 0.1,
            accountId: null,
            includedInPrice: false,
          },
        ],
        total: '2.100',
      }),
    )
    expect(response.status).toBe(200)

    const lines = await testDb.select().from(schema.saleItems)
    // The tax of every line is stored with it, even when the screen sent only
    // the tax of the document.
    expect(lines.map((line) => line.taxAmount)).toEqual(['0.050', '0.050'])

    // The return of one of the two lines carries the tax of the line.
    const [sale] = await testDb.select().from(schema.sales)
    const computed = computeReturnAmount({
      originalTotal: sale.total,
      originalSubtotal: sale.subtotal,
      originalDiscount: sale.discountAmount || '0',
      originalLines: lines.map((line) => ({
        id: line.id,
        itemId: line.itemId,
        itemName: line.itemName,
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        total: line.total,
        discount: line.discount,
        taxAmount: line.taxAmount,
        taxBreakdown: line.taxBreakdown,
      })),
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [
        {
          itemId: SCREEN_SALE_IDS.itemId,
          name: 'Widget',
          unitPrice: '1.000',
          quantity: '1',
        },
      ],
      currency: 'KWD',
    })

    expect(computed.ok).toBe(true)
    if (computed.ok) {
      expect(computed.amount.total).toBe('1.050')
      expect(computed.amount.tax).toBe('0.050')
    }
  })

  it('stores authoritative line tax and allocates the invoice discount before VAT', async () => {
    const response = await createSale(
      saleRequest({
        ...SCREEN_VAT_SALE_BODY,
        discount: '0.100',
        total: '0.945',
        cartItems: [
          {
            itemId: SCREEN_SALE_IDS.itemId,
            name: 'Widget',
            quantity: 1,
            unitPrice: 1,
            discount: 0,
            // The estimate of the screen, which the server does not keep.
            taxAmount: '0.999',
            taxRate: 99,
            taxTemplateId: null,
            taxBreakdown: [],
          },
        ],
      }),
    )

    expect(response.status).toBe(200)

    const [sale] = await testDb.select().from(schema.sales)
    expect(sale.taxAmount).toBe('0.045')
    expect(sale.total).toBe('0.945')

    const [line] = await testDb.select().from(schema.saleItems)
    // The tax of the line is the tax the server computed.
    expect(line.taxAmount).toBe('0.045')
    expect(Number(line.taxRate)).toBe(5)
    expect(line.taxTemplateId).toBe(SCREEN_SALE_IDS.taxTemplateId)
  })

  it('stores a line discount and applies VAT only to the discounted line', async () => {
    const response = await createSale(saleRequest({
      ...SCREEN_VAT_SALE_BODY,
      cartItems: [{ ...SCREEN_VAT_SALE_BODY.cartItems[0], discount: 0.1 }],
      subtotal: '0.900',
      total: '0.945',
    }))
    expect(response.status).toBe(200)
    const [sale] = await testDb.select().from(schema.sales)
    const [line] = await testDb.select().from(schema.saleItems)
    expect(sale).toMatchObject({ subtotal: '0.900', taxAmount: '0.045', total: '0.945' })
    expect(line).toMatchObject({ total: '0.900', discount: '0.100', taxAmount: '0.045' })
  })

  it('writes nothing when the body of the screen is refused', async () => {
    await createSale(
      saleRequest({
        ...SCREEN_VAT_SALE_BODY,
        tax: '0',
        taxBreakdown: undefined,
        total: '1.000',
      }),
    )

    expect(await testDb.select().from(schema.sales)).toHaveLength(0)
    expect(await testDb.select().from(schema.saleItems)).toHaveLength(0)
  })
})
