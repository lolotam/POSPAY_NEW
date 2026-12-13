/** @jest-environment node */

/**
 * Station 4.6, the delta of the lock plan of the general ledger.
 *
 * The plan of the fourth review collects the fiscal years and the accounts of
 * a transaction before its first write, and it REFUSED a year that appeared
 * after the accounts were taken. The paths that do not declare their years
 * (the cancel of a work order, the forfeit of a layaway, the cancel of a
 * payroll run) write a second year in the same transaction, and the refusal
 * stopped their reversal: the route of the work order swallows the error and
 * commits without reversing the work order part, so the ledger kept the
 * movement of the original voucher.
 *
 * The delta that this suite binds to:
 *
 *   - a year that appears late is LOCKED when it appears (the KEY SHARE of
 *     the plan), and the write goes on: the paths that do not plan their
 *     years keep the behaviour they had before the plan existed;
 *   - a handle that is not a transaction keeps NO plan between its calls: the
 *     locks of a call do not outlive it, so the next call locks its own rows
 *     instead of trusting a plan that says they are already locked.
 *
 * The order of the locks of TWO sessions is proved by the suite of the
 * interleaving (salon-4-6-gl-multi-year.pg.test.ts) on a real PostgreSQL
 * server: PGlite is one embedded session, so it proves what the suite of the
 * plan decides, and not what two backends wait for.
 */

import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import * as schema from '@/lib/db/schema'

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { createGLEntries, reverseGLEntries } from '@/lib/accounting/gl'

jest.setTimeout(900_000)

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

interface TestClient {
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
  release: () => void
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any
let pglite: PGliteType
let client: TestClient
let tenantId: string
let fiscalYear2025: string
let fiscalYear2026: string
let accountA: string
let accountB: string

/** The rows of a query of the suite. */
async function rows<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = (await client.query(text, params)) as { rows?: T[] }
  return result.rows ?? []
}

/**
 * One company with two accounts and TWO open fiscal years, and the vouchers
 * the suite reverses.
 */
async function seedCompany(): Promise<void> {
  tenantId = randomUUID()
  fiscalYear2025 = randomUUID()
  fiscalYear2026 = randomUUID()
  accountA = randomUUID()
  accountB = randomUUID()

  await rows(
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,' +
      " tax_inclusive, timezone) VALUES ($1::uuid, 'GL plan', $2, $3, 'retail', 'KWD', 0," +
      " false, 'Asia/Kuwait')",
    [tenantId, 'gl-plan-' + tenantId.slice(0, 8), 'owner@gl-plan.test'],
  )
  await rows(
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type,' +
      ' account_type, is_group, currency, balance, is_active) VALUES' +
      " ($1::uuid, $3::uuid, 'Expense of the voucher', '5101', 'expense', 'expense_account', false," +
      " 'KWD', '0.000', true)," +
      " ($2::uuid, $3::uuid, 'Income of the voucher', '4101', 'income', 'income_account', false," +
      " 'KWD', '0.000', true)",
    [accountA, accountB, tenantId],
  )
  await rows(
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      " VALUES ($1::uuid, $2::uuid, '2025', '2025-01-01', '2025-12-31', false)," +
      " ($3::uuid, $2::uuid, '2026', '2026-01-01', '2026-12-31', false)",
    [fiscalYear2025, tenantId, fiscalYear2026],
  )
}

/** One voucher of two legs, in the year the caller names. */
async function seedVoucher(
  voucherType: string,
  voucherId: string,
  postingDate: string,
  fiscalYearId: string,
): Promise<void> {
  await rows(
    'INSERT INTO public.gl_entries (tenant_id, posting_date, account_id, debit, credit,' +
      ' voucher_type, voucher_id, voucher_number, is_opening, fiscal_year_id) VALUES' +
      " ($1::uuid, $2, $3::uuid, '10.000', '0.000', $5, $6::uuid, $7, false, $8::uuid)," +
      " ($1::uuid, $2, $4::uuid, '0.000', '10.000', $5, $6::uuid, $7, false, $8::uuid)",
    [tenantId, postingDate, accountA, accountB, voucherType, voucherId, 'V-1', fiscalYearId],
  )
}

/**
 * The reversal legs of the company, by voucher type.
 *
 * @param types - The voucher types the caller asks about
 */
