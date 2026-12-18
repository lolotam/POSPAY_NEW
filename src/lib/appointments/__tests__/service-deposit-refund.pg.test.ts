/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { mutateDepositRefund } from '../deposits/refunds'
import { observeDepositAdvisoryWait, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'
import { inRefundPgSessions, seedPgRefund } from '../test-support/service-deposit-refund-postgres'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

const url = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = url === undefined ? describe.skip : describe

run('manual deposit refund races', () => {
  it('serializes competing methods, confirms once and detects a duplicate payout event', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefund(pool)
      await inRefundPgSessions(pool, f.a.tenantId, async (a, b, observer) => {
        const apply = (client: typeof a, mutation: Parameters<typeof mutateDepositRefund>[6]) =>
          mutateDepositRefund(drizzle(client, { schema }), f.session, COMPANY_SCOPE, f.appointmentId, f.refundId, randomUUID(), mutation)
        expect((await apply(a, { action: 'selectRefund', input: { version: 1, amount: '2', method: 'cash' } })).response.status).toBe(200)
        await observeDepositAdvisoryWait(a, b, observer, async () => {
          await expect(apply(b, { action: 'selectRefund',
            input: { version: 1, amount: '2', method: 'wamd', destination: '+96512345678' } })).rejects.toMatchObject({
            response: expect.objectContaining({ status: 409 }),
          })
        }, () => a.query('COMMIT'))
        await b.query('ROLLBACK')
        await a.query('BEGIN')
        await b.query('BEGIN')
        for (const client of [a, b]) {
          await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [f.a.tenantId])
        }
        const payout = { action: 'confirmRefund', input: { version: 2, reference: 'cash-proof', confirmed: true,
          openingId: f.a.register.openingId, profileId: f.a.register.profileId } } as const
        expect((await apply(a, payout)).response.status).toBe(200)
        await observeDepositAdvisoryWait(a, b, observer, async () => {
          await expect(apply(b, payout)).rejects.toMatchObject({ response: expect.objectContaining({ status: 409 }) })
        }, () => a.query('COMMIT'), 'transactionid')
        await b.query('ROLLBACK')
        expect((await observer.query("SELECT reference, amount FROM service_deposit_events WHERE refund_id=$1 AND kind='refund'",
          [f.refundId])).rows).toEqual([{ reference: 'cash-proof', amount: '2.000' }])
        expect((await observer.query(`SELECT sum(g.debit) AS debit, sum(g.credit) AS credit, count(*)::int AS legs
          FROM gl_entries g JOIN service_deposit_events e ON e.tenant_id=g.tenant_id AND e.id=g.voucher_id
          WHERE e.refund_id=$1 AND e.kind='refund'`, [f.refundId])).rows)
          .toEqual([{ debit: '2.000', credit: '2.000', legs: 2 }])
        const duplicate = `INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id,
          kind, amount, currency, branch_id, actor_id, actor_kind, method, pos_opening_entry_id, refund_id, source_event_id,
          posting_state, occurred_at, reference, advance_account_id, tender_account_id)
          SELECT tenant_id, deposit_id, sequence+1, gen_random_uuid(), kind, amount, currency, branch_id, actor_id, actor_kind,
            method, pos_opening_entry_id, refund_id, source_event_id, posting_state, now(), 'different-proof',
            advance_account_id, tender_account_id
          FROM service_deposit_events WHERE refund_id=$1 AND kind='refund'`
        await expect(observer.query(duplicate, [f.refundId]))
          .rejects.toMatchObject({ code: '23505', constraint: 'service_deposit_event_refund_key' })
        // NEG-REFUND-ONCE: an otherwise valid second payout must need the unique index to fail.
        await observer.query('BEGIN')
        try {
          await observer.query('DROP INDEX public.service_deposit_event_refund_key')
          expect((await observer.query(duplicate, [f.refundId])).rowCount).toBe(1)
        } finally {
          await observer.query('ROLLBACK')
        }
      })
    })
  }, 120_000)

  it('keeps a cash payout in the shift that closes after it', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefund(pool)
      await inRefundPgSessions(pool, f.a.tenantId, async (a, b, observer) => {
        const apply = (mutation: Parameters<typeof mutateDepositRefund>[6]) =>
          mutateDepositRefund(drizzle(a, { schema }), f.session, COMPANY_SCOPE, f.appointmentId, f.refundId, randomUUID(), mutation)
        await apply({ action: 'selectRefund', input: { version: 1, amount: '2', method: 'cash' } })
        await apply({ action: 'confirmRefund', input: { version: 2, reference: 'cash-proof', confirmed: true,
          openingId: f.a.register.openingId, profileId: f.a.register.profileId } })
        await observeDepositAdvisoryWait(a, b, observer,
          () => b.query("UPDATE pos_opening_entries SET status='closed' WHERE id=$1", [f.a.register.openingId]),
          () => a.query('COMMIT'), 'transactionid')
        await b.query('COMMIT')
        expect((await observer.query(`SELECT e.amount, s.status FROM service_deposit_events e
          JOIN pos_opening_entries s ON s.id=e.pos_opening_entry_id WHERE e.refund_id=$1`, [f.refundId])).rows)
          .toEqual([{ amount: '2.000', status: 'closed' }])
      })
    })
  }, 120_000)
})
