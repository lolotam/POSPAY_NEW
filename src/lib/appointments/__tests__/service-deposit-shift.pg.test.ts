/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { collectDeposit, collectionConflict } from '../deposits/collection'
import { reserveFixture } from '../booking/test-support/fixtures'
import { seedDepositTenants } from '../test-support/service-deposit'
import { observeDepositAdvisoryWait, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

const target = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = target === undefined ? describe.skip : describe

run('deposit funding interleaves', () => {
  it.each(['close', 'transfer'] as const)('serializes %s against collection', async kind => {
    await withDepositPgDatabase(target!, async pool => {
      const { eligible: a } = await seedDepositTenants(pool.query.bind(pool))
      const first = await reserveFixture(pool.query.bind(pool), a, { day: '2099-01-02' })
      const second = await reserveFixture(pool.query.bind(pool), a, { day: '2099-01-02', time: '10:00' })
      await pool.query("UPDATE tenants SET salon_wamd_mobile = '+96512345678' WHERE id = $1", [a.tenantId])
      await pool.query('UPDATE accounting_settings SET auto_post_sales = false WHERE tenant_id = $1', [a.tenantId])
      await pool.query(`INSERT INTO service_deposits (tenant_id, appointment_id, customer_id, created_by,
        quote_lines, quoted_total, agreed_amount, currency, state)
        SELECT $1, id, $2, $3, '[]', 8, 2, 'KWD', 'awaiting' FROM unnest($4::uuid[]) AS x(id)`,
      [a.tenantId, a.customer, a.actor, [first, second]])
      const left = await pool.connect()
      const right = await pool.connect()
      const observer = await pool.connect()
      try {
        for (const client of [left, right]) {
          await client.query('BEGIN')
          await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [a.tenantId])
        }
        // Independent actors/staff would contend on transfer proof; release booking rows before testing the unique index.
        if (kind === 'transfer') {
          await right.query('ROLLBACK')
          await pool.query('UPDATE service_appointments SET staff_user_id = $1 WHERE id = $2', [a.otherStaff, second])
          await right.query('BEGIN')
          await right.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [a.tenantId])
        }
        const context = { user: { tenantId: a.tenantId, id: a.actor } }
        const fields = { amount: '2.000', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1 }
        const wamd = { ...fields, method: 'wamd', confirmed: true, reference: 'same-proof', salonMobile: '+96512345678' } as const
        const firstResult = await collectDeposit(drizzle(left, { schema }), context, COMPANY_SCOPE, first, randomUUID(),
          kind === 'transfer' ? wamd : { ...fields, method: 'cash', openingId: a.register.openingId, profileId: a.register.profileId })
        expect(firstResult.response.status).toBe(200)
        await observeDepositAdvisoryWait(left, right, observer, async () => {
          if (kind === 'close') {
            await right.query("UPDATE pos_opening_entries SET status = 'closed' WHERE id = $1", [a.register.openingId])
          } else {
            try {
              await collectDeposit(drizzle(right, { schema }), { user: { tenantId: a.tenantId, id: a.otherStaff } }, COMPANY_SCOPE,
                second, randomUUID(), wamd)
              throw new Error('Duplicate proof was accepted')
            } catch (error) {
              expect(collectionConflict(error)?.status).toBe(409)
            }
          }
        }, () => left.query('COMMIT'), 'transactionid')
        await right.query(kind === 'close' ? 'COMMIT' : 'ROLLBACK')
        expect((await pool.query('SELECT amount FROM service_deposit_events WHERE tenant_id = $1', [a.tenantId])).rows)
          .toEqual([{ amount: '2.000' }])
      } finally {
        await Promise.all([left, right, observer].map(async client => {
          try { await client.query('ROLLBACK') } finally { client.release() }
        }))
      }
    })
  }, 120_000)

  it.each([
    ['A', 'commit'], ['B', 'commit'], ['A', 'rollback'], ['B', 'rollback'],
  ] as const)('LIVE-CAP-RACE %s first, then %s after posting', async (firstLabel, disposition) => {
    await withDepositPgDatabase(target!, async pool => {
      const { preservingFailure } = await import('../test-support/service-deposit-postgres')
      const { seedBookingEvidence } = await import('../booking/test-support/fixtures')
      const { computeShiftDrawerSummary, loadShiftDrawerEntry } = await import('@/lib/pos/shift-drawer-cash')
      const dbPool = await import('@/lib/db/pool')
      const broadcast = await import('@/lib/websocket/broadcast')
      const { rows: [server] } = await pool.query<{ server_version_num: string }>('SHOW server_version_num')
      expect(server.server_version_num).toBe('180007')
      const { eligible: a } = await seedDepositTenants(pool.query.bind(pool))
      const appointmentId = await reserveFixture(pool.query.bind(pool), a, { day: '2099-01-02' })
      await seedBookingEvidence(pool.query.bind(pool), a, appointmentId)
      await pool.query("UPDATE items SET selling_price='12.000' WHERE tenant_id=$1 AND id=$2", [a.tenantId, a.item])
      const fiscalYear = randomUUID()
      await pool.query(`INSERT INTO fiscal_years (id,tenant_id,name,start_date,end_date,is_closed)
        VALUES ($1,$2,'Collection race posting year',date_trunc('year',CURRENT_DATE)::date,
          (date_trunc('year',CURRENT_DATE)+interval '1 year - 1 day')::date,false)`, [fiscalYear, a.tenantId])
      await pool.query('UPDATE accounting_settings SET current_fiscal_year_id=$2 WHERE tenant_id=$1', [a.tenantId, fiscalYear])
      const secondOpening = randomUUID()
      const secondProfile = randomUUID()
      const secondActor = a.staff
      await pool.query(`INSERT INTO pos_profiles (id,tenant_id,branch_id,warehouse_id,name)
        SELECT $3,tenant_id,branch_id,warehouse_id,'East B' FROM pos_profiles WHERE tenant_id=$1 AND id=$2`,
      [a.tenantId, a.register.profileId, secondProfile])
      await pool.query('INSERT INTO pos_profile_users (tenant_id,pos_profile_id,user_id) VALUES ($1,$2,$3)',
        [a.tenantId, secondProfile, secondActor])
      await pool.query(`INSERT INTO pos_opening_entries (id,tenant_id,branch_id,pos_profile_id,warehouse_id,user_id,entry_number)
        SELECT $3,tenant_id,branch_id,$4,warehouse_id,$5,'east-b' FROM pos_opening_entries WHERE tenant_id=$1 AND id=$2`,
      [a.tenantId, a.register.openingId, secondOpening, secondProfile, secondActor])
      await pool.query("INSERT INTO pos_opening_balances (tenant_id,opening_entry_id,payment_method,opening_amount) VALUES ($1,$2,'cash',20)",
        [a.tenantId, secondOpening])

      type Client = import('pg').PoolClient
      type Identity = { pid: number; xid: string | null }
      type LockTrace = { before?: Identity; after?: Identity }
      const checkedOut: Client[] = []
      const nextClient: Client[] = []
      const requests: Promise<Response>[] = []
      const driverCodes: string[] = []
      const readIdentity = async (client: Client) => (await client.query<Identity>(
        'SELECT pg_backend_pid() AS pid, pg_current_xact_id_if_assigned()::text AS xid')).rows[0]
      const staffKey = 'service-booking-staff:' + a.tenantId + ':' + a.staff
      let enterCommit!: () => void
      let releaseFirst!: (command: 'commit' | 'rollback') => void
      const atCommit = new Promise<void>(resolve => { enterCommit = resolve })
      const parkCommit = new Promise<'commit' | 'rollback'>(resolve => { releaseFirst = resolve })
      const bindRouteClient = (client: Client, trace?: LockTrace, park = false) => new Proxy(client, {
        get(raw, property) {
          if (property === 'release') return () => {}
          if (property !== 'query') {
            const value = Reflect.get(raw, property)
            return typeof value === 'function' ? value.bind(raw) : value
          }
          return async (query: string | { text: string; values?: unknown[] }, ...rest: unknown[]) => {
            const text = typeof query === 'string' ? query : query.text
            const values = rest[0] ?? (typeof query === 'string' ? undefined : query.values)
            const staffLock = trace && /pg_advisory_xact_lock\(hashtextextended/i.test(text) &&
              Array.isArray(values) && values[0] === staffKey ? trace : undefined
            if (staffLock) staffLock.before = await readIdentity(raw)
            if (park && /^\s*commit\s*;?\s*$/i.test(text)) {
              enterCommit()
              if (await parkCommit === 'rollback') throw new Error('LIVE_CAP_RACE_ROLLBACK_AT_COMMIT')
            }
            const execute = raw.query.bind(raw) as (...args: unknown[]) => Promise<unknown>
            try {
              const result = await execute(query, ...rest)
              if (staffLock) staffLock.after = await readIdentity(raw)
              return result
            } catch (error) {
              const code = (error as { code?: string }).code
              if (code) driverCodes.push(code)
              throw error
            }
          }
        },
      })
      const snapshot = async (client: Client) => {
        const tx = drizzle(client, { schema })
        const drawers = []
        for (const opening of [a.register.openingId, secondOpening, a.otherRegister.openingId]) {
          const entry = await loadShiftDrawerEntry(tx, a.tenantId, opening)
          if (!entry) throw new Error('LIVE-CAP-RACE opening not found')
          drawers.push((await computeShiftDrawerSummary({ db: tx, tenantId: a.tenantId, entry, currency: 'KWD' })).expectedCash)
        }
        return {
          booking: (await client.query(`SELECT id,branch_id,customer_id,staff_user_id,status,version
            FROM service_appointments WHERE tenant_id=$1 AND id=$2`, [a.tenantId, appointmentId])).rows,
          deposit: (await client.query(`SELECT id,appointment_id,customer_id,collecting_branch_id,quoted_total,agreed_amount,
            currency,state,version,collected,applied,refunded,credited,refund_reserved
            FROM service_deposits WHERE tenant_id=$1`, [a.tenantId])).rows,
          receipts: (await client.query<{ id: string; inserted_xact: string }>(
            'SELECT * FROM service_deposit_events WHERE tenant_id=$1 ORDER BY sequence,id', [a.tenantId])).rows,
          ledger: (await client.query('SELECT * FROM gl_entries WHERE tenant_id=$1 ORDER BY account_id,id', [a.tenantId])).rows,
          keys: (await client.query(`SELECT key,status,response_status,resource_id,branch_id,user_id
            FROM idempotency_keys WHERE tenant_id=$1 AND scope='service-deposit:collect' ORDER BY key`, [a.tenantId])).rows,
          audit: (await client.query(`SELECT id,entity_id,user_id,metadata FROM activity_logs
            WHERE tenant_id=$1 AND entity_type='service-deposit' AND metadata->>'kind'='collect' ORDER BY id`, [a.tenantId])).rows,
          drawers,
        }
      }
      const auth = jest.requireMock<{ authWithCompany?: () => Promise<{ user: { tenantId: string; id: string } }> }>('@/lib/auth')
      const originalAuth = auth.authWithCompany
      const originalRole = process.env.DATABASE_APP_ROLE
      await preservingFailure(async () => {
        const connect = async () => {
          const client = await pool.connect()
          checkedOut.push(client)
          return client
        }
        const left = await connect()
        const right = await connect()
        const observer = await connect()
        const A = { client: left, key: randomUUID(), actor: a.actor, opening: a.register.openingId, profile: a.register.profileId, drawer: 0 }
        const B = { client: right, key: randomUUID(), actor: secondActor, opening: secondOpening, profile: secondProfile, drawer: 1 }
        const [first, second] = firstLabel === 'A' ? [A, B] : [B, A]
        const [firstPid, secondPid, observerPid] = await Promise.all([first.client, second.client, observer].map(readIdentity))
        expect(new Set([firstPid.pid, secondPid.pid, observerPid.pid]).size).toBe(3)
        expect(A.key).not.toBe(B.key)
        process.env.DATABASE_APP_ROLE = 'app_user'
        jest.spyOn(dbPool, 'getSharedPool').mockImplementation(() => { throw new Error('No shared pool in LIVE-CAP-RACE') })
        jest.spyOn(dbPool, 'getTenantPool').mockReturnValue({ connect: async () => {
          const client = nextClient.shift()
          if (!client) throw new Error('No bound LIVE-CAP-RACE connection')
          return client
        } } as unknown as typeof pool)
        jest.spyOn(broadcast, 'broadcastChange').mockImplementation(() => {})
        const { PUT: agree } = await import('@/app/api/service-appointments/[id]/deposit/route')
        const { POST: collect } = await import('@/app/api/service-appointments/[id]/deposit/collect/route')
        const url = 'http://salon.test/api/service-appointments/' + appointmentId + '/deposit'
        const context = { params: Promise.resolve({ id: appointmentId }) }
        const send = (handler: typeof collect, suffix: string, method: 'PUT' | 'POST', actor: string,
          client: Client, key: string, body: object) => {
          auth.authWithCompany = async () => ({ user: { tenantId: a.tenantId, id: actor } })
          nextClient.push(client)
          const pending = handler(new Request(url + suffix, {
            method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body),
          }), context)
          requests.push(pending)
          return pending
        }
        const terms = await send(agree, '', 'PUT', a.actor, bindRouteClient(observer), randomUUID(),
          { amount: '2.000', expectedAppointmentVersion: 1 })
        expect(terms.status).toBe(201)
        const { id: depositId } = await terms.json()
        const before = await snapshot(observer)
        expect(before).toMatchObject({
          booking: [{ id: appointmentId, branch_id: a.east, staff_user_id: a.staff, customer_id: a.customer, status: 'scheduled', version: 1 }],
          deposit: [{ id: depositId, appointment_id: appointmentId, customer_id: a.customer, collecting_branch_id: null,
            quoted_total: '12.000', agreed_amount: '2.000', state: 'awaiting', currency: 'KWD', version: 1, collected: '0.000' }],
          receipts: [], ledger: [], keys: [], audit: [], drawers: ['20.000', '20.000', '20.000'],
        })
        const pay = (writer: typeof A, client: Client) => send(collect, '/collect', 'POST', writer.actor, client, writer.key, {
          method: 'cash', amount: '2.000', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
          openingId: writer.opening, profileId: writer.profile,
        })
        const expectFunded = (view: Awaited<ReturnType<typeof snapshot>>, writer: typeof A, receipt: string, xid: string | null) => {
          expect(view.booking).toEqual(before.booking)
          const drawers = [...before.drawers]
          drawers[writer.drawer] = '22.000'
          expect(view).toMatchObject({
            deposit: [{ id: depositId, appointment_id: appointmentId, customer_id: a.customer, collecting_branch_id: a.east,
              quoted_total: '12.000', agreed_amount: '2.000', currency: 'KWD', state: 'held', version: 2,
              collected: '2.000', applied: '0.000', refunded: '0.000', credited: '0.000', refund_reserved: '0.000' }],
            receipts: [{ id: receipt, inserted_xact: xid, deposit_id: depositId, operation_id: writer.key, kind: 'collect',
              actor_id: writer.actor, branch_id: a.east, pos_opening_entry_id: writer.opening, sequence: 1,
              method: 'cash', currency: 'KWD', amount: '2.000', posting_state: 'posted', tender_account_id: a.cash,
              advance_account_id: a.advance, source_event_id: null }],
            keys: [{ key: writer.key, status: 'done', response_status: 200, resource_id: appointmentId,
              branch_id: a.east, user_id: writer.actor }],
            audit: [{ entity_id: depositId, user_id: writer.actor, metadata: { eventId: receipt, openingEntryId: writer.opening,
              cashRegisterId: writer.profile, operationId: writer.key, beforeLiability: '0', afterLiability: '2.000' } }],
            drawers,
          })
          expect(view.ledger).toHaveLength(2)
          expect(view.ledger).toEqual(expect.arrayContaining([
            expect.objectContaining({ voucher_type: 'service_deposit', voucher_id: receipt, account_id: a.cash, debit: '2.000', credit: '0.000' }),
            expect.objectContaining({ voucher_type: 'service_deposit', voucher_id: receipt, account_id: a.advance, debit: '0.000', credit: '2.000' }),
          ]))
        }
        const firstLock: LockTrace = {}
        const secondLock: LockTrace = {}
        const pendingFirst = pay(first, bindRouteClient(first.client, firstLock, true))
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            atCommit,
            pendingFirst.then(async response => {
              throw new Error('First collection finished before the COMMIT gate: ' + response.status + ' ' + await response.clone().text())
            }),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('First collection did not reach the COMMIT gate')), 30_000)
            }),
          ])
        } finally {
          if (timer) clearTimeout(timer)
        }
        const parked = await readIdentity(first.client)
        expect(parked).toMatchObject({ pid: firstPid.pid, xid: expect.any(String) })
        expect(firstLock.before).toEqual(parked)
        expect(firstLock.after).toEqual(parked)
        const tentative = await snapshot(first.client)
        expect(tentative.receipts).toHaveLength(1)
        const firstReceipt = tentative.receipts[0].id
        expectFunded(tentative, first, firstReceipt, parked.xid)
        expect(await snapshot(observer)).toEqual(before)

        let pendingSecond!: Promise<Response>
        let lockEvidence: Record<string, unknown> | undefined
        const xid32 = (xid: string) => BigInt.asUintN(32, BigInt(xid)).toString()
        await observeDepositAdvisoryWait(first.client, second.client, observer, () => {
          pendingSecond = pay(second, bindRouteClient(second.client, secondLock))
          return pendingSecond
        }, async () => {
          const { rows } = await observer.query(`SELECT b.pid AS holder, c.pid AS waiter,
              b.backend_xid::text AS holder_xid, c.backend_xid::text AS waiter_xid, pg_blocking_pids(c.pid) AS blockers,
              c.wait_event_type, c.wait_event, h.classid::text, h.objid::text, h.objsubid,
              h.mode AS held_mode, w.mode AS wait_mode
            FROM pg_stat_activity b JOIN pg_stat_activity c ON c.pid=$2
            JOIN pg_locks h ON h.pid=b.pid AND h.locktype='advisory' AND h.granted
            JOIN pg_locks w ON w.pid=c.pid AND w.locktype=h.locktype AND NOT w.granted
              AND (w.database,w.classid,w.objid,w.objsubid)=(h.database,h.classid,h.objid,h.objsubid)
            CROSS JOIN (SELECT hashtextextended($3,0) AS key) k
            WHERE b.pid=$1 AND h.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND h.objsubid=1
              AND h.classid::text::bigint=((k.key >> 32) & 4294967295::bigint)
              AND h.objid::text::bigint=(k.key & 4294967295::bigint)`, [firstPid.pid, secondPid.pid, staffKey])
          expect(secondLock.before).toMatchObject({ pid: secondPid.pid, xid: expect.any(String) })
          expect(secondLock.after).toBeUndefined()
          expect(secondLock.before!.xid).not.toBe(parked.xid)
          expect(rows).toEqual([expect.objectContaining({ holder: firstPid.pid, waiter: secondPid.pid,
            holder_xid: xid32(parked.xid!), waiter_xid: xid32(secondLock.before!.xid!), blockers: [firstPid.pid],
            wait_event_type: 'Lock', wait_event: 'advisory', objsubid: 1, held_mode: 'ExclusiveLock', wait_mode: 'ExclusiveLock' })])
          lockEvidence = rows[0]
          releaseFirst(disposition)
        })
        const [firstResponse, secondResponse] = await Promise.all([pendingFirst, pendingSecond])
        expect(secondLock.after).toEqual(secondLock.before)
        const committed = disposition === 'commit'
        const [winner, loser] = committed ? [first, second] : [second, first]
        const [win, lose] = committed ? [firstResponse, secondResponse] : [secondResponse, firstResponse]
        expect(win.status).toBe(200)
        const body = await win.json()
        expect(body).toMatchObject({ id: depositId, state: 'held', amount: '2.000', version: 2, eventId: expect.any(String) })
        expect(lose.status).toBe(committed ? 409 : 503)
        expect(await lose.json()).toEqual({ code: committed ? 'DEPOSIT_ALREADY_COLLECTED' : 'BOOKING_DEPENDENCY_UNAVAILABLE' })
        if (committed) expect(body.eventId).toBe(firstReceipt)
        else expect(body.eventId).not.toBe(firstReceipt)
        const after = await snapshot(observer)
        expectFunded(after, winner, body.eventId, committed ? parked.xid : secondLock.after!.xid)
        const retry = await pay(loser, bindRouteClient(loser.client))
        expect(retry.status).toBe(409)
        expect(await retry.json()).toEqual({ code: 'DEPOSIT_ALREADY_COLLECTED' })
        expect(retry.headers.has('Idempotent-Replay')).toBe(false)
        expect(await snapshot(observer)).toEqual(after)
        expect(driverCodes).not.toContain('40P01')
        const { rows: sessions } = await observer.query(`SELECT pid, state, backend_xid::text, xact_start, pg_blocking_pids(pid) AS blockers
          FROM pg_stat_activity WHERE pid=ANY($1::int[]) ORDER BY pid`, [[firstPid.pid, secondPid.pid]])
        expect(sessions).toHaveLength(2)
        expect(sessions).toEqual([firstPid.pid, secondPid.pid].sort((a, b) => a - b).map(pid => ({
          pid, state: 'idle', backend_xid: null, xact_start: null, blockers: [],
        })))
        expect(nextClient).toEqual([])
        console.info('LIVE-CAP-RACE ' + JSON.stringify({ first: firstLabel, disposition, booking: appointmentId, deposit: depositId,
          staffKey, observer: observerPid.pid, firstLock, secondLock, lockEvidence, sessions, tentativeReceipt: firstReceipt,
          held: after.deposit, receipt: body.eventId, opening: winner.opening, profile: winner.profile,
          drawers: after.drawers, ledger: after.ledger, statuses: [firstResponse.status, secondResponse.status, retry.status] }))
      }, async () => {
        releaseFirst('rollback')
        try {
          await Promise.allSettled(requests)
          const released = await Promise.allSettled(checkedOut.map(async client => {
            try { await client.query('ROLLBACK') } finally { client.release() }
          }))
          const failed = released.find(result => result.status === 'rejected')
          if (failed?.status === 'rejected') throw failed.reason
        } finally {
          jest.restoreAllMocks()
          if (originalAuth) auth.authWithCompany = originalAuth
          else delete auth.authWithCompany
          if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
          else process.env.DATABASE_APP_ROLE = originalRole
        }
      })
    })
  }, 120_000)
})
