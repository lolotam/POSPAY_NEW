/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { applyVerifiedDepositCapture } from '@/lib/payments/gateways/tenant-deposit-payment'
import type { GatewayTransactionRow } from '@/lib/payments/gateways/webhook'
import type { GatewayConnection, GatewayStatusResult, GatewayVerifiedEvent } from '@/lib/payments/gateways/types'
import { lockAppointmentDeposit, lockServiceDeposit } from '../deposits/transaction'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { collectDeposit } from '../deposits/collection'
import { controlDepositLink } from '../deposits/payment-link'
import { reserveFixture } from '../booking/test-support/fixtures'
import { withTenant } from '@/lib/db'
import { AbortWrite } from '@/lib/idempotency/server'
import * as schema from '@/lib/db/schema'
import { seedDepositCompany } from '../test-support/service-deposit'
import { observeDepositAdvisoryWait, preservingFailure, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))
jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => captureClient ? { connect: async () => ({ query: captureClient!.query.bind(captureClient),
    release: () => {} }) } : pool,
  getSharedPool: () => pool,
}))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn() }))

let pool: Pool
let captureClient: PoolClient | undefined
const target = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = target === undefined ? describe.skip : describe

async function createAttempt(db: Pool) {
  pool = db
  const company = await seedDepositCompany(db.query.bind(db), { country: 'KW', currency: 'KWD', autoPost: true })
  const a = { ...company, appointment: await reserveFixture(db.query.bind(db), company, { day: '2099-01-02' }) }
  const [depositId, id, orderRef] = [randomUUID(), randomUUID(), randomUUID()]
  await db.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,
    quoted_total,agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','link_pending',$5)`,
  [depositId, a.tenantId, a.appointment, a.customer, a.actor])
  const connection: GatewayConnection = { id: `tenant:${randomUUID()}:sandbox`, ownerScope: 'tenant',
    tenantId: a.tenantId, provider: 'upayments', mode: 'sandbox', baseCurrency: 'KWD',
    credentials: { apiKey: 'fixture', webhookSecret: 'fixture' } }
  await db.query(`INSERT INTO gateway_transactions (id,tenant_id,owner_scope,provider,connection_id,order_ref,
    amount,currency,period_months,deposit_id,deposit_branch_id,deposit_expires_at)
    VALUES ($1,$2,'tenant','upayments',$3,$4,2,'KWD',NULL,$5,$6,now()+interval '1 hour')`,
  [id, a.tenantId, connection.id, orderRef, depositId, a.east])
  const row = { id, depositId, ownerScope: 'tenant', tenantId: a.tenantId, connectionId: connection.id,
    provider: 'upayments' } as GatewayTransactionRow
  return { a, id, depositId, deliver(providerRef: string) {
    const inquiry: GatewayStatusResult = { status: 'paid', providerRef, providerTransactionId: providerRef,
      orderRef, amount: '2.000', amountMinor: BigInt(2000), currency: 'KWD', baseCurrency: 'KWD', paidAt: null }
    const event = { kind: 'payment', handled: true, amount: '2', currency: 'KWD', providerRef,
      orderRef } as GatewayVerifiedEvent
    return applyVerifiedDepositCapture(row, connection, inquiry, event)
  } }
}

