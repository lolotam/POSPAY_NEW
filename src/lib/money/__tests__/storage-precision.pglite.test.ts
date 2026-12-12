/** @jest-environment node */

/**
 * Station 2.7 (2.7b, T020) — the K1 storage matrix of the money columns.
 *
 * The matrix of the specification (spec.md — Storage and calculation
 * precision) characterizes the storage of the money: the preparation of an
 * amount for a scale-3 column and the value the database gives back.
 *
 * The suite runs against a real database (PGlite) with the real column of
 * the schema, and every read happens inside the tenant context of its owner
 * with an explicit tenant predicate, so a row of another tenant stays
 * invisible.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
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

import { and, eq } from 'drizzle-orm'
import { suppliers } from '@/lib/db/schema'
import { __resetAppRoleCheckForTests, withTenant } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'
import { formatMoney } from '../format'
import { toDbAmount } from '../money'

/** The matrix of the specification: the currency and the tenant that owns it. */
const MATRIX: ReadonlyArray<readonly [string, string]> = [
  ['KWD', '11111111-1111-4111-8111-111111111101'],
  ['BHD', '11111111-1111-4111-8111-111111111102'],
  ['OMR', '11111111-1111-4111-8111-111111111103'],
  ['SAR', '11111111-1111-4111-8111-111111111104'],
  ['AED', '11111111-1111-4111-8111-111111111105'],
  ['QAR', '11111111-1111-4111-8111-111111111106'],
]

/** The tenant that owns nothing of the matrix. */
const FOREIGN_TENANT = '11111111-1111-4111-8111-111111111199'

/** The canonical input of the matrix. */
const INPUT = '1234.567'

const originalAppRole = process.env.DATABASE_APP_ROLE

describe('Station 2.7: the K1 storage matrix (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    testPool = pgliteAsPool(pglite)

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    for (const [currency, tenantId] of MATRIX) {
      await pglite.query(
        `INSERT INTO tenants (id, name, slug, email, business_type, date_format, time_format, timezone, currency)
         VALUES ($1, $2, $3, $4, 'retail', 'DD/MM/YYYY', '24h', 'Asia/Kuwait', $5)`,
        [
          tenantId,
          'Tenant ' + currency,
          'tenant-' + currency.toLowerCase(),
          currency.toLowerCase() + '@example.com',
          currency,
        ],
      )
    }

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type, date_format, time_format, timezone, currency)
       VALUES ($1, 'Foreign Tenant', 'tenant-foreign', 'foreign@example.com', 'retail', 'DD/MM/YYYY', '24h', 'Asia/Kuwait', 'KWD')`,
      [FOREIGN_TENANT],
    )

    // The rows are written with the preparation of the application: the
    // amount is rounded at the minor unit of the currency and written at
    // the scale of the column.
    for (const [currency, tenantId] of MATRIX) {
      await pglite.query(
        `INSERT INTO suppliers (tenant_id, name, balance) VALUES ($1, $2, $3)`,
        [tenantId, 'Supplier ' + currency, toDbAmount(INPUT, currency, { integerDigits: 11 })],
      )
    }

    await pglite.query(
      `INSERT INTO suppliers (tenant_id, name, balance) VALUES ($1, 'Foreign Supplier', $2)`,
      [FOREIGN_TENANT, toDbAmount(INPUT, 'KWD', { integerDigits: 11 })],
    )
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  /** The balance of the supplier of a tenant, read in the tenant context. */
  async function readBalance(tenantId: string, name: string): Promise<string | undefined> {
    const rows = await withTenant(
      systemTenant(tenantId, 'station 2.7 reads the stored balance'),
      async (tdb) =>
        tdb
          .select({ balance: suppliers.balance })
          .from(suppliers)
          .where(and(eq(suppliers.tenantId, tenantId), eq(suppliers.name, name))),
    )

    return rows[0]?.balance
  }

  it('holds the balance column at scale 3', async () => {
    const columns = await pglite.query<{
      numeric_precision: number
      numeric_scale: number
    }>(
      `SELECT numeric_precision, numeric_scale
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'suppliers' AND column_name = 'balance'`,
    )

    expect(columns.rows[0]?.numeric_precision).toBe(14)
    expect(columns.rows[0]?.numeric_scale).toBe(3)
  })

  it.each(MATRIX)('stores the prepared amount of %s and reads it back', async (currency, tenantId) => {
    const prepared = toDbAmount(INPUT, currency, { integerDigits: 11 })

    // The preparation and the read-back are two separate assertions.
    expect(prepared).toBe(currencyDecimalsExpected(currency))

    await expect(readBalance(tenantId, 'Supplier ' + currency)).resolves.toBe(prepared)
  })

  it('never shows the row of another tenant', async () => {
    const [first] = MATRIX

    await expect(readBalance(first[1], 'Foreign Supplier')).resolves.toBeUndefined()
  })

  it('keeps the small non-zero third decimal of a KWD amount', async () => {
    const tenantId = MATRIX[0][1]

    await pglite.query(
      `INSERT INTO suppliers (tenant_id, name, balance) VALUES ($1, 'Small Supplier', $2)`,
      [tenantId, toDbAmount('0.001', 'KWD', { integerDigits: 11 })],
    )

    await expect(readBalance(tenantId, 'Small Supplier')).resolves.toBe('0.001')
  })

  it('keeps a negative amount negative in the column', async () => {
    const tenantId = MATRIX[0][1]

    await pglite.query(
      `INSERT INTO suppliers (tenant_id, name, balance) VALUES ($1, 'Negative Supplier', $2)`,
      [tenantId, toDbAmount('-0.001', 'KWD', { integerDigits: 11 })],
    )

    await expect(readBalance(tenantId, 'Negative Supplier')).resolves.toBe('-0.001')
  })

  it('does not change the stored value when the amount is presented', async () => {
    const tenantId = MATRIX[0][1]
    const stored = await readBalance(tenantId, 'Supplier KWD')

    formatMoney(stored ?? '0', 'KWD', { symbol: false })

    await expect(readBalance(tenantId, 'Supplier KWD')).resolves.toBe(stored)
  })
})

/**
 * The scale-3 value of the matrix, written here so the expectation does not
 * come from the module under test.
 */
function currencyDecimalsExpected(currency: string): string {
  return currency === 'KWD' || currency === 'BHD' || currency === 'OMR'
    ? '1234.567'
    : '1234.570'
}
