/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import * as schema from '@/lib/db/schema'
import { createBookingChanger } from '../booking/change'
import { setBookingLockTimeout } from '../booking/http'
import { reserveFixture } from '../booking/test-support/fixtures'
import { collectDeposit } from '../deposits/collection'
import { appendDepositEvent } from '../deposits/posting'
import { lockDepositOpening, lockServiceDeposit } from '../deposits/transaction'
import { seedDepositTenants } from '../test-support/service-deposit'
import { observeDepositAdvisoryWait, preservingFailure, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

const target = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = target === undefined ? describe.skip : describe

run('appointment deposit advisory lock before deposit creation', () => {
  it('rejects a direct state update without facts and accepts the same transition with a receipt', async () => {
    await withDepositPgDatabase(target!, async pool => {
      const { eligible: a } = await seedDepositTenants(pool.query.bind(pool))
      const depositId = randomUUID()
      await pool.query(`INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id, quote_lines,
        quoted_total, agreed_amount, currency, state, created_by)
        VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
      [depositId, a.tenantId, a.appointment, a.customer, a.actor])
      const client = await pool.connect()
      await preservingFailure(async () => {
        await client.query("SELECT set_config('app.tenant_id', $1, false), set_config('app.branch_ids', '*', false)",
          [a.tenantId])
        await client.query('SET ROLE app_user')
        expect((await client.query('SELECT id FROM service_deposits WHERE id = $1', [depositId])).rowCount).toBe(1)
        // 'awaiting' does not reach 'decision_due': the transition itself is illegal,
        // whatever the writer claims. The deposit has to be held first.
        await expect(client.query("UPDATE service_deposits SET state='decision_due' WHERE id=$1", [depositId]))
          .rejects.toMatchObject({ code: 'P4011', message: 'SERVICE_DEPOSIT_STATE_TRANSITION_INVALID' })
        // The legal path to 'held': the receipt of the collection and the row move in
        // one transaction, the way the writer of the application does it.
        await client.query('BEGIN')
        try {
          await client.query(`INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id, kind,
            amount, currency, branch_id, actor_id, actor_kind, method, pos_opening_entry_id, posting_state, occurred_at)
            VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,$4,'staff','cash',$5,'disabled',now())`,
          [a.tenantId, depositId, a.east, a.actor, a.register.openingId])
          await client.query("UPDATE service_deposits SET collected=2, collecting_branch_id=$2, state='held' WHERE id=$1",
            [depositId, a.east])
          await client.query('COMMIT')
        } catch (error) {
          await client.query('ROLLBACK')
          throw error
        }
        expect((await client.query('SELECT state, collected FROM service_deposits WHERE id=$1', [depositId])).rows)
          .toEqual([{ state: 'held', collected: '2.000' }])
        // A direct update that advances the deposit to the legal next state and claims
        // a collection that no receipt of the deposit supports is refused (P4012): the
        // guard reads the append-only events, not the row that carries the claim.
        await expect(client.query("UPDATE service_deposits SET state='decision_due', collected=4 WHERE id=$1", [depositId]))
          .rejects.toMatchObject({ code: 'P4012', message: 'SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH' })
        // The same transition, written with the money its receipt supports, is accepted.
        expect((await client.query("UPDATE service_deposits SET state='decision_due', collected=2 WHERE id=$1 RETURNING state",
          [depositId])).rows).toEqual([{ state: 'decision_due' }])
        expect((await client.query('SELECT state, collected FROM service_deposits WHERE id=$1', [depositId])).rows)
          .toEqual([{ state: 'decision_due', collected: '2.000' }])
      }, () => client.query('RESET ROLE').then(() => {}).finally(() => client.release()))
    })
  }, 120_000)

  it.each([false, true])('observes the blocker with reversed writers = %s', async reverse => {
    await withDepositPgDatabase(target!, async pool => {
      const { eligible } = await seedDepositTenants(pool.query.bind(pool))
      const { tenantId, appointment, otherAppointment, customer, actor } = eligible
      const first = await pool.connect()
      const second = await pool.connect()
      const observer = await pool.connect()
      const [a, b] = reverse ? [second, first] : [first, second]
      const winner = drizzle(a)
      const competitor = drizzle(b)
      const insert = `INSERT INTO service_deposits
        (id, tenant_id, appointment_id, customer_id, quote_lines, quoted_total, agreed_amount, currency, state, created_by)
        VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`
      const insertWinner = randomUUID()
      const insertCompetitor = randomUUID()
      try {
        await a.query('BEGIN')
        await b.query('BEGIN')
        await lockServiceDeposit(winner, tenantId, appointment)
        await lockServiceDeposit(competitor, tenantId, otherAppointment)
        await observeDepositAdvisoryWait(a, b, observer,
          async () => {
            await lockServiceDeposit(competitor, tenantId.toUpperCase(), `{${appointment.replaceAll('-', '').toUpperCase()}}`)
            const current = await b.query('SELECT id FROM service_deposits WHERE tenant_id = $1 AND appointment_id = $2',
              [tenantId, appointment])
            if (!current.rows.length) await b.query(insert, [insertCompetitor, tenantId, appointment, customer, actor])
          },
          async () => {
            await a.query(insert, [insertWinner, tenantId, appointment, customer, actor])
            await a.query(reverse ? 'ROLLBACK' : 'COMMIT')
          })
        await b.query('COMMIT')
        expect((await pool.query('SELECT id FROM service_deposits WHERE tenant_id = $1', [tenantId])).rows)
          .toEqual([{ id: reverse ? insertCompetitor : insertWinner }])
      } finally {
        await Promise.all([a, b, observer].map(async client => {
          try { await client.query('ROLLBACK') } finally { client.release() }
        }))
      }
    })
  }, 120_000)

  it('NEG-DEPOSIT-LOCK detects the missing blocker on a distinct key', async () => {
    await withDepositPgDatabase(target!, async pool => {
      const a = await pool.connect()
      const b = await pool.connect()
      const observer = await pool.connect()
      try {
        const tenantId = randomUUID()
        await a.query('BEGIN')
        await b.query('BEGIN')
        await lockServiceDeposit(drizzle(a), tenantId, randomUUID())
        await expect(observeDepositAdvisoryWait(a, b, observer,
          () => lockServiceDeposit(drizzle(b), tenantId, randomUUID()),
          () => a.query('COMMIT'))).rejects.toThrow('Expected advisory blocker is missing')
      } finally {
        await Promise.all([a, b, observer].map(async client => {
          try { await client.query('ROLLBACK') } finally { client.release() }
        }))
      }
    })
  }, 120_000)

  it.each([
    ['collect versus cancel waits on the appointment key', false],
    ['NEG-DEPOSIT-CANCEL-LOCK detects removal of the cancel lock', true],
  ] as const)('%s', async (_title, omitCancelLock) => {
    await withDepositPgDatabase(target!, async pool => {
      const { eligible } = await seedDepositTenants(pool.query.bind(pool))
      const { tenantId, east, customer, actor, cash, register } = eligible
      const appointment = await reserveFixture(pool.query.bind(pool), eligible, { day: '2099-01-02' })
      const a = await pool.connect()
      const b = await pool.connect()
      const observer = await pool.connect()
      const collector = drizzle(a, { schema })
      const canceller = drizzle(b, { schema })
      const change = createBookingChanger(undefined, undefined, omitCancelLock ? async () => {} : undefined)
      const depositId = randomUUID()
      const eventId = randomUUID()
      try {
        await a.query('BEGIN')
        await b.query('BEGIN')
        for (const client of [a, b]) {
          await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [tenantId])
        }
        await b.query('SET LOCAL ROLE app_user')
        await setBookingLockTimeout(collector)
        expect(await lockDepositOpening(collector, register)).toEqual({ id: register.openingId })
        await lockServiceDeposit(collector, tenantId, appointment)
        const interleave = observeDepositAdvisoryWait(a, b, observer, async () => {
          const { response } = await change(canceller, { user: { tenantId, id: actor } }, COMPANY_SCOPE,
            appointment, randomUUID(), {
              action: 'status', intent: { action: 'cancel', expectedVersion: 1, reason: 'Customer request' },
            })
          expect(response.status).toBe(200)
        }, async () => {
          await collector.insert(schema.serviceDeposits).values({
            id: depositId, tenantId, appointmentId: appointment, customerId: customer, createdBy: actor,
            quoteLines: [], quotedTotal: '8.000', agreedAmount: '2.000', currency: 'KWD',
            state: 'awaiting',
          })
          await appendDepositEvent(collector, {
            id: eventId, tenantId, depositId, sequence: 1, operationId: randomUUID(), kind: 'collect',
            branchId: east, actorId: actor, actorKind: 'staff', method: 'cash', posOpeningEntryId: register.openingId,
            amount: '2.000', currency: 'KWD', occurredAt: new Date(), postingState: 'disabled',
          }, {
            appointmentId: appointment, customerId: customer, collectingBranchId: east, currentBookingBranchId: east,
            initiatorId: actor, purpose: 'booking', status: 'held', beforeLiability: '0.000', afterLiability: '2.000',
            cashRegisterId: register.profileId,
          }, { date: '2099-01-02', tenderAccountId: cash })
          await collector.update(schema.serviceDeposits).set({
            state: 'held', collected: '2.000', collectingBranchId: east,
          }).where(eq(schema.serviceDeposits.id, depositId))
          await a.query('COMMIT')
        })
        if (omitCancelLock) {
          await expect(interleave).rejects.toThrow('Expected advisory blocker is missing')
          expect((await b.query('SELECT status FROM service_appointments WHERE id = $1', [appointment])).rows)
            .toEqual([{ status: 'cancelled' }])
          return
        }
        await interleave
        await b.query('COMMIT')
        expect((await pool.query(`SELECT a.status, d.collected, e.method FROM service_appointments a
          JOIN service_deposits d ON d.tenant_id = a.tenant_id AND d.appointment_id = a.id
          JOIN service_deposit_events e ON e.tenant_id = d.tenant_id AND e.deposit_id = d.id WHERE a.id = $1`,
        [appointment])).rows).toEqual([{ status: 'cancelled', collected: '2.000', method: 'cash' }])
      } finally {
        await Promise.all([a, b, observer].map(async client => {
          try { await client.query('ROLLBACK') } finally { client.release() }
        }))
      }
    })
  }, 120_000)

  it('collect and cancel acquire the staff key first and both commit without 40P01', async () => {
    await withDepositPgDatabase(target!, async pool => {
      const { eligible: a } = await seedDepositTenants(pool.query.bind(pool))
      const id = await reserveFixture(pool.query.bind(pool), a, { day: '2099-01-02' })
      await pool.query(`INSERT INTO service_deposits (tenant_id, appointment_id, customer_id, created_by,
        quote_lines, quoted_total, agreed_amount, currency, state)
        VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting')`, [a.tenantId, id, a.customer, a.actor])
      const [collector, canceller, observer] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])
      await preservingFailure(async () => {
        for (const client of [collector, canceller]) {
          await client.query('BEGIN')
          await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [a.tenantId])
        }
        const session = { user: { tenantId: a.tenantId, id: a.actor } }
        const result = await collectDeposit(drizzle(collector, { schema }), session, COMPANY_SCOPE, id, randomUUID(), {
          branchId: a.east, amount: '2', method: 'cash', expectedAppointmentVersion: 1, expectedDepositVersion: 1,
          openingId: a.register.openingId, profileId: a.register.profileId,
        })
        expect(result.response.status).toBe(200)
        await observeDepositAdvisoryWait(collector, canceller, observer, async () => {
          const changed = await createBookingChanger()(drizzle(canceller, { schema }), session, COMPANY_SCOPE, id,
            randomUUID(), { action: 'status', intent: { action: 'cancel', expectedVersion: 1, reason: 'Customer request' } })
          expect(changed.response.status).toBe(200)
          await canceller.query('COMMIT')
        }, async () => {
          const { rows } = await observer.query(`SELECT l.objsubid FROM pg_locks l
            WHERE l.pid IN (SELECT pid FROM pg_stat_activity WHERE datname = current_database())
              AND l.locktype='advisory' AND NOT l.granted`)
          expect(rows).toEqual([{ objsubid: 1 }])
          await collector.query('COMMIT')
        })
        expect((await observer.query(`SELECT a.status, d.collected FROM service_appointments a
          JOIN service_deposits d ON d.appointment_id=a.id WHERE a.id=$1`, [id])).rows)
          .toEqual([{ status: 'cancelled', collected: '2.000' }])
      }, async () => {
        await Promise.all([collector, canceller, observer].map(client =>
          client.query('ROLLBACK').finally(() => client.release())))
      })
    })
  }, 120_000)
})
