/** @jest-environment node */

/**
 * PR 5: the money that travels inside a JSONB column keeps every digit
 * (FR-001, FR-010..FR-015, FR-016, SC-002, SC-003).
 *
 * A JSONB column has no scale of its own: the value written into it decides the
 * digits that come back. The rule of the data model (section 2.3) is that a new
 * record writes the decimal text of the money module and that every reader accepts
 * a string or a number, because older payloads and client-built carts hold
 * numbers.
 *
 * Every row is read back from the database, because that is where a digit is lost
 * or a fil is invented. The money module itself is never mocked.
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
const CATEGORY_ID = '66666666-6666-4666-8666-666666666666'
const KWD_ITEM_ID = '77777777-7777-4777-8777-777777777777'
const SAR_ITEM_ID = '88888888-8888-4888-8888-888888888888'
const RESTAURANT_ITEM_ID = '99999999-9999-4999-8999-999999999999'
const CUSTOMER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const RESTAURANT_ORDER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const KITCHEN_ORDER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const ESTIMATE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const ESTIMATE_ITEM_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const RECEIVABLE_ACCOUNT_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const INCOME_ACCOUNT_ID = '12121212-1212-4121-8121-121212121212'
const CASH_ACCOUNT_ID = '13131313-1313-4131-8131-131313131313'
const TAX_ACCOUNT_ID = '14141414-1414-4414-8414-141414141414'
const FISCAL_YEAR_ID = '15151515-1515-4515-8515-151515151515'
const LEDGER_VOUCHER_ID = '16161616-1616-4616-8616-161616161616'
// Owner decision A of 2026-12-11: the register and the shift the cashier
// works in.
const KWD_POS_PROFILE_ID = '48484848-4848-4484-8484-848484848484'
const KWD_SHIFT_ID = '49494949-4949-4494-8494-949494949494'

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
        return getTestDb().transaction((tx) => cb(tx) as never)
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

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { normalizeCartPrice } from '@/lib/pos/cart-money'
import type { TaxBreakdownItem } from '@/lib/utils/tax-template'
import { POST as createHeldSale } from '@/app/api/held-sales/route'
import { GET as getHeldSale } from '@/app/api/held-sales/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addRestaurantOrderItem } from '@/app/api/restaurant-orders/[id]/items/route'
import { POST as reviseEstimate } from '@/app/api/insurance-estimates/[id]/revise/route'
import { GET as getEstimateRevisions } from '@/app/api/insurance-estimates/[id]/revisions/route'

// Station 1.8: the branch of the company that the fixtures below use.
const KWD_BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const SAR_BRANCH_ID = 'b0000000-0000-4000-8000-000000000002'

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
      tenantSlug: 'jsonb-store',
      tenantName: 'JSONB Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function jsonRequest(url: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(url.includes('/restaurant-orders') ? { 'Idempotency-Key': crypto.randomUUID() } : {}) },
    body: JSON.stringify(body),
  })
}

/**
 * A tax breakdown as the ledger reader takes it.
 *
 * The reader accepts the decimal text a new record writes and the number an older
 * payload holds, so the payload is built from either shape.
 */
function breakdownOf(
  parts: Array<{ amount: string | number; accountId: string }>
): TaxBreakdownItem[] {
  return parts.map((part) => ({
    taxName: 'VAT',
    rate: 5,
    amount: part.amount as unknown as number,
    accountId: part.accountId,
    includedInPrice: false,
  }))
}

/** The ledger rows of one voucher, read back from the database. */
async function ledgerRows(voucherId: string) {
  return testDb.select().from(schema.glEntries).where(eq(schema.glEntries.voucherId, voucherId))
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11): a sale that
 * takes cash needs an open shift of the cashier. The helper opens the
 * register of the branch and the shift the cashier works in, with the cash
 * the drawer holds when the shift opens.
 */
