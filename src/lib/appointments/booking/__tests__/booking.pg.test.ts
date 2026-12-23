/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { Pool, type PoolClient } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { performance } from 'node:perf_hooks'
import { reserveFixture, seedBookingCompany, seedBookingShift } from '../test-support/fixtures'
import { deleteServiceAppointments } from '../cleanup'
import type { TenantDb } from '@/lib/db/tenant-context'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { createBookingAccess } from '../access'
import { createBookingWriter, previewBooking } from '../create'
import { createBookingChanger } from '../change'
import { createBookingReceiptWriter } from '../http'
import { writeBuffer } from '../buffer'
import { connectionString, setupDatabase, trackPostgresCompetitor } from '../test-support/postgres'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

const negativeControl = process.env.SERVICE_APPOINTMENTS_TEST_NO_EXCLUSION === '1'
const missingWait = 'D1 did not observe the expected exclusion wait'
const exclusion = 'service_appointments_staff_excl'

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
      if (!negativeControl) {
        await seedBookingShift(admin.query.bind(admin), seeded)
        await seedBookingShift(admin.query.bind(admin), seeded, { staffUserId: seeded.otherStaff, branchId: seeded.west })
      }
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
        for (const table of ['attendance_occurrences', 'attendance_shift_definitions', 'activity_logs', 'employee_profiles', 'users', 'customers', 'items', 'item_units', 'units_of_measure', 'branches', 'activities']) {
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
    await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [company.tenantId])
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
      const expectedQuery = mode === 'update' ? /^UPDATE service_appointments/ : /^INSERT INTO service_appointments/
      let edge = false
      while (performance.now() < deadline && !(negativeControl && settled)) {
        const result = await observer.query(`SELECT
          pg_blocking_pids(pid) = ARRAY[$1::int] AS edge, wait_event_type, wait_event, query
          FROM pg_stat_activity WHERE pid = $2`, [left, right])
        const row = result.rows[0]
        // The blocker edge can be visible before pg_stat_activity reports the wait.
        if (row?.edge && row.wait_event_type === 'Lock' && row.wait_event === 'transactionid' && expectedQuery.test(row.query)) {
          expect(row).toMatchObject({ wait_event_type: 'Lock', wait_event: 'transactionid' })
          expect(row.query).toMatch(expectedQuery)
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

  const authorize = createBookingAccess(async () => true)
  const receipt = createBookingReceiptWriter(async () => true)
  const create = createBookingWriter(authorize, receipt)
  const change = createBookingChanger(authorize, receipt)
  const session = (id = company.actor) => ({ user: { id, tenantId: company.tenantId } })
  const draft = (scheduledTime: string) => ({ branchId: company.east, customerId: company.customer,
    staffUserId: company.staff, serviceItemIds: [company.item], scheduledDate: '2099-01-02', scheduledTime })
  const db = (client: PoolClient) => drizzle(client) as unknown as TenantDb

  async function prepared(tx: TenantDb, input: ReturnType<typeof draft>) {
    const response = await previewBooking(tx, session(), COMPANY_SCOPE, input, authorize)
    expect(response.status).toBe(200)
    return { ...input, previewRevision: (await response.json()).previewRevision as string }
  }

  async function withCompetitors(run: (context: {
    a: PoolClient; b: PoolClient; observer: PoolClient; left: TenantDb; right: TenantDb;
    track: <T>(request: Promise<T>) => Promise<T>;
    waitForBlocker: (query: RegExp, staffId?: string) => Promise<void>
  }) => Promise<void>) {
    const a = await pool.connect()
    const b = await pool.connect()
    const observer = await pool.connect()
    try {
      const first = await start(a)
      const second = await start(b)
      expect(first).not.toBe(second)
      const waitForBlocker = async (query: RegExp, staffId?: string) => {
        const deadline = performance.now() + 4000
        while (performance.now() < deadline) {
          const key = staffId ? `service-booking-staff:${company.tenantId}:${staffId}` : null
          const { rows: [lock] } = await observer.query(`select activity.query from pg_stat_activity activity
            where activity.pid=$2 and activity.wait_event_type='Lock' and $1::int=any(pg_blocking_pids(activity.pid))
              and ($3::text is null or (activity.wait_event='advisory' and exists (
                select 1 from pg_locks waiter join pg_locks holder using (locktype, database, classid, objid, objsubid)
                where waiter.pid=$2 and holder.pid=$1 and not waiter.granted and holder.granted
                  and waiter.locktype='advisory' and waiter.objsubid=1
                  and waiter.mode='ExclusiveLock' and holder.mode='ExclusiveLock'
                  and (waiter.classid::bigint << 32 | waiter.objid::bigint)=hashtextextended($3, 0)
              )))`, [first, second, key])
          if (lock && query.test(lock.query)) return
        }
        throw Error('Expected a PostgreSQL blocker edge between the writers')
      }
      const competitor = trackPostgresCompetitor(observer, second)
      try { await run({ a, b, observer, left: db(a), right: db(b), waitForBlocker, track: competitor.track }) }
      finally { await competitor.cancelAndWait() }
    } finally {
      try {
        await a.query('ROLLBACK')
        await b.query('ROLLBACK')
      } finally {
        a.release()
        b.release()
        observer.release()
      }
    }
  }

  it('W1 serializes 100 contested pairs and replays each winning key', async () => {
    for (let pair = 0; pair < 100; pair++) {
      await withCompetitors(async ({ a, b, observer, left, right, waitForBlocker, track }) => {
        const input = await prepared(left, draft('08:30'))
        const key = randomUUID()
        const loser = randomUUID()
        const first = await create(left, session(), COMPANY_SCOPE, key, input)
        expect(first.status).toBe(201)
        const { id } = await first.json()
        const waiting = track(create(right, session(company.otherStaff), COMPANY_SCOPE, loser, input).catch(error => error))
        await waitForBlocker(/^select pg_advisory_xact_lock\(/i, company.staff)
        await a.query('COMMIT')
        const refusal = await waiting
        expect(refusal).toMatchObject({ response: { status: 409 } })
        expect(await refusal.response.json()).toEqual({ code: 'STAFF_UNAVAILABLE' })
        await b.query('ROLLBACK')
        await start(b)
        const replay = await create(right, session(), COMPANY_SCOPE, key, input)
        expect(replay.headers.get('Idempotent-Replay')).toBe('true')
        await b.query('COMMIT')
        const { rows } = await observer.query(`select
          (select count(*)::int from service_appointments where tenant_id=$1 and scheduled_date='2099-01-02') as reservations,
          (select count(*)::int from service_appointment_events where appointment_id=$2 and tenant_id=$1) as events,
          (select count(*)::int from idempotency_keys where tenant_id=$1 and key=any($3::uuid[]) and status='done') as receipts,
          (select count(*)::int from service_appointments p join service_appointments q
            on p.tenant_id=q.tenant_id and p.staff_user_id=q.staff_user_id and p.id<q.id
            and p.starts_at<q.blocked_until and q.starts_at<p.blocked_until
            where p.tenant_id=$1 and p.status not in ('cancelled','no_show') and q.status not in ('cancelled','no_show')) as overlaps`,
        [company.tenantId, id, [key, loser]])
        expect(rows).toEqual([{ reservations: 1, events: 1, receipts: 1, overlaps: 0 }])
        await observer.query('delete from service_appointment_events where tenant_id=$1 and appointment_id=$2', [company.tenantId, id])
        await observer.query('delete from service_appointment_lines where tenant_id=$1 and appointment_id=$2', [company.tenantId, id])
        await observer.query('delete from service_appointments where tenant_id=$1 and id=$2', [company.tenantId, id])
      })
    }
  }, 180000)

  it('H5 a committed buffer revision invalidates the waiting create preview', async () => {
    await withCompetitors(async ({ a, b, left, right, waitForBlocker, track }) => {
      // Preview is a completed request before the independent write transactions compete.
      const input = await prepared(right, draft('10:00'))
      await b.query('COMMIT')
      await start(b)
      expect((await writeBuffer(left, session(), company.item, randomUUID(), { expectedVersion: 0, bufferMinutes: 15 })).status).toBe(200)
      const waiting = track(create(right, session(company.otherStaff), COMPANY_SCOPE, randomUUID(), input).catch(error => error))
      await waitForBlocker(/from "items".+for share/i)
      await a.query('COMMIT')
      const outcome = await waiting
      expect(outcome).toMatchObject({ response: { status: 409 } })
      expect(await outcome.response.json()).toEqual({ code: 'PREVIEW_CHANGED' })
    })
  }, 15_000)

  it('W2 competing lifecycle writes wait, then see the new version after a cancellation', async () => {
    await withCompetitors(async ({ a, b, left, right, waitForBlocker, track }) => {
      const input = await prepared(left, draft('12:00'))
      const { id } = await (await create(left, session(), COMPANY_SCOPE, randomUUID(), input)).json()
      await a.query('COMMIT')
      await start(a)
      expect((await change(left, session(), COMPANY_SCOPE, id, randomUUID(), {
        action: 'status', intent: { action: 'cancel', reason: 'Schedule changed', expectedVersion: 1 },
      })).response.status).toBe(200)
      const waiting = track(change(right, session(company.otherStaff), COMPANY_SCOPE, id, randomUUID(), {
        action: 'status', intent: { action: 'confirm', expectedVersion: 1 },
      }).catch(error => error))
      await waitForBlocker(/^select pg_advisory_xact_lock\(/i, company.staff)
      await a.query('COMMIT')
      const refusal = await waiting
      expect(refusal).toMatchObject({ response: { status: 409 } })
      expect(await refusal.response.json()).toEqual({ code: 'APPOINTMENT_CHANGED' })
      await b.query('ROLLBACK')
      await start(b)
      expect((await create(right, session(company.otherStaff), COMPANY_SCOPE, randomUUID(), input)).status).toBe(201)
    })
  }, 15_000)

  it('W2 opposite employee moves acquire their users in a common order', async () => {
    await withCompetitors(async ({ a, b, left, right, waitForBlocker, track }) => {
      const east = await prepared(left, draft('14:00'))
      const west = await prepared(left, { ...draft('15:00'), branchId: company.west, staffUserId: company.otherStaff })
      const { id: first } = await (await create(left, session(), COMPANY_SCOPE, randomUUID(), east)).json()
      const { id: second } = await (await create(left, session(), COMPANY_SCOPE, randomUUID(), west)).json()
      await a.query('COMMIT')
      await start(a)
      const baseline = { expectedVersion: 1, scheduledDate: east.scheduledDate }
      const outbound = { ...baseline, appointmentId: first, branchId: company.west, staffUserId: company.otherStaff, scheduledTime: '16:00' }
      const inbound = { ...baseline, appointmentId: second, branchId: company.east, staffUserId: company.staff, scheduledTime: '17:00' }
      const outgoing = await previewBooking(left, session(), COMPANY_SCOPE, outbound, authorize)
      const incoming = await previewBooking(right, session(company.otherStaff), COMPANY_SCOPE, inbound, authorize)
      expect([outgoing.status, incoming.status]).toEqual([200, 200])
      expect((await change(left, session(), COMPANY_SCOPE, first, randomUUID(), {
        action: 'move', intent: { ...outbound, previewRevision: (await outgoing.json()).previewRevision },
      })).response.status).toBe(200)
      const waiting = track(change(right, session(company.otherStaff), COMPANY_SCOPE, second, randomUUID(), {
        action: 'move', intent: { ...inbound, previewRevision: (await incoming.json()).previewRevision },
      }).catch(error => error))
      await waitForBlocker(/^select pg_advisory_xact_lock\(/i, [company.staff, company.otherStaff].sort()[0])
      await a.query('COMMIT')
      expect((await waiting).response.status).toBe(200)
      await b.query('COMMIT')
    })
  }, 15_000)
})
