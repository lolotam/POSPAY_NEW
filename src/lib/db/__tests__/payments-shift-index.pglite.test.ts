/** @jest-environment node */

/**
 * The migration of the shift of a payment (owner decision B of 2026-12-11,
 * fix round 2, P1-4).
 *
 * One migration carries everything the drawer needs to read the money of a
 * shift: the column, the tenant key of the shift, the foreign key of the
 * payment and the partial index of the read path.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'

describe('the migration of the shift of a payment (PGlite)', () => {
  let pglite: PGliteType

  beforeAll(async () => {
    pglite = await createMigratedPglite()
  }, 240_000)

  afterAll(async () => {
    await pglite?.close()
  })

  async function exists(sql: string): Promise<boolean> {
    const result = await pglite.query<{ exists: boolean }>(sql)
    return result.rows[0]?.exists === true
  }

  it('carries the column, the tenant key of the shift and the foreign key', async () => {
    expect(
      await exists(`SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'payments' AND column_name = 'pos_opening_entry_id'
      ) AS exists`),
    ).toBe(true)

    expect(
      await exists(`SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'pos_opening_entries_tenant_id_id_key' AND contype = 'u'
      ) AS exists`),
    ).toBe(true)

    expect(
      await exists(`SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'payments_tenant_id_pos_opening_entry_id_fkey' AND contype = 'f'
      ) AS exists`),
    ).toBe(true)
  })

  it('carries the partial index of the read path of the drawer', async () => {
    const result = await pglite.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
       WHERE tablename = 'payments' AND indexdef ILIKE '%pos_opening_entry_id%'`,
    )

    expect(result.rows).toHaveLength(1)
    // Only the rows that name a shift are in the index: a legacy row (NULL)
    // is read through its sale.
    expect(result.rows[0].indexdef).toMatch(/pos_opening_entry_id IS NOT NULL/)
    expect(result.rows[0].indexdef).toMatch(/tenant_id/)
  })
})
