/** @jest-environment node */
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, applyPendingMigrations, applyJournaledMigration } from '../test-support/replay-migrations'
import { expectedExclusionInventory, readExclusionInventory } from '../test-support/service-appointment-exclusions'
import { reserveFixture, seedBookingCompany } from '@/lib/appointments/booking/test-support/fixtures'

const predecessor = '0177_sales_delivery_fee_charged'
const tag = '0178_service_appointments'
const migration = () => readFileSync(`drizzle/${tag}.sql`, 'utf8').split('--> statement-breakpoint').map(s => s.trim())
const extension = "SELECT extname FROM pg_extension WHERE extname = 'btree_gist'"

it('installs registration only at replay and preserves staffless overlapping auto history', async () => {
  const db = await createMigratedPglite({ until: predecessor })
  try {
    expect((await db.query(extension)).rows).toEqual([])
    expect((await db.query("SELECT to_regclass('service_appointments') AS relation")).rows).toEqual([{ relation: null }])
    const { tenantId, east, customer } = await seedBookingCompany(db.query.bind(db))
    await db.query(`INSERT INTO appointments (tenant_id, branch_id, customer_id, scheduled_date, scheduled_time, duration_minutes, recurrence_pattern)
      VALUES ($1,$2,$3,'2026-12-20','09:00',NULL,'weekly'),($1,$2,$3,'2026-12-20','09:00',60,'none')`,
    [tenantId, east, customer])
    const before = await db.query('SELECT * FROM appointments ORDER BY id')
    const beforeCols = before.fields.map((f) => `"${f.name}"`).join(', ')
    await applyPendingMigrations(db, predecessor)
    expect((await db.query(extension)).rows).toEqual([{ extname: 'btree_gist' }])
    expect((await db.query(`SELECT ${beforeCols} FROM appointments ORDER BY id`)).rows).toEqual(before.rows)
    expect(await readExclusionInventory(db)).toEqual(expectedExclusionInventory)
  } finally {
    await db.close()
  }
}, 60_000)

it('rolls back every pending change when the overlap guard detects rows inserted before validation', async () => {
  const db = await createMigratedPglite({ until: predecessor })
  try {
    const company = await seedBookingCompany(db.query.bind(db))
    const replay = applyPendingMigrations(db, predecessor, async (target, pendingTag) => {
      expect(pendingTag).toBe(tag)
      const tx = target as Parameters<Parameters<PGlite['transaction']>[0]>[0]
      await tx.exec('CREATE TABLE service_appointments_sentinel (id integer)')
      for (const statement of migration()) {
        if (statement.startsWith('DO $preflight$')) {
          await reserveFixture(tx.query.bind(tx), company)
          await reserveFixture(tx.query.bind(tx), company, { branch: company.west, time: '09:35' })
        }
        await tx.exec(statement)
      }
    })
    await expect(replay).rejects.toMatchObject({ message: 'Overlapping service appointment candidates' })
    expect((await db.query(`SELECT to_regclass('service_appointments_sentinel') AS earlier,
      to_regclass('service_appointments') AS booking`)).rows).toEqual([{ earlier: null, booking: null }])
    expect((await db.query(extension)).rows).toEqual([])
    await db.exec('CREATE EXTENSION btree_gist')
    await applyPendingMigrations(db, predecessor, applyJournaledMigration)
    expect(await readExclusionInventory(db)).toEqual(expectedExclusionInventory)
  } finally {
    await db.close()
  }
}, 60_000)

it('reports nonfinite candidates without attempting date or timestamp arithmetic', async () => {
  const db = await createMigratedPglite()
  try {
    const company = await seedBookingCompany(db.query.bind(db))
    const id = await reserveFixture(db.query.bind(db), company)
    await db.query('CREATE TEMP TABLE candidate AS SELECT * FROM service_appointments WHERE id = $1', [id])
    const guard = migration().find(statement => statement.startsWith('DO $preflight$'))!
      .replaceAll('public.service_appointments', 'pg_temp.candidate')
    const invalidPredicate = guard.split('IF EXISTS (')[1].split(') THEN')[0]
    expect((await db.query(`SELECT count(*)::integer AS count FROM (${invalidPredicate}) invalid`)).rows).toEqual([{ count: 0 }])
    for (const column of ['scheduled_date', 'starts_at', 'blocked_until']) {
      for (const infinity of ['infinity', '-infinity']) {
        await db.query(`UPDATE candidate SET ${column} = $1`, [infinity])
        expect((await db.query(`SELECT count(*)::integer AS count FROM (${invalidPredicate}) invalid`)).rows).toEqual([{ count: 1 }])
        await expect(db.exec(guard)).rejects.toMatchObject({ message: 'Invalid service appointment candidates' })
      }
      await db.exec(`UPDATE candidate SET ${column} =
        (SELECT ${column} FROM service_appointments WHERE service_appointments.id = candidate.id)`)
    }
  } finally {
    await db.close()
  }
}, 60_000)

async function checkDrift(db: PGlite, ddl: string) {
  await db.exec('BEGIN')
  try {
    await db.exec(ddl)
    expect(await readExclusionInventory(db)).not.toEqual(expectedExclusionInventory)
  } finally {
    await db.exec('ROLLBACK')
  }
  expect(await readExclusionInventory(db)).toEqual(expectedExclusionInventory)
}

it('detects missing, altered and unexpected exclusions and demonstrates overlap without the exclusion', async () => {
  const db = await createMigratedPglite()
  try {
    const drop = 'ALTER TABLE service_appointments DROP CONSTRAINT service_appointments_staff_excl;'
    const add = `ALTER TABLE service_appointments ADD CONSTRAINT service_appointments_staff_excl
      EXCLUDE USING gist (tenant_id WITH =, staff_user_id WITH =, tstzrange(starts_at, blocked_until, '[)') WITH &&)
      WHERE (status <> 'cancelled');`
    await checkDrift(db, drop)
    await checkDrift(db, drop + add)
    await checkDrift(db, add.replace('service_appointments_staff_excl', 'extra_excl'))
    const a = await seedBookingCompany(db.query.bind(db))
    await db.exec('BEGIN')
    try {
      await db.exec(drop)
      await reserveFixture(db.query.bind(db), a)
      await reserveFixture(db.query.bind(db), a, { branch: a.west, time: '09:35' })
      expect((await db.query(`SELECT count(*)::integer AS pairs FROM service_appointments a
        JOIN service_appointments b ON a.id < b.id AND a.tenant_id = b.tenant_id AND a.staff_user_id = b.staff_user_id
        AND tstzrange(a.starts_at,a.blocked_until,'[)') && tstzrange(b.starts_at,b.blocked_until,'[)')`)).rows)
        .toEqual([{ pairs: 1 }])
    } finally {
      await db.exec('ROLLBACK')
    }
    expect(await readExclusionInventory(db)).toEqual(expectedExclusionInventory)
  } finally {
    await db.close()
  }
}, 60_000)
