/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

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
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'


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
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { GET as listPayouts, POST as createPayout } from '@/app/api/commission-payouts/route'
import { GET as getPayout, PUT as updatePayout } from '@/app/api/commission-payouts/[id]/route'
import { GET as listPayoutOptions } from '@/app/api/commission-payouts/options/route'
import { GET as listMyCommissions } from '@/app/api/my/commissions/route'
import { POST as calculateCommission } from '@/app/api/commissions/calculate/route'
import { GET as listCommissions } from '@/app/api/commissions/route'
import { POST as createCommissionRate } from '@/app/api/commission-rates/route'
import {
  SERVICE_CHARGE_LINE_NAME,
  serviceChargeReturnSaleItemValues,
  serviceChargeSaleItemValues,
} from '@/lib/sales/service-charge-line'

// Station 1.8: the branch of the company that the fixtures below use.
const KWD_BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const SAR_BRANCH_ID = 'b0000000-0000-4000-8000-000000000002'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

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

/**
 * Station 4.6, T006: the legacy payout behaviour, captured BEFORE the salon
 * origin exists (tasks.md T006 and T012, research.md R09).
 *
 * The first five tests lock what the auto-service payout workflow does today:
 * its history, its counts, its detail, its payment (including the silent skip
 * of the accounting voucher when the company has no accounting configuration),
 * its cancellation and the employee self-service. They pass on the current code
 * and must keep passing after the station lands.
 *
 * The mixed-origin tests need the columns of the station (data-model.md
 * section 2): they fail until the salon origin exists, because the legacy
 * surfaces must never observe or mutate a salon statement.
 */