async function reversalLegs(
  types: string[],
): Promise<Array<{ voucher_type: string; n: number }>> {
  const counted = await rows<{ voucher_type: string; n: number }>(
    'SELECT voucher_type, count(*)::int AS n FROM public.gl_entries' +
      " WHERE tenant_id = $1::uuid AND remarks LIKE 'Reversal:%'" +
      ' GROUP BY voucher_type ORDER BY voucher_type',
    [tenantId],
  )
  return counted.filter((row) => types.includes(row.voucher_type))
}

describe('the lock plan of the general ledger (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const pool = pgliteAsPool(pglite)
    client = await pool.connect()
    db = drizzle(client as unknown as PoolClient, { schema })
    await seedCompany()
  }, 600_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('reverses a voucher of the second year and then a voucher of the first year in one transaction, and both reversals are written', async () => {
    const saleVoucherId = randomUUID()
    const paymentVoucherId = randomUUID()
    await seedVoucher('sale', saleVoucherId, '2025-06-30', fiscalYear2025)
    await seedVoucher('payment', paymentVoucherId, '2026-02-28', fiscalYear2026)

    // The first reversal takes the year of 2026 and the accounts. The second
    // one brings the year of 2025, which the plan did not know: the year is
    // locked when it appears, and the reversal is written.
    const legs = await db.transaction(async (tx: typeof db) => {
      const payment = await reverseGLEntries(tx, tenantId, 'payment', paymentVoucherId)
      const sale = await reverseGLEntries(tx, tenantId, 'sale', saleVoucherId)
      return { payment, sale }
    })

    expect(legs.payment).toHaveLength(2)
    expect(legs.sale).toHaveLength(2)
    const seen = (await reversalLegs(['payment', 'sale'])).sort((a, b) =>
      a.voucher_type.localeCompare(b.voucher_type),
    )
    expect(seen).toEqual([
      { voucher_type: 'payment', n: 2 },
      { voucher_type: 'sale', n: 2 },
    ])
  })

  it('reverses the work order vouchers of two years in one transaction, and both reversals are written', async () => {
    const workOrderId = randomUUID()
    // The cancel of a work order reverses the work order part and then the
    // work order invoice, and the two vouchers may sit in two years.
    await seedVoucher('work_order_part', workOrderId, '2025-06-30', fiscalYear2025)
    await seedVoucher('work_order_invoice', workOrderId, '2026-02-28', fiscalYear2026)

    const legs = await db.transaction(async (tx: typeof db) => {
      const part = await reverseGLEntries(tx, tenantId, 'work_order_part', workOrderId)
      const invoice = await reverseGLEntries(tx, tenantId, 'work_order_invoice', workOrderId)
      return { part, invoice }
    })

    expect(legs.part).toHaveLength(2)
    expect(legs.invoice).toHaveLength(2)
    const seen = (await reversalLegs(['work_order_invoice', 'work_order_part'])).sort((a, b) =>
      a.voucher_type.localeCompare(b.voucher_type),
    )
    expect(seen).toEqual([
      { voucher_type: 'work_order_invoice', n: 2 },
      { voucher_type: 'work_order_part', n: 2 },
    ])
  })

  it('two writes on a handle that is not a transaction do not share the plan', async () => {
    const counts = { years: 0, accounts: 0 }
    const counted = new Proxy(db, {
      get(target, prop) {
        if (prop === 'select') {
          const select = target.select.bind(target)
          return (fields: Record<string, unknown>) => {
            if (fields && 'startDate' in fields) counts.years += 1
            else if (fields && 'isActive' in fields) counts.accounts += 1
            return select(fields)
          }
        }
        const value = Reflect.get(target, prop)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })

    const write = (postingDate: string, fiscalYearId: string, voucherId: string) =>
      createGLEntries(counted, {
        tenantId,
        postingDate,
        voucherType: 'voucher',
        voucherId,
        fiscalYearId,
        currency: 'KWD',
        entries: [
          { accountId: accountA, debit: 10 },
          { accountId: accountB, credit: 10 },
        ],
      })

    // The first write locks the year of 2025 and the accounts.
    await write('2025-06-30', fiscalYear2025, randomUUID())
    expect(counts.years).toBe(1)
    expect(counts.accounts).toBe(1)

    // The second write runs in its own transaction: its locks do not outlive
    // it, so it locks the year of 2026 and the accounts AGAIN.
    await write('2026-02-28', fiscalYear2026, randomUUID())
    expect(counts.years).toBe(2)
    expect(counts.accounts).toBe(2)

    const written = await rows<{ n: number }>(
      "SELECT count(*)::int AS n FROM public.gl_entries WHERE tenant_id = $1::uuid AND voucher_type = 'voucher'",
      [tenantId],
    )
    expect(written[0]?.n).toBe(4)
  })
})
