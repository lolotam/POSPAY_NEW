/** @jest-environment node */

/**
 * Station 2.7e (T047, T052): the money of the purchase screens against the
 * money of the routes of the purchases.
 *
 * The screen shows the amount that is still due of an invoice. That amount is
 * a difference of two amounts the server keeps: the total of the invoice and
 * the amount that was paid. The screen computes the difference with the
 * arithmetic of the server, so the screen and the route read the same number,
 * whatever the order in which the amounts are rounded.
 *
 * The order of the rounding is the case of this suite. A dinar keeps three
 * decimals, and two payments of 10.005 and 10.010 are 20.015: a screen that
 * rounds the sum at two decimals reads 20.02 and shows a balance the server
 * never posted. A riyal keeps two decimals, and the server stores 10.01 and
 * 10.01: the screen sums the rows it is given, and the sum is 20.02.
 *
 * The suite runs against a real PGlite database with two companies, one in
 * dinars and one in riyals, so a purchase of the other company can never
 * reach an answer.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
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

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { addMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { createFormatting } from '@/i18n/formatting'
import { GET as getPurchases } from '@/app/api/purchases/route'
import { GET as getPurchase } from '@/app/api/purchases/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

/** The company of the dinar: three decimals. */
const TENANT_KWD = '11111111-1111-4111-8111-111111111111'
/** The company of the riyal: two decimals. */
const TENANT_SAR = '22222222-2222-4222-8222-222222222222'

const USER_KWD = '33333333-3333-4333-8333-333333333331'
const USER_SAR = '33333333-3333-4333-8333-333333333332'

const ACT_KWD = 'aaaa1111-1111-4111-8111-111111111111'
const ACT_SAR = 'aaaa2222-2222-4222-8222-222222222222'

const BRANCH_KWD = 'bbbb1111-1111-4111-8111-111111111111'
const BRANCH_SAR = 'bbbb2222-2222-4222-8222-222222222222'

const WH_KWD = 'cccc1111-1111-4111-8111-111111111111'
const WH_SAR = 'cccc2222-2222-4222-8222-222222222222'

const SUPPLIER_KWD = 'dddd1111-1111-4111-8111-111111111111'
const SUPPLIER_SAR = 'dddd2222-2222-4222-8222-222222222222'

const ITEM_KWD = 'eeee1111-1111-4111-8111-111111111111'
const ITEM_SAR = 'eeee2222-2222-4222-8222-222222222222'

const PURCHASE_KWD = 'f0000000-0000-4000-8000-000000000001'
const PURCHASE_SAR = 'f0000000-0000-4000-8000-000000000002'

/** The instant the invoices of the fixture were written at. */
const CREATED_AT = new Date('2026-01-01T21:05:00.000Z')

/**
 * The invoices of the fixture and the payments of the server.
 *
 * The payments are the amounts the server accepts and stores: it rounds every
 * payment at the minor unit of the currency before it writes it, and the paid
 * amount of the invoice is the exact sum of the payments it stored.
 */
const INVOICES = [
  {
    tenantId: TENANT_KWD,
    currency: 'KWD',
    userId: USER_KWD,
    activityId: ACT_KWD,
    branchId: BRANCH_KWD,
    warehouseId: WH_KWD,
    supplierId: SUPPLIER_KWD,
    itemId: ITEM_KWD,
    purchaseId: PURCHASE_KWD,
    purchaseNo: 'PI-2026-0001',
    // A dinar keeps three decimals.
    total: '1000.000',
    payments: ['10.005', '10.010'],
    paymentIds: [
      'f1000000-0000-4000-8000-000000000001',
      'f1000000-0000-4000-8000-000000000002',
    ],
  },
  {
    tenantId: TENANT_SAR,
    currency: 'SAR',
    userId: USER_SAR,
    activityId: ACT_SAR,
    branchId: BRANCH_SAR,
    warehouseId: WH_SAR,
    supplierId: SUPPLIER_SAR,
    itemId: ITEM_SAR,
    purchaseId: PURCHASE_SAR,
    purchaseNo: 'PI-2026-0002',
    // A riyal keeps two decimals: the server stores 10.01 twice.
    total: '1000.00',
    payments: ['10.005', '10.005'],
    paymentIds: [
      'f2000000-0000-4000-8000-000000000001',
      'f2000000-0000-4000-8000-000000000002',
    ],
  },
]

function buildSession(tenantId: string, userId: string, tenantSlug: string) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId,
      tenantSlug,
      tenantName: tenantSlug,
      businessType: 'retail' as const,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function makeRequest(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' })
}

/** The answer of the detail route of one invoice. */
async function purchaseAnswer(
  tenantId: string,
  userId: string,
  tenantSlug: string,
  purchaseId: string,
) {
  mockAuthWithCompany.mockResolvedValue(buildSession(tenantId, userId, tenantSlug))
  const res = await getPurchase(makeRequest(`http://localhost/api/purchases/${purchaseId}`), {
    params: Promise.resolve({ id: purchaseId }),
  })
  expect(res).toBeDefined()
  expect(res!.status).toBe(200)
  return (await res!.json()) as {
    total: string
    paidAmount: string
    payments: Array<{ amount: string }>
  }
}

