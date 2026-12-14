/** @jest-environment node */

/**
 * Station 2.7e (T051): the money of the screen of a stock take and the money
 * of the route of the same stock take.
 *
 * The value of a variance is money: it is the difference of the quantity times
 * the cost of the item. The screen computes it while the person counts, and
 * the server computes it again when it stores the count, so the two have to
 * be one number. The screen therefore asks the money module for the product,
 * and it asks it in the same order the server asks it in: the cost is written
 * at the decimals of the currency first, and the product is rounded once.
 *
 * The order of the rounding is the case of this suite. A riyal keeps two
 * decimals, and a cost of 0.125 is a cost of 0.13: the server stores 0.26
 * for a variance of two, and a screen that multiplied the stored cost
 * without writing it at the decimals of the currency would show 0.25.
 *
 * The suite runs against a real PGlite database with two companies, one in
 * dinars and one in riyals, so a count of the other company can never reach
 * an answer.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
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
import { mulMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { createFormatting } from '@/i18n/formatting'
import { PUT as putStockTakeItems } from '@/app/api/stock-takes/[id]/items/route'
import { GET as getStockTake } from '@/app/api/stock-takes/[id]/route'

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

const ITEM_KWD = 'eeee1111-1111-4111-8111-111111111111'
const ITEM_SAR = 'eeee2222-2222-4222-8222-222222222222'

const TAKE_KWD = 'f0000000-0000-4000-8000-000000000001'
const TAKE_SAR = 'f0000000-0000-4000-8000-000000000002'

const ROW_KWD_1 = 'f1000000-0000-4000-8000-000000000001'
const ROW_KWD_2 = 'f1000000-0000-4000-8000-000000000002'
const ROW_SAR_1 = 'f2000000-0000-4000-8000-000000000001'
const ROW_SAR_2 = 'f2000000-0000-4000-8000-000000000002'

/** The instant the counts of the fixture were written at. */
const CREATED_AT = new Date('2026-01-01T21:05:00.000Z')

/**
 * The rows of the two counts.
 *
 * The count of the dinar holds a wide cost and a fractional variance. The
 * count of the riyal holds a cost of three decimals: the riyal writes it at
 * two, and the product of the server follows.
 */
const ROWS = {
  kwd: [
    {
      id: ROW_KWD_1,
      tenantId: TENANT_KWD,
      stockTakeId: TAKE_KWD,
      itemId: ITEM_KWD,
      itemName: 'Blue Widget',
      expectedQuantity: '10.000',
      costPrice: '0.987',
      countedQuantity: '12.500',
    },
    {
      id: ROW_KWD_2,
      tenantId: TENANT_KWD,
      stockTakeId: TAKE_KWD,
      itemId: ITEM_KWD,
      itemName: 'Blue Widget',
      expectedQuantity: '5.000',
      costPrice: '1.000',
      countedQuantity: '3.000',
    },
  ],
  sar: [
    {
      id: ROW_SAR_1,
      tenantId: TENANT_SAR,
      stockTakeId: TAKE_SAR,
      itemId: ITEM_SAR,
      itemName: 'Blue Widget',
      expectedQuantity: '10.000',
      costPrice: '0.125',
      countedQuantity: '12.000',
    },
    {
      id: ROW_SAR_2,
      tenantId: TENANT_SAR,
      stockTakeId: TAKE_SAR,
      itemId: ITEM_SAR,
      itemName: 'Blue Widget',
      expectedQuantity: '4.000',
      costPrice: '2.500',
      countedQuantity: '4.000',
    },
  ],
}

/** The currencies the money of the screen is read in. */
const CURRENCIES = ['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR'] as const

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

async function seedFixture() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.stockTakeItems)
    await tx.delete(schema.stockTakes)
    await tx.delete(schema.items)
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

    await tx.insert(schema.items).values([
      {
        id: ITEM_KWD,
        tenantId: TENANT_KWD,
        name: 'Blue Widget',
        sku: 'BW-001',
        barcode: '6281000000017',
      },
      {
        id: ITEM_SAR,
        tenantId: TENANT_SAR,
        name: 'Blue Widget',
        sku: 'BW-001',
        barcode: '6281000000017',
      },
    ])

    await tx.insert(schema.stockTakes).values([
      {
        id: TAKE_KWD,
        tenantId: TENANT_KWD,
        countNo: 'SC-2026-0001',
        warehouseId: WH_KWD,
        status: 'in_progress',
        countType: 'full',
        totalItems: 2,
        createdBy: USER_KWD,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
      },
      {
        id: TAKE_SAR,
        tenantId: TENANT_SAR,
        countNo: 'SC-2026-0002',
        warehouseId: WH_SAR,
        status: 'in_progress',
        countType: 'full',
        totalItems: 2,
        createdBy: USER_SAR,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
      },
    ])

    await tx.insert(schema.stockTakeItems).values(
      [...ROWS.kwd, ...ROWS.sar].map((row) => ({
        id: row.id,
        tenantId: row.tenantId,
        stockTakeId: row.stockTakeId,
        itemId: row.itemId,
        itemName: row.itemName,
        expectedQuantity: row.expectedQuantity,
        countedQuantity: row.countedQuantity,
        costPrice: row.costPrice,
      })),
    )
  })
}

/** Writes the currency of a company, so the route reads it. */
async function setCurrency(tenantId: string, currency: string) {
  await withoutTenant(async (tx) => {
    await tx
      .update(schema.tenants)
      .set({ currency })
      .where(eq(schema.tenants.id, tenantId))
  })
}

/**
 * The value of the screen of one row, computed the way the screen computes
 * it: the difference of the quantity times the cost of the item, the cost
 * written at the decimals of the currency first, and the product rounded
 * once.
 */
