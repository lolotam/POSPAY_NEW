/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { pg } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { withTenant } from '@/lib/db'
import { sales } from '@/lib/db/schema'
import { depositReturnAllocations, readDepositReturnShare, readSaleDepositApplied,
  restoreDepositOnReturn } from '@/lib/appointments/deposits/return'
import { depositReturnShareMinor } from '@/lib/appointments/deposits/return-share'
import { fromMinor, subMoney, toMinor } from '@/lib/money/money'
import { computeReturnRefundPlan } from '@/lib/sales/tenders'
import {
  RETURN_SHARE_RECEIPT_TYPES,
  ReturnShareControlError,
  applyReturnShareMutation,
  assertReturnShareSplitInvariant,
  getActiveReturnShareMutation,
  resetReturnShareControls,
  withReturnShareMutation,
} from '@/lib/appointments/test-support/return-share-controls'

afterEach(() => {
  resetReturnShareControls()
})

/**
 * A deposit that was collected in two receipts: the first one was booked (the
 * liability of the customer exists), the second one never was. The sale took
 * 2.000 from the first receipt and 6.000 from the second one.
 */
async function seedTwoReceiptDeposit(company: {
  tenantId: string
  appointmentId: string
  customer: string
  actor: string
  east: string
  bank: string
  advance: string
}, options: { saleTotal: string; applied: string } = { saleTotal: '8.000', applied: '8.000' }) {
  const depositId = randomUUID()
  const collect = randomUUID()
  const approve = randomUUID()
  const adjust = randomUUID()
  const saleId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, company.tenantId, company.appointmentId, company.customer, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,
      advance_account_id)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',
        'posted',now(),$7)`,
    [collect, company.tenantId, depositId, company.east, company.actor, company.bank, company.advance])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,occurred_at)
      VALUES ($1,$2,$3,2,gen_random_uuid(),'approve','0','KWD',$4,$5,'staff',$5,'Approved increase','{}','not_applicable',now())`,
    [approve, company.tenantId, depositId, company.east, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,approver_id,reason,
      posting_state,occurred_at,source_event_id)
      VALUES ($1,$2,$3,3,gen_random_uuid(),'adjust_in','6.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-2',
        $5,'Approved increase','disabled',now(),$7)`,
    [adjust, company.tenantId, depositId, company.east, company.actor, company.bank, approve])
    await tx.query("UPDATE service_deposits SET collected='8.000' WHERE id=$1", [depositId])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
      VALUES ($1,$2,$3,$4,'S-1',$5,$5,$5,'completed')`,
    [saleId, company.tenantId, company.east, company.customer, options.saleTotal])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id,advance_account_id)
      VALUES ($1,$2,4,gen_random_uuid(),'apply','2.000','KWD',$3,$4,'staff','not_applicable',now(),$5,$6,$7),
        ($1,$2,5,gen_random_uuid(),'apply','6.000','KWD',$3,$4,'staff','not_applicable',now(),$5,$8,NULL)`,
    [company.tenantId, depositId, company.east, company.actor, saleId, collect, company.advance, adjust])
    await tx.query("UPDATE service_deposits SET state='settled' WHERE id=$1", [depositId])
  })
  return { depositId, collect, adjust, saleId }
}

/** A deposit of 2.000 that funded a sale of 3.000: the customer paid 1.000 in cash. */
async function seedOneReceiptDeposit(company: {
  tenantId: string
  appointmentId: string
  customer: string
  actor: string
  east: string
  bank: string
  advance?: string
}, options: { saleTotal: string; applied: string; posted?: boolean }) {
  const depositId = randomUUID()
  const collect = randomUUID()
  const saleId = randomUUID()
  const posted = options.posted === true
  const advanceAccountId = posted ? (company.advance ?? null) : null
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, company.tenantId, company.appointmentId, company.customer, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,advance_account_id)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect',$4,'KWD',$5,$6,'staff','bank_transfer',$7,'receipt-1',$8,now(),$9)`,
    [collect, company.tenantId, depositId, options.applied, company.east, company.actor, company.bank,
      posted ? 'posted' : 'disabled', advanceAccountId])
    await tx.query('UPDATE service_deposits SET collected=$3, state=\'held\', collecting_branch_id=$2 WHERE id=$1',
      [depositId, company.east, options.applied])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
      VALUES ($1,$2,$3,$4,'S-2',$5,$5,$5,'completed')`,
    [saleId, company.tenantId, company.east, company.customer, options.saleTotal])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id,advance_account_id)
      VALUES ($1,$2,2,gen_random_uuid(),'apply',$3,'KWD',$4,$5,'staff','not_applicable',now(),$6,$7,$8)`,
    [company.tenantId, depositId, options.applied, company.east, company.actor, saleId, collect, advanceAccountId])
    await tx.query("UPDATE service_deposits SET state='settled' WHERE id=$1", [depositId])
  })
  return { depositId, collect, saleId }
}