async function openShiftForCashier() {
  await testDb.insert(schema.posProfiles).values({
    id: KWD_POS_PROFILE_ID,
    tenantId: KWD_TENANT_ID,
    branchId: KWD_BRANCH_ID,
    name: 'Main POS',
    warehouseId: KWD_WAREHOUSE_ID,
  })
  await testDb.insert(schema.posProfileUsers).values({
    tenantId: KWD_TENANT_ID,
    posProfileId: KWD_POS_PROFILE_ID,
    userId: USER_ID,
  })
  await testDb.insert(schema.posOpeningEntries).values({
    id: KWD_SHIFT_ID,
    tenantId: KWD_TENANT_ID,
    branchId: KWD_BRANCH_ID,
    entryNumber: 'OPEN-000001',
    posProfileId: KWD_POS_PROFILE_ID,
    userId: USER_ID,
    warehouseId: KWD_WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date(),
  })
  await testDb.insert(schema.posOpeningBalances).values({
    tenantId: KWD_TENANT_ID,
    openingEntryId: KWD_SHIFT_ID,
    paymentMethod: 'cash',
    openingAmount: '100.000',
  })
}

/**
 * A held cart of a tenant, with the prices it is written and read at.
 *
 * The price that goes in, the price that comes out of the JSONB column and the
 * subtotal of the row.
 */
const HELD_CART_CASES: Array<
  [string, string, string, string, string, string]
> = [
  // currency, tenant, item, price sent, price stored, subtotal stored
  ['KWD', KWD_TENANT_ID, KWD_ITEM_ID, '1.235', '1.235', '1.235'],
  ['SAR', SAR_TENANT_ID, SAR_ITEM_ID, '1.24', '1.24', '1.240'],
]

/** A tax breakdown as it reaches the ledger: decimal text, or a number. */
const BREAKDOWN_SHAPES: Array<[string, string | number]> = [
  ['decimal text', '1.235'],
  ['a number from an older payload', 1.235],
]