function screenVarianceValue(
  expectedQuantity: string,
  countedQuantity: string,
  costPrice: string,
  currency: string,
): string {
  const expectedQty = parseFloat(expectedQuantity)
  const countedQty = parseFloat(countedQuantity)
  const variance = countedQty - expectedQty

  return mulMoney(variance, moneyText(costPrice, currency), currency)
}

const originalAppRole = process.env.DATABASE_APP_ROLE

describe('Station 2.7e: the money of the screen of a stock take and of its route (PGlite)', () => {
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

  it('stores the value of the variance the screen shows, in every currency', async () => {
    for (const currency of CURRENCIES) {
      await setCurrency(TENANT_KWD, currency)
      mockAuthWithCompany.mockResolvedValue(
        buildSession(TENANT_KWD, USER_KWD, 'dinar-store'),
      )

      const put = await putStockTakeItems(
        new NextRequest(`http://localhost/api/stock-takes/${TAKE_KWD}/items`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: [
              { itemId: ROW_KWD_1, countedQuantity: 12.5 },
              { itemId: ROW_KWD_2, countedQuantity: 3 },
            ],
          }),
        }),
        { params: Promise.resolve({ id: TAKE_KWD }) },
      )
      expect(put?.status).toBe(200)

      const res = await getStockTake(
        new NextRequest(`http://localhost/api/stock-takes/${TAKE_KWD}`),
        { params: Promise.resolve({ id: TAKE_KWD }) },
      )
      expect(res.status).toBe(200)

      const answer = (await res.json()) as {
        items: Array<{
          id: string
          expectedQuantity: string
          countedQuantity: string | null
          costPrice: string
          varianceValue: string | null
        }>
        totalVarianceValue: string
      }

      const formatting = createFormatting({
        locale: 'en',
        channel: 'screen',
        dateFormat: 'DD/MM/YYYY',
        timeFormat: '24h',
        timeZone: 'Asia/Kuwait',
        currency,
        referenceTime: CREATED_AT,
      })

      for (const row of ROWS.kwd) {
        const stored = answer.items.find((entry) => entry.id === row.id)
        expect(stored).toBeDefined()

        const screenValue = screenVarianceValue(
          row.expectedQuantity,
          row.countedQuantity,
          row.costPrice,
          currency,
        )

        // The number of the screen and the number of the server are one. The
        // column of the money keeps three decimals whatever the currency is,
        // so the two are compared as amounts and not as texts.
        expect(moneyText(stored!.varianceValue ?? '0', currency)).toBe(screenValue)

        // And the screen shows what the server shows.
        expect(
          formatting.formatMoney(screenValue, { symbol: false }),
        ).toBe(
          formatting.formatMoney(moneyText(stored!.varianceValue ?? '0', currency), {
            symbol: false,
          }),
        )
      }

      // The total of the screen is the sum of the values of its rows.
      const screenTotal = sumMoney(
        answer.items.map((entry) => entry.varianceValue ?? '0'),
        currency,
      )
      expect(screenTotal).toBe(moneyText(answer.totalVarianceValue, currency))
    }
  })

  it('writes the cost of a riyal at two decimals before it multiplies it', async () => {
    await setCurrency(TENANT_SAR, 'SAR')
    mockAuthWithCompany.mockResolvedValue(
      buildSession(TENANT_SAR, USER_SAR, 'riyal-store'),
    )

    const put = await putStockTakeItems(
      new NextRequest(`http://localhost/api/stock-takes/${TAKE_SAR}/items`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            { itemId: ROW_SAR_1, countedQuantity: 12 },
            { itemId: ROW_SAR_2, countedQuantity: 4 },
          ],
        }),
      }),
      { params: Promise.resolve({ id: TAKE_SAR }) },
    )
    expect(put?.status).toBe(200)

    const res = await getStockTake(
      new NextRequest(`http://localhost/api/stock-takes/${TAKE_SAR}`),
      { params: Promise.resolve({ id: TAKE_SAR }) },
    )
    expect(res.status).toBe(200)

    const answer = (await res.json()) as {
      items: Array<{
        id: string
        expectedQuantity: string
        countedQuantity: string | null
        costPrice: string
        varianceValue: string | null
      }>
      totalVarianceValue: string
    }

    const first = answer.items.find((entry) => entry.id === ROW_SAR_1)
    expect(first).toBeDefined()

    // A cost of 0.125 is a cost of 0.13 for a riyal: the server writes the
    // cost at the decimals of the currency before it multiplies it.
    expect(moneyText(first!.costPrice ?? '0', 'SAR')).toBe('0.13')
    expect(moneyText(first!.varianceValue ?? '0', 'SAR')).toBe('0.26')

    const screenValue = screenVarianceValue(
      first!.expectedQuantity,
      first!.countedQuantity!,
      first!.costPrice,
      'SAR',
    )
    expect(screenValue).toBe(moneyText(first!.varianceValue ?? '0', 'SAR'))

    // The total of the screen is the sum of the values the server stored.
    const screenTotal = sumMoney(
      answer.items.map((entry) => entry.varianceValue ?? '0'),
      'SAR',
    )
    expect(screenTotal).toBe(moneyText(answer.totalVarianceValue, 'SAR'))
  })

  it('never lets a count of another company reach an answer', async () => {
    await setCurrency(TENANT_KWD, 'KWD')
    mockAuthWithCompany.mockResolvedValue(
      buildSession(TENANT_SAR, USER_SAR, 'riyal-store'),
    )

    const res = await getStockTake(
      new NextRequest(`http://localhost/api/stock-takes/${TAKE_KWD}`),
      { params: Promise.resolve({ id: TAKE_KWD }) },
    )

    expect(res.status).toBe(404)
  })
})
