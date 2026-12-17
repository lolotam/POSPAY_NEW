/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'
import { Pool, type PoolClient } from 'pg'
import { performance } from 'node:perf_hooks'
import { reserveFixture, seedBookingCompany } from '../test-support/fixtures'
import { deleteServiceAppointments } from '../cleanup'

const connectionString = process.env.SERVICE_APPOINTMENTS_TEST_DATABASE_URL
if (connectionString !== undefined) {
  let target: URL
  try { target = new URL(connectionString) } catch { throw new Error('Expected a local disposable PostgreSQL test URL') }
  if (!['postgres:', 'postgresql:'].includes(target.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
    || target.search || target.hash || !/^\/[a-z0-9_]*test[a-z0-9_]*$/i.test(target.pathname)) {
    throw new Error('Expected a local disposable PostgreSQL test URL')
  }
}

const negativeControl = process.env.SERVICE_APPOINTMENTS_TEST_NO_EXCLUSION === '1'
const missingWait = 'D1 did not observe the expected exclusion wait'
const exclusion = 'service_appointments_staff_excl'

async function setupDatabase(admin: PoolClient) {
  const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] }
  const head = journal.entries.at(-1)
  if (!head) throw new Error('Booking migration journal is empty')
  const snapshot = JSON.parse(readFileSync(`drizzle/meta/${head.tag.slice(0, 4)}_snapshot.json`, 'utf8')) as {
    tables: Record<string, unknown>
  }
  const tables = Object.keys(snapshot.tables)
  const state = async () => {
    const { rows: [result] } = await admin.query<{
      exclusion_definition: string | null
      ready: boolean
      empty: boolean
    }>(`
      SELECT
        (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
         WHERE c.conrelid = to_regclass('public.service_appointments')
           AND c.conname = $1 AND c.contype = 'x' AND c.convalidated AND NOT c.condeferrable
        ) AS exclusion_definition,
        EXISTS (SELECT FROM pg_extension WHERE extname = 'btree_gist')
          AND NOT EXISTS (SELECT FROM unnest($2::text[]) AS expected(name) WHERE to_regclass(expected.name) IS NULL)
          AND EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user')
          AND (SELECT count(*) = 4
            FROM pg_class c JOIN pg_policies p ON p.schemaname = 'public' AND p.tablename = c.relname
            WHERE c.relnamespace = 'public'::regnamespace AND c.relrowsecurity AND c.relforcerowsecurity
              AND p.policyname = 'tenant_isolation_policy' AND p.roles = ARRAY['app_user'::name]
              AND c.relname IN ('service_appointments', 'service_appointment_events',
                'service_appointment_lines', 'service_booking_buffers')
              AND has_table_privilege((SELECT oid FROM pg_roles WHERE rolname = 'app_user'), c.oid, 'SELECT')
              AND has_table_privilege((SELECT oid FROM pg_roles WHERE rolname = 'app_user'), c.oid, 'INSERT')) AS ready,
        NOT EXISTS (
          SELECT FROM pg_namespace WHERE nspname NOT IN ('public', 'information_schema') AND nspname !~ '^pg_'
        ) AND NOT EXISTS (
          SELECT FROM pg_depend
          WHERE refclassid = 'pg_namespace'::regclass AND refobjid = 'public'::regnamespace
        ) AS empty
    `, [exclusion, tables])
    return result
  }
  const initial = await state()
  if (initial.ready && initial.exclusion_definition) return initial.exclusion_definition
  if (!initial.empty) throw new Error('Empty or fully migrated booking test database required')

  // Keep the historical breakpoints in autocommit: some entries use new enum values.
  for (const { tag } of journal.entries) {
    await applyJournaledMigration({ exec: statement => admin.query(statement) }, tag)
  }
  const migrated = await state()
  if (!migrated.ready || !migrated.exclusion_definition) {
    throw new Error('Booking migrations did not install the required test schema')
  }
  return migrated.exclusion_definition
}

