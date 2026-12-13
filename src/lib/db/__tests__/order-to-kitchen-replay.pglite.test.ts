/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import * as replay from '@/lib/db/test-support/replay-migrations'

jest.setTimeout(120000)
const predecessor = '0163_seed_vehicle_makes_models'
const tip = '0164_sales_tip_amount'

async function hasTip(pg: PGlite) {
  const result = await pg.query(
    "select 1 from information_schema.columns where table_schema='public' and table_name='sales' and column_name='tip_amount'",
  )
  return result.rows.length === 1
}

it('rejects an unknown cutoff instead of silently applying the entire journal', async () => {
  await expect(replay.createMigratedPglite({ until: 'not-in-journal' }).then(pg => pg.close())).rejects.toThrow('not-in-journal')
})

it('rolls back every pending entry on a late failure, then permits a clean retry', async () => {
  const pg = await replay.createMigratedPglite({ until: predecessor })
  try {
    expect(await hasTip(pg)).toBe(false)
    const pending = replay.applyPendingMigrations
    expect(pending).toEqual(expect.any(Function))
    await expect(pending(pg, predecessor, async (target, tag) => {
      await replay.applyJournaledMigration(target, tag)
      if (tag === tip) await target.exec('select 1 / 0')
    })).rejects.toThrow(/division by zero/)
    expect(await hasTip(pg)).toBe(false)
    await pending(pg, predecessor)
    expect(await hasTip(pg)).toBe(true)
  } finally {
    await pg.close()
  }
})

it('preserves the default full replay', async () => {
  const pg = await replay.createMigratedPglite()
  try {
    expect(await hasTip(pg)).toBe(true)
  } finally {
    await pg.close()
  }
})

