/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { createBookingChanger } from '../booking/change'
import { lockServiceDeposit } from '../deposits/transaction'
import { collectDeposit } from '../deposits/collection'
import { disposeNoShow, readNoShowAttention } from '../deposits/noshow'
import { reserveFixture } from '../booking/test-support/fixtures'
import { seedCollectedDeposit, seedDepositCompany } from '../test-support/service-deposit'
import { observeDepositAdvisoryWait, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))
const target = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = target === undefined ? describe.skip : describe
run('no-show deposit lock', () => {
  it('serializes arrival before absence and leaves one lifecycle version', async () => {
    await withDepositPgDatabase(target!, async pool => {
      const a = await seedDepositCompany(pool.query.bind(pool), { country: 'KW', currency: 'KWD', autoPost: false })
      const id = await reserveFixture(pool.query.bind(pool), a, { day: '2020-01-01', status: 'confirmed' })
      const [winner, competitor, observer] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])
      try {
        for (const client of [winner, competitor]) {
          await client.query('BEGIN')
          await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [a.tenantId])
        }
        const session = { user: { id: a.actor, tenantId: a.tenantId } }
        const change = createBookingChanger()
        expect((await change(drizzle(winner, { schema }), session, COMPANY_SCOPE, id, randomUUID(),
          { action: 'status', intent: { action: 'arrive', expectedVersion: 1 } })).response.status).toBe(200)
        await observeDepositAdvisoryWait(winner, competitor, observer, async () => {
          await expect(change(drizzle(competitor, { schema }), session, COMPANY_SCOPE, id, randomUUID(),
            { action: 'status', intent: { action: 'no_show', expectedVersion: 1 } }))
            .rejects.toMatchObject({ response: expect.objectContaining({ status: 409 }) })
        }, () => winner.query('COMMIT'))
        await competitor.query('ROLLBACK')
        expect((await observer.query('SELECT status,version FROM service_appointments WHERE id=$1', [id])).rows)
          .toEqual([{ status: 'arrived', version: 2 }])
      } finally {
        await Promise.all([winner, competitor, observer].map(client => client.query('ROLLBACK').finally(() => client.release())))
      }
    })
  }, 120_000)

  it('serializes a credit decision against a competing refund on one missed visit', async () => {
    await withDepositPgDatabase(target!, async pool => {
      const a = await seedDepositCompany(pool.query.bind(pool), { country: 'KW', currency: 'KWD', autoPost: false })
      const id = await reserveFixture(pool.query.bind(pool), a, { day: '2020-01-01', status: 'no_show' })
      const deposit = randomUUID()
      // The deposit is born empty and the money of the collection arrives with
      // its event: the guard of the deposit refuses a row that claims money.
      const seeder = await pool.connect()
      try {
        await seeder.query('BEGIN')
        await seedCollectedDeposit(seeder, { tenantId: a.tenantId, appointmentId: id, customerId: a.customer,
          actorId: a.actor, branchId: a.east, currency: 'KWD', openingId: a.register.openingId },
        { depositId: deposit })
        await seeder.query("UPDATE service_deposits SET state='decision_due' WHERE id=$1", [deposit])
        await seeder.query('COMMIT')
      } catch (error) {
        await seeder.query('ROLLBACK')
        throw error
      } finally {
        seeder.release()
      }
      const [winner, competitor, observer] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])
      try {
        for (const client of [winner, competitor]) {
          await client.query('BEGIN')
          await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [a.tenantId])
        }
        const session = { user: { id: a.actor, tenantId: a.tenantId } }
        const fields = { amount: '2', expectedAppointmentVersion: 1, expectedDepositVersion: 1 }
        expect((await disposeNoShow(drizzle(winner, { schema }), session, COMPANY_SCOPE, id, randomUUID(), { ...fields, method: 'credit' })).status).toBe(200)
        await observeDepositAdvisoryWait(winner, competitor, observer, async () => {
          await expect(disposeNoShow(drizzle(competitor, { schema }), session, COMPANY_SCOPE, id, randomUUID(), { ...fields, method: 'refund' }))
            .rejects.toMatchObject({ response: expect.objectContaining({ status: 409 }) })
        }, () => winner.query('COMMIT'))
        await competitor.query('ROLLBACK')
        expect((await observer.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows).toEqual([{ state: 'settled' }])
        expect((await observer.query("SELECT kind FROM service_deposit_events WHERE deposit_id=$1 ORDER BY sequence", [deposit])).rows)
          .toEqual([{ kind: 'collect' }, { kind: 'credit' }])
      } finally {
        await Promise.all([winner, competitor, observer].map(client => client.query('ROLLBACK').finally(() => client.release())))
      }
    })
  }, 120_000)
  it.each([false, true])('serializes no-show and cash collection, collection first=%s', async collectFirst => {
    await withDepositPgDatabase(target!, async pool => {
      const a = await seedDepositCompany(pool.query.bind(pool), { country: 'KW', currency: 'KWD', autoPost: false })
      const start = new Date(Date.now() - 5 * 60_000).toISOString()
      const id = await reserveFixture(pool.query.bind(pool), a, { day: start.slice(0, 10), time: start.slice(11, 16) })
      await pool.query(`INSERT INTO service_deposits (tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
        agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,'[]',8,2,'KWD','awaiting',$4)`,
      [a.tenantId,id,a.customer,a.actor])
      const [winner, competitor, observer] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])
      try {
        for (const client of [winner, competitor]) {
          await client.query('BEGIN')
          await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [a.tenantId])
        }
        const session = { user: { id: a.actor, tenantId: a.tenantId } }
        const mark = (client: typeof winner) => createBookingChanger()(drizzle(client, { schema }), session, COMPANY_SCOPE, id,
          randomUUID(), { action: 'status', intent: { action: 'no_show', expectedVersion: 1 } })
        const pay = (client: typeof winner) => collectDeposit(drizzle(client, { schema }), session, COMPANY_SCOPE, id, randomUUID(), {
            method: 'cash', branchId: a.east, amount: '2', expectedAppointmentVersion: 1, expectedDepositVersion: 1,
            openingId: a.register.openingId, profileId: a.register.profileId,
          })
        expect((await (collectFirst ? pay(winner) : mark(winner))).response.status).toBe(200)
        await observeDepositAdvisoryWait(winner, competitor, observer, async () => {
          if (collectFirst) expect((await mark(competitor)).response.status).toBe(200)
          else await expect(pay(competitor)).rejects.toMatchObject({ response: expect.objectContaining({ status: 409 }) })
        }, () => winner.query('COMMIT'))
        await competitor.query(collectFirst ? 'COMMIT' : 'ROLLBACK')
        expect((await observer.query(`SELECT a.status,a.version,d.state,d.collected FROM service_appointments a
          JOIN service_deposits d ON d.appointment_id=a.id WHERE a.id=$1`, [id])).rows)
          .toEqual([{ status: 'no_show', version: 2, state: collectFirst ? 'decision_due' : 'unpaid_closed',
            collected: collectFirst ? '2.000' : '0.000' }])
        await observer.query('BEGIN')
        await observer.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [a.tenantId])
        const attention = await readNoShowAttention(drizzle(observer, { schema }), session, COMPANY_SCOPE, a.customer)
        expect(await attention.json()).toEqual({ count: 1, rows: collectFirst ? [expect.objectContaining({ id, state: 'decision_due' })] : [] })
      } finally {
        await Promise.all([winner, competitor, observer].map(client => client.query('ROLLBACK').finally(() => client.release())))
      }
    })
  }, 120_000)
  it.each([false, true])('NEG-NOSHOW-DEPOSIT-LOCK: omission=%s', async omit => {
    await withDepositPgDatabase(target!, async pool => {
      const a = await seedDepositCompany(pool.query.bind(pool), { country: 'KW', currency: 'KWD', autoPost: false })
      const id = await reserveFixture(pool.query.bind(pool), a, { day: '2020-01-01' })
      const [holder, writer, observer] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])
      try {
        for (const client of [holder, writer]) {
          await client.query('BEGIN')
          await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [a.tenantId])
        }
        await lockServiceDeposit(drizzle(holder), a.tenantId, id)
        const change = createBookingChanger(undefined, undefined, omit ? async () => {} : undefined)
        const waiting = observeDepositAdvisoryWait(holder, writer, observer, async () => {
          const result = await change(drizzle(writer, { schema }), { user: { id: a.actor, tenantId: a.tenantId } },
            COMPANY_SCOPE, id, randomUUID(), { action: 'status', intent: { action: 'no_show', expectedVersion: 1 } })
          expect(result.response.status).toBe(200)
        }, () => holder.query('COMMIT'))
        if (omit) await expect(waiting).rejects.toThrow('Expected advisory blocker is missing')
        else {
          await waiting
          await writer.query('COMMIT')
          expect((await observer.query('SELECT status,version FROM service_appointments WHERE id=$1', [id])).rows)
            .toEqual([{ status: 'no_show', version: 2 }])
        }
      } finally {
        await Promise.all([holder, writer, observer].map(client => client.query('ROLLBACK').finally(() => client.release())))
      }
    })
  }, 120_000)
})