const run = connectionString === undefined ? describe.skip : describe
run('service appointment exclusion on independent PostgreSQL sessions', () => {
  let pool: Pool
  let company: Awaited<ReturnType<typeof seedBookingCompany>>

  let restoreExclusion: string | undefined

  beforeAll(async () => {
    pool = new Pool({ connectionString, max: 3, statement_timeout: 8000, connectionTimeoutMillis: 5000 })
    const admin = await pool.connect()
    try {
      const definition = await setupDatabase(admin)
      await admin.query('BEGIN')
      const seeded = await seedBookingCompany(admin.query.bind(admin))
      if (negativeControl) {
        await admin.query(`ALTER TABLE public.service_appointments DROP CONSTRAINT ${exclusion}`)
      }
      await admin.query('COMMIT')
      company = seeded
      if (negativeControl) restoreExclusion = definition
    } finally {
      await admin.query('ROLLBACK').finally(() => admin.release())
    }
  }, 120_000)

  afterAll(async () => {
    try {
      if (!company) return
      const admin = await pool.connect()
      try {
        await admin.query('BEGIN')
        await deleteServiceAppointments(admin, company.tenantId)
        for (const table of ['employee_profiles', 'users', 'customers', 'items', 'branches', 'activities']) {
          await admin.query(`DELETE FROM public.${table} WHERE tenant_id = $1`, [company.tenantId])
        }
        await admin.query('DELETE FROM tenants WHERE id = $1', [company.tenantId])
        if (restoreExclusion) {
          await admin.query(`ALTER TABLE public.service_appointments ADD CONSTRAINT ${exclusion} ${restoreExclusion}`)
        }
        await admin.query('COMMIT')
      } finally {
        await admin.query('ROLLBACK').finally(() => admin.release())
      }
    } finally {
      await pool?.end()
    }
  })

  async function start(client: PoolClient) {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    await client.query('SET LOCAL ROLE app_user')
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [company.tenantId])
    const { rows: [context] } = await client.query('SELECT current_user AS role, pg_backend_pid() AS pid')
    expect(context.role).toBe('app_user')
    return context.pid as number
  }

  async function compete(mode: 'commit' | 'rollback' | 'update' | 'controls', time: string) {
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    const a = await pool.connect()
    const b = await pool.connect()
    const observer = await pool.connect()
    let pending: Promise<unknown> | undefined
    let rightPid: number | undefined
    let settled = false
    try {
      const left = await start(a)
      const right = await start(b)
      rightPid = right
      if (mode === 'update') {
        await reserveFixture(b.query.bind(b), company, { id: ids[1], time, status: 'cancelled' })
        await b.query('COMMIT')
        await start(b)
      }
      await reserveFixture(a.query.bind(a), company, { id: ids[0], time })
      const rivalTime = time.replace(/:00$/, ':35')
      if (mode === 'controls') {
        await reserveFixture(b.query.bind(b), company, { id: ids[1], time: time.replace(/:00$/, ':40') })
        await reserveFixture(b.query.bind(b), company, { id: ids[2], time, staff: company.otherStaff })
        for (const status of ['cancelled', 'no_show']) {
          const id = randomUUID()
          ids.push(id)
          await reserveFixture(b.query.bind(b), company, { id, time, status })
        }
        await b.query('COMMIT')
        await a.query('ROLLBACK')
        expect((await observer.query('SELECT id FROM service_appointments WHERE id = ANY($1::uuid[])', [ids])).rows)
          .toHaveLength(4)
        return
      }

      const rival = mode === 'update'
        ? b.query("UPDATE service_appointments SET status='confirmed' WHERE tenant_id=$1 AND id=$2", [company.tenantId, ids[1]])
        : reserveFixture(b.query.bind(b), company, { id: ids[1], branch: company.west, time: rivalTime })
      const outcome = rival.then(() => null, (error: unknown) => error).finally(() => { settled = true })
      pending = outcome
      const deadline = performance.now() + 4000
      let edge = false
      while (!settled && performance.now() < deadline) {
        const result = await observer.query(`SELECT
          pg_blocking_pids(pid) = ARRAY[$1::int] AS edge, wait_event_type, wait_event, query
          FROM pg_stat_activity WHERE pid = $2`, [left, right])
        const row = result.rows[0]
        if (row?.edge) {
          expect(row).toMatchObject({ wait_event_type: 'Lock', wait_event: 'transactionid' })
          expect(row.query).toMatch(mode === 'update' ? /^UPDATE service_appointments/ : /^INSERT INTO service_appointments/)
          edge = true
          break
        }
      }
      if (!edge) {
        if (negativeControl) {
          expect(settled).toBe(true)
          expect(await outcome).toBeNull()
          await b.query('COMMIT')
          await a.query('COMMIT')
          const { rows } = await observer.query(`
            SELECT count(*)::int AS pairs
            FROM public.service_appointments a
            JOIN public.service_appointments b
              ON a.tenant_id = b.tenant_id AND a.staff_user_id = b.staff_user_id AND a.id < b.id
             AND tstzrange(a.starts_at, a.blocked_until, '[)') && tstzrange(b.starts_at, b.blocked_until, '[)')
            WHERE a.id = ANY($1::uuid[]) AND b.id = ANY($1::uuid[])
          `, [ids])
          expect(rows).toEqual([{ pairs: 1 }])
        }
        throw new Error(missingWait)
      }
      expect(settled).toBe(false)
      await a.query(mode === 'rollback' ? 'ROLLBACK' : 'COMMIT')
      const error = await outcome
      if (mode === 'rollback') {
        expect(error).toBeNull()
        await b.query('COMMIT')
      } else {
        expect(error).toMatchObject({ code: '23P01', constraint: 'service_appointments_staff_excl' })
        await b.query('ROLLBACK')
      }
      const { rows } = await observer.query('SELECT id, status FROM service_appointments WHERE id = ANY($1::uuid[])', [ids])
      expect(rows).toHaveLength(mode === 'update' ? 2 : 1)
      expect(rows).toContainEqual({ id: mode === 'rollback' ? ids[1] : ids[0], status: 'scheduled' })
      if (mode === 'update') expect(rows).toContainEqual({ id: ids[1], status: 'cancelled' })
    } catch (error) {
      if (pending && !settled && rightPid !== undefined) {
        await observer.query('SELECT pg_cancel_backend($1::int)', [rightPid]).catch(() => undefined)
      }
      throw error
    } finally {
      try {
        await a.query('ROLLBACK')
        if (pending) await pending
        await b.query('ROLLBACK')
      } finally {
        a.release()
        b.release()
        observer.release()
      }
    }
  }

  if (negativeControl) {
    it('negative control: D1 loses its blocker and both overlapping rows commit', async () => {
      await expect(compete('commit', '09:00')).rejects.toThrow(missingWait)
    }, 15_000)
    return
  }

  it('D1 rejects a cross-branch buffer overlap after commit', () => compete('commit', '09:00'), 15_000)
  it('D1 admits the rival after rollback', () => compete('rollback', '11:00'), 15_000)
  it('D2 rejects reactivation and retains the old row', () => compete('update', '13:00'), 15_000)
  it('D3 permits adjacent, different staff and released rows while A remains open', () => compete('controls', '15:00'), 15_000)
})