run('verified deposit capture under PostgreSQL locks', () => {
  it('NEG-WEBHOOK-ONCE serializes early captures before URL persistence and flags a different payment ID', async () => {
    await withDepositPgDatabase(target!, async db => {
      const { a, deliver, depositId } = await createAttempt(db)
      const [winner, competitor, duplicateClient, observer] = await Promise.all([db.connect(), db.connect(), db.connect(), db.connect()])
      await preservingFailure(async () => {
        await winner.query('BEGIN')
        await lockServiceDeposit(drizzle(winner), a.tenantId, a.appointment)
        const { rows: [firstSession] } = await competitor.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
        const outcomes: string[] = []
        await observeDepositAdvisoryWait(winner, competitor, observer, async () => {
          captureClient = competitor
          outcomes.push((await deliver('capture')).kind)
        }, async () => {
          await observeDepositAdvisoryWait(firstSession.pid, duplicateClient, observer, async () => {
            captureClient = duplicateClient
            outcomes.push((await deliver('capture')).kind)
          }, () => winner.query('COMMIT'))
        })
        expect(outcomes.sort()).toEqual(['applied', 'duplicate'])
        captureClient = competitor
        expect(await deliver('second-capture')).toMatchObject({ kind: 'needs_review' })
        captureClient = undefined
        expect((await observer.query(`SELECT count(*)::int AS count, sum(amount) AS amount FROM service_deposit_events
          WHERE deposit_id=$1 AND kind='collect'`, [depositId])).rows).toEqual([{ count: 1, amount: '2.000' }])
        const duplicate = `INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,
          kind,method,amount,currency,branch_id,actor_kind,gateway_transaction_id,occurred_at,posting_state)
          SELECT tenant_id,deposit_id,sequence+1,gen_random_uuid(),kind,method,amount,currency,branch_id,
            actor_kind,gateway_transaction_id,occurred_at,'disabled'
          FROM service_deposit_events WHERE deposit_id=$1 AND kind='collect'`
        await winner.query('BEGIN')
        await winner.query('DROP INDEX public.service_deposit_event_initial_key')
        await winner.query('SAVEPOINT duplicate_attempt')
        await expect(winner.query(duplicate, [depositId])).rejects.toMatchObject({
          code: '23505', constraint: 'service_deposit_event_gateway_key',
        })
        await winner.query('ROLLBACK TO SAVEPOINT duplicate_attempt')
        await winner.query('DROP INDEX public.service_deposit_event_gateway_key')
        expect((await winner.query(duplicate, [depositId])).rowCount).toBe(1)
      }, async () => {
        captureClient = undefined
        await Promise.all([winner, competitor, duplicateClient, observer].map(client =>
          client.query('ROLLBACK').finally(() => client.release())))
      })
    })
  }, 180_000)

  it.each(['expired', 'cancelled', 'waived', 'transferred'] as const)(
    'revalidates a %s deposit after waiting on the booking money key', async action => {
      await withDepositPgDatabase(target!, async db => {
        const { a, id, depositId, deliver } = await createAttempt(db)
        const [winner, competitor, observer] = await Promise.all([db.connect(), db.connect(), db.connect()])
        captureClient = competitor
        try {
          await winner.query('BEGIN')
          await lockServiceDeposit(drizzle(winner), a.tenantId, a.appointment)
          await observeDepositAdvisoryWait(winner, competitor, observer, async () => {
            const result = await deliver('payment-after-wait')
            expect(result.kind).toBe(action === 'transferred' ? 'applied' : 'needs_review')
          }, async () => {
            if (action === 'expired') {
              await winner.query(`UPDATE gateway_transactions SET created_at=now()-interval '2 hours',
                deposit_expires_at=now()-interval '1 hour' WHERE id=$1`, [id])
            } else if (action === 'transferred') {
              await winner.query('UPDATE service_appointments SET branch_id=$2 WHERE id=$1', [a.appointment, a.west])
            } else {
              await winner.query(`UPDATE gateway_transactions SET status='cancelled', deposit_closed_at=now(),
                deposit_close_reason=$2 WHERE id=$1`, [id, action])
              if (action === 'cancelled') {
                await winner.query("UPDATE service_appointments SET status='cancelled' WHERE id=$1", [a.appointment])
                await winner.query("UPDATE service_deposits SET state='unpaid_closed' WHERE id=$1", [depositId])
              } else {
                await winner.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,
                  kind,amount,currency,branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,occurred_at,posting_state)
                  VALUES ($1,$2,1,gen_random_uuid(),'waive',0,'KWD',$3,$4,'staff',$4,'approved','{}',now(),'not_applicable')`,
                [a.tenantId, depositId, a.east, a.actor])
                await winner.query("UPDATE service_deposits SET state='zero' WHERE id=$1", [depositId])
              }
            }
            await winner.query('COMMIT')
          })
          const { rows } = await observer.query(`SELECT branch_id FROM service_deposit_events
            WHERE deposit_id=$1 AND kind='collect'`, [depositId])
          expect(rows).toEqual(action === 'transferred' ? [{ branch_id: a.east }] : [])
        } finally {
          captureClient = undefined
          await Promise.all([winner, competitor, observer].map(async client => {
            await client.query('ROLLBACK').finally(() => client.release())
          }))
        }
      })
    }, 180_000)

  it.each(['cash', 'wamd'] as const)('allows %s collection after an unpaid link is created and reviews a late capture', async method => {
    await withDepositPgDatabase(target!, async db => {
      const { a, id, depositId } = await createAttempt(db)
      await db.query('DELETE FROM gateway_transactions WHERE id=$1', [id])
      await db.query("UPDATE service_deposits SET state='awaiting' WHERE id=$1", [depositId])
      await db.query("UPDATE tenants SET salon_wamd_mobile='+96512345678' WHERE id=$1", [a.tenantId])
      await db.query("UPDATE customers SET email='demo@example.test' WHERE id=$1", [a.customer])
      await db.query(`INSERT INTO payment_connections (tenant_id, provider, base_currency, sandbox_secret_enc)
        VALUES ($1,'tap','KWD','fixture')`, [a.tenantId])
      const session = { user: { id: a.actor, tenantId: a.tenantId } }
      const [winner, competitor, observer] = await Promise.all([db.connect(), db.connect(), db.connect()])
      captureClient = competitor
      try {
        const writer = drizzle(winner, { schema })
        await winner.query('BEGIN')
        await winner.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [a.tenantId])
        await lockAppointmentDeposit(writer, a.tenantId, a.appointment)
        await observeDepositAdvisoryWait(winner, competitor, observer, async () => {
          const result = await withTenant(session, tx => collectDeposit(tx, session, COMPANY_SCOPE, a.appointment, randomUUID(), {
            branchId: a.east, amount: '2', expectedAppointmentVersion: 1, expectedDepositVersion: 2,
            ...(method === 'cash' ? { method, openingId: a.register.openingId, profileId: a.register.profileId }
              : { method, reference: 'wamd-proof', salonMobile: '+96512345678', confirmed: true }),
          }))
          expect(result.response.status).toBe(202)
        }, async () => {
          const result = await controlDepositLink(writer, session, COMPANY_SCOPE, a.appointment, randomUUID(), {
            action: 'create', input: { branchId: a.east, provider: 'tap', expectedDepositVersion: 1,
              expectedAppointmentVersion: 1 },
          })
          expect(result.status).toBe(202)
          await winner.query('COMMIT')
        })
        expect((await observer.query('SELECT state FROM service_deposits WHERE id=$1', [depositId])).rows)
          .toEqual([{ state: 'held' }])
        const [attempt] = await drizzle(observer, { schema }).select().from(schema.gatewayTransactions)
          .where(eq(schema.gatewayTransactions.depositId, depositId))
        expect(attempt).toMatchObject({ status: 'cancelled', depositCloseReason: 'counter_collection' })
        expect(attempt.depositClosedAt).not.toBeNull()
        captureClient = undefined
        const connection: GatewayConnection = { id: attempt.connectionId, ownerScope: 'tenant',
          tenantId: a.tenantId, provider: 'tap', mode: 'sandbox', baseCurrency: 'KWD',
          credentials: { apiKey: 'fixture', webhookSecret: 'fixture' } }
        const status: GatewayStatusResult = { status: 'paid', providerRef: 'late', providerTransactionId: 'late',
          orderRef: attempt.orderRef, amount: '2.000', amountMinor: BigInt(2000), currency: 'KWD', baseCurrency: 'KWD', paidAt: null }
        const event = { kind: 'payment', handled: true, amount: '2', currency: 'KWD', providerRef: 'late',
          orderRef: attempt.orderRef } as GatewayVerifiedEvent
        expect(await applyVerifiedDepositCapture(attempt, connection, status, event))
          .toMatchObject({ kind: 'needs_review', reason: 'capture_after_close' })
        expect((await observer.query("SELECT method, amount FROM service_deposit_events WHERE deposit_id=$1 AND kind='collect'", [depositId])).rows)
          .toEqual([{ method, amount: '2.000' }])
        expect((await observer.query('SELECT count(*)::int AS count, sum(credit) AS credit FROM gl_entries WHERE tenant_id=$1 AND account_id=$2', [a.tenantId, a.advance])).rows)
          .toEqual([{ count: 1, credit: '2.000' }])
      } finally {
        captureClient = undefined
        await Promise.all([winner, competitor, observer].map(async client => {
          await client.query('ROLLBACK').finally(() => client.release())
        }))
      }
    })
  }, 180_000)

  it.each(['cash', 'wamd'] as const)('refuses %s collection after a link is paid', async method => {
    await withDepositPgDatabase(target!, async db => {
      const { a, depositId, deliver } = await createAttempt(db)
      await db.query("UPDATE tenants SET salon_wamd_mobile='+96512345678' WHERE id=$1", [a.tenantId])
      expect(await deliver('paid')).toMatchObject({ kind: 'applied' })
      const session = { user: { id: a.actor, tenantId: a.tenantId } }
      try {
        await withTenant(session, tx => collectDeposit(tx, session, COMPANY_SCOPE, a.appointment, randomUUID(), {
          branchId: a.east, amount: '2', expectedAppointmentVersion: 1, expectedDepositVersion: 2,
          ...(method === 'cash' ? { method, openingId: a.register.openingId, profileId: a.register.profileId }
            : { method, reference: 'wamd-proof', salonMobile: '+96512345678', confirmed: true }),
        }))
        throw new Error('Expected already-collected response')
      } catch (error) {
        expect(error).toBeInstanceOf(AbortWrite)
        const response = (error as AbortWrite).response
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({ code: 'DEPOSIT_ALREADY_COLLECTED' })
      }
      expect((await db.query("SELECT method, amount FROM service_deposit_events WHERE deposit_id=$1 AND kind='collect'", [depositId])).rows)
        .toEqual([{ method: 'online', amount: '2.000' }])
    })
  }, 180_000)
})