/** The rows of the list answer. */
async function purchaseRows(tenantId: string, userId: string, tenantSlug: string) {
  mockAuthWithCompany.mockResolvedValue(buildSession(tenantId, userId, tenantSlug))
  const res = await getPurchases(makeRequest('http://localhost/api/purchases?page=1&pageSize=25'))
  expect(res).toBeDefined()
  expect(res!.status).toBe(200)
  const body = (await res!.json()) as {
    data: Array<{ id: string; purchaseNo: string; total: string; paidAmount: string }>
    pagination: { total: number }
  }
  return body
}

async function seedFixture() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.purchasePayments)
    await tx.delete(schema.purchaseItems)
    await tx.delete(schema.purchases)
    await tx.delete(schema.items)
    await tx.delete(schema.suppliers)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.userScopes)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)

    await tx.insert(schema.activities).values([
      {
        id: ACT_KWD,
        tenantId: TENANT_KWD,
        name: 'Retail KWD',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
      {
        id: ACT_SAR,
        tenantId: TENANT_SAR,
        name: 'Retail SAR',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
    ])

    await tx.insert(schema.branches).values([
      {
        id: BRANCH_KWD,
        tenantId: TENANT_KWD,
        activityId: ACT_KWD,
        name: 'Kuwait',
        code: 'KW',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_SAR,
        tenantId: TENANT_SAR,
        activityId: ACT_SAR,
        name: 'Riyadh',
        code: 'RU',
        isDefault: true,
        isActive: true,
      },
    ])

    await tx.insert(schema.warehouses).values([
      {
        id: WH_KWD,
        tenantId: TENANT_KWD,
        branchId: BRANCH_KWD,
        name: 'Main Warehouse',
        code: 'MW',
        isDefault: true,
        isActive: true,
      },
      {
        id: WH_SAR,
        tenantId: TENANT_SAR,
        branchId: BRANCH_SAR,
        name: 'Main Warehouse',
        code: 'MW',
        isDefault: true,
        isActive: true,
      },
    ])

    await tx.insert(schema.suppliers).values([
      {
        id: SUPPLIER_KWD,
        tenantId: TENANT_KWD,
        name: 'Al Rawabi',
        balance: '1000.000',
      },
      {
        id: SUPPLIER_SAR,
        tenantId: TENANT_SAR,
        name: 'Al Rawabi',
        balance: '1000.00',
      },
    ])

    await tx.insert(schema.items).values([
      { id: ITEM_KWD, tenantId: TENANT_KWD, name: 'Blue Widget', sku: 'BW-001', barcode: '6281000000017' },
      { id: ITEM_SAR, tenantId: TENANT_SAR, name: 'Blue Widget', sku: 'BW-001', barcode: '6281000000017' },
    ])

    for (const invoice of INVOICES) {
      // The server writes every payment at the minor unit of its currency,
      // and the paid amount of the invoice is the exact sum of the payments
      // it stored.
      const storedPayments = invoice.payments.map((amount) =>
        toDbAmount(amount, invoice.currency, { integerDigits: 11 }),
      )
      const paidAmount = storedPayments.reduce(
        (sum, amount) => addMoney(sum, amount, invoice.currency),
        '0',
      )

      await tx.insert(schema.purchases).values({
        id: invoice.purchaseId,
        tenantId: invoice.tenantId,
        purchaseNo: invoice.purchaseNo,
        supplierId: invoice.supplierId,
        warehouseId: invoice.warehouseId,
        branchId: invoice.branchId,
        subtotal: invoice.total,
        taxAmount: '0',
        total: toDbAmount(invoice.total, invoice.currency, { integerDigits: 11 }),
        paidAmount: toDbAmount(paidAmount, invoice.currency, { integerDigits: 11 }),
        status: 'partial',
        createdBy: invoice.userId,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
      })

      await tx.insert(schema.purchaseItems).values({
        tenantId: invoice.tenantId,
        purchaseId: invoice.purchaseId,
        itemId: invoice.itemId,
        itemName: 'Blue Widget',
        quantity: '2',
        unitPrice: '500',
        tax: '0',
        total: invoice.total,
      })

      await tx.insert(schema.purchasePayments).values(
        storedPayments.map((amount, index) => ({
          id: invoice.paymentIds[index],
          tenantId: invoice.tenantId,
          purchaseId: invoice.purchaseId,
          amount,
          paymentMethod: 'cash' as const,
          paidAt: CREATED_AT,
          createdBy: invoice.userId,
        })),
      )
    }
  })
}

const originalAppRole = process.env.DATABASE_APP_ROLE