describe('the money inside a JSONB column (PGlite)', () => {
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
        name: 'JSONB Store KWD',
        slug: 'jsonb-store-kwd',
        email: 'jsonb-kwd@example.com',
        currency: 'KWD',
      },
      {
        id: SAR_TENANT_ID,
        name: 'JSONB Store SAR',
        slug: 'jsonb-store-sar',
        email: 'jsonb-sar@example.com',
        currency: 'SAR',
      },
    ])
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: KWD_BRANCH_ID,
      tenantId: KWD_TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: KWD_BRANCH_ID,
      tenantId: KWD_TENANT_ID,
      activityId: KWD_BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: SAR_BRANCH_ID,
      tenantId: SAR_TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: SAR_BRANCH_ID,
      tenantId: SAR_TENANT_ID,
      activityId: SAR_BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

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
        branchId: KWD_BRANCH_ID,
        name: 'Main KWD',
        code: 'MAIN-KWD',
        isDefault: true,
      },
      {
        id: SAR_WAREHOUSE_ID,
        tenantId: SAR_TENANT_ID,
        branchId: SAR_BRANCH_ID,
        name: 'Main SAR',
        code: 'MAIN-SAR',
        isDefault: true,
      },
    ])

    await testDb.insert(schema.categories).values({
      id: CATEGORY_ID,
      tenantId: KWD_TENANT_ID,
      name: 'Parts',
    })

    await testDb.insert(schema.items).values([
      {
        id: KWD_ITEM_ID,
        tenantId: KWD_TENANT_ID,
        name: 'KWD Widget',
        sku: 'KWD-W1',
        categoryId: CATEGORY_ID,
        sellingPrice: '10.814',
        costPrice: '0.000',
        trackStock: false,
        trackSerialNumbers: false,
      },
      {
        id: SAR_ITEM_ID,
        tenantId: SAR_TENANT_ID,
        name: 'SAR Widget',
        sku: 'SAR-W1',
        sellingPrice: '10.810',
        costPrice: '0.000',
        trackStock: false,
        trackSerialNumbers: false,
      },
      {
        id: RESTAURANT_ITEM_ID,
        tenantId: KWD_TENANT_ID,
        name: 'Margherita',
        sku: 'KWD-M1',
        categoryId: CATEGORY_ID,
        sellingPrice: '8.500',
        costPrice: '0.000',
        trackStock: false,
        trackSerialNumbers: false,
      },
    ])

    await testDb.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: KWD_TENANT_ID,
      name: 'Credit Customer',
      balance: '0.000',
    })

    // The ledger needs a fiscal year that is open and a set of accounts.
    await testDb.insert(schema.fiscalYears).values({
      id: FISCAL_YEAR_ID,
      tenantId: KWD_TENANT_ID,
      name: '2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })

    await testDb.insert(schema.chartOfAccounts).values([
      {
        id: RECEIVABLE_ACCOUNT_ID,
        tenantId: KWD_TENANT_ID,
        name: 'Accounts Receivable',
        accountNumber: '1100',
        rootType: 'asset',
        accountType: 'receivable',
        currency: 'KWD',
      },
      {
        id: INCOME_ACCOUNT_ID,
        tenantId: KWD_TENANT_ID,
        name: 'Sales Revenue',
        accountNumber: '4100',
        rootType: 'income',
        accountType: 'income_account',
        currency: 'KWD',
      },
      {
        id: CASH_ACCOUNT_ID,
        tenantId: KWD_TENANT_ID,
        name: 'Cash',
        accountNumber: '1200',
        rootType: 'asset',
        accountType: 'cash',
        currency: 'KWD',
      },
      {
        id: TAX_ACCOUNT_ID,
        tenantId: KWD_TENANT_ID,
        name: 'Tax Payable',
        accountNumber: '2200',
        rootType: 'liability',
        accountType: 'tax',
        currency: 'KWD',
      },
    ])

    await testDb.insert(schema.accountingSettings).values({
      id: '17171717-1717-4717-8717-171717171717',
      tenantId: KWD_TENANT_ID,
      defaultReceivableAccountId: RECEIVABLE_ACCOUNT_ID,
      defaultIncomeAccountId: INCOME_ACCOUNT_ID,
      defaultCashAccountId: CASH_ACCOUNT_ID,
      defaultTaxAccountId: TAX_ACCOUNT_ID,
      currentFiscalYearId: FISCAL_YEAR_ID,
      autoPostSales: true,
    })

    const [extras] = await testDb.insert(schema.modifierGroups).values({ tenantId: KWD_TENANT_ID, name: 'Extras' }).returning()
    await testDb.insert(schema.modifiers).values({
      id: '90000000-9999-4999-8999-999999999997', tenantId: KWD_TENANT_ID,
      name: 'Extra cheese', groupId: extras.id, price: '1.235',
    })
    await testDb.insert(schema.modifierGroupItems).values({
      tenantId: KWD_TENANT_ID, modifierGroupId: extras.id, itemId: RESTAURANT_ITEM_ID,
    })
    await testDb.insert(schema.restaurantOrders).values({
      id: RESTAURANT_ORDER_ID,
      tenantId: KWD_TENANT_ID,
      branchId: KWD_BRANCH_ID,
      orderNo: 'ORD-000001',
      status: 'open',
    })

    await testDb.insert(schema.kitchenOrders).values({
      id: KITCHEN_ORDER_ID,
      tenantId: KWD_TENANT_ID,
      restaurantOrderId: RESTAURANT_ORDER_ID,
      status: 'pending',
    })

    await testDb.insert(schema.insuranceEstimates).values({
      id: ESTIMATE_ID,
      tenantId: KWD_TENANT_ID,
      estimateNo: 'EST-000001',
      estimateType: 'direct',
      status: 'rejected',
      revisionNumber: 1,
      originalSubtotal: '1.235',
      originalTaxAmount: '0.185',
      originalTotal: '1.420',
      approvedSubtotal: '1.235',
      approvedTaxAmount: '0.185',
      approvedTotal: '1.420',
    })

    await testDb.insert(schema.insuranceEstimateItems).values({
      id: ESTIMATE_ITEM_ID,
      tenantId: KWD_TENANT_ID,
      estimateId: ESTIMATE_ID,
      itemType: 'service',
      description: 'Panel replacement',
      hours: '2.00',
      rate: '1.235',
      originalAmount: '1.235',
      status: 'pending',
    })

    // The cashier works in an open shift: a sale that takes cash needs one
    // (owner decision A of 2026-12-11).
    await openShiftForCashier()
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

    await testDb.delete(schema.payments)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.sales)
    await testDb.delete(schema.glEntries)
    await testDb.delete(schema.heldSales)
    await testDb.delete(schema.kitchenOrderItems)
    await testDb.delete(schema.restaurantOrderItems)
    await testDb.delete(schema.insuranceEstimateRevisions)
    await testDb
      .update(schema.chartOfAccounts)
      .set({ balance: '0.000' })

    // The revise route rewrites the estimate and its lines, so they go back to the
    // state the revision snapshot is taken from.
    await testDb
      .update(schema.insuranceEstimates)
      .set({
        status: 'rejected',
        revisionNumber: 1,
        originalSubtotal: '1.235',
        originalTaxAmount: '0.185',
        originalTotal: '1.420',
        approvedSubtotal: '1.235',
        approvedTaxAmount: '0.185',
        approvedTotal: '1.420',
      })
      .where(eq(schema.insuranceEstimates.id, ESTIMATE_ID))
    await testDb
      .update(schema.insuranceEstimateItems)
      .set({ status: 'pending', approvedAmount: null, rejectionReason: null, assessorNotes: null })
      .where(eq(schema.insuranceEstimateItems.estimateId, ESTIMATE_ID))
    await testDb
      .update(schema.restaurantOrders)
      .set({ subtotal: '0.000', taxAmount: '0.000', total: '0.000' })
      .where(eq(schema.restaurantOrders.id, RESTAURANT_ORDER_ID))
  })

  it.each(HELD_CART_CASES)(
    'stores the prices of a held %s cart as decimal text',
    async (currency, tenantId, itemId, sentPrice, storedPrice, storedSubtotal) => {
      mockAuthWithCompany.mockResolvedValue(buildSession(tenantId))

      const response = await createHeldSale(
        jsonRequest('http://localhost/api/held-sales', {
          cartItems: [{ itemId, name: 'Widget', quantity: 1, unitPrice: sentPrice, total: sentPrice }],
          subtotal: sentPrice,
        })
      )

      expect(response.status).toBe(200)

      const [stored] = await testDb
        .select()
        .from(schema.heldSales)
        .where(eq(schema.heldSales.tenantId, tenantId))

      const cartItems = stored.cartItems as Array<{ unitPrice: string; total: string }>

      // The price of the line is decimal text at the decimals of the tenant currency,
      // not a number that a reader has to guess the scale of.
      expect(typeof cartItems[0].unitPrice).toBe('string')
      expect(cartItems[0].unitPrice).toBe(storedPrice)
      expect(typeof cartItems[0].total).toBe('string')
      expect(cartItems[0].total).toBe(storedPrice)

      // The subtotal of the row keeps the same amount.
      expect(stored.subtotal).toBe(storedSubtotal)
    }
  )

  it('recalls a held cart with every fil of its prices', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(KWD_TENANT_ID))

    const created = await createHeldSale(
      jsonRequest('http://localhost/api/held-sales', {
        cartItems: [
          { itemId: KWD_ITEM_ID, name: 'Widget', quantity: 1, unitPrice: '1.235', total: '1.235' },
        ],
        subtotal: '1.235',
      }),
    )
    expect(created.status).toBe(200)
    const { id } = (await created.json()) as { id: string }

    // The cart is read back through the endpoint the cashier resumes it from.
    const response = await getHeldSale(
      new NextRequest(`http://localhost/api/held-sales/${id}`),
      { params: Promise.resolve({ id }) },
    )
    expect(response.status).toBe(200)

    const body = (await response.json()) as {
      cartItems: Array<{ unitPrice: string; total: string }>
      subtotal: string
    }

    // The price of the recalled line is the price the cart was held with: a fil is
    // neither dropped nor invented on the way to the screen.
    expect(body.cartItems[0].unitPrice).toBe('1.235')
    expect(body.cartItems[0].total).toBe('1.235')
    expect(body.subtotal).toBe('1.235')

    // The client normalizes the recalled price to the currency's decimals, and it
    // reads the same amount back.
    expect(normalizeCartPrice(body.cartItems[0].unitPrice, 'KWD')).toBe(1.235)
  })

  it.each(BREAKDOWN_SHAPES)(
    'posts a tax breakdown written as %s to the ledger with the same amount',
    async (_shape, amount) => {
      await getTestDb().transaction((tx) =>
        postSaleToGL(tx, KWD_TENANT_ID, {
          saleId: LEDGER_VOUCHER_ID,
          invoiceNumber: 'INV-000001',
          saleDate: '2026-06-01',
          subtotal: 10.999,
          tax: 1.235,
          discount: 0,
          total: 12.234,
          amountPaid: 0,
          creditAmount: 0,
          costOfGoodsSold: 0,
          paymentMethod: 'cash',
          taxBreakdown: breakdownOf([{ amount, accountId: TAX_ACCOUNT_ID }]),
        })
      )

      const rows = await ledgerRows(LEDGER_VOUCHER_ID)

      const taxRow = rows.find((row) => row.accountId === TAX_ACCOUNT_ID)
      expect(taxRow?.credit).toBe('1.235')
      expect(taxRow?.debit).toBe('0.000')

      // The revenue is the total without the tax, to the fil.
      const revenueRow = rows.find((row) => row.accountId === INCOME_ACCOUNT_ID)
      expect(revenueRow?.credit).toBe('10.999')

      const receivableRow = rows.find((row) => row.accountId === RECEIVABLE_ACCOUNT_ID)
      expect(receivableRow?.debit).toBe('12.234')
    }
  )

  it('adds the lines of a tax breakdown that share an account before they reach the ledger', async () => {
    await getTestDb().transaction((tx) =>
      postSaleToGL(tx, KWD_TENANT_ID, {
        saleId: LEDGER_VOUCHER_ID,
        invoiceNumber: 'INV-000002',
        saleDate: '2026-06-01',
        subtotal: 10.235,
        tax: 3.58,
        discount: 0,
        total: 13.815,
        amountPaid: 0,
        creditAmount: 0,
        costOfGoodsSold: 0,
        paymentMethod: 'cash',
        taxBreakdown: breakdownOf([
          { amount: '1.235', accountId: TAX_ACCOUNT_ID },
          { amount: '2.345', accountId: TAX_ACCOUNT_ID },
        ]),
      })
    )

    const rows = await ledgerRows(LEDGER_VOUCHER_ID)

    // One line for the account, holding the sum of the two lines that share it.
    const taxRows = rows.filter((row) => row.accountId === TAX_ACCOUNT_ID)
    expect(taxRows).toHaveLength(1)
    expect(taxRows[0].credit).toBe('3.580')
  })

  it('stores the tax breakdown of a sale line as decimal text', async () => {
    const response = await createSale(
      jsonRequest('http://localhost/api/sales', {
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_ID,
            name: 'KWD Widget',
            quantity: 1,
            unitPrice: 10.814,
            taxRate: 5,
            taxAmount: 0.541,
            taxBreakdown: [
              {
                taxName: 'VAT',
                rate: 5,
                amount: 0.541,
                accountId: TAX_ACCOUNT_ID,
                includedInPrice: false,
              },
            ],
          },
        ],
        paymentMethod: 'cash',
        subtotal: 10.814,
        tax: 0.541,
        taxBreakdown: [
          {
            taxName: 'VAT',
            rate: 5,
            amount: 0.541,
            accountId: TAX_ACCOUNT_ID,
            includedInPrice: false,
          },
        ],
        total: 11.355,
        amountPaid: 11.355,
      })
    )

    expect(response.status).toBe(200)

    const [storedSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, KWD_TENANT_ID))

    const documentBreakdown = storedSale.taxBreakdown as Array<{ amount: string }>
    expect(typeof documentBreakdown[0].amount).toBe('string')
    expect(documentBreakdown[0].amount).toBe('0.541')

    const [storedLine] = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, storedSale.id))

    // The line follows the same rule as the document: the amount is decimal text.
    const lineBreakdown = storedLine.taxBreakdown as Array<{ amount: string }>
    expect(typeof lineBreakdown[0].amount).toBe('string')
    expect(lineBreakdown[0].amount).toBe('0.541')
  })

  it('stores the modifier prices of a restaurant order item as decimal text', async () => {
    const [bill] = await testDb.select().from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, RESTAURANT_ORDER_ID))
    const response = await addRestaurantOrderItem(
      jsonRequest(`http://localhost/api/restaurant-orders/${RESTAURANT_ORDER_ID}/items`, {
        itemId: RESTAURANT_ITEM_ID,
        itemName: 'Margherita',
        quantity: 1,
        unitPrice: '9.735',
        expectedUpdatedAt: bill.updatedAt.toISOString(),
        modifiers: [{ id: '90000000-9999-4999-8999-999999999997', name: 'Extra cheese', price: '1.235' }],
      }),
      { params: Promise.resolve({ id: RESTAURANT_ORDER_ID }) }
    )

    expect(response.status).toBe(200)

    const [storedItem] = await testDb
      .select()
      .from(schema.restaurantOrderItems)
      .where(eq(schema.restaurantOrderItems.orderId, RESTAURANT_ORDER_ID))

    const modifiers = storedItem.modifiers as Array<{ name: string; price: string }>

    // The price of the modifier is decimal text at the decimals of the currency.
    expect(typeof modifiers[0].price).toBe('string')
    expect(modifiers[0].price).toBe('1.235')
    expect(modifiers[0].name).toBe('Extra cheese')
  })

  it('stores the snapshot amounts of an estimate revision as decimal text and reads them back unchanged', async () => {
    const response = await reviseEstimate(
      jsonRequest(`http://localhost/api/insurance-estimates/${ESTIMATE_ID}/revise`, {
        changeReason: 'Price corrected',
      }),
      { params: Promise.resolve({ id: ESTIMATE_ID }) },
    )

    expect(response.status).toBe(200)

    // Every amount of the snapshot is decimal text with the digits of the estimate.
    // A string is never equal to the number 1.235, so a number would fail here.
    const expectedSnapshot = {
      originalSubtotal: '1.235',
      originalTaxAmount: '0.185',
      originalTotal: '1.420',
      approvedSubtotal: '1.235',
      approvedTaxAmount: '0.185',
      approvedTotal: '1.420',
    }
    const expectedItem = { rate: '1.235', originalAmount: '1.235' }

    const [revision] = await testDb
      .select()
      .from(schema.insuranceEstimateRevisions)
      .where(eq(schema.insuranceEstimateRevisions.estimateId, ESTIMATE_ID))

    expect(revision.estimateSnapshot).toMatchObject(expectedSnapshot)
    expect((revision.itemsSnapshot as unknown[])[0]).toMatchObject(expectedItem)

    // The endpoint that shows the revisions returns the same digits.
    const revisionsResponse = await getEstimateRevisions(
      new NextRequest(`http://localhost/api/insurance-estimates/${ESTIMATE_ID}/revisions`),
      { params: Promise.resolve({ id: ESTIMATE_ID }) },
    )
    expect(revisionsResponse.status).toBe(200)

    const revisions = (await revisionsResponse.json()) as Array<{
      estimateSnapshot: unknown
      itemsSnapshot: unknown[]
    }>

    expect(revisions).toHaveLength(1)
    expect(revisions[0].estimateSnapshot).toMatchObject(expectedSnapshot)
    expect(revisions[0].itemsSnapshot[0]).toMatchObject(expectedItem)
  })
})
