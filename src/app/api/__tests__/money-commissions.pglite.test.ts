/** @jest-environment node */

/**
 * PR 5: a commission keeps every fil of the line it is calculated on, and the summary
 * of the commission list is the sum of its rows (FR-010..FR-015, FR-019, FR-021,
 * SC-003, SC-007).
 *
 * The amounts are the ones two decimals cannot hold: 10.999 KWD, 1.235 KWD and a
 * fixed commission of 0.005 KWD. Every amount is read back from the database, because
 * that is where a fil is lost or invented.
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
const KWD_USER_ID = '33333333-3333-4333-8333-333333333333'
const KWD_SECOND_USER_ID = '44444444-4444-4444-8444-444444444444'
const SAR_USER_ID = '55555555-5555-4555-8555-555555555555'
const KWD_ITEM_ID = '66666666-6666-4666-8666-666666666666'
const KWD_OTHER_ITEM_ID = '77777777-7777-4777-8777-777777777777'
const SAR_ITEM_ID = '88888888-8888-4888-8888-888888888888'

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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

// Station 1.9b: the commission routes ask for the branch scope of the request
// inside the tenant callback. This test mocks `withTenant`, so no scope is
// ever loaded; the company scope is the answer of a company user.
jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { sumMoney } from '@/lib/money'
import { authWithCompany } from '@/lib/auth'
import { POST as calculateCommission } from '@/app/api/commissions/calculate/route'
import { GET as listCommissions } from '@/app/api/commissions/route'
import { POST as createCommissionRate } from '@/app/api/commission-rates/route'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

// Station 1.8: the branch of the company that the fixtures below use.
const KWD_BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const SAR_BRANCH_ID = 'b0000000-0000-4000-8000-000000000002'

const mockAuthWithCompany = authWithCompany as jest.Mock

function buildSession(tenantId: string) {
  return {
    user: {
      id: KWD_USER_ID,
      accountId: null,
      email: 'commission@example.com',
      name: 'Commission Owner',
      role: 'owner',
      tenantId,
      tenantSlug: 'commission-store',
      tenantName: 'Commission Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function postRequest(url: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

type SaleLine = { itemId: string; itemName: string; unitPrice: string; total: string }

/** The branch of the company of a tenant (station 1.8: every sale is stamped). */
function branchOf(tenantId: string): string {
  return tenantId === SAR_TENANT_ID ? SAR_BRANCH_ID : KWD_BRANCH_ID
}

/** A sale with its stored lines; the total of the sale is the sum of the lines. */
async function seedSale(
  tenantId: string,
  currency: string,
  invoiceNo: string,
  lines: SaleLine[],
) {
  const saleTotal = sumMoney(
    lines.map((line) => line.total),
    currency,
  )

  const [sale] = await testDb
    .insert(schema.sales)
    .values({
      tenantId,
      // Station 1.8: the sale carries the branch of its company.
      branchId: branchOf(tenantId),
      invoiceNo,
      subtotal: saleTotal,
      total: saleTotal,
      paidAmount: saleTotal,
      status: 'completed',
    })
    .returning()

  await testDb.insert(schema.saleItems).values(
    lines.map((line) => ({
      tenantId,
      saleId: sale.id,
      itemId: line.itemId,
      itemName: line.itemName,
      quantity: '1',
      unitPrice: line.unitPrice,
      total: line.total,
    })),
  )

  return sale
}

/** The default rate of a user: no service type, no category. */
async function seedUserRate(
  tenantId: string,
  userId: string,
  rate: string,
  rateType: 'percentage' | 'fixed',
) {
  await testDb.insert(schema.commissionRates).values({
    tenantId,
    userId,
    rate,
    rateType,
    isActive: true,
  })
}

