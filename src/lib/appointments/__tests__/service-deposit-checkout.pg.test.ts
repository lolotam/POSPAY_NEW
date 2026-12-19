/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { finishDepositCheckout, lockDepositCheckoutSale, prepareDepositCheckout } from '../deposits/checkout'
import { setBookingLockTimeout } from '../booking/http'
import { lockServiceDeposit } from '../deposits/transaction'
import { reserveCancellationRefund } from '../deposits/refunds'
import { convertDepositCredit } from '../deposits/credit'
import { recordSaleTenders } from '@/lib/sales/sale-finalisation'
import { postSalonCommission } from '@/lib/commissions/posting'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { reserveFixture, seedBookingEvidence } from '../booking/test-support/fixtures'
import { seedDepositCompany } from '../test-support/service-deposit'
import { observeDepositAdvisoryWait, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

const target = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = target === undefined ? describe.skip : describe

run('the sale key serializes deposit checkout against a void', () => {
  it.each(['void', 'NEG-CHECKOUT-VOID-SALE-KEY', 'second till', 'disposition'] as const)(
    'serializes checkout against %s', async contender => {
    await withDepositPgDatabase(target!, async pool => {
      const a = await seedDepositCompany(pool.query.bind(pool), { country: 'KW', currency: 'KWD', autoPost: false })
      const saleId = randomUUID()
      const depositId = randomUUID()
      const id = await reserveFixture(pool.query.bind(pool), a, { day: '2099-01-02' })
      await seedBookingEvidence(pool.query.bind(pool), a, id)
      await pool.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
      const [apply, voider, observer] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])
      try {
        await apply.query('BEGIN')
        const tx = drizzle(apply, { schema })
        const rule = {
          base: { enabled: true, calc: { kind: 'PCT' as const, bps: 1000 } },
          tiers: { enabled: false }, package_sale: { enabled: false }, commissionableLines: 'both' as const,
        }
        await tx.insert(schema.salonCommissionActivations).values({ tenantId: a.tenantId, epoch: 1,
          activatedAt: new Date('2020-01-01T00:00:00Z'), writerVersion: 'salon-4-5/1', poolZone: 'UTC' })
        const [plan] = await tx.insert(schema.commissionPlans).values({ tenantId: a.tenantId, name: 'Ten percent', plan: rule })
          .returning()
        await tx.insert(schema.commissionPlanVersions).values({ tenantId: a.tenantId, planId: plan.id, userId: a.staff,
          version: 1, effectiveFrom: '2020-01-01', plan: rule })
        await apply.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
          agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
        [depositId, a.tenantId, id, a.customer, a.actor])
        await apply.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
          branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
          VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,$4,'staff','bank_transfer',$5,'receipt','disabled',now())`,
        [a.tenantId, depositId, a.east, a.actor, a.bank])
        await apply.query("UPDATE service_deposits SET state='held',collected=2,collecting_branch_id=$2 WHERE id=$1",
          [depositId, a.east])
        await apply.query('COMMIT')
        await apply.query('BEGIN')
        await voider.query('BEGIN')
        const voidTx = drizzle(voider, { schema })
        await setBookingLockTimeout(voidTx)
        await setBookingLockTimeout(tx)
        await apply.query('SELECT id FROM pos_opening_entries WHERE id=$1 FOR UPDATE', [a.register.openingId])
        const session = { user: { id: a.actor, tenantId: a.tenantId } }
        const input = {
          appointment: { id, version: 1, depositVersion: 1 }, saleId, actorId: a.actor, branchId: a.east,
          customerId: a.customer, currency: 'KWD', bill: '8',
          lines: [{ itemId: a.item, quantity: 1, performers: [{ userId: a.staff, shareBps: 10000 }] }],
        }
        const checkout = await prepareDepositCheckout(tx, session, COMPANY_SCOPE, input)
        await apply.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status,
          salon_posting_epoch,salon_posting_writer,salon_commission_owner)
          VALUES ($1,$2,$3,$4,'CHECKOUT-LOCK',8,8,8,'completed',1,'pos','salon_v1')`, [saleId, a.tenantId, a.east, a.customer])
        const blocked = observeDepositAdvisoryWait(apply, voider, observer, async () => {
          if (contender === 'NEG-CHECKOUT-VOID-SALE-KEY') {
            await voider.query('SELECT id FROM sales WHERE id=$1 FOR UPDATE', [saleId])
          } else if (contender === 'second till') {
            await expect(prepareDepositCheckout(voidTx, session, COMPANY_SCOPE, { ...input, saleId: randomUUID() }))
              .rejects.toThrow('DEPOSIT_CHECKOUT_CHANGED')
          } else if (contender === 'disposition') {
            await lockServiceDeposit(voidTx, a.tenantId, id)
            await reserveCancellationRefund(voidTx, COMPANY_SCOPE, { tenantId: a.tenantId, id }, a.actor, randomUUID(), 'Fixture', new Date())
            expect((await voider.query('SELECT id FROM service_deposit_refunds WHERE deposit_id=$1', [depositId])).rows)
              .toEqual([])
          } else {
            expect(await lockDepositCheckoutSale(voidTx, a.tenantId, saleId)).toEqual({ status: 'completed' })
            expect((await voider.query('SELECT applied FROM service_deposits WHERE sale_id=$1', [saleId])).rows)
              .toEqual([{ applied: '2.000' }])
          }
        }, async () => {
          await finishDepositCheckout(tx, checkout, session, COMPANY_SCOPE, { saleId, actorId: a.actor, openingId: null, usedStoreCredit: false })
          await recordSaleTenders({ tx, tenantId: a.tenantId, userId: a.actor, saleId, branchId: a.east,
            currency: 'KWD', tenders: [{ method: 'cash', amount: '6.000' }], invoiceTotal: '6.000',
            change: '0.000', shiftId: a.register.openingId })
          const [line] = await tx.insert(schema.saleItems).values({ tenantId: a.tenantId, saleId, itemId: a.item,
            itemName: 'Service', quantity: '1', unitPrice: '8', total: '8',
            salonCommissionExpectedCount: 1, salonCommissionExpectedStaff: [{ userId: a.staff, shareBps: 10000 }] }).returning()
          await tx.insert(schema.saleItemPerformers).values({ tenantId: a.tenantId, saleItemId: line.id,
            userId: a.staff, shareBps: 10000 })
          await postSalonCommission(tx, { tenantId: a.tenantId, saleId, currency: 'KWD', invoiceDiscount: '0',
            lines: [{ lineId: line.id, ordinal: 0, gross: '8.000', quantity: '1.000', taxFacts: { kind: 'none' } }] })
          await apply.query('COMMIT')
        })
        if (contender === 'NEG-CHECKOUT-VOID-SALE-KEY') await expect(blocked).rejects.toThrow('Expected advisory blocker is missing')
        else {
          await blocked
          expect((await observer.query(`SELECT (SELECT count(*)::int FROM sales WHERE tenant_id=$1) AS invoices,
            (SELECT count(*)::int FROM service_deposit_events WHERE deposit_id=$2 AND kind='apply') AS applications,
            (SELECT count(*)::int FROM payments WHERE sale_id=$3) AS tenders,
            (SELECT sum(amount)::text FROM payments WHERE sale_id=$3) AS cash`,
          [a.tenantId, depositId, saleId])).rows)
            .toEqual([{ invoices: 1, applications: 1, tenders: 1, cash: '6.000' }])
          expect((await observer.query('SELECT base_delta,commission_amount FROM salon_commission_entries WHERE event_sale_id=$1',
            [saleId])).rows).toEqual([{ base_delta: '8.000', commission_amount: '0.800' }])
        }
      } finally {
        await Promise.all([apply, voider, observer].map(async client => {
          await client.query('ROLLBACK').finally(() => client.release())
        }))
      }
    })
  }, 180_000)

  it('does not hold the appointment key while blocked on the branch bills key', async () => {
    await withDepositPgDatabase(target!, async pool => {
      const a = await seedDepositCompany(pool.query.bind(pool), { country: 'KW', currency: 'KWD', autoPost: false })
      const id = await reserveFixture(pool.query.bind(pool), a, { day: '2099-01-02' })
      await seedBookingEvidence(pool.query.bind(pool), a, id)
      await pool.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
      const [branch, checkout, observer] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])
      try {
        await branch.query('BEGIN')
        await checkout.query('BEGIN')
        await observer.query('BEGIN')
        await setBookingLockTimeout(drizzle(branch, { schema }))
        await lockBranchTableBills(drizzle(branch, { schema }), a.tenantId, a.east)
        await observeDepositAdvisoryWait(branch, checkout, observer, async () => {
          await prepareDepositCheckout(drizzle(checkout, { schema }), { user: { tenantId: a.tenantId, id: a.actor } }, COMPANY_SCOPE, {
            appointment: { id, version: 1, depositVersion: null }, saleId: randomUUID(),
            actorId: a.actor, branchId: a.east, customerId: a.customer, currency: 'KWD', bill: '8',
            lines: [{ itemId: a.item, quantity: 1, performers: [{ userId: a.staff, shareBps: 10000 }] }],
          })
        }, async () => {
          await observer.query("SET LOCAL lock_timeout = '500ms'")
          await lockServiceDeposit(drizzle(observer, { schema }), a.tenantId, id)
          await observer.query('COMMIT')
          await branch.query('COMMIT')
        })
      } finally {
        await Promise.all([branch, checkout, observer].map(async client => {
          await client.query('ROLLBACK').finally(() => client.release())
        }))
      }
    })
  }, 180_000)

  it('serializes conversion against another till spending existing credit', async () => {
    await withDepositPgDatabase(target!, async pool => {
      const a = await seedDepositCompany(pool.query.bind(pool), { country: 'KW', currency: 'KWD', autoPost: false })
      await pool.query('UPDATE customers SET balance=2 WHERE id=$1', [a.customer])
      const [convert, spend, observer] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])
      try {
        await convert.query('BEGIN')
        await spend.query('BEGIN')
        await convert.query('SELECT id FROM customers WHERE id=$1 FOR UPDATE', [a.customer])
        await observeDepositAdvisoryWait(convert, spend, observer, async () => {
          const { rows } = await spend.query('SELECT balance FROM customers WHERE id=$1 FOR UPDATE', [a.customer])
          expect(rows).toEqual([{ balance: '2.500' }])
          await spend.query('UPDATE customers SET balance=balance-1 WHERE id=$1', [a.customer])
          await spend.query(`INSERT INTO customer_credit_transactions (tenant_id,customer_id,type,amount,balance_after)
            VALUES ($1,$2,'use',1,1.5)`, [a.tenantId, a.customer])
          await spend.query('COMMIT')
        }, async () => {
          // The receipt of this share was never booked and carries no account: the
          // conversion writes no voucher, it only moves the money of the customer.
          await convertDepositCredit(drizzle(convert, { schema }), { tenantId: a.tenantId, customerId: a.customer,
            sourceId: randomUUID(), actorId: a.actor, eventId: randomUUID(), amount: '0.500', currency: 'KWD',
            allocations: [{ accountId: null, amount: '0.500', posted: false }], date: '2026-12-18' })
          await convert.query('COMMIT')
        }, 'transactionid')
        expect((await observer.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
          .toEqual([{ balance: '1.500' }])
        expect((await observer.query(`SELECT type,balance_after FROM customer_credit_transactions
          WHERE customer_id=$1 ORDER BY balance_after DESC`, [a.customer])).rows)
          .toEqual([{ type: 'add', balance_after: '2.500' }, { type: 'use', balance_after: '1.500' }])
      } finally {
        await Promise.all([convert, spend, observer].map(async client => {
          await client.query('ROLLBACK').finally(() => client.release())
        }))
      }
    })
  }, 180_000)
})
