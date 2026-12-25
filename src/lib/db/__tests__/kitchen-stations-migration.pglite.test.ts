/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { applyJournaledMigration, applyPendingMigrations, createMigratedPglite } from '../test-support/replay-migrations'
import { seedRestaurantFixture, seedLegacyBatch } from '../test-support/restaurant-fixture'

it('replays from the journal predecessor atomically and preserves legacy evidence', async () => {
  const entries: { tag: string; idx: number }[] =
    JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')).entries
  const index = entries.findIndex(e => e.tag.endsWith('_kitchen_stations'))
  expect(index).toBeGreaterThan(0)
  const previous = entries[index - 1]
  expect(entries[index].idx).toBe(previous.idx + 1)
  const pg = await createMigratedPglite({ until: previous.tag })
  try {
    const f = await seedRestaurantFixture(pg)
    const id = await seedLegacyBatch(pg, f.a1, f.cashier, 1, 'uncertain', true)
    type Row = Record<string, unknown>
    const before = (await pg.query<Row>('select * from kitchen_orders where id=$1', [id])).rows[0]
    const line = (await pg.query<Row>('select * from kitchen_order_items where kitchen_order_id=$1', [id])).rows[0]
    await expect(pg.transaction(async tx => {
      await applyJournaledMigration(tx, entries[index].tag)
      throw Error('abort after DDL')
    })).rejects.toThrow('abort after DDL')
    expect((await pg.query("select to_regclass('kitchen_stations') as relation")).rows).toEqual([{ relation: null }])
    expect((await pg.query('select * from kitchen_orders')).rows).toEqual([before])
    await applyPendingMigrations(pg, previous.tag)
    expect((await pg.query('select * from kitchen_orders')).rows).toEqual([{ ...before, routing_version: 0 }])
    expect((await pg.query('select * from kitchen_order_items')).rows).toEqual([{ ...line, station_portion_id: null }])
    expect((await pg.query('select * from kitchen_station_portions')).rows).toEqual([])
    expect((await pg.query('select distinct kitchen_stations_enabled, kitchen_station_revision from branches')).rows)
      .toEqual([{ kitchen_stations_enabled: false, kitchen_station_revision: 0 }])
    await expect(pg.query('update branches set kitchen_stations_enabled=true where id=$1', [f.a1.branchId]))
      .rejects.toMatchObject({ code: '23514' })
    await expect(pg.query('update kitchen_orders set offline_handoff_revision=null where id=$1', [id]))
      .rejects.toMatchObject({ code: '23514' })
  } finally {
    await pg.close()
  }
}, 120000)
