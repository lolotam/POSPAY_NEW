/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { mutateDepositRefund, refundConflict } from '../deposits/refunds'
import { observeDepositAdvisoryWait, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'
import { inRefundPgSessions, seedPgRefund, seedPgRefundReceipts, seedPgRefundRequest } from '../test-support/service-deposit-refund-postgres'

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

  const destinations = {
    bank_transfer: 'GB82WEST12345698765432',
    wamd: '+96550000001',
  } as const

  async function applyRefund(client: PoolClient, f: Awaited<ReturnType<typeof seedPgRefundReceipts>>,
    refundId: string, mutation: Parameters<typeof mutateDepositRefund>[6]) {
    return mutateDepositRefund(drizzle(client, { schema }), f.session, COMPANY_SCOPE,
      f.appointmentId, refundId, randomUUID(), mutation)
  }

  async function responseOrConflict(run: () => Promise<{ response: Response }>) {
    try {
      return (await run()).response
    } catch (error) {
      const conflict = refundConflict(error)
      if (!conflict) throw error
      return conflict
    }
  }

  it.each([
    ['bank_transfer', 'TRF-1'],
    ['wamd', 'WAMD-1'],
  ] as const)('confirms a multi-receipt %s refund with a balanced ledger (Carbon round 6)', async (method, reference) => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefundReceipts(pool, ['1.000', '2.000'])
      await pool.query('UPDATE customers SET mobile_phone=$2 WHERE id=$1', [f.a.customer, destinations.wamd])
      const refundId = await seedPgRefundRequest(pool, f, '3.000')
      await inRefundPgSessions(pool, f.a.tenantId, async (a, _b, observer) => {
        const selected = await applyRefund(a, f, refundId, { action: 'selectRefund',
          input: { version: 1, amount: '3.000', method, destination: destinations[method] } })
        expect(selected.response.status).toBe(200)
        const confirmed = await applyRefund(a, f, refundId, { action: 'confirmRefund',
          input: { version: 2, reference, confirmed: true } })
        expect(confirmed.response.status).toBe(200)
        expect(await confirmed.response.json()).toMatchObject({ state: 'confirmed' })
        await a.query('COMMIT')

        // ONE refund event per funding receipt, all carrying the single payout reference.
        const events = (await observer.query<{
          id: string; source_event_id: string; amount: string; method: string;
          transfer_reference: string; tender_account_id: string; posting_state: string
        }>(`SELECT id, source_event_id, amount, method, transfer_reference, tender_account_id, posting_state
          FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund' ORDER BY sequence`, [f.depositId])).rows
        expect(events.map(event => [event.source_event_id, event.amount, event.method,
          event.transfer_reference, event.tender_account_id, event.posting_state])).toEqual([
          [f.receiptIds[0], '1.000', method, reference, f.a.bank, 'posted'],
          [f.receiptIds[1], '2.000', method, reference, f.a.bank, 'posted'],
        ])
        expect((await observer.query(
          'SELECT state, evidence, method, bank_account_id FROM service_deposit_refund_instructions WHERE refund_id=$1',
          [refundId])).rows).toEqual([
          { state: 'confirmed', evidence: reference, method, bank_account_id: f.a.bank },
        ])
        expect((await observer.query('SELECT applied, refunded, credited, state FROM service_deposits WHERE id=$1',
          [f.depositId])).rows).toEqual([
          { applied: '0.000', refunded: '3.000', credited: '0.000', state: 'settled' },
        ])

        // Every receipt has its own balanced voucher reversing its share of the liability.
        const gl = (await observer.query<{ voucher_id: string; account_id: string; debit: string; credit: string }>(
          `SELECT g.voucher_id, g.account_id, g.debit, g.credit FROM gl_entries g
           JOIN service_deposit_events e ON e.tenant_id=g.tenant_id AND e.id=g.voucher_id
           WHERE e.deposit_id=$1 AND e.kind='refund'`, [f.depositId])).rows
        expect(gl).toHaveLength(4)
        for (const event of events) {
          const legs = gl.filter(entry => entry.voucher_id === event.id)
          expect(legs).toHaveLength(2)
          expect(legs.reduce((sum, leg) => sum + Number(leg.debit), 0)).toBe(Number(event.amount))
          expect(legs.reduce((sum, leg) => sum + Number(leg.credit), 0)).toBe(Number(event.amount))
          expect(legs.find(leg => leg.account_id === f.a.advance)).toMatchObject({
            debit: event.amount, credit: '0.000',
          })
          expect(legs.find(leg => leg.account_id === f.a.bank)).toMatchObject({
            debit: '0.000', credit: event.amount,
          })
        }
        // Customer Advances is a liability and the full refund clears it, with the bank.
        expect((await observer.query('SELECT root_type FROM chart_of_accounts WHERE tenant_id=$1 AND id=$2',
          [f.a.tenantId, f.a.advance])).rows).toEqual([{ root_type: 'liability' }])
        expect((await observer.query(`SELECT account_id, SUM(debit)::text AS debit, SUM(credit)::text AS credit
          FROM gl_entries WHERE tenant_id=$1 AND account_id IN ($2::uuid, $3::uuid) GROUP BY account_id`,
          [f.a.tenantId, f.a.advance, f.a.bank])).rows).toEqual(expect.arrayContaining([
          { account_id: f.a.advance, debit: '3.000', credit: '3.000' },
          { account_id: f.a.bank, debit: '3.000', credit: '3.000' },
        ]))
      })
    })
  }, 120_000)

  it('refuses a second refund confirmed with the same transfer reference on the same bank account', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefundReceipts(pool, ['1.000', '1.000'])
      const firstRefundId = await seedPgRefundRequest(pool, f, '1.000')
      await inRefundPgSessions(pool, f.a.tenantId, async (a, _b, observer) => {
        const firstSelect = await applyRefund(a, f, firstRefundId, { action: 'selectRefund',
          input: { version: 1, amount: '1.000', method: 'bank_transfer', destination: destinations.bank_transfer } })
        expect(firstSelect.response.status).toBe(200)
        const firstConfirm = await applyRefund(a, f, firstRefundId, { action: 'confirmRefund',
          input: { version: 2, reference: 'TRF-1', confirmed: true } })
        expect(firstConfirm.response.status).toBe(200)
        await a.query('COMMIT')

        const secondRefundId = await seedPgRefundRequest(pool, f, '1.000')
        await a.query('BEGIN')
        await a.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)",
          [f.a.tenantId])
        const secondSelect = await applyRefund(a, f, secondRefundId, { action: 'selectRefund',
          input: { version: 1, amount: '1.000', method: 'bank_transfer', destination: destinations.bank_transfer } })
        expect(secondSelect.response.status).toBe(200)
        await a.query('COMMIT')
        await a.query('BEGIN')
        await a.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)",
          [f.a.tenantId])
        const secondConfirm = await responseOrConflict(() => applyRefund(a, f, secondRefundId, { action: 'confirmRefund',
          input: { version: 2, reference: 'TRF-1', confirmed: true } }))
        expect(secondConfirm.status).toBe(409)
        expect(await secondConfirm.json()).toEqual({ code: 'DEPOSIT_REFUND_ALREADY_RECORDED' })
        await a.query('ROLLBACK')

        // Nothing of the refused payout was written: no event, no voucher, no confirmation.
        expect((await observer.query('SELECT state, evidence FROM service_deposit_refund_instructions WHERE refund_id=$1',
          [secondRefundId])).rows).toEqual([{ state: 'selected', evidence: null }])
        expect((await observer.query(
          "SELECT count(*)::int AS count FROM service_deposit_events WHERE refund_id=$1 AND kind='refund'",
          [secondRefundId])).rows).toEqual([{ count: 0 }])
        expect((await observer.query(
          "SELECT source_event_id, transfer_reference FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund' ORDER BY sequence",
          [f.depositId])).rows).toEqual([{ source_event_id: f.receiptIds[0], transfer_reference: 'TRF-1' }])
        expect((await observer.query('SELECT refunded, state FROM service_deposits WHERE id=$1',
          [f.depositId])).rows).toEqual([{ refunded: '1.000', state: 'refund_due' }])
        expect((await observer.query('SELECT count(*)::int AS count FROM gl_entries WHERE tenant_id=$1',
          [f.a.tenantId])).rows).toEqual([{ count: 6 }])
      })
    })
  }, 120_000)

  it('refuses the same cash voucher number on two different refunds in one branch', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefundReceipts(pool, ['1.000', '1.000'])
      const firstRefundId = await seedPgRefundRequest(pool, f, '1.000')
      const register = { openingId: f.a.register.openingId, profileId: f.a.register.profileId }
      await inRefundPgSessions(pool, f.a.tenantId, async (a, _b, observer) => {
        const firstSelect = await applyRefund(a, f, firstRefundId, { action: 'selectRefund',
          input: { version: 1, amount: '1.000', method: 'cash' } })
        expect(firstSelect.response.status).toBe(200)
        const firstConfirm = await applyRefund(a, f, firstRefundId, { action: 'confirmRefund',
          input: { version: 2, reference: 'CV-1', confirmed: true, ...register } })
        expect(firstConfirm.response.status).toBe(200)
        await a.query('COMMIT')

        const secondRefundId = await seedPgRefundRequest(pool, f, '1.000')
        await a.query('BEGIN')
        await a.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)",
          [f.a.tenantId])
        const secondSelect = await applyRefund(a, f, secondRefundId, { action: 'selectRefund',
          input: { version: 1, amount: '1.000', method: 'cash' } })
        expect(secondSelect.response.status).toBe(200)
        await a.query('COMMIT')
        await a.query('BEGIN')
        await a.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)",
          [f.a.tenantId])
        const secondConfirm = await responseOrConflict(() => applyRefund(a, f, secondRefundId, { action: 'confirmRefund',
          input: { version: 2, reference: 'CV-1', confirmed: true, ...register } }))
        expect(secondConfirm.status).toBe(409)
        expect(await secondConfirm.json()).toEqual({ code: 'DEPOSIT_REFUND_ALREADY_RECORDED' })
        await a.query('ROLLBACK')

        expect((await observer.query(
          `SELECT source_event_id, reference, method, branch_id FROM service_deposit_events
           WHERE refund_id=$1 AND kind='refund' ORDER BY sequence`, [firstRefundId])).rows).toEqual([
          { source_event_id: f.receiptIds[0], reference: 'CV-1', method: 'cash', branch_id: f.a.east },
        ])
        expect((await observer.query('SELECT state, evidence FROM service_deposit_refund_instructions WHERE refund_id=$1',
          [secondRefundId])).rows).toEqual([{ state: 'selected', evidence: null }])
        expect((await observer.query(
          "SELECT count(*)::int AS count FROM service_deposit_events WHERE refund_id=$1 AND kind='refund'",
          [secondRefundId])).rows).toEqual([{ count: 0 }])
        expect((await observer.query('SELECT refunded, state FROM service_deposits WHERE id=$1',
          [f.depositId])).rows).toEqual([{ refunded: '1.000', state: 'refund_due' }])
        expect((await observer.query('SELECT count(*)::int AS count FROM gl_entries WHERE tenant_id=$1',
          [f.a.tenantId])).rows).toEqual([{ count: 6 }])
      })
    })
  }, 120_000)
});