/**
 * A return of the given amount against the sale, in its own transaction.
 *
 * The deposit is read under its own lock, the share is computed by the SERVER
 * helper, and the money is given back to the deposit.
 */
async function returnAgainst(tx: {
  tenantId: string
  depositId: string
  saleId: string
  branchId: string
  actorId: string
  currency: string
}, input: { returnTotal: string; saleTotal: string; allOriginalLinesReturned?: boolean
  /** The total of the returns that were already posted against the sale. */
  priorReturnedTotal?: string }) {
  const session = { user: { id: tx.actorId, tenantId: tx.tenantId } }
  return await withTenant(session, async db => {
    const share = await readDepositReturnShare(db, tx.tenantId, tx.saleId, {
      returnTotal: input.returnTotal,
      saleTotal: input.saleTotal,
      currency: tx.currency,
      allOriginalLinesReturned: input.allOriginalLinesReturned,
      priorReturnedTotal: input.priorReturnedTotal,
    })
    const legs = await depositReturnAllocations(db, tx.tenantId, tx.currency, share.allocations)
    const returnSaleId = randomUUID()
    await db.insert(sales).values({ id: returnSaleId, tenantId: tx.tenantId, customerId: null, branchId: tx.branchId,
      invoiceNo: 'R-' + returnSaleId.slice(0, 6), subtotal: input.returnTotal, total: input.returnTotal,
      paidAmount: '0.000', status: 'completed', isReturn: true, returnAgainst: tx.saleId,
      originalBranchId: tx.branchId })
    await restoreDepositOnReturn(db, { tenantId: tx.tenantId, deposit: share.deposit!, allocations: share.allocations,
      saleId: returnSaleId, branchId: tx.branchId, actorId: tx.actorId, now: new Date(), currency: tx.currency })
    return { share: share.share, netApplied: share.netApplied, legs }
  })
}

it('takes the exact money of the deposit back over three successive partial returns (P0-1)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-04-01' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { saleId, depositId } = await seedOneReceiptDeposit({ ...a, appointmentId: id },
    { saleTotal: '3.000', applied: '2.000' })
  const target = { tenantId: a.tenantId, depositId, saleId, branchId: a.east, actorId: a.actor, currency: 'KWD' }

  // Station 4.11 (Carbon round 4, finding 1): the share of a return is a
  // share of the goods that came back SO FAR. The first return takes the
  // share of the goods it returned (1.000 of 3.000 of a deposit of 2.000 is
  // 0.667), the second one takes the share of the goods that came back so far
  // (2.000 of 3.000 is 1.333) less the 0.667 that was already taken, and the
  // last one takes the EXACT money that the deposit still holds.
  const first = await returnAgainst(target, { returnTotal: '1.000', saleTotal: '3.000' })
  expect(first.share).toBe(BigInt(667))
  const second = await returnAgainst(target, { returnTotal: '1.000', saleTotal: '3.000', priorReturnedTotal: '1.000' })
  expect(second.share).toBe(BigInt(666))
  // The last return takes the EXACT money that is left of the deposit: the
  // rounding of the shares never leaves a fil behind, and the return never
  // claims more than what it returned.
  const third = await returnAgainst(target, { returnTotal: '1.000', saleTotal: '3.000', priorReturnedTotal: '2.000',
    allOriginalLinesReturned: true })
  expect(third.share).toBe(BigInt(667))

  // The deposit is empty: the money of the customer is owed again, and the
  // applied amount ends at exactly zero.
  expect((await pg.query('SELECT collected, applied, refunded, credited, refund_reserved, state FROM service_deposits WHERE id=$1',
    [depositId])).rows).toEqual([{ collected: '2.000', applied: '0.000', refunded: '0.000', credited: '0.000',
      refund_reserved: '2.000', state: 'refund_due' }])
  // No money left the drawer: the money of a deposit is money of the customer.
  expect((await pg.query("SELECT count(*)::int AS count FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund'",
    [depositId])).rows).toEqual([{ count: 0 }])
}, 60000)

