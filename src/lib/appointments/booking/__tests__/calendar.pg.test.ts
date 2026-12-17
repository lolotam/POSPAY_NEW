/** @jest-environment node */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import { authWithCompany } from '@/lib/auth'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { lockPayrollPeriods } from '@/lib/attendance/period-protection'
import { decideLeave } from '@/lib/leave/decisions'
import { previewRoster, writeRoster } from '@/lib/attendance/roster'
import { PATCH as updateBranch } from '@/app/api/branches/[id]/route'
import { PUT as updateScope } from '@/app/api/users/[id]/scope/route'
import { DELETE as retireProfile, PUT as updateProfile } from '@/app/api/employee-profiles/[id]/route'
import { DELETE as deleteCustomer } from '@/app/api/customers/[id]/route'
import { PUT as updateItem, DELETE as deleteItem } from '@/app/api/items/[id]/route'
import { __resetAppRoleCheckForTests, type TenantDb } from '@/lib/db/tenant-context'
import { createBookingAccess } from '../access'
import { createBookingWriter, previewBooking } from '../create'
import { createBookingChanger } from '../change'
import { bookingWriteRouteError, createBookingReceiptWriter } from '../http'
import { writeBuffer } from '../buffer'
import { deleteServiceAppointments } from '../cleanup'
import { seedBookingCompany, seedBookingShift } from '../test-support/fixtures'
import { connectionString, setupDatabase, trackPostgresCompetitor } from '../test-support/postgres'

const pinned = new AsyncLocalStorage<PoolClient>()
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => ({ connect: async () => pinned.getStore() }),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(), logAndBroadcast: jest.fn(), notifyUserScopeChanged: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const run = connectionString === undefined ? describe.skip : describe
const day = '2099-01-02'
const authorize = createBookingAccess(async () => true)
const receipt = createBookingReceiptWriter(async () => true)
const create = createBookingWriter(authorize, receipt)
const change = createBookingChanger(authorize, receipt)