describe('station 4.6: the legacy commission payout behaviour is captured before the salon origin exists (PGlite)', () => {
  const LEGACY_TENANT_ID = '11111111-1111-4111-8111-111111116601'
  const LEGACY_BRANCH_ID = 'b0000000-0000-4000-8000-000000006601'
  const LEGACY_OWNER_ID = '0000e001-1111-4111-8111-111111116601'
  const LEGACY_EMPLOYEE_ID = '0000e002-1111-4111-8111-111111116601'
  const LEGACY_SECOND_EMPLOYEE_ID = '0000e003-1111-4111-8111-111111116601'

  function legacySession(userId: string) {
    const isOwner = userId === LEGACY_OWNER_ID
    return {
      user: {
        id: userId,
        accountId: null,
        email: isOwner ? 'legacy-owner@payout.test' : 'legacy-employee@payout.test',
        name: isOwner ? 'Legacy owner' : 'Legacy employee',
        role: isOwner ? 'owner' : 'cashier',
        tenantId: LEGACY_TENANT_ID,
        tenantSlug: 'legacy-payout-store',
        tenantName: 'Legacy payout store',
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner,
        mode: 'company' as const,
      },
    }
  }

  function actAs(userId: string) {
    mockAuthWithCompany.mockResolvedValue(legacySession(userId))
    mockResolveUserIdRequired.mockResolvedValue(userId)
  }

  /** An approved commission of the legacy workflow, inside the period of the payout. */
  async function seedApprovedCommission(
    userId: string,
    amount: string,
    commissionAmount: string,
    createdAt: string,
  ) {
    const [row] = await testDb
      .insert(schema.commissions)
      .values({
        tenantId: LEGACY_TENANT_ID,
        userId,
        itemName: 'Legacy service',
        amount,
        rate: '10.000',
        rateType: 'percentage',
        commissionAmount,
        status: 'approved',
        createdAt: new Date(createdAt),
      })
      .returning()
    return row
  }

  function payoutRequest(body: Record<string, unknown>): NextRequest {
    return new NextRequest('http://localhost/api/commission-payouts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  function updateRequest(id: string, body: Record<string, unknown>): NextRequest {
    return new NextRequest(`http://localhost/api/commission-payouts/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  async function createLegacyPayout(userId: string): Promise<string> {
    const response = await createPayout(
      payoutRequest({ userId, periodStart: '2026-10-01', periodEnd: '2026-10-31' }),
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { id: string }
    return body.id
  }

  /**
   * A salon statement of the same company, written with the columns of
   * data-model.md section 2. It needs the station migration.
   */
  async function insertSalonStatement(id: string, payoutNo: string, userId: string): Promise<void> {
    await pglite.query(
      'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
        ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
        ' created_by, created_at)' +
        " VALUES ($1, $2, 'salon', $3, $4, 'Legacy employee', 'KWD', '2026-11-01', '2026-11-30', 1," +
        " 'draft', 1, '18.000', $5, '2026-12-01T07:00:00.000Z')",
      [id, LEGACY_TENANT_ID, payoutNo, userId, LEGACY_OWNER_ID],
    )
  }

  beforeAll(async () => {
    // The describe above closes its own session in its afterAll, so this one
    // owns a fresh database and reassigns the handles the module mock reads.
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
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values({
      id: LEGACY_TENANT_ID,
      name: 'Legacy payout store',
      slug: 'legacy-payout-store',
      email: 'legacy-owner@payout.test',
      currency: 'KWD',
    })
    await testDb.insert(schema.activities).values({
      id: LEGACY_BRANCH_ID,
      tenantId: LEGACY_TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: LEGACY_BRANCH_ID,
      tenantId: LEGACY_TENANT_ID,
      activityId: LEGACY_BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.users).values([
      {
        id: LEGACY_OWNER_ID,
        tenantId: LEGACY_TENANT_ID,
        email: 'legacy-owner@payout.test',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Legacy owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
      },
      {
        id: LEGACY_EMPLOYEE_ID,
        tenantId: LEGACY_TENANT_ID,
        email: 'legacy-employee@payout.test',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Legacy employee',
        role: 'cashier',
        accessMode: 'company',
        isActive: true,
      },
      {
        id: LEGACY_SECOND_EMPLOYEE_ID,
        tenantId: LEGACY_TENANT_ID,
        email: 'legacy-second@payout.test',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Second employee',
        role: 'cashier',
        accessMode: 'company',
        isActive: true,
      },
    ])
  }, 600_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await testDb.delete(schema.commissions)
    await testDb.delete(schema.commissionPayouts)
    actAs(LEGACY_OWNER_ID)
  })

  it('creates a payout from the approved commissions of the period and lists it with its counts', async () => {
    await seedApprovedCommission(LEGACY_EMPLOYEE_ID, '100.000', '10.000', '2026-10-15T10:00:00.000Z')
    await seedApprovedCommission(LEGACY_EMPLOYEE_ID, '200.000', '20.000', '2026-10-16T10:00:00.000Z')
    await seedApprovedCommission(LEGACY_SECOND_EMPLOYEE_ID, '50.000', '5.000', '2026-10-17T10:00:00.000Z')

    const first = await createPayout(
      payoutRequest({ userId: LEGACY_EMPLOYEE_ID, periodStart: '2026-10-01', periodEnd: '2026-10-31' }),
    )
    expect(first.status).toBe(200)
    const created = (await first.json()) as {
      id: string
      payoutNo: string
      status: string
      commissionsIncluded: number
      totalAmount: number
    }
    expect(created.status).toBe('draft')
    expect(created.commissionsIncluded).toBe(2)
    expect(created.totalAmount).toBe(30)
    expect(created.payoutNo).toMatch(/^PAY-\d{6}$/)

    await createLegacyPayout(LEGACY_SECOND_EMPLOYEE_ID)

    const list = await listPayouts(new NextRequest('http://localhost/api/commission-payouts'))
    expect(list.status).toBe(200)
    const body = (await list.json()) as {
      data: Array<{ id: string; userName: string | null; commissionsCount: number }>
      pagination: { page: number; total: number; totalPages: number }
      summary: { totalAmount: string | number; totalCommissionsCount: number }
    }

    expect(body.data).toHaveLength(2)
    expect(body.pagination.total).toBe(2)
    expect(body.pagination.page).toBe(1)
    expect(Number(body.summary.totalCommissionsCount)).toBe(3)
    expect(Number(body.summary.totalAmount)).toBe(35)
    expect(body.data.map((row) => row.userName).sort()).toEqual(['Legacy employee', 'Second employee'])
  })

  it('answers the detail of a payout with the commissions it took', async () => {
    await seedApprovedCommission(LEGACY_EMPLOYEE_ID, '100.000', '10.000', '2026-10-15T10:00:00.000Z')
    await seedApprovedCommission(LEGACY_EMPLOYEE_ID, '200.000', '20.000', '2026-10-16T10:00:00.000Z')
    const id = await createLegacyPayout(LEGACY_EMPLOYEE_ID)

    const detail = await getPayout(new NextRequest(`http://localhost/api/commission-payouts/${id}`), {
      params: Promise.resolve({ id }),
    })
    expect(detail.status).toBe(200)
    const body = (await detail.json()) as {
      id: string
      status: string
      userName: string | null
      commissions: Array<{ commissionAmount: string; status: string }>
    }

    expect(body.id).toBe(id)
    expect(body.status).toBe('draft')
    expect(body.userName).toBe('Legacy employee')
    expect(body.commissions).toHaveLength(2)
    expect(body.commissions.map((row) => row.commissionAmount).sort()).toEqual(['10.000', '20.000'])
  })

  it('pays an approved payout, marks its commissions paid and writes no voucher without an accounting configuration', async () => {
    await seedApprovedCommission(LEGACY_EMPLOYEE_ID, '100.000', '10.000', '2026-10-15T10:00:00.000Z')
    const id = await createLegacyPayout(LEGACY_EMPLOYEE_ID)

    const approved = await updatePayout(updateRequest(id, { status: 'approved' }), {
      params: Promise.resolve({ id }),
    })
    expect(approved.status).toBe(200)

    const paid = await updatePayout(
      updateRequest(id, { status: 'paid', paymentMethod: 'cash', paymentReference: 'CASH-1' }),
      { params: Promise.resolve({ id }) },
    )
    expect(paid.status).toBe(200)
    const body = (await paid.json()) as { status: string; paymentMethod: string }
    expect(body.status).toBe('paid')
    expect(body.paymentMethod).toBe('cash')

    const [stored] = await testDb
      .select()
      .from(schema.commissionPayouts)
      .where(eq(schema.commissionPayouts.id, id))
    expect(stored.status).toBe('paid')
    expect(stored.paidBy).toBe(LEGACY_OWNER_ID)
    expect(stored.paidAt).not.toBeNull()
    expect(stored.paymentReference).toBe('CASH-1')

    const linked = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.payoutId, id))
    expect(linked).toHaveLength(1)
    expect(linked[0].status).toBe('paid')

    // The legacy writer skips the voucher silently when the company has no
    // accounting configuration; the salon path of the station must not.
    const vouchers = await pglite.query<{ rows: number }>(
      'SELECT count(*)::int AS rows FROM public.gl_entries WHERE voucher_id = $1',
      [id],
    )
    expect(vouchers.rows).toEqual([{ rows: 0 }])
  })

  it('cancels a draft payout and gives its commissions back', async () => {
    await seedApprovedCommission(LEGACY_EMPLOYEE_ID, '100.000', '10.000', '2026-10-15T10:00:00.000Z')
    const id = await createLegacyPayout(LEGACY_EMPLOYEE_ID)

    const cancelled = await updatePayout(updateRequest(id, { status: 'cancelled' }), {
      params: Promise.resolve({ id }),
    })
    expect(cancelled.status).toBe(200)

    const [stored] = await testDb
      .select()
      .from(schema.commissionPayouts)
      .where(eq(schema.commissionPayouts.id, id))
    expect(stored.status).toBe('cancelled')

    const linked = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.userId, LEGACY_EMPLOYEE_ID))
    expect(linked).toHaveLength(1)
    expect(linked[0].payoutId).toBeNull()
  })

  it('answers the self-service of the employee with their own payouts and commissions', async () => {
    await seedApprovedCommission(LEGACY_EMPLOYEE_ID, '100.000', '10.000', '2026-10-15T10:00:00.000Z')
    await seedApprovedCommission(LEGACY_SECOND_EMPLOYEE_ID, '50.000', '5.000', '2026-10-17T10:00:00.000Z')
    await createLegacyPayout(LEGACY_EMPLOYEE_ID)
    await createLegacyPayout(LEGACY_SECOND_EMPLOYEE_ID)

    actAs(LEGACY_EMPLOYEE_ID)

    const payouts = await listMyCommissions(
      new NextRequest('http://localhost/api/my/commissions?view=payouts&page=1&pageSize=25'),
    )
    expect(payouts.status).toBe(200)
    const payoutBody = (await payouts.json()) as {
      data: Array<{ userId: string }>
      pagination: { total: number }
    }
    expect(payoutBody.pagination.total).toBe(1)
    expect(payoutBody.data).toHaveLength(1)
    expect(payoutBody.data[0].userId).toBe(LEGACY_EMPLOYEE_ID)

    const commissions = await listMyCommissions(
      new NextRequest('http://localhost/api/my/commissions?page=1&pageSize=25'),
    )
    expect(commissions.status).toBe(200)
    const commissionBody = (await commissions.json()) as {
      data: Array<{ userId: string }>
      pagination: { total: number }
    }
    expect(commissionBody.pagination.total).toBe(1)
    expect(commissionBody.data[0].userId).toBe(LEGACY_EMPLOYEE_ID)
  })

  it('answers the payout picker with the employees that still hold an unlinked approved commission', async () => {
    await seedApprovedCommission(LEGACY_EMPLOYEE_ID, '100.000', '10.000', '2026-10-15T10:00:00.000Z')

    const options = await listPayoutOptions()
    expect(options.status).toBe(200)
    const body = (await options.json()) as Array<{ id: string; name: string }>
    expect(body).toEqual([{ id: LEGACY_EMPLOYEE_ID, name: 'Legacy employee' }])
  })

  it('keeps a salon statement out of the legacy history and out of its counts', async () => {
    await seedApprovedCommission(LEGACY_EMPLOYEE_ID, '100.000', '10.000', '2026-10-15T10:00:00.000Z')
    await createLegacyPayout(LEGACY_EMPLOYEE_ID)
    await insertSalonStatement('0000f001-1111-4111-8111-111111116601', 'PAY-000900', LEGACY_EMPLOYEE_ID)

    const list = await listPayouts(new NextRequest('http://localhost/api/commission-payouts'))
    expect(list.status).toBe(200)
    const body = (await list.json()) as {
      data: Array<{ id: string }>
      pagination: { total: number }
      summary: { totalCommissionsCount: number; totalAmount: string | number }
    }

    expect(body.data.map((row) => row.id)).not.toContain('0000f001-1111-4111-8111-111111116601')
    expect(body.pagination.total).toBe(1)
    expect(Number(body.summary.totalCommissionsCount)).toBe(1)
    expect(Number(body.summary.totalAmount)).toBe(10)
  })

  it('answers 404 for the detail and for the mutation of a salon statement', async () => {
    const salonId = '0000f002-1111-4111-8111-111111116601'
    await insertSalonStatement(salonId, 'PAY-000901', LEGACY_EMPLOYEE_ID)

    const detail = await getPayout(new NextRequest(`http://localhost/api/commission-payouts/${salonId}`), {
      params: Promise.resolve({ id: salonId }),
    })
    expect(detail.status).toBe(404)

    const cancelled = await updatePayout(updateRequest(salonId, { status: 'cancelled' }), {
      params: Promise.resolve({ id: salonId }),
    })
    expect(cancelled.status).toBe(404)

    const stored = await pglite.query<{ status: string }>(
      'SELECT status FROM public.commission_payouts WHERE id = $1',
      [salonId],
    )
    expect(stored.rows).toEqual([{ status: 'draft' }])
  })

  it('keeps a salon statement out of the self-service of the employee', async () => {
    const salonId = '0000f003-1111-4111-8111-111111116601'
    await insertSalonStatement(salonId, 'PAY-000902', LEGACY_EMPLOYEE_ID)

    actAs(LEGACY_EMPLOYEE_ID)
    const payouts = await listMyCommissions(
      new NextRequest('http://localhost/api/my/commissions?view=payouts&page=1&pageSize=25'),
    )
    expect(payouts.status).toBe(200)
    const body = (await payouts.json()) as { data: Array<{ id: string }>; pagination: { total: number } }

    expect(body.data.map((row) => row.id)).not.toContain(salonId)
    expect(body.pagination.total).toBe(0)
  })
})