it('gives every receipt of the deposit back exactly what it took (P0-1)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-04-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { saleId, depositId } = await seedTwoReceiptDeposit({ ...a, appointmentId: id })
  const target = { tenantId: a.tenantId, depositId, saleId, branchId: a.east, actorId: a.actor, currency: 'KWD' }

  // The first return of 4.000 takes 2.000 of the receipt that was booked and
  // 2.000 of the receipt that was never booked.
  const first = await returnAgainst(target, { returnTotal: '4.000', saleTotal: '8.000' })
  expect(first.share).toBe(BigInt(4000))
  expect(first.legs).toEqual([
    { accountId: a.advance, amount: '2.000', posted: true },
    { accountId: a.bank, amount: '2.000', posted: false },
  ])

  // The second return takes what is LEFT of the deposit: the first receipt is
  // empty, and the second one gives back the rest. The receipt that was booked
  // is credited exactly once, and the receipt that was never booked gives back
  // exactly what it took in.
  const second = await returnAgainst(target, { returnTotal: '4.000', saleTotal: '8.000', allOriginalLinesReturned: true })
  expect(second.share).toBe(BigInt(4000))
  expect(second.legs).toEqual([{ accountId: a.bank, amount: '4.000', posted: false }])

  expect((await pg.query('SELECT collected, applied, refund_reserved FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ collected: '8.000', applied: '0.000', refund_reserved: '8.000' }])
  const unapply = (await pg.query(`SELECT source_event_id, amount FROM service_deposit_events
    WHERE deposit_id=$1 AND kind='unapply' ORDER BY sequence`, [depositId])).rows
  // The first receipt gives back 2.000 once, the second one 2.000 and 4.000.
  expect(unapply).toEqual([
    { source_event_id: expect.any(String), amount: '2.000' },
    { source_event_id: expect.any(String), amount: '2.000' },
    { source_event_id: expect.any(String), amount: '4.000' },
  ])
}, 60000)

it('gives every partial return of a sale a deposit funded in full its own share (P0-1)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-04-04' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  // A sale of 3.000 that the deposit funded IN FULL: the customer paid no
  // cash at all, and every one of the three returns takes a third of the
  // deposit.
  const { saleId, depositId } = await seedOneReceiptDeposit({ ...a, appointmentId: id },
    { saleTotal: '3.000', applied: '3.000' })
  const target = { tenantId: a.tenantId, depositId, saleId, branchId: a.east, actorId: a.actor, currency: 'KWD' }

  const first = await returnAgainst(target, { returnTotal: '1.000', saleTotal: '3.000' })
  expect(first.share).toBe(BigInt(1000))
  const second = await returnAgainst(target, { returnTotal: '1.000', saleTotal: '3.000', priorReturnedTotal: '1.000' })
  expect(second.share).toBe(BigInt(1000))
  const third = await returnAgainst(target, { returnTotal: '1.000', saleTotal: '3.000', priorReturnedTotal: '2.000',
    allOriginalLinesReturned: true })
  expect(third.share).toBe(BigInt(1000))

  // The claim of the customer is 3.000 and not a fil more: the deposit gave
  // back exactly what it took.
  expect((await pg.query('SELECT collected, applied, refunded, credited, refund_reserved, state FROM service_deposits WHERE id=$1',
    [depositId])).rows).toEqual([{ collected: '3.000', applied: '0.000', refunded: '0.000', credited: '0.000',
      refund_reserved: '3.000', state: 'refund_due' }])
  // NO store credit was created: the money of the customer waits in the
  // deposit, and the staff decides how it is paid out.
  expect((await pg.query("SELECT count(*)::int AS count FROM service_deposit_events WHERE deposit_id=$1 AND kind='credit'",
    [depositId])).rows).toEqual([{ count: 0 }])
  expect((await pg.query('SELECT count(*)::int AS count FROM customer_credit_transactions WHERE reference_id=$1',
    [depositId])).rows).toEqual([{ count: 0 }])
}, 60000)

it('gives the screen and the server the same share of the return (P0-2)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-04-03' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { saleId } = await seedOneReceiptDeposit({ ...a, appointmentId: id },
    { saleTotal: '8.000', applied: '2.000' })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }

  // The server reads the money the deposit still holds and answers it to the
  // screen of the return.
  const applied = await withTenant(session, tx => readSaleDepositApplied(tx, a.tenantId, saleId))
  expect(applied).toBe('2.000')

  // The screen runs the SAME helper over the SAME numbers.
  const share = await withTenant(session, tx => readDepositReturnShare(tx, a.tenantId, saleId, {
    returnTotal: '4.000', saleTotal: '8.000', currency: 'KWD',
  }))
  expect(share.netApplied).toBe(BigInt(2000))
  expect(depositReturnShareMinor({ returnTotal: BigInt(4000), saleTotal: BigInt(8000), grossApplied: BigInt(2000),
    netApplied: BigInt(2000), priorUnapplied: BigInt(0), priorReturnedTotal: BigInt(0),
    allOriginalLinesReturned: false })).toBe(share.share)
  // A sale of 8.000 that a deposit of 2.000 funded: the share of a return of
  // 4.000 is 1.000, and it never exceeds the money the deposit still holds.
  expect(share.share).toBe(BigInt(1000))
  expect(depositReturnShareMinor({ returnTotal: BigInt(4000), saleTotal: BigInt(8000), grossApplied: BigInt(2000),
    netApplied: BigInt(2000), priorUnapplied: BigInt(0), priorReturnedTotal: BigInt(0),
    allOriginalLinesReturned: false })).toBe(BigInt(1000))
  // The last return of the sale takes the exact money that is left.
  expect(depositReturnShareMinor({ returnTotal: BigInt(8000), saleTotal: BigInt(8000), grossApplied: BigInt(2000),
    netApplied: BigInt(2000), priorUnapplied: BigInt(0), priorReturnedTotal: BigInt(0),
    allOriginalLinesReturned: true })).toBe(BigInt(2000))
}, 60000)