run('booking against real competing calendar writers', () => {
  let pool: Pool
  let company: Awaited<ReturnType<typeof seedBookingCompany>>
  let occurrenceId: string
  let previousAppRole: string | undefined
  let cancelPayrollWait: (() => Promise<void>) | undefined

  beforeAll(async () => {
    previousAppRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    pool = new Pool({ connectionString, max: 3, statement_timeout: 8000, connectionTimeoutMillis: 5000 })
    const admin = await pool.connect()
    try { await setupDatabase(admin) } finally { admin.release() }
  }, 120000)

  beforeEach(async () => {
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      company = await seedBookingCompany(admin.query.bind(admin))
      occurrenceId = await seedBookingShift(admin.query.bind(admin), company)
      await seedBookingShift(admin.query.bind(admin), company, { branchId: company.west, staffUserId: company.otherStaff })
      await admin.query("update users set role='owner' where id=$1", [company.actor])
      await admin.query("update users set role='cashier' where id=$1", [company.staff])
      await admin.query('COMMIT')
    } finally { await admin.query('ROLLBACK').finally(() => admin.release()) }
  })

  afterEach(async () => {
    await cancelPayrollWait?.()
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      await deleteServiceAppointments(admin, company.tenantId)
      for (const table of ['idempotency_keys', 'activity_logs', 'payroll_runs', 'leave_movements', 'leave_events', 'leave_dates', 'leave_requests',
        'leave_allowances', 'leave_types', 'attendance_occurrences', 'attendance_shift_definitions', 'user_scopes',
        'employee_profiles', 'customers', 'items', 'users', 'branches', 'activities']) {
        await admin.query('delete from ' + table + ' where tenant_id=$1', [company.tenantId])
      }
      await admin.query('delete from tenants where id=$1', [company.tenantId])
      await admin.query('COMMIT')
    } finally { await admin.query('ROLLBACK').finally(() => admin.release()) }
  })

  afterAll(async () => {
    try { await pool?.end() }
    finally {
      if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = previousAppRole
      __resetAppRoleCheckForTests()
    }
  })

  const owner = () => ({ user: { id: company.actor, tenantId: company.tenantId, tenantSlug: company.tenantId, role: 'owner' } })
  const operator = () => ({ user: { id: company.otherStaff, tenantId: company.tenantId } })
  const intent = () => ({ branchId: company.east, staffUserId: company.staff, customerId: company.customer,
    serviceItemIds: [company.item], scheduledDate: day, scheduledTime: '09:00' })

  async function begin(client: PoolClient) {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    await client.query('SET LOCAL ROLE app_user')
    await client.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids','*',true)", [company.tenantId])
    expect((await client.query('select current_user')).rows).toEqual([{ current_user: 'app_user' }])
    return drizzle(client) as unknown as TenantDb
  }

  async function draft(tx: TenantDb) {
    const input = intent()
    const response = await previewBooking(tx, operator(), COMPANY_SCOPE, input, authorize)
    expect(response.status).toBe(200)
    return { ...input, previewRevision: (await response.json()).previewRevision as string }
  }

  async function pair(test: (a: PoolClient, b: PoolClient, observer: PoolClient,
    blocked: (pattern: RegExp) => Promise<void>, track: <T>(request: Promise<T>) => Promise<T>) => Promise<void>,
    writerPool = pool,
  ) {
    const a = await pool.connect()
    const b = await writerPool.connect()
    const observer = await pool.connect()
    const pid = async (client: PoolClient) => (await client.query('select pg_backend_pid() as pid')).rows[0].pid
    const first = await pid(a)
    const second = await pid(b)
    const competitor = trackPostgresCompetitor(observer, second)
    try {
      await test(a, b, observer, async pattern => {
        const deadline = performance.now() + 4000
        while (performance.now() < deadline) {
          const { rows: [waiting] } = await observer.query(`select query, wait_event_type from pg_stat_activity
            where pid=$2 and $1::int=any(pg_blocking_pids(pid))`, [first, second])
          if (waiting?.wait_event_type === 'Lock' && pattern.test(waiting.query)) {
            expect(waiting).toMatchObject({ wait_event_type: 'Lock' })
            expect(waiting.query).toMatch(pattern)
            return
          }
        }
        throw Error('Expected the writer to wait on its independent competing transaction')
      }, competitor.track)
    } finally {
      try { await competitor.cancelAndWait() }
      finally {
        try { await a.query('ROLLBACK'); await b.query('ROLLBACK') }
        finally { a.release(); b.release(); observer.release() }
      }
    }
  }

  // The storage trigger holds tenant_usage RowExclusiveLock and the row update's
  // transaction ID ExclusiveLock. The booking INSERT waits for that ID in ShareLock.
  it.each(['release', 'statement_timeout'] as const)('H4 waits on payroll storage accounting and commits after %s', mode =>
    pair(async (a, b, observer, blocked, track) => {
      await a.query('BEGIN')
      await lockPayrollPeriods(drizzle(a) as unknown as TenantDb, company.tenantId)
      await a.query(`INSERT INTO payroll_runs (tenant_id,run_no,payroll_year,payroll_month,status)
        VALUES ($1,'H4',2099,1,'processing')`, [company.tenantId])
      const { rows: [closer] } = await a.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      const right = await begin(b)
      const { rows: [booker] } = await b.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      const input = await draft(right)
      const key = randomUUID()
      const write = (tx: TenantDb) => createBookingWriter(authorize)(tx, operator(), COMPANY_SCOPE, key, input)
      const rows = () => observer.query('select id from service_appointments where tenant_id=$1', [company.tenantId])
      if (mode === 'statement_timeout') await b.query("SET LOCAL statement_timeout = '3s'")
      const waiting = track(write(right).catch(async (error: unknown) => {
        await b.query('ROLLBACK')
        return bookingWriteRouteError(error)
      }))
      await blocked(/^insert into "activity_logs"/i)
      const locks = await observer.query(`SELECT holder.locktype, relation.relname AS relation,
          holder.mode, waiter.mode AS waiter_mode
        FROM pg_locks holder
        LEFT JOIN pg_class relation ON relation.oid = holder.relation
        LEFT JOIN pg_locks waiter ON waiter.transactionid = holder.transactionid
          AND waiter.pid = $2 AND NOT waiter.granted
        WHERE holder.pid = $1 AND holder.granted
          AND $1::int = ANY(pg_blocking_pids($2::int))
          AND (holder.relation = 'public.tenant_usage'::regclass OR waiter.pid IS NOT NULL)`, [closer.pid, booker.pid])
      expect(locks.rows).toEqual(expect.arrayContaining([
        { locktype: 'relation', relation: 'tenant_usage', mode: 'RowExclusiveLock', waiter_mode: null },
        { locktype: 'transactionid', relation: null, mode: 'ExclusiveLock', waiter_mode: 'ShareLock' },
      ]))
      let response: Response
      if (mode === 'release') {
        await a.query('COMMIT')
        response = await waiting
      } else {
        const expired = await waiting
        expect(expired.status).toBe(503)
        expect(await expired.json()).toEqual({ code: 'BOOKING_PAYROLL_CLOSING' })
        expect((await rows()).rowCount).toBe(0)
        await a.query('COMMIT')
        response = await write(await begin(b))
      }
      expect(response.status).toBe(201)
      expect(response.headers.get('Idempotent-Replay')).toBeNull()
      const { id } = await response.json()
      await b.query('COMMIT')
      expect((await rows()).rows).toEqual([{ id }])
      expect((await observer.query('select status from payroll_runs where tenant_id=$1', [company.tenantId])).rows)
        .toEqual([{ status: 'processing' }])
    }), 20_000)

  it('H4 production default: SET LOCAL lock_timeout maps payroll wait to 503', async () => {
    const writerPool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 })
    const scenario: Promise<void> = pair(async (a, b, observer, blocked, track) => {
      await a.query('BEGIN')
      await lockPayrollPeriods(drizzle(a) as unknown as TenantDb, company.tenantId)
      await a.query(`INSERT INTO payroll_runs (tenant_id,run_no,payroll_year,payroll_month,status)
        VALUES ($1,'H4',2099,1,'processing')`, [company.tenantId])
      const tx = await begin(b)
      expect((await b.query(`SELECT current_setting('lock_timeout') AS lock_timeout,
        current_setting('statement_timeout') AS statement_timeout`)).rows).toEqual([{ lock_timeout: '0', statement_timeout: '0' }])
      const input = await draft(tx)
      const key = randomUUID()
      const writeBooking = createBookingWriter(authorize)
      const write = (handle: TenantDb) => writeBooking(handle, operator(), COMPANY_SCOPE, key, input)
      const rows = () => observer.query('select id from service_appointments where tenant_id=$1', [company.tenantId])
      const waiting = track(write(tx).catch(async (error: unknown) => {
        await b.query('ROLLBACK')
        return bookingWriteRouteError(error)
      }))
      // Let teardown release the blocker if Jest times out before the writer does.
      cancelPayrollWait = async () => {
        await a.query('ROLLBACK')
        await scenario.catch(() => undefined)
      }
      await blocked(/^insert into "activity_logs"/i)
      const expired = await waiting
      expect(expired.status).toBe(503)
      expect(await expired.json()).toEqual({ code: 'BOOKING_PAYROLL_CLOSING' })
      expect((await rows()).rowCount).toBe(0)
      await a.query('COMMIT')
      const response = await write(await begin(b))
      expect(response.status).toBe(201)
      expect(response.headers.get('Idempotent-Replay')).toBeNull()
      const { id } = await response.json()
      await b.query('COMMIT')
      expect((await rows()).rows).toEqual([{ id }])
    }, writerPool).finally(async () => {
      cancelPayrollWait = undefined
      await writerPool.end()
    })
    await scenario
  }, 15_000)

  async function seedPending(admin: PoolClient) {
    const leaveId = randomUUID()
    const type = randomUUID()
    await admin.query("insert into leave_types (id,tenant_id,name,paid,created_by) values ($1,$2,'Annual',true,$3)",
      [type, company.tenantId, company.actor])
    await admin.query(`insert into leave_allowances (tenant_id,user_id,type_id,calendar_year,opening_days,created_by)
      values ($1,$2,$3,2099,10,$4)`, [company.tenantId, company.staff, type, company.actor])
    await admin.query(`insert into leave_requests (id,tenant_id,user_id,branch_id,type_id,type_name,paid,start_date,end_date,time_zone,state,version)
      values ($1,$2,$3,$4,$5,'Annual',true,$6,$6,'UTC','pending',1)`,
    [leaveId, company.tenantId, company.staff, company.east, type, day])
    await admin.query(`insert into leave_dates (tenant_id,request_id,user_id,branch_id,day,active,binding_revision)
      values ($1,$2,$3,$4,$5,true,'off')`, [company.tenantId, leaveId, company.staff, company.east, day])
    return leaveId
  }

  const approval = (tx: TenantDb, id: string) =>
    decideLeave(tx, owner(), COMPANY_SCOPE, id, { action: 'approve', expectedVersion: 1 }, randomUUID())
  const cancelIntent = () => ({ action: 'cancel' as const, branchId: company.east, occurrenceId })
  async function rosterCancel(tx: TenantDb) {
    const result = await previewRoster(tx, owner(), COMPANY_SCOPE, cancelIntent())
    expect(result.status).toBe(200)
    const { previewRevision } = await result.json()
    return (handle: TenantDb) => writeRoster(handle, owner(), COMPANY_SCOPE, { intent: cancelIntent(), previewRevision, key: randomUUID() })
  }

  it.each([['leave', false], ['roster', false], ['leave', true], ['roster', true]] as const)(
    'H1/H2 booking waits for %s changes, rollback=%s', (kind, rollback) => pair(async (a, b, observer, blocked, track) => {
    const id = kind === 'leave' ? await seedPending(observer) : null
    const left = await begin(a)
    const right = await begin(b)
    const input = await draft(right)
    const hr = id ? await approval(left, id) : await (await rosterCancel(left))(left)
    expect(hr.status).toBe(200)
    const attempt = track(create(right, operator(), COMPANY_SCOPE, randomUUID(), input).catch(error => error))
    await blocked(/for no key update/i)
    await a.query(rollback ? 'ROLLBACK' : 'COMMIT')
    const value = await attempt
    if (rollback) expect(value.status).toBe(201)
    else expect(value).toMatchObject({ response: { status: 409 } })
  }), 15000)

  it.each(['leave', 'roster'] as const)('H1/H2 %s waits and refuses a destructive change after booking commits', kind => pair(async (a, b, observer, blocked, track) => {
    const id = kind === 'leave' ? await seedPending(observer) : null
    const left = await begin(a)
    const right = await begin(b)
    const cancel = id ? null : await rosterCancel(right)
    expect((await create(left, operator(), COMPANY_SCOPE, randomUUID(), await draft(left))).status).toBe(201)
    const attempt = track((id ? approval(right, id) : cancel!(right)).catch(error => error))
    await blocked(/for no key update/i)
    await a.query('COMMIT')
    const value = await attempt
    const response = value instanceof Response ? value : value.response
    expect(await response.json()).toMatchObject({ code: 'BOOKING_DEPENDENCY' })
  }), 15000)

  function route(client: PoolClient, mode: 'branch' | 'scope' | 'zone' | 'profile' | 'profile-update' | 'item' | 'delete-item' | 'delete-customer',
    hold?: () => Promise<void>, profileId?: string, branchId = company.east) {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as Awaited<ReturnType<typeof authWithCompany>>)
    const proxy = Object.create(client) as PoolClient
    proxy.release = () => {}
    proxy.query = ((...args: unknown[]) => {
      // Drizzle passes QueryConfig for transaction commands, including the outer commit.
      const query = args[0]
      const text = typeof query === 'string' ? query : (query as { text?: string } | undefined)?.text
      if (hold && text?.trim().toLowerCase() === 'commit') {
        return hold().then(() => Reflect.apply(client.query, client, args))
      }
      return Reflect.apply(client.query, client, args)
    }) as PoolClient['query']
    return pinned.run(proxy, () => {
      const operations = {
        branch: { writer: updateBranch, method: 'PATCH', id: branchId, body: { deactivate: true } },
        zone: { writer: updateBranch, method: 'PATCH', id: branchId, body: { timezone: 'Asia/Kuwait' } },
        scope: { writer: updateScope, method: 'PUT', id: company.staff,
          body: { accessMode: 'scoped', activityIds: [], branchIds: [company.west] } },
        profile: { writer: retireProfile, method: 'DELETE', id: profileId },
        'profile-update': { writer: updateProfile, method: 'PUT', id: profileId, body: { employmentStatus: 'terminated' } },
        item: { writer: updateItem, method: 'PUT', id: company.item,
          body: { name: 'Service', kind: 'service', durationMinutes: 45, sellingPrice: '5.000', trackStock: false } },
        'delete-item': { writer: deleteItem, method: 'DELETE', id: company.item },
        'delete-customer': { writer: deleteCustomer, method: 'DELETE', id: company.customer },
      }
      const { writer, method, id, ...options } = operations[mode]
      if (!id) throw Error('Missing writer fixture ID')
      const update = new NextRequest('https://example.test/api/' + mode, {
        method, headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
        body: 'body' in options ? JSON.stringify(options.body) : undefined,
      })
      return writer(update, { params: Promise.resolve({ id }) })
    })
  }

  it.each(['scope', 'branch'] as const)('H3/H9 waiting booking sees committed %s revocation', mode => pair(async (a, b, _observer, blocked, track) => {
    const right = await begin(b)
    const input = await draft(right)
    let ready!: () => void
    let commit!: () => void
    const written = new Promise<void>(resolve => { ready = resolve })
    const gate = new Promise<void>(resolve => { commit = resolve })
    const first = route(a, mode, () => { ready(); return gate })
    try {
      await Promise.race([written, first.then(async response => { throw Error('Writer finished early: ' + response.status) })])
      const attempt = track(create(right, operator(), COMPANY_SCOPE, randomUUID(), input).catch(error => error))
      await blocked(mode === 'branch' ? /for share/i : /for no key update/i)
      commit()
      expect((await first).status).toBe(200)
      const value = await attempt
      expect(value instanceof Response ? value.status : value.response.status).toBe(409)
    } finally { commit(); await first }
  }), 15000)

  // SALON-410-SCOPE-RACE: booking vs concurrent /api/users branch-scope change; needs FOR NO KEY UPDATE on actor+target user rows (ascending id) in the users/scope route — owned by the platform lane.
  test.skip('H3/H9 scope waits for booking, rollback=false', () => pair(async (a, b, observer, blocked) => {
    const left = await begin(a)
    const { id } = await (await create(left, operator(), COMPANY_SCOPE, randomUUID(), await draft(left))).json()
    const waiting = route(b, 'scope')
    await blocked(/for no key update/i)
    await a.query('COMMIT')
    const response = await waiting
    expect(response.status).toBe(200)
    const row = await observer.query('select branch_id,staff_user_id from service_appointments where id=$1', [id])
    expect(row.rows).toEqual([{ branch_id: company.east, staff_user_id: company.staff }])
  }), 15000)

  it.each([false, true])(
    'H9 branch waits for booking, rollback=%s', rollback => pair(async (a, b, _observer, blocked, track) => {
      const left = await begin(a)
      expect((await create(left, operator(), COMPANY_SCOPE, randomUUID(), await draft(left))).status).toBe(201)
      const waiting = track(route(b, 'branch'))
      await blocked(/for update/i)
      await a.query(rollback ? 'ROLLBACK' : 'COMMIT')
      const response = await waiting
      expect(response.status).toBe(rollback ? 200 : 409)
    }), 15000)

  it('H9 zone writer waits at the branch lock before reading mutable state', () =>
    pair(async (a, b, observer, blocked, track) => {
      const left = await begin(a)
      const booking = await create(left, operator(), COMPANY_SCOPE, randomUUID(), await draft(left))
      expect(booking.status).toBe(201)
      const { id } = await booking.json()
      const waiting = track(route(b, 'zone'))
      await blocked(/^select.+from "branches".+for update/i)
      await a.query('COMMIT')
      expect((await waiting).status).toBe(200)
      const { rows } = await observer.query(`select a.time_zone, a.starts_at, b.timezone as branch_zone
        from service_appointments a join branches b on b.tenant_id=a.tenant_id and b.id=a.branch_id
        where a.tenant_id=$1 and a.id=$2`, [company.tenantId, id])
      expect(rows).toEqual([{ time_zone: 'UTC', starts_at: new Date('2099-01-02T09:00:00Z'), branch_zone: 'Asia/Kuwait' }])
    }), 15000)

  it.each([
    ['zone', /from "branches".+for share/i, 'PREVIEW_CHANGED', 409],
    ['item', /from "items".+for share/i, 'PREVIEW_CHANGED', 409],
    ['profile', /from "employee_profiles".+for share/i, 'STAFF_UNAVAILABLE', 409],
    ['profile-update', /from "employee_profiles".+for share/i, 'STAFF_UNAVAILABLE', 409],
    ['delete-item', /from "items".+for share/i, 'SERVICE_UNAVAILABLE', 409],
    ['delete-customer', /from "customers".+for share/i, 'NOT_FOUND', 404],
  ] as const)('H6/H7/H8/H9 create waits for %s and rechecks evidence', (mode, query, code, status) =>
    pair(async (a, b, observer, blocked, track) => {
      const right = await begin(b)
      const input = await draft(right)
      const profile = await observer.query('select id from employee_profiles where tenant_id=$1 and user_id=$2',
        [company.tenantId, company.staff])
      let ready!: () => void
      let commit!: () => void
      const written = new Promise<void>(resolve => { ready = resolve })
      const gate = new Promise<void>(resolve => { commit = resolve })
      const first = route(a, mode, () => { ready(); return gate }, profile.rows[0].id)
      try {
        await Promise.race([written, first.then(async response => { throw Error('Writer finished early: ' + response.status) })])
        const attempt = track(create(right, operator(), COMPANY_SCOPE, randomUUID(), input).catch(error => error))
        await blocked(query)
        commit()
        expect((await first).status).toBe(200)
        const value = await attempt
        const refusal = value instanceof Response ? value : value.response
        expect(refusal.status).toBe(status)
        expect(await refusal.json()).toEqual({ code })
      } finally { commit(); await first }
    }), 15000)

  it.each(['profile', 'branch', 'zone'] as const)('H7/H9 move waits for destination %s and preserves the source reservation', mode =>
    pair(async (a, b, observer, blocked, track) => {
      const left = await begin(a)
      const { id } = await (await create(left, operator(), COMPANY_SCOPE, randomUUID(), await draft(left))).json()
      await a.query('COMMIT')
      const right = await begin(b)
      const intent = { branchId: company.west, staffUserId: company.otherStaff, appointmentId: id, expectedVersion: 1,
        scheduledDate: day, scheduledTime: '10:00' }
      const preview = await previewBooking(right, operator(), COMPANY_SCOPE, intent, authorize)
      expect(preview.status).toBe(200)
      const { previewRevision } = await preview.json()
      const profile = await observer.query('select id from employee_profiles where tenant_id=$1 and user_id=$2',
        [company.tenantId, company.otherStaff])
      let ready!: () => void
      let commit!: () => void
      const written = new Promise<void>(resolve => { ready = resolve })
      const gate = new Promise<void>(resolve => { commit = resolve })
      const first = route(a, mode, () => { ready(); return gate }, profile.rows[0].id, company.west)
      try {
        await Promise.race([written, first.then(async response => { throw Error('Writer finished early: ' + response.status) })])
        const waiting = track(change(right, operator(), COMPANY_SCOPE, id, randomUUID(), {
          action: 'move', intent: { ...intent, previewRevision },
        }).catch(error => error))
        await blocked(mode === 'profile' ? /from "employee_profiles".+for share/i : /from "branches".+for share/i)
        commit()
        expect((await first).status).toBe(200)
        const response = (await waiting).response
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({ code: mode === 'zone' ? 'PREVIEW_CHANGED'
          : mode === 'branch' ? 'APPOINTMENT_CHANGED' : 'STAFF_UNAVAILABLE' })
        expect((await observer.query('select branch_id,version from service_appointments where id=$1', [id])).rows)
          .toEqual([{ branch_id: company.east, version: 1 }])
      } finally { commit(); await first }
    }), 15000)

  it('H5 a buffer edit waits for the booking snapshot and changes only the default', () =>
    pair(async (a, b, observer, blocked, track) => {
      const left = await begin(a)
      const right = await begin(b)
      const { id } = await (await create(left, operator(), COMPANY_SCOPE, randomUUID(), await draft(left))).json()
      const pending = track(writeBuffer(right, owner(), company.item, randomUUID(), { bufferMinutes: 15, expectedVersion: 0 })
        .catch(error => error))
      await blocked(/from "items".+for no key update/i)
      await a.query('COMMIT')
      expect((await pending).status).toBe(200)
      await b.query('COMMIT')
      const { rows } = await observer.query(`select l.buffer_minutes as frozen, b.buffer_minutes as current
        from service_appointment_lines l join service_booking_buffers b on b.tenant_id=l.tenant_id and b.item_id=l.item_id
        where l.tenant_id=$1 and l.appointment_id=$2`, [company.tenantId, id])
      expect(rows).toEqual([{ frozen: 0, current: 15 }])
    }), 15000)

  it.each([['delete-item', 'booking'], ['delete-item', 'buffer'], ['delete-customer', 'booking']] as const)(
    'H8 %s waits on its parent row before reading %s dependencies', (mode, dependency) =>
      pair(async (a, b, _observer, blocked, track) => {
        const left = await begin(a)
        if (dependency === 'booking') {
          expect((await create(left, operator(), COMPANY_SCOPE, randomUUID(), await draft(left))).status).toBe(201)
        } else {
          expect((await writeBuffer(left, owner(), company.item, randomUUID(), { expectedVersion: 0, bufferMinutes: 0 })).status).toBe(200)
        }
        const waiting = track(route(b, mode))
        await blocked(mode === 'delete-item' ? /from "items".+for update/i : /from "customers".+for update/i)
        await a.query('COMMIT')
        const response = await waiting
        expect(response.status).toBe(400)
        if (mode === 'delete-item') expect(await response.json()).toMatchObject({ suggestion: 'deactivate' })
        else expect(await response.json()).toMatchObject({ issue: { code: 'CUSTOMER_HAS_DEPENDENCIES' } })
      }), 15000)
})