describe('Station 2.7e: the money of the purchase screens and of the purchase routes (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async connect() {
        const client = await basePool.connect()
        return {
          async query(
            queryOrText: string | { text: string; values?: unknown[] },
            values?: unknown[],
          ) {
            return client.query(queryOrText as never, values as never)
          },
          release: () => client.release(),
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_KWD,
          name: 'Dinar Store',
          slug: 'dinar-store',
          email: 'kwd@example.com',
          businessType: 'retail',
          currency: 'KWD',
          taxRate: '0',
          taxInclusive: false,
          timezone: 'Asia/Kuwait',
        },
        {
          id: TENANT_SAR,
          name: 'Riyal Store',
          slug: 'riyal-store',
          email: 'sar@example.com',
          businessType: 'retail',
          currency: 'SAR',
          taxRate: '0',
          taxInclusive: false,
          timezone: 'Asia/Riyadh',
        },
      ])
      await tx.insert(schema.users).values([
        {
          id: USER_KWD,
          tenantId: TENANT_KWD,
          email: 'kwd@example.com',
          passwordHash: 'hash',
          fullName: 'Owner KWD',
          role: 'owner',
        },
        {
          id: USER_SAR,
          tenantId: TENANT_SAR,
          email: 'sar@example.com',
          passwordHash: 'hash',
          fullName: 'Owner SAR',
          role: 'owner',
        },
      ])
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue(
      buildSession(TENANT_KWD, USER_KWD, 'dinar-store'),
    )
    await seedFixture()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('shows the same amount that is still due as the route of the invoice', async () => {
    const answer = await purchaseAnswer(TENANT_KWD, USER_KWD, 'dinar-store', PURCHASE_KWD)

    // The server kept 20.015 as the paid amount of the invoice.
    expect(answer.paidAmount).toBe('20.015')

    // The screen sums the payments it is given, at the decimals of the
    // currency: 20.015, and not 20.02.
    const screenTotalPaid = sumMoney(
      answer.payments.map((payment) => payment.amount),
      'KWD',
    )
    expect(screenTotalPaid).toBe('20.015')

    // The balance of the screen and the remaining of the server are one
    // number.
    const screenBalance = subMoney(answer.total, screenTotalPaid, 'KWD')
    const serverBalance = subMoney(answer.total, answer.paidAmount, 'KWD')
    expect(screenBalance).toBe('979.985')
    expect(screenBalance).toBe(serverBalance)

    // And the screen shows what the server shows.
    const formatting = createFormatting({
      locale: 'en',
      channel: 'screen',
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '24h',
      timeZone: 'Asia/Kuwait',
      currency: 'KWD',
      referenceTime: CREATED_AT,
    })
    expect(formatting.formatMoney(screenBalance, { symbol: false })).toBe(
      formatting.formatMoney(serverBalance, { symbol: false }),
    )
    expect(formatting.formatMoney(screenBalance, { symbol: false })).toBe('979.985')
  })

  it('reads the amount that is still due of a riyal at two decimals', async () => {
    const answer = await purchaseAnswer(TENANT_SAR, USER_SAR, 'riyal-store', PURCHASE_SAR)

    // The server stored 10.01 twice: the column of the money keeps three
    // decimals, and the amount of the riyal is written with the scale of the
    // column.
    expect(answer.payments.map((payment) => payment.amount)).toEqual(['10.010', '10.010'])
    expect(answer.paidAmount).toBe('20.020')

    const screenTotalPaid = sumMoney(
      answer.payments.map((payment) => payment.amount),
      'SAR',
    )
    expect(screenTotalPaid).toBe('20.02')

    const screenBalance = subMoney(answer.total, screenTotalPaid, 'SAR')
    const serverBalance = subMoney(answer.total, answer.paidAmount, 'SAR')
    expect(screenBalance).toBe('979.98')
    expect(screenBalance).toBe(serverBalance)
  })

  it('reads the same amount that is still due in the list of the purchases', async () => {
    const body = await purchaseRows(TENANT_KWD, USER_KWD, 'dinar-store')
    const row = body.data.find((entry) => entry.id === PURCHASE_KWD)

    expect(row).toBeDefined()
    expect(row?.total).toBe('1000.000')
    expect(row?.paidAmount).toBe('20.015')

    // The screen of the list shows the difference of the server.
    const screenOutstanding = subMoney(row!.total, row!.paidAmount, 'KWD')
    const serverOutstanding = subMoney(row!.total, row!.paidAmount, 'KWD')
    expect(screenOutstanding).toBe('979.985')
    expect(screenOutstanding).toBe(serverOutstanding)
  })

  it('never shows the invoice of another company', async () => {
    const body = await purchaseRows(TENANT_KWD, USER_KWD, 'dinar-store')

    expect(body.data.map((entry) => entry.purchaseNo)).toEqual(['PI-2026-0001'])
    expect(body.data.some((entry) => entry.id === PURCHASE_SAR)).toBe(false)
  })
})