it('records the liability of a return with the money the customer is owed again, not the money applied on the sale', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-04-05' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { saleId, depositId } = await seedTwoReceiptDeposit({ ...a, appointmentId: id })
  const target = { tenantId: a.tenantId, depositId, saleId, branchId: a.east, actorId: a.actor, currency: 'KWD' }

  // The deposit of 8.000 funded the sale in full, so the liability of the
  // customer is 0.000 before the return. The return of 4.000 gives 2.000 back
  // to each receipt: the liability INCREASES with every unapply event, from
  // 0.000 to 2.000 and then from 2.000 to 4.000. The applied money of the sale
  // (8.000 going down to 4.000) is not the liability of the customer.
  const result = await returnAgainst(target, { returnTotal: '4.000', saleTotal: '8.000' })
  expect(result.share).toBe(BigInt(4000))

  const audit = (await pg.query<{ sequence: number; metadata: { beforeLiability: string; afterLiability: string } }>(
    `SELECT e.sequence, a.metadata FROM activity_logs a
       JOIN service_deposit_events e ON e.id::text = a.metadata->>'eventId'
      WHERE a.tenant_id=$1 AND a.entity_type='service-deposit' AND a.metadata->>'kind'='unapply'
      ORDER BY e.sequence`, [a.tenantId])).rows
  expect(audit.map(row => ({
    beforeLiability: row.metadata.beforeLiability,
    afterLiability: row.metadata.afterLiability,
  }))).toEqual([
    { beforeLiability: '0.000', afterLiability: '2.000' },
    { beforeLiability: '2.000', afterLiability: '4.000' },
  ])
}, 60000)

