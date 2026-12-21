/** @jest-environment node */
import { types } from 'node:util'
import { sql } from 'drizzle-orm'
import { drizzle, type NodePgClient, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { pgTable, timestamp } from 'drizzle-orm/pg-core'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

const probe = pgTable('timestamp_probe', {
  eta: timestamp('eta'),
  atOffset: timestamp('at_offset', { withTimezone: true }),
})
const PLAIN_SQL = `SELECT TIMESTAMP WITHOUT TIME ZONE '2026-12-20 20:30:00.123456' AS ts,
  DATE '2026-12-20' AS d, TIMESTAMPTZ '2026-12-20 20:30:00-05' AS tstz,
  CAST(NULL AS TIMESTAMP WITHOUT TIME ZONE) AS null_ts`

type PoolClient = Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>

describe('pgliteAsPool timestamp parity', () => {
  const pg = createReplayPglite()
  let client!: PoolClient
  let db!: NodePgDatabase
  let baseObj!: unknown[]
  let baseArr!: unknown[]

  beforeAll(async () => {
    baseObj = (await pg.query(PLAIN_SQL)).rows
    baseArr = (await pg.query(PLAIN_SQL, [], { rowMode: 'array' })).rows
    client = await pgliteAsPool(pg).connect()
    db = drizzle(client as unknown as NodePgClient)
  }, 30000)

  afterAll(async () => {
    try {
      client?.release()
    } finally {
      await pg.close()
    }
  })

  it('maps TIMESTAMP WITHOUT TIME ZONE as UTC through Drizzle', async () => {
    const [row] = await db
      .select({ eta: sql`TIMESTAMP WITHOUT TIME ZONE '2026-12-20 20:30:00'`.mapWith(probe.eta) })
      .from(sql`(VALUES (1)) AS _probe`)
    expect(types.isDate(row?.eta)).toBe(true)
    expect(row?.eta?.toISOString()).toBe('2026-12-20T20:30:00.000Z')
  })

  it('preserves unmapped timestamp text in db.execute object mode', async () => {
    const executed = await db.execute(sql`SELECT TIMESTAMP WITHOUT TIME ZONE '2026-12-20 20:30:00.123456' AS ts`)
    expect(executed.rows[0]?.ts).toBe('2026-12-20 20:30:00.123456')
  })

  it('preserves unmapped timestamp text, mapped nulls, and timestamptz instants in select', async () => {
    const [row] = await db
      .select({
        rawTs: sql`TIMESTAMP WITHOUT TIME ZONE '2026-12-20 20:30:00.123456'`,
        nullTs: sql`CAST(NULL AS TIMESTAMP WITHOUT TIME ZONE)`.mapWith(probe.eta),
        atOffset: sql`TIMESTAMPTZ '2026-12-20 20:30:00-05'`.mapWith(probe.atOffset),
      })
      .from(sql`(VALUES (1)) AS _probe`)
    expect(row?.rawTs).toBe('2026-12-20 20:30:00.123456')
    expect(row?.nullTs).toBeNull()
    expect(types.isDate(row?.atOffset)).toBe(true)
    expect(row?.atOffset?.toISOString()).toBe('2026-12-21T01:30:00.000Z')
  })

  it('retains PGlite defaults for plain queries without type overrides', async () => {
    expect((await client.query(PLAIN_SQL)).rows).toEqual(baseObj)
    expect((await client.query({ text: PLAIN_SQL, rowMode: 'array' })).rows).toEqual(baseArr)
    expect((await pg.query(PLAIN_SQL)).rows).toEqual(baseObj)
    expect((await pg.query(PLAIN_SQL, [], { rowMode: 'array' })).rows).toEqual(baseArr)
  })
})
