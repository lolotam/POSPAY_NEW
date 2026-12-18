import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { reserveFixture } from '../booking/test-support/fixtures'
import { seedDepositTenants } from './service-deposit'

export async function seedPgRefund(pool: Pool, amount = '2.000', options: { status?: string } = {}) {
  const { eligible: a } = await seedDepositTenants(pool.query.bind(pool))
  const appointmentId = await reserveFixture(pool.query.bind(pool), a,
    { day: '2099-01-02', status: options.status ?? 'cancelled' })
  const [depositId, refundId, sourceId] = [randomUUID(), randomUUID(), randomUUID()]
  // The deposit is born empty and the money of the collection arrives with
  // its event: the guard of the deposit refuses a row that claims money, so
  // the row, the event and the update belong to one transaction.
  const seeder = await pool.connect()
  try {
    await seeder.query('BEGIN')
    await seeder.query(`INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id, created_by, quote_lines,
      quoted_total, agreed_amount, currency, state)
      VALUES ($1,$2,$3,$4,$5,'[]',8,2,'KWD','awaiting')`,
    [depositId, a.tenantId, appointmentId, a.customer, a.actor])
    await seeder.query(`INSERT INTO service_deposit_events (id, tenant_id, deposit_id, sequence, operation_id, kind,
      amount, currency, branch_id, actor_id, actor_kind, method, pos_opening_entry_id,
      advance_account_id, tender_account_id, posting_state, occurred_at)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect',2,'KWD',$4,$5,'staff','cash',$6,$7,$8,'posted',now())`,
    [sourceId, a.tenantId, depositId, a.east, a.actor, a.register.openingId, a.advance, a.cash])
    await seeder.query("UPDATE service_deposits SET collected=2, collecting_branch_id=$2, state='held' WHERE id=$1",
      [depositId, a.east])
    await seeder.query('COMMIT')
    // The request of the refund and the row of the deposit belong to ONE
    // transaction: the row of the deposit is the projection of its facts, and
    // the guard of the deposit refuses a request that the row does not carry
    // (the deferred trigger of the parent projection).
    await seeder.query('BEGIN')
    await seeder.query(`INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount,
      currency, branch_id, requested_by, state)
      VALUES ($1,$2,$3,gen_random_uuid(),'cancel',$4,'KWD',$5,$6,'due')`, [refundId, a.tenantId, depositId, amount, a.east, a.actor])
    await seeder.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
    await seeder.query('COMMIT')
  } catch (error) {
    await seeder.query('ROLLBACK')
    throw error
  } finally {
    seeder.release()
  }
  return { a, appointmentId, depositId, refundId, sourceId,
    session: { user: { tenantId: a.tenantId, id: a.actor } } }
}

export async function inRefundPgSessions(pool: Pool, tenantId: string,
  run: (first: PoolClient, second: PoolClient, observer: PoolClient) => Promise<void>) {
  const clients: PoolClient[] = []
  try {
    for (let i = 0; i < 3; i++) clients.push(await pool.connect())
    const [first, second, observer] = clients
    for (const client of [first, second]) {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [tenantId])
    }
    await run(first, second, observer)
  } finally {
    await Promise.all(clients.map(async client => {
      try { await client.query('ROLLBACK') } finally { client.release() }
    }))
  }
}