function extractPgCode(error: unknown): string | undefined {
  let current: unknown = error
  const seen = new Set<object>()
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const candidate = (current as { code?: unknown; cause?: unknown })
    if (typeof candidate.code === 'string') return candidate.code
    current = candidate.cause
  }
  return undefined
}

it.each(RETURN_SHARE_RECEIPT_TYPES)(
  'NEG-RETURN-SHARE (%s): rejects whole-return substitution through restoreDepositOnReturn and passes once reset',
  async receiptType => {
    const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
    const id = await reserveFixture(pg.query.bind(pg), a, { day: receiptType === 'posted' ? '2099-04-06' : '2099-04-07' })
    await seedBookingEvidence(pg.query.bind(pg), a, id)
    // 8.000 KWD sale funded by a single 2.000 KWD deposit receipt (posted or unposted) + 6.000 KWD cash.
    const { saleId, depositId } = await seedOneReceiptDeposit(
      { ...a, appointmentId: id },
      { saleTotal: '8.000', applied: '2.000', posted: receiptType === 'posted' },
    )
    const session = { user: { id: a.actor, tenantId: a.tenantId } }
    const returnTotalMinor = toMinor('4.000', 'KWD')
    const returnBasis = {
      rows: [{ method: 'cash', amount: '6.000', appliedAmount: '6.000' }],
      saleTotal: '8.000',
      creditedOverpayment: '0.000',
      refundedByMethod: [],
      receivableOutstanding: '0.000',
      currency: 'KWD',
    }

    await withReturnShareMutation(receiptType, async manifestEntry => {
      expect(manifestEntry.id).toBe(`NEG-RETURN-SHARE:${receiptType}`)
      let dbError: unknown = null
      try {
        await withTenant(session, async tx => {
          const share = await readDepositReturnShare(tx, a.tenantId, saleId, {
            returnTotal: '4.000', saleTotal: '8.000', currency: 'KWD',
          })
          expect(share.share).toBe(BigInt(1000))
          const mutated = applyReturnShareMutation(share.allocations, returnTotalMinor)
          expect(mutated).toHaveLength(1)
          expect(mutated[0].amount).toBe(returnTotalMinor)
          const mutatedShare = fromMinor(
            mutated.reduce((total, part) => total + part.amount, BigInt(0)),
            'KWD',
          )
          const mutatedPlan = computeReturnRefundPlan({
            ...returnBasis,
            returnTotal: subMoney('4.000', mutatedShare, 'KWD'),
          })
          expect(mutatedPlan.ok).toBe(true)
          if (mutatedPlan.ok) {
            expect(mutatedPlan.plan.moneyTotal).toBe('0.000')
          }

          const mutatedLegs = await depositReturnAllocations(tx, a.tenantId, 'KWD', mutated)
          expect(mutatedLegs).toEqual([{
            accountId: receiptType === 'posted' ? a.advance : a.bank,
            amount: '4.000',
            posted: receiptType === 'posted',
          }])

          // Separate control check verifies pre-write guard detects the substitution without masking DB rejection.
          let controlError: unknown = null
          try {
            assertReturnShareSplitInvariant({
              allocations: mutated,
              expectedShareMinor: share.share,
              returnTotalMinor,
              currency: 'KWD',
              mutation: receiptType,
            })
          } catch (error) {
            controlError = error
          }
          expect(controlError).toBeInstanceOf(ReturnShareControlError)
          expect(controlError).toMatchObject({ code: 'NEG_RETURN_SHARE_DETECTED', receiptType })

          // Pass the mutated allocations directly into the REAL production writer.
          const returnSaleId = randomUUID()
          await tx.insert(sales).values({
            id: returnSaleId, tenantId: a.tenantId, customerId: null, branchId: a.east,
            invoiceNo: 'R-mut-' + returnSaleId.slice(0, 6), subtotal: '4.000', total: '4.000',
            paidAmount: '0.000', status: 'completed', isReturn: true, returnAgainst: saleId,
            originalBranchId: a.east,
          })
          await restoreDepositOnReturn(tx, {
            tenantId: a.tenantId, deposit: share.deposit!, allocations: mutated,
            saleId: returnSaleId, branchId: a.east, actorId: a.actor, now: new Date(), currency: 'KWD',
          })
        })
      } catch (error) {
        dbError = error
      }

      // Real DB guard rejects the 4.000 unapply/refund against the 2.000 deposit and rolls back.
      expect(dbError).not.toBeNull()
      expect(['23514', 'P4012']).toContain(extractPgCode(dbError))

      // Rollback leaves database state completely untouched.
      expect((await pg.query("SELECT count(*)::int AS count FROM service_deposit_events WHERE deposit_id=$1 AND kind='unapply'",
        [depositId])).rows).toEqual([{ count: 0 }])
      expect((await pg.query('SELECT count(*)::int AS count FROM service_deposit_refunds WHERE deposit_id=$1',
        [depositId])).rows).toEqual([{ count: 0 }])
      expect((await pg.query('SELECT applied, refund_reserved, state FROM service_deposits WHERE id=$1',
        [depositId])).rows).toEqual([{ applied: '2.000', refund_reserved: '0.000', state: 'settled' }])
    })

    // Phase B: after controls reset, the real return executes cleanly with 1.000 deposit + 3.000 cash split.
    resetReturnShareControls()
    expect(getActiveReturnShareMutation()).toBeNull()
    const restored = await returnAgainst(
      { tenantId: a.tenantId, depositId, saleId, branchId: a.east, actorId: a.actor, currency: 'KWD' },
      { returnTotal: '4.000', saleTotal: '8.000' },
    )
    expect(restored.share).toBe(BigInt(1000))
    expect(returnTotalMinor - restored.share).toBe(BigInt(3000))
    expect(fromMinor(returnTotalMinor - restored.share, 'KWD')).toBe('3.000')
    const planned = computeReturnRefundPlan({
      ...returnBasis,
      returnTotal: subMoney('4.000', fromMinor(restored.share, 'KWD'), 'KWD'),
    })
    expect(planned.ok).toBe(true)
    if (planned.ok) {
      expect(planned.plan.moneyTotal).toBe('3.000')
    }
    expect(restored.legs).toEqual([{
      accountId: receiptType === 'posted' ? a.advance : a.bank,
      amount: '1.000',
      posted: receiptType === 'posted',
    }])
    expect((await pg.query(
      "SELECT amount FROM service_deposit_events WHERE deposit_id=$1 AND kind='unapply' ORDER BY sequence",
      [depositId],
    )).rows).toEqual([{ amount: '1.000' }])
    expect((await pg.query(
      'SELECT amount, purpose, state FROM service_deposit_refunds WHERE deposit_id=$1',
      [depositId],
    )).rows).toEqual([{ amount: '1.000', purpose: 'return', state: 'due' }])
    expect((await pg.query('SELECT applied, refund_reserved, state FROM service_deposits WHERE id=$1',
      [depositId])).rows).toEqual([{ applied: '1.000', refund_reserved: '1.000', state: 'refund_due' }])
  },
  60000,
)
