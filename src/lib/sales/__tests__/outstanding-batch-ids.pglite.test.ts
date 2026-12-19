/** @jest-environment node */

/**
 * Station 1.9c.ii (review round 3, P1): the batch read of the money of many
 * sales binds the ids of the sales as ONE parameter.
 *
 * The aging report (and the screen of the outstanding invoices) hands every
 * invoice of the company to `readSalePaymentAllocationsBatch`. A query that
 * bound one parameter per id (`inArray`) would exceed the 65,535 parameters
 * the protocol of Postgres can bind in one statement, and the report would
 * answer a 500 for a company with that many invoices. The ids travel as one
 * `uuid[]` parameter (`= ANY($n::uuid[])`) instead, so the number of
 * parameters never grows with the number of invoices.
 *
 * The test hands the reader more ids than the protocol can bind parameters
 * for and reads them from a real (in-process) Postgres.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { readSalePaymentAllocationsBatch } from '@/lib/sales/outstanding'

const TENANT_ID = '11111111-1111-4111-8111-1111111111f1'

/** More invoices than the 65,535 parameters a statement can bind. */
const SALE_COUNT = 70_000

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

/** Every statement the reader ran, with the parameters it bound. */
const statements: Array<{ text: string; params: unknown[] }> = []

function saleIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const tail = index.toString(16).padStart(12, '0')
    return `00000000-0000-4000-8000-${tail}`
  })
}

beforeAll(async () => {
  pglite = await createMigratedPglite()

  const fakeClient = {
    async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
      const params =
        values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
      const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
      statements.push({ text, params })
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
    release() {},
  }

  testDb = drizzle(fakeClient as never, { schema })
}, 240_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

beforeEach(() => {
  statements.length = 0
})

describe('Station 1.9c.ii (review round 3, P1): the ids of a batch read are one parameter', () => {
  it('reads the money of more invoices than a statement can bind parameters for', async () => {
    const ids = saleIds(SALE_COUNT)

    const allocations = await readSalePaymentAllocationsBatch(
      COMPANY_SCOPE,
      testDb,
      TENANT_ID,
      ids.map((id) => ({
        id,
        paidAmount: '0.000',
        status: 'completed',
        voidedAt: null,
        createdAt: null,
      })),
      'KWD',
    )

    // The reader answered every invoice it was handed.
    expect(allocations.size).toBe(SALE_COUNT)

    // The FIVE queries of the batch (the payments, the returns, the payment
    // entries, the journal entries and the events of the deposit that
    // funded the sales) bind the ids as one uuid[] parameter, so the
    // parameters of a statement never grow with the invoices.
    //
    // Station 4.11 (Carbon round 5, finding 1): the reading of many sales
    // reads the money of the deposit of every one of them, the way the
    // reading of one sale does. The events that the returns of the batch
    // gave back are read only when the batch has returns.
    expect(statements).toHaveLength(5)
    for (const statement of statements) {
      expect(statement.text).toMatch(/ANY\(\$\d+::uuid\[\]\)/)
      expect(statement.params.length).toBeLessThanOrEqual(8)
      expect(statement.params.filter((param) => Array.isArray(param))).toHaveLength(1)
      expect(statement.params.find((param) => Array.isArray(param))).toHaveLength(SALE_COUNT)
    }
  })
})
