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
})
