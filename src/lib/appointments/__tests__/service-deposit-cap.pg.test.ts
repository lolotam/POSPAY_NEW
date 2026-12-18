/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { lockServiceDeposit } from '../deposits/transaction'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { mutateDepositRefund } from '../deposits/refunds'
import { observeDepositAdvisoryWait, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'
import { inRefundPgSessions, seedPgRefund } from '../test-support/service-deposit-refund-postgres'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

const url = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = url === undefined ? describe.skip : describe

run('refund cap after a concurrent disposition', () => {
  it.each(['credit', 'apply', 'refund', 'reserve'] as const)('NEG-REMAINING-CAP: observes the %s deduction after waiting', async kind => {
    await withDepositPgDatabase(url!, async pool => {
      for (const total of ['1.500', '1.501']) {
        const f = await seedPgRefund(pool, total)
        await inRefundPgSessions(pool, f.a.tenantId, async (a, b, observer) => {
          await lockServiceDeposit(drizzle(a, { schema }), f.a.tenantId, f.appointmentId)
          await observeDepositAdvisoryWait(a, b, observer, async () => {
            const response = mutateDepositRefund(drizzle(b, { schema }), f.session, COMPANY_SCOPE, f.appointmentId, f.refundId,
              randomUUID(), { action: 'selectRefund', input: { method: 'cash', amount: total, version: 1 } })
            if (total === '1.501') await expect(response).rejects.toMatchObject({
              response: expect.objectContaining({ status: 422 }),
            })
            else expect((await response).response.status).toBe(200)
          }, async () => {
            const [tenantId, depositId, actor, branch] = [f.a.tenantId, f.depositId, f.a.actor, f.a.east]
            const extraId = randomUUID()
            if (kind === 'refund' || kind === 'reserve') {
              await a.query(`INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount,
                currency, branch_id, requested_by, state) VALUES ($1,$2,$3,gen_random_uuid(),'cancel',0.5,'KWD',$4,$5,'due')`,
              [extraId, tenantId, depositId, branch, actor])
            } else if (kind === 'credit') {
              await a.query(`INSERT INTO customer_credit_transactions (id,tenant_id,customer_id,type,amount,balance_after)
                VALUES ($1,$2,$3,'add',0.5,0.5)`, [extraId, tenantId, f.a.customer])
            } else {
              await a.query(`INSERT INTO sales (id,tenant_id,branch_id,invoice_no,subtotal,total)
                VALUES ($1::uuid,$2,$3,$1::uuid::text,1,1)`, [extraId, tenantId, branch])
            }
            if (kind !== 'reserve') await a.query(`INSERT INTO service_deposit_events
              (tenant_id, deposit_id, sequence, operation_id, kind, amount, currency, branch_id, actor_id, actor_kind,
               method, pos_opening_entry_id, refund_id, sale_id, credit_transaction_id, source_event_id,
               posting_state, occurred_at, reference)
              VALUES ($1,$2,2,gen_random_uuid(),$5,0.5,'KWD',$3,$4,'staff',
                CASE WHEN $5 = 'refund' THEN 'cash' END,
                CASE WHEN $5 = 'refund' THEN $8::uuid END, CASE WHEN $5 = 'refund' THEN $6::uuid END,
                CASE WHEN $5 = 'apply' THEN $6::uuid END, CASE WHEN $5 = 'credit' THEN $6::uuid END,
                $7,'disabled',now(),'prior')`, [tenantId, depositId, branch, actor, kind, extraId, f.sourceId, f.a.register.openingId])
            await a.query('COMMIT')
          })
          await b.query(total === '1.500' ? 'COMMIT' : 'ROLLBACK')
          expect((await observer.query('SELECT id FROM service_deposit_refund_instructions WHERE refund_id=$1',
            [f.refundId])).rows).toHaveLength(total === '1.500' ? 1 : 0)
        })
      }
    })
  }, 120_000)
})