describe('station 5.2: restaurant commission excludes service charge lines (T026, N05, PGlite)', () => {
  const REST_TENANT_ID = '91111111-1111-4111-8111-111111110019'
  const REST_BRANCH_ID = 'b0000000-0000-4000-8000-000000000019'
  const REST_OWNER_ID = '93333333-3333-4333-8333-333333330019'
  const REST_ITEM_ID = '96666666-6666-4666-8666-666666660019'
  const DISH_NAME = 'Restaurant Dish'

  function restaurantSession() {
    return {
      user: {
        id: REST_OWNER_ID,
        accountId: null,
        email: 'rest-owner@example.com',
        name: 'Restaurant Owner',
        role: 'owner',
        tenantId: REST_TENANT_ID,
        tenantSlug: 'restaurant-commission-store',
        tenantName: 'Restaurant Commission Store',
        businessType: 'restaurant',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company' as const,
      },
    }
  }

  async function seedRestaurantSale(invoiceNo: string, serviceAmount: '1.000' | null) {
    const hasService = serviceAmount !== null
    const saleTotal = hasService ? '11.000' : '10.000'
    const [sale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: REST_TENANT_ID,
        branchId: REST_BRANCH_ID,
        invoiceNo,
        subtotal: '10.000',
        total: saleTotal,
        paidAmount: saleTotal,
        status: 'completed',
        isReturn: false,
        restaurantOrderType: 'dine_in',
        servicePolicyRevision: 1,
        serviceRateBps: hasService ? 1000 : 0,
        serviceBase: '10.000',
        serviceAmount: hasService ? serviceAmount : '0.000',
        serviceRemovalId: null,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: REST_TENANT_ID,
      saleId: sale.id,
      itemId: REST_ITEM_ID,
      itemName: DISH_NAME,
      quantity: '1.000',
      unitPrice: '10.000',
      total: '10.000',
      lineKind: 'goods',
      serviceEligibleBase: '10.000',
    })

    if (hasService) {
      await testDb
        .insert(schema.saleItems)
        .values(serviceChargeSaleItemValues({
          tenantId: REST_TENANT_ID,
          saleId: sale.id,
          amount: serviceAmount,
        }))
    }

    return sale
  }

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
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values({
      id: REST_TENANT_ID,
      name: 'Restaurant Commission Store',
      slug: 'restaurant-commission-store',
      email: 'rest-owner@example.com',
      businessType: 'restaurant',
      currency: 'KWD',
      serviceChargeEnabled: true,
      serviceChargeRateBps: 1000,
      serviceChargeRevision: 1,
      serviceChargeUpdatedAt: new Date('2026-12-20T00:00:00.000Z'),
    })
    await testDb.insert(schema.activities).values({
      id: REST_BRANCH_ID,
      tenantId: REST_TENANT_ID,
      name: 'restaurant',
      businessType: 'restaurant',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: REST_BRANCH_ID,
      tenantId: REST_TENANT_ID,
      activityId: REST_BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.users).values({
      id: REST_OWNER_ID,
      tenantId: REST_TENANT_ID,
      email: 'rest-owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Restaurant Owner',
      role: 'owner',
      accessMode: 'company',
      isActive: true,
    })
    await testDb.insert(schema.items).values({
      id: REST_ITEM_ID,
      tenantId: REST_TENANT_ID,
      name: DISH_NAME,
      sku: 'REST-COM-1',
      sellingPrice: '10.000',
      costPrice: '0.001',
      trackStock: false,
    })
  }, 600_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(restaurantSession())
    await testDb.delete(schema.commissions)
    await testDb.delete(schema.commissionRates)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.sales)
    await testDb.insert(schema.commissionRates).values({
      tenantId: REST_TENANT_ID,
      userId: null,
      serviceTypeId: null,
      categoryId: null,
      rate: '10',
      rateType: 'percentage',
      isActive: true,
    })
  })

  it('calculates a 10% general commission on goods alone (1.000) and excludes the 1.000 service_charge line', async () => {
    const sale = await seedRestaurantSale('REST-WITH-SERVICE', '1.000')
    const seededLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, sale.id))
    expect(seededLines).toHaveLength(2)
    expect(seededLines.filter((line) => line.lineKind === 'service_charge')).toHaveLength(1)

    const response = await calculateCommission(
      postRequest('http://localhost/api/commissions/calculate', {
        userId: REST_OWNER_ID,
        saleId: sale.id,
      }),
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      totalCommission: number
      calculations: Array<{
        itemName: string
        amount: number
        rate: number
        rateType: string
        commissionAmount: number
      }>
    }
    expect(body.totalCommission).toBe(1)
    expect(body.calculations).toHaveLength(1)
    expect(body.calculations[0]).toMatchObject({
      itemName: DISH_NAME,
      amount: 10,
      rate: 10,
      rateType: 'percentage',
      commissionAmount: 1,
    })
    expect(body.calculations.some((row) => row.itemName === SERVICE_CHARGE_LINE_NAME)).toBe(false)

    const stored = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.saleId, sale.id))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({
      itemName: DISH_NAME,
      amount: '10.000',
      rate: '10.000',
      rateType: 'percentage',
      commissionAmount: '1.000',
    })
    expect(stored.some((row) => row.itemName === SERVICE_CHARGE_LINE_NAME)).toBe(false)
  })

  it('calculates the same 1.000 commission on a matching restaurant sale without service charge', async () => {
    const sale = await seedRestaurantSale('REST-WITHOUT-SERVICE', null)
    const seededLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, sale.id))
    expect(seededLines).toHaveLength(1)
    expect(seededLines[0].lineKind).toBe('goods')

    const response = await calculateCommission(
      postRequest('http://localhost/api/commissions/calculate', {
        userId: REST_OWNER_ID,
        saleId: sale.id,
      }),
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      totalCommission: number
      calculations: Array<{
        itemName: string
        amount: number
        rate: number
        rateType: string
        commissionAmount: number
      }>
    }
    expect(body.totalCommission).toBe(1)
    expect(body.calculations).toHaveLength(1)
    expect(body.calculations[0]).toMatchObject({
      itemName: DISH_NAME,
      amount: 10,
      rate: 10,
      rateType: 'percentage',
      commissionAmount: 1,
    })

    const stored = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.saleId, sale.id))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({
      itemName: DISH_NAME,
      amount: '10.000',
      rate: '10.000',
      rateType: 'percentage',
      commissionAmount: '1.000',
    })
  })

  it('pays a single fixed commission (0.500) for goods only and adds no second fixed commission for the service_charge line', async () => {
    await testDb.delete(schema.commissionRates)
    await testDb.insert(schema.commissionRates).values({
      tenantId: REST_TENANT_ID,
      userId: null,
      serviceTypeId: null,
      categoryId: null,
      rate: '0.500',
      rateType: 'fixed',
      isActive: true,
    })

    const sale = await seedRestaurantSale('REST-FIXED-WITH-SERVICE', '1.000')
    const seededLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, sale.id))
    expect(seededLines).toHaveLength(2)
    expect(seededLines.filter((line) => line.lineKind === 'service_charge')).toHaveLength(1)

    const response = await calculateCommission(
      postRequest('http://localhost/api/commissions/calculate', {
        userId: REST_OWNER_ID,
        saleId: sale.id,
      }),
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      totalCommission: number
      calculations: Array<{
        itemName: string
        amount: number
        rate: number
        rateType: string
        commissionAmount: number
      }>
    }
    expect(body.totalCommission).toBe(0.5)
    expect(body.calculations).toHaveLength(1)
    expect(body.calculations[0]).toMatchObject({
      itemName: DISH_NAME,
      amount: 10,
      rate: 0.5,
      rateType: 'fixed',
      commissionAmount: 0.5,
    })
    expect(body.calculations.some((row) => row.itemName === SERVICE_CHARGE_LINE_NAME)).toBe(false)

    const stored = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.saleId, sale.id))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({
      itemName: DISH_NAME,
      saleId: sale.id,
      userId: REST_OWNER_ID,
      amount: '10.000',
      rate: '0.500',
      rateType: 'fixed',
      commissionAmount: '0.500',
    })
    expect(stored.some((row) => row.itemName === SERVICE_CHARGE_LINE_NAME)).toBe(false)
  })

  it('uses the goods amount (10.000) rather than sale total (11.000) when line commissions round to zero and fallback applies', async () => {
    const catId = '97777777-7777-4777-8777-777777770019'
    const catItemId = '98888888-8888-4888-8888-888888880019'
    await testDb.insert(schema.categories).values({
      id: catId,
      tenantId: REST_TENANT_ID,
      name: 'Zero Rounding Category',
      isActive: true,
    })
    try {
      await testDb.insert(schema.items).values({
        id: catItemId,
        tenantId: REST_TENANT_ID,
        categoryId: catId,
        name: 'Categorized Dish',
        sku: 'REST-COM-CAT-1',
        sellingPrice: '10.000',
        costPrice: '0.001',
        trackStock: false,
      })
      await testDb.insert(schema.commissionRates).values({
        tenantId: REST_TENANT_ID,
        userId: null,
        serviceTypeId: null,
        categoryId: catId,
        rate: '0.004',
        rateType: 'percentage',
        isActive: true,
      })

      const activeRates = await testDb
        .select()
        .from(schema.commissionRates)
        .where(eq(schema.commissionRates.tenantId, REST_TENANT_ID))
      expect(activeRates).toHaveLength(2)
      expect(activeRates.every((rate) => rate.rateType === 'percentage')).toBe(true)

      const invoiceNo = 'REST-FALLBACK-WITH-SERVICE'
      const [sale] = await testDb
        .insert(schema.sales)
        .values({
          tenantId: REST_TENANT_ID,
          branchId: REST_BRANCH_ID,
          invoiceNo,
          subtotal: '10.000',
          total: '11.000',
          paidAmount: '11.000',
          status: 'completed',
          isReturn: false,
          restaurantOrderType: 'dine_in',
          servicePolicyRevision: 1,
          serviceRateBps: 1000,
          serviceBase: '10.000',
          serviceAmount: '1.000',
          serviceRemovalId: null,
        })
        .returning()

      await testDb.insert(schema.saleItems).values({
        tenantId: REST_TENANT_ID,
        saleId: sale.id,
        itemId: catItemId,
        itemName: 'Categorized Dish',
        quantity: '1.000',
        unitPrice: '10.000',
        total: '10.000',
        lineKind: 'goods',
        serviceEligibleBase: '10.000',
      })
      await testDb
        .insert(schema.saleItems)
        .values(serviceChargeSaleItemValues({
          tenantId: REST_TENANT_ID,
          saleId: sale.id,
          amount: '1.000',
        }))

      const response = await calculateCommission(
        postRequest('http://localhost/api/commissions/calculate', {
          userId: REST_OWNER_ID,
          saleId: sale.id,
        }),
      )

      expect(response.status).toBe(200)
      const body = (await response.json()) as {
        totalCommission: number
        calculations: Array<{
          itemName: string
          amount: number
          rate: number
          rateType: string
          commissionAmount: number
        }>
      }
      expect(body.totalCommission).toBe(1)
      expect(body.calculations).toHaveLength(1)
      expect(body.calculations[0]).toMatchObject({
        itemName: `Sale ${invoiceNo}`,
        amount: 10,
        rate: 10,
        rateType: 'percentage',
        commissionAmount: 1,
      })

      const stored = await testDb
        .select()
        .from(schema.commissions)
        .where(eq(schema.commissions.saleId, sale.id))
      expect(stored).toHaveLength(1)
      expect(stored[0]).toMatchObject({
        itemName: `Sale ${invoiceNo}`,
        saleId: sale.id,
        userId: REST_OWNER_ID,
        amount: '10.000',
        rate: '10.000',
        rateType: 'percentage',
        commissionAmount: '1.000',
      })
      expect(stored.some((row) => row.itemName === SERVICE_CHARGE_LINE_NAME)).toBe(false)
    } finally {
      await testDb.delete(schema.commissions).where(eq(schema.commissions.tenantId, REST_TENANT_ID))
      await testDb.delete(schema.commissionRates).where(eq(schema.commissionRates.categoryId, catId))
      await testDb.delete(schema.saleItems).where(eq(schema.saleItems.tenantId, REST_TENANT_ID))
      await testDb.delete(schema.sales).where(eq(schema.sales.tenantId, REST_TENANT_ID))
      await testDb.delete(schema.items).where(eq(schema.items.id, catItemId))
      await testDb.delete(schema.categories).where(eq(schema.categories.id, catId))
    }
  })

  it('excludes the negative service_charge line on a linked return with a fixed commission rate', async () => {
    await testDb.delete(schema.commissionRates)
    await testDb.insert(schema.commissionRates).values({
      tenantId: REST_TENANT_ID,
      userId: null,
      serviceTypeId: null,
      categoryId: null,
      rate: '0.500',
      rateType: 'fixed',
      isActive: true,
    })

    const originalSale = await seedRestaurantSale('REST-ORIG-RET-FIXED', '1.000')
    const originalLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, originalSale.id))
    const originalGoods = originalLines.find((line) => line.lineKind === 'goods')!
    const originalService = originalLines.find((line) => line.lineKind === 'service_charge')!

    const [returnSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: REST_TENANT_ID,
        branchId: REST_BRANCH_ID,
        originalBranchId: REST_BRANCH_ID,
        returnAgainst: originalSale.id,
        invoiceNo: 'REST-RET-FIXED-WITH-SERVICE',
        subtotal: '-10.000',
        total: '-11.000',
        paidAmount: '-11.000',
        status: 'completed',
        isReturn: true,
        restaurantOrderType: 'dine_in',
        servicePolicyRevision: 1,
        serviceRateBps: 1000,
        serviceBase: '10.000',
        serviceAmount: '1.000',
        serviceRemovalId: null,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: REST_TENANT_ID,
      saleId: returnSale.id,
      itemId: REST_ITEM_ID,
      itemName: DISH_NAME,
      quantity: '-1.000',
      unitPrice: '10.000',
      total: '-10.000',
      lineKind: 'goods',
      serviceEligibleBase: '10.000',
      originalSaleItemId: originalGoods.id,
    })
    await testDb
      .insert(schema.saleItems)
      .values(serviceChargeReturnSaleItemValues({
        tenantId: REST_TENANT_ID,
        saleId: returnSale.id,
        amount: '1.000',
        originalSaleItemId: originalService.id,
      }))

    const response = await calculateCommission(
      postRequest('http://localhost/api/commissions/calculate', {
        userId: REST_OWNER_ID,
        saleId: returnSale.id,
      }),
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      totalCommission: number
      calculations: Array<{
        itemName: string
        amount: number
        rate: number
        rateType: string
        commissionAmount: number
      }>
    }
    expect(body.totalCommission).toBe(0.5)
    expect(body.calculations).toHaveLength(1)
    expect(body.calculations[0]).toMatchObject({
      itemName: DISH_NAME,
      amount: -10,
      rate: 0.5,
      rateType: 'fixed',
      commissionAmount: 0.5,
    })
    expect(body.calculations.some((row) => row.itemName === SERVICE_CHARGE_LINE_NAME)).toBe(false)

    const stored = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.saleId, returnSale.id))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({
      itemName: DISH_NAME,
      saleId: returnSale.id,
      userId: REST_OWNER_ID,
      amount: '-10.000',
      rate: '0.500',
      rateType: 'fixed',
      commissionAmount: '0.500',
    })
    expect(stored.some((row) => row.itemName === SERVICE_CHARGE_LINE_NAME)).toBe(false)
  })

  it('creates no commission rows for a negative linked return under a 10% percentage rate (route skips non-positive commissions)', async () => {
    const originalSale = await seedRestaurantSale('REST-ORIG-RET-PCT', '1.000')
    const originalLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, originalSale.id))
    const originalGoods = originalLines.find((line) => line.lineKind === 'goods')!
    const originalService = originalLines.find((line) => line.lineKind === 'service_charge')!

    const [returnSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: REST_TENANT_ID,
        branchId: REST_BRANCH_ID,
        originalBranchId: REST_BRANCH_ID,
        returnAgainst: originalSale.id,
        invoiceNo: 'REST-RET-PCT-WITH-SERVICE',
        subtotal: '-10.000',
        total: '-11.000',
        paidAmount: '-11.000',
        status: 'completed',
        isReturn: true,
        restaurantOrderType: 'dine_in',
        servicePolicyRevision: 1,
        serviceRateBps: 1000,
        serviceBase: '10.000',
        serviceAmount: '1.000',
        serviceRemovalId: null,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: REST_TENANT_ID,
      saleId: returnSale.id,
      itemId: REST_ITEM_ID,
      itemName: DISH_NAME,
      quantity: '-1.000',
      unitPrice: '10.000',
      total: '-10.000',
      lineKind: 'goods',
      serviceEligibleBase: '10.000',
      originalSaleItemId: originalGoods.id,
    })
    await testDb
      .insert(schema.saleItems)
      .values(serviceChargeReturnSaleItemValues({
        tenantId: REST_TENANT_ID,
        saleId: returnSale.id,
        amount: '1.000',
        originalSaleItemId: originalService.id,
      }))

    const response = await calculateCommission(
      postRequest('http://localhost/api/commissions/calculate', {
        userId: REST_OWNER_ID,
        saleId: returnSale.id,
      }),
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      message: string
      commissions: unknown[]
      totalCommission: number
    }
    expect(body).toEqual({
      message: 'No applicable commission rate found',
      commissions: [],
      totalCommission: 0,
    })

    const stored = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.saleId, returnSale.id))
    expect(stored).toEqual([])
  })

  it('subtracts the signed negative service_charge line (-1.000) from return total (-11.000) in sale-level fallback', async () => {
    const catId = '97777777-7777-4777-8777-777777770022'
    const catItemId = '98888888-8888-4888-8888-888888880022'
    await testDb.delete(schema.commissionRates)
    await testDb.insert(schema.commissionRates).values({
      tenantId: REST_TENANT_ID,
      userId: null,
      serviceTypeId: null,
      categoryId: null,
      rate: '0.500',
      rateType: 'fixed',
      isActive: true,
    })
    await testDb.insert(schema.categories).values({
      id: catId,
      tenantId: REST_TENANT_ID,
      name: 'Return Fallback Category',
      isActive: true,
    })
    try {
      await testDb.insert(schema.items).values({
        id: catItemId,
        tenantId: REST_TENANT_ID,
        categoryId: catId,
        name: 'Return Categorized Dish',
        sku: 'REST-COM-CAT-RET-1',
        sellingPrice: '10.000',
        costPrice: '0.001',
        trackStock: false,
      })
      await testDb.insert(schema.commissionRates).values({
        tenantId: REST_TENANT_ID,
        userId: null,
        serviceTypeId: null,
        categoryId: catId,
        rate: '0.004',
        rateType: 'percentage',
        isActive: true,
      })

      const [originalSale] = await testDb
        .insert(schema.sales)
        .values({
          tenantId: REST_TENANT_ID,
          branchId: REST_BRANCH_ID,
          invoiceNo: 'REST-ORIG-RET-FALLBACK',
          subtotal: '10.000',
          total: '11.000',
          paidAmount: '11.000',
          status: 'completed',
          isReturn: false,
          restaurantOrderType: 'dine_in',
          servicePolicyRevision: 1,
          serviceRateBps: 1000,
          serviceBase: '10.000',
          serviceAmount: '1.000',
          serviceRemovalId: null,
        })
        .returning()

      const [originalGoods] = await testDb
        .insert(schema.saleItems)
        .values({
          tenantId: REST_TENANT_ID,
          saleId: originalSale.id,
          itemId: catItemId,
          itemName: 'Return Categorized Dish',
          quantity: '1.000',
          unitPrice: '10.000',
          total: '10.000',
          lineKind: 'goods',
          serviceEligibleBase: '10.000',
        })
        .returning()
      const [originalService] = await testDb
        .insert(schema.saleItems)
        .values(serviceChargeSaleItemValues({
          tenantId: REST_TENANT_ID,
          saleId: originalSale.id,
          amount: '1.000',
        }))
        .returning()

      const returnInvoiceNo = 'REST-FALLBACK-RET-WITH-SERVICE'
      const [returnSale] = await testDb
        .insert(schema.sales)
        .values({
          tenantId: REST_TENANT_ID,
          branchId: REST_BRANCH_ID,
          originalBranchId: REST_BRANCH_ID,
          returnAgainst: originalSale.id,
          invoiceNo: returnInvoiceNo,
          subtotal: '-10.000',
          total: '-11.000',
          paidAmount: '-11.000',
          status: 'completed',
          isReturn: true,
          restaurantOrderType: 'dine_in',
          servicePolicyRevision: 1,
          serviceRateBps: 1000,
          serviceBase: '10.000',
          serviceAmount: '1.000',
          serviceRemovalId: null,
        })
        .returning()

      await testDb.insert(schema.saleItems).values({
        tenantId: REST_TENANT_ID,
        saleId: returnSale.id,
        itemId: catItemId,
        itemName: 'Return Categorized Dish',
        quantity: '-1.000',
        unitPrice: '10.000',
        total: '-10.000',
        lineKind: 'goods',
        serviceEligibleBase: '10.000',
        originalSaleItemId: originalGoods.id,
      })
      await testDb
        .insert(schema.saleItems)
        .values(serviceChargeReturnSaleItemValues({
          tenantId: REST_TENANT_ID,
          saleId: returnSale.id,
          amount: '1.000',
          originalSaleItemId: originalService.id,
        }))

      const response = await calculateCommission(
        postRequest('http://localhost/api/commissions/calculate', {
          userId: REST_OWNER_ID,
          saleId: returnSale.id,
        }),
      )

      expect(response.status).toBe(200)
      const body = (await response.json()) as {
        totalCommission: number
        calculations: Array<{
          itemName: string
          amount: number
          rate: number
          rateType: string
          commissionAmount: number
        }>
      }
      expect(body.totalCommission).toBe(0.5)
      expect(body.calculations).toHaveLength(1)
      expect(body.calculations[0]).toMatchObject({
        itemName: `Sale ${returnInvoiceNo}`,
        amount: -10,
        rate: 0.5,
        rateType: 'fixed',
        commissionAmount: 0.5,
      })

      const stored = await testDb
        .select()
        .from(schema.commissions)
        .where(eq(schema.commissions.saleId, returnSale.id))
      expect(stored).toHaveLength(1)
      expect(stored[0]).toMatchObject({
        itemName: `Sale ${returnInvoiceNo}`,
        saleId: returnSale.id,
        userId: REST_OWNER_ID,
        amount: '-10.000',
        rate: '0.500',
        rateType: 'fixed',
        commissionAmount: '0.500',
      })
      expect(stored.some((row) => row.itemName === SERVICE_CHARGE_LINE_NAME)).toBe(false)
    } finally {
      await testDb.delete(schema.commissions).where(eq(schema.commissions.tenantId, REST_TENANT_ID))
      await testDb.delete(schema.commissionRates).where(eq(schema.commissionRates.categoryId, catId))
      await testDb.delete(schema.saleItems).where(eq(schema.saleItems.tenantId, REST_TENANT_ID))
      await testDb.delete(schema.sales).where(eq(schema.sales.tenantId, REST_TENANT_ID))
      await testDb.delete(schema.items).where(eq(schema.items.id, catItemId))
      await testDb.delete(schema.categories).where(eq(schema.categories.id, catId))
    }
  })

  it('excludes the negative service_charge line (-1.000) from a positive POST /api/sales return total (11.000) in sale-level fallback', async () => {
    const originalSale = await seedRestaurantSale('REST-ORIG-POS-RET-FALLBACK', '1.000')
    const originalLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, originalSale.id))
    const originalGoods = originalLines.find((line) => line.lineKind === 'goods')!
    const originalService = originalLines.find((line) => line.lineKind === 'service_charge')!

    const returnInvoiceNo = 'REST-POS-RET-FALLBACK-SERVICE'
    const [returnSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: REST_TENANT_ID,
        branchId: REST_BRANCH_ID,
        originalBranchId: REST_BRANCH_ID,
        isReturn: true,
        returnAgainst: originalSale.id,
        invoiceNo: returnInvoiceNo,
        subtotal: '10.000',
        total: '11.000',
        paidAmount: '0.000',
        status: 'completed',
        restaurantOrderType: 'dine_in',
        servicePolicyRevision: 1,
        serviceRateBps: 1000,
        serviceBase: '10.000',
        serviceAmount: '1.000',
        serviceRemovalId: null,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: REST_TENANT_ID,
      saleId: returnSale.id,
      itemId: REST_ITEM_ID,
      itemName: DISH_NAME,
      quantity: '-1.000',
      unitPrice: '10.000',
      total: '-10.000',
      lineKind: 'goods',
      serviceEligibleBase: '10.000',
      originalSaleItemId: originalGoods.id,
    })
    await testDb
      .insert(schema.saleItems)
      .values(serviceChargeReturnSaleItemValues({
        tenantId: REST_TENANT_ID,
        saleId: returnSale.id,
        amount: '1.000',
        originalSaleItemId: originalService.id,
      }))

    const response = await calculateCommission(
      postRequest('http://localhost/api/commissions/calculate', {
        userId: REST_OWNER_ID,
        saleId: returnSale.id,
      }),
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      totalCommission: number
      calculations: Array<{
        itemName: string
        amount: number
        rate: number
        rateType: string
        commissionAmount: number
      }>
    }
    expect(body.totalCommission).toBe(1)
    expect(body.calculations).toHaveLength(1)
    expect(body.calculations[0]).toMatchObject({
      itemName: `Sale ${returnInvoiceNo}`,
      amount: 10,
      rate: 10,
      rateType: 'percentage',
      commissionAmount: 1,
    })

    const stored = await testDb
      .select()
      .from(schema.commissions)
      .where(eq(schema.commissions.saleId, returnSale.id))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({
      itemName: `Sale ${returnInvoiceNo}`,
      saleId: returnSale.id,
      userId: REST_OWNER_ID,
      amount: '10.000',
      rate: '10.000',
      rateType: 'percentage',
      commissionAmount: '1.000',
    })
    expect(stored.some((row) => row.itemName === SERVICE_CHARGE_LINE_NAME)).toBe(false)
  })
})