describe('a commission keeps every fil of the line it is calculated on (PGlite)', () => {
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

    await testDb.insert(schema.tenants).values([
      {
        id: KWD_TENANT_ID,
        name: 'Commission Store KWD',
        slug: 'commission-store-kwd',
        email: 'commission-kwd@example.com',
        currency: 'KWD',
      },
      {
        id: SAR_TENANT_ID,
        name: 'Commission Store SAR',
        slug: 'commission-store-sar',
        email: 'commission-sar@example.com',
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


    await testDb.insert(schema.users).values([
      {
        id: KWD_USER_ID,
        tenantId: KWD_TENANT_ID,
        email: 'commission@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Commission Owner',
        role: 'owner',
      },
      {
        id: KWD_SECOND_USER_ID,
        tenantId: KWD_TENANT_ID,
        email: 'commission-second@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Second Owner',
        role: 'owner',
      },
      {
        id: SAR_USER_ID,
        tenantId: SAR_TENANT_ID,
        email: 'commission-sar-user@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'SAR Owner',
        role: 'owner',
      },
    ])

    await testDb.insert(schema.items).values([
      {
        id: KWD_ITEM_ID,
        tenantId: KWD_TENANT_ID,
        name: 'KWD Item 1',
        sku: 'KWD-COM-1',
        sellingPrice: '1000.000',
        costPrice: '0.001',
        trackStock: false,
      },
      {
        id: KWD_OTHER_ITEM_ID,
        tenantId: KWD_TENANT_ID,
        name: 'KWD Item 2',
        sku: 'KWD-COM-2',
        sellingPrice: '1.235',
        costPrice: '0.001',
        trackStock: false,
      },
      {
        id: SAR_ITEM_ID,
        tenantId: SAR_TENANT_ID,
        name: 'SAR Item 1',
        sku: 'SAR-COM-1',
        sellingPrice: '10.999',
        costPrice: '0.001',
        trackStock: false,
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession(KWD_TENANT_ID))

    // The tables are cleared in foreign key order.
    await testDb.delete(schema.commissions)
    await testDb.delete(schema.commissionRates)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.sales)
  })

  it.each([
    {
      // SC-007 and the expected outcomes of the quickstart: 5 % of 500 KWD of
      // qualifying sales is 25.000 KWD exactly.
      scenario: 'a sale of 500.000 KWD at 5 %',
      lineTotal: '500.000',
      expectedAmount: '500.000',
      expectedRate: '5.000',
      expectedCommission: '25.000',
    },
    {
      // The whole line is commissionable here: the 500 KWD threshold of User Story 4
      // is applied by the payroll flow, which passes the qualifying base on.
      scenario: 'a sale of 1000.000 KWD at 5 %',
      lineTotal: '1000.000',
      expectedAmount: '1000.000',
      expectedRate: '5.000',
      expectedCommission: '50.000',
    },
    {
      // 5 % of 1.235 is 0.06175: three decimals keep 0.062, two would give 0.06.
      scenario: 'a line of 1.235 KWD at 5 %',
      lineTotal: '1.235',
      expectedAmount: '1.235',
      expectedRate: '5.000',
      expectedCommission: '0.062',
    },
  ])(
    'stores the commission of $scenario as $expectedCommission',
    async ({ lineTotal, expectedAmount, expectedRate, expectedCommission }) => {
      const sale = await seedSale(KWD_TENANT_ID, 'KWD', `INV-${lineTotal}`, [
        {
          itemId: KWD_ITEM_ID,
          itemName: 'KWD Item 1',
          unitPrice: lineTotal,
          total: lineTotal,
        },
      ])
      await seedUserRate(KWD_TENANT_ID, KWD_USER_ID, '5', 'percentage')

      const response = await calculateCommission(
        postRequest('http://localhost/api/commissions/calculate', {
          userId: KWD_USER_ID,
          saleId: sale.id,
        })
      )

      expect(response.status).toBe(200)
      const body = (await response.json()) as {
        totalCommission: number
        calculations: Array<{ commissionAmount: number }>
      }
      expect(body.calculations).toHaveLength(1)
      expect(body.calculations[0].commissionAmount).toBe(Number(expectedCommission))
      expect(body.totalCommission).toBe(Number(expectedCommission))

      const [stored] = await testDb
        .select()
        .from(schema.commissions)
        .where(eq(schema.commissions.saleId, sale.id))
      expect(stored.commissionAmount).toBe(expectedCommission)
      expect(stored.amount).toBe(expectedAmount)
      expect(stored.rate).toBe(expectedRate)
      expect(stored.rateType).toBe('percentage')
    },
  )

  it('rounds the commission of a two-decimal tenant at its own two decimals', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(SAR_TENANT_ID))

    const sale = await seedSale(SAR_TENANT_ID, 'SAR', 'INV-SAR-1', [
      {
        itemId: SAR_ITEM_ID,
        itemName: 'SAR Item 1',
        unitPrice: '1.235',
        total: '1.235',
      },
    ])
    await seedUserRate(SAR_TENANT_ID, SAR_USER_ID, '5', 'percentage')

    const response = await calculateCommission(
      postRequest('http://localhost/api/commissions/calculate', {
        userId: SAR_USER_ID,
        saleId: sale.id,
      })
    )

    expect(response.status).toBe(200)

    const [stored] = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.saleId, sale.id))

    // The value has the two decimals of the riyal, the column always holds three:
    // 5 % of 1.24 is 0.062, which the riyal holds as 0.06. A KWD tenant keeps 0.062.
    expect(stored.commissionAmount).toBe('0.060')
    // The base is read at the two decimals of the riyal: 1.235 is 1.24 there.
    expect(stored.amount).toBe('1.240')
  })

  it('adds the commissions of the lines of a sale up to the total of the response', async () => {
    const sale = await seedSale(KWD_TENANT_ID, 'KWD', 'INV-TWO-LINES', [
      {
        itemId: KWD_ITEM_ID,
        itemName: 'KWD Item 1',
        unitPrice: '10.999',
        total: '10.999',
      },
      {
        itemId: KWD_OTHER_ITEM_ID,
        itemName: 'KWD Item 2',
        unitPrice: '1.235',
        total: '1.235',
      },
    ])
    await seedUserRate(KWD_TENANT_ID, KWD_USER_ID, '5', 'percentage')

    const response = await calculateCommission(
      postRequest('http://localhost/api/commissions/calculate', {
        userId: KWD_USER_ID,
        saleId: sale.id,
      })
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as { totalCommission: number }

    const stored = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.saleId, sale.id))

    const byItem = stored
      .map((row) => `${row.itemName} ${row.commissionAmount}`)
      .sort()
    expect(byItem).toEqual(['KWD Item 1 0.550', 'KWD Item 2 0.062'])
    expect(sumMoney(stored.map((row) => row.commissionAmount), 'KWD')).toBe('0.612')
    expect(body.totalCommission).toBe(0.612)
  })

  it('pays a fixed commission as the rate itself, whatever the amount is', async () => {
    await seedUserRate(KWD_TENANT_ID, KWD_USER_ID, '0.005', 'fixed')

    const bigSale = await seedSale(KWD_TENANT_ID, 'KWD', 'INV-FIXED-BIG', [
      {
        itemId: KWD_ITEM_ID,
        itemName: 'KWD Item 1',
        unitPrice: '1000.000',
        total: '1000.000',
      },
    ])
    const smallSale = await seedSale(KWD_TENANT_ID, 'KWD', 'INV-FIXED-SMALL', [
      {
        itemId: KWD_OTHER_ITEM_ID,
        itemName: 'KWD Item 2',
        unitPrice: '10.999',
        total: '10.999',
      },
    ])

    for (const sale of [bigSale, smallSale]) {
      const response = await calculateCommission(
        postRequest('http://localhost/api/commissions/calculate', {
          userId: KWD_USER_ID,
          saleId: sale.id,
        })
      )
      expect(response.status).toBe(200)
    }

    const stored = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.tenantId, KWD_TENANT_ID))

    expect(stored.map((row) => row.commissionAmount).sort()).toEqual(['0.005', '0.005'])
    for (const row of stored) {
      expect(row.rate).toBe('0.005')
      expect(row.rateType).toBe('fixed')
    }
  })

  it('reports the sum of the commission rows as the summary of the list', async () => {
    await seedUserRate(KWD_TENANT_ID, KWD_USER_ID, '5', 'percentage')

    const firstSale = await seedSale(KWD_TENANT_ID, 'KWD', 'INV-SUMMARY-1', [
      {
        itemId: KWD_ITEM_ID,
        itemName: 'KWD Item 1',
        unitPrice: '10.999',
        total: '10.999',
      },
    ])
    const secondSale = await seedSale(KWD_TENANT_ID, 'KWD', 'INV-SUMMARY-2', [
      {
        itemId: KWD_OTHER_ITEM_ID,
        itemName: 'KWD Item 2',
        unitPrice: '1.235',
        total: '1.235',
      },
    ])

    for (const sale of [firstSale, secondSale]) {
      const response = await calculateCommission(
        postRequest('http://localhost/api/commissions/calculate', {
          userId: KWD_USER_ID,
          saleId: sale.id,
        })
      )
      expect(response.status).toBe(200)
    }

    const listResponse = await listCommissions(
      new NextRequest('http://localhost/api/commissions'),
    )
    expect(listResponse.status).toBe(200)

    const body = (await listResponse.json()) as {
      data: Array<{ commissionAmount: string }>
      summary: { totalAmount: string; totalCommission: string; count: number }
    }

    const storedRows = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.tenantId, KWD_TENANT_ID))

    expect(storedRows).toHaveLength(2)
    expect(body.summary.count).toBe(2)
    expect(body.summary.totalCommission).toBe(
      sumMoney(
        storedRows.map((row) => row.commissionAmount),
        'KWD',
      ),
    )
    expect(body.summary.totalCommission).toBe('0.612')
    expect(body.summary.totalAmount).toBe('12.234')
  })

  it('refuses a percentage rate above 100 and writes no row', async () => {
    const response = await createCommissionRate(
      postRequest('http://localhost/api/commission-rates', {
        userId: KWD_USER_ID,
        rate: 101,
        rateType: 'percentage',
      })
    )

    expect(response.status).toBe(400)
    const body = (await response.json()) as {
      error: string
      details: Array<{ field: string; message: string }>
    }
    expect(body.error).toBe('Validation failed')
    expect(body.details).toEqual(
      expect.arrayContaining([
        { field: 'rate', message: 'Percentage rate cannot exceed 100%' },
      ]),
    )

    const rates = await testDb.select().from(schema.commissionRates)
    expect(rates).toHaveLength(0)
  })
})
