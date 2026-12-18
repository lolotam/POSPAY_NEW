/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { pg } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { withTenant } from '@/lib/db'
import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import {
  readSalePaymentAllocations,
  readSalePaymentAllocationsBatch,
  saleOutstanding,
  type SalePaymentAllocations,
} from '@/lib/sales/outstanding'

/**
 * Station 4.11 (Carbon round 5, finding 1): the money of a sale that a deposit
 * of an appointment funded, read by the single reader and by the batch reader.
 *
 * A return that gives a part of the deposit back writes an 'unapply' event of
 * the deposit whose operation is the return itself. That part of the return is
 * money of the customer owed to them: it is NOT what the return took down of
 * the receivable of the sale. A reader that forgets it counts every fil twice:
 * once as the advance of the appointment and once as the receivable the return
 * already took down, and the next return invents a store credit out of thin
 * air.
 *
 * The batch reader (the aging report, the list of the sales and the credit
 * limit) has to read the money of the deposit of every sale the way the single
 * reader does, subtract the advance from the header of the sale (never leave
 * it in the money of the legacy header) and subtract the share of every return
 * from what that return took down of the receivable.
 */

const CURRENCY = 'KWD'
const KWD = CURRENCY
const COLLECT_AT = '2026-06-01 09:00:00'
const APPLY_AT = '2026-06-01 09:30:00'
const SALE_AT = '2026-06-01 10:00:00'

type Company = Awaited<ReturnType<typeof seedDepositCompany>>

interface SaleRow {
  id: string
  paidAmount: string
  status: string
  voidedAt: string | null
  createdAt: string | null
}

/** A company with an appointment ready to carry a deposit. */
async function seedCompany(day: string) {
  const company = await seedDepositCompany(pg.query.bind(pg), {
    country: 'KW', currency: KWD, autoPost: false,
  })
  const appointmentId = await reserveFixture(pg.query.bind(pg), company, { day })
  await seedBookingEvidence(pg.query.bind(pg), company, appointmentId)
  return { company, appointmentId, session: { user: { id: company.actor, tenantId: company.tenantId } } }
}

/**
 * A deposit that was collected and booked (the collect event is posted), and
 * the sale of $saleTotal that took it. The header of the sale carries
 * $salePaidAmount, which is the advance plus any money paid at the counter.
 */
async function seedSaleWithDeposit(company: Company, appointmentId: string, input: {
  depositAmount: string
  saleTotal: string
  salePaidAmount: string
  paymentAmount?: string
}) {
  const depositId = randomUUID()
  const collectId = randomUUID()
  const applyId = randomUUID()
  const saleId = randomUUID()
  const branchId = company.east

  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',$5,$6,$7,'awaiting',$8)`,
    [depositId, company.tenantId, appointmentId, company.customer, input.saleTotal, input.depositAmount,
      CURRENCY, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,
      advance_account_id) VALUES ($1,$2,$3,1,gen_random_uuid(),'collect',$4,$5,$6,$7,'staff','bank_transfer',$8,
      'receipt-1','posted',$9,$10)`,
    [collectId, company.tenantId, depositId, input.depositAmount, CURRENCY, branchId, company.actor, company.bank,
      COLLECT_AT, company.advance])
    await tx.query(`UPDATE service_deposits SET collected=$3, state='held', collecting_branch_id=$2 WHERE id=$1`,
      [depositId, branchId, input.depositAmount])
  })

  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,
      status,created_at) VALUES ($1,$2,$3,$4,$5,$6,$6,$7,'completed',$8)`,
    [saleId, company.tenantId, branchId, company.customer, 'S-' + saleId.slice(0, 8), input.saleTotal,
      input.salePaidAmount, SALE_AT])
    if (input.paymentAmount) {
      await tx.query(`INSERT INTO payments (tenant_id,sale_id,branch_id,amount,method,applied_amount,created_at)
        VALUES ($1,$2,$3,$4,'cash',$4,$5)`,
      [company.tenantId, saleId, branchId, input.paymentAmount, SALE_AT])
    }
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id,advance_account_id)
      VALUES ($1,$2,$3,2,gen_random_uuid(),'apply',$4,$5,$6,$7,'staff','not_applicable',$8,$9,$10,$11)`,
    [applyId, company.tenantId, depositId, input.depositAmount, CURRENCY, branchId, company.actor, APPLY_AT,
      saleId, collectId, company.advance])
    await tx.query(`UPDATE service_deposits SET state='settled' WHERE id=$1`, [depositId])
  })

  return { depositId, collectId, applyId, saleId, branchId }
}

/**
 * A return posted against the sale. The part of the deposit the return gives
 * back is written as an 'unapply' event whose operation is the return, and the
 * money owed to the customer waits in a request of the deposit.
 */
async function seedReturn(company: Company, input: {
  depositId: string
  saleId: string
  applyId: string
  returnTotal: string
  unapplyAmount: string
  occurredAt: string
  refunds?: { method: string; amount: string }[]
}) {
  const returnId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,
      status,is_return,return_against,original_branch_id,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$6,'0.000','completed',true,$7,$3,$8)`,
    [returnId, company.tenantId, company.east, company.customer, 'R-' + returnId.slice(0, 8),
      input.returnTotal, input.saleId, input.occurredAt])
    for (const refund of input.refunds ?? []) {
      await tx.query(`INSERT INTO refunds (id,tenant_id,sale_id,branch_id,amount,method,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [randomUUID(), company.tenantId, returnId, company.east, refund.amount, refund.method, input.occurredAt])
    }
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,posting_state,occurred_at,source_event_id,reason,advance_account_id)
      SELECT $1,$2,$3,(SELECT COALESCE(MAX(sequence),0)+1 FROM service_deposit_events WHERE deposit_id=$3),$4,
        'unapply',$5,$6,$7,$8,'staff','not_applicable',$9,$10,
        'The sale the deposit paid for was returned',$11`,
    [randomUUID(), company.tenantId, input.depositId, returnId, input.unapplyAmount, CURRENCY, company.east,
      company.actor, input.occurredAt, input.applyId, company.advance])
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,
      currency,branch_id,requested_by,reason,state)
      VALUES ($1,$2,$3,$4,'return',$5,$6,$7,$8,'The sale the deposit paid for was returned','due')`,
    [randomUUID(), company.tenantId, input.depositId, returnId, input.unapplyAmount, CURRENCY, company.east,
      company.actor])
    await tx.query(`UPDATE service_deposits SET state='refund_due' WHERE id=$1`, [input.depositId])
  })
  return returnId
}

/** The row of a sale, the way the batch readers hand it to the reading. */
async function saleRowOf(saleId: string): Promise<SaleRow> {
  const row = (await pg.query(`SELECT id, paid_amount,
    status, to_char(voided_at,'YYYY-MM-DD HH24:MI:SS.US') AS voided_at,
    to_char(created_at,'YYYY-MM-DD HH24:MI:SS.US') AS created_at
    FROM sales WHERE id=$1`, [saleId])).rows[0] as {
      id: string; paid_amount: string; status: string; voided_at: string | null; created_at: string
    }
  return {
    id: row.id,
    paidAmount: row.paid_amount,
    status: row.status,
    voidedAt: row.voided_at,
    createdAt: row.created_at,
  }
}

async function readSingle(session: { user: { id: string; tenantId: string } }, tenantId: string,
  saleId: string, options?: { asOfDate?: string | null }, elevated = true, scope: BranchScope = COMPANY_SCOPE) {
  return withTenant(session, tx => readSalePaymentAllocations(
    elevated ? { elevated: true } : { elevated: false },
    scope,
    tx,
    tenantId,
    saleId,
    CURRENCY,
    options,
  ))
}

async function readBatch(session: { user: { id: string; tenantId: string } }, tenantId: string,
  saleRows: SaleRow[], options?: { asOfDate?: string | null }, scope: BranchScope = COMPANY_SCOPE) {
  return withTenant(session, tx => readSalePaymentAllocationsBatch(
    scope, tx, tenantId, saleRows, CURRENCY, options,
  ))
}

/** The exact Carbon round 5 scenario: 4.000 deposit + 6.000 on account, two returns of 5.000. */
async function seedCarbonSale(company: Company, appointmentId: string) {
  return seedSaleWithDeposit(company, appointmentId, {
    depositAmount: '4.000',
    saleTotal: '10.000',
    salePaidAmount: '4.000',
  })
}

it('reads the Carbon sale the same through the single and the batch reader (finding 1)', async () => {
  const { company, appointmentId, session } = await seedCompany('2099-05-01')
  const seeded = await seedCarbonSale(company, appointmentId)
  await seedReturn(company, {
    depositId: seeded.depositId, saleId: seeded.saleId, applyId: seeded.applyId,
    returnTotal: '5.000', unapplyAmount: '2.000', occurredAt: '2026-06-02 10:00:00',
  })
  await seedReturn(company, {
    depositId: seeded.depositId, saleId: seeded.saleId, applyId: seeded.applyId,
    returnTotal: '5.000', unapplyAmount: '2.000', occurredAt: '2026-06-03 10:00:00',
  })

  const single = await readSingle(session, company.tenantId, seeded.saleId)
  const saleRow = await saleRowOf(seeded.saleId)
  const batch = await readBatch(session, company.tenantId, [saleRow])
  const row = batch.get(seeded.saleId) as SalePaymentAllocations

  // The advance of the deposit is 4.000 and the returns gave the whole of it
  // back: every return took the receivable down by 5.000 - 2.000 = 3.000.
  // The header of the sale carries the advance and nothing else, so no fil of
  // it is money of the legacy header.
  const expected: SalePaymentAllocations = {
    returnReceivableReduced: '6.000',
    directPaid: '0.000',
    peAllocated: '0.000',
    jeAllocated: '0.000',
    legacyHeaderPaid: '0.000',
    paymentRowCount: 0,
    appointmentAdvance: '4.000',
  }
  expect(single).toEqual(expected)
  expect(row).toEqual(expected)

  // The customer paid 4.000 through the deposit and returns the whole 10.000
  // invoice: they owe nothing, and the claim is what they paid (the advance).
  expect(saleOutstanding('10.000', single, KWD)).toEqual({ totalPaid: '4.000', outstanding: '0' })
  expect(saleOutstanding('10.000', row, KWD)).toEqual({ totalPaid: '4.000', outstanding: '0' })

  // The returns handed over by the caller (the list of the sales reads them
  // itself, with the branch scope lifted) give the very same reading.
  const handedReturns = await withTenant(session, async tx => {
    const result = await tx.execute(
      sql`SELECT id, total FROM sales WHERE return_against = ${seeded.saleId} AND is_return = true`,
    ) as unknown as { rows: Array<{ id: string; total: string }> }
    return result.rows
  })
  expect(handedReturns).toHaveLength(2)
  const provided = await withTenant(session, tx => readSalePaymentAllocationsBatch(
    COMPANY_SCOPE,
    tx,
    company.tenantId,
    [saleRow],
    CURRENCY,
    {
      returns: handedReturns.map(item => ({
        saleId: seeded.saleId,
        returnId: item.id,
        returnTotal: String(item.total),
        method: null,
        amount: null,
      })),
    },
  ))
  expect(provided.get(seeded.saleId)).toEqual(expected)

  // The scope of the branch that holds the deposit reads the same money.
  const scoped = await readSingle(
    session, company.tenantId, seeded.saleId, undefined, false,
    { mode: 'scoped', branchIds: [company.east] },
  )
  expect(scoped).toEqual(expected)
  const scopedBatch = await readBatch(
    session, company.tenantId, [saleRow], undefined,
    { mode: 'scoped', branchIds: [company.east] },
  )
  expect(scopedBatch.get(seeded.saleId)).toEqual(expected)
}, 180000)

it('counts the deposit share of each return, the money and the credit of the return, and never the advance as legacy header (finding 1)', async () => {
  const { company, appointmentId, session } = await seedCompany('2099-05-02')
  // The header of the sale carries 6.000: 4.000 of the deposit, 1.000 that the
  // customer paid in cash and 1.000 that only the header carries (legacy money).
  const seeded = await seedSaleWithDeposit(company, appointmentId, {
    depositAmount: '4.000',
    saleTotal: '10.000',
    salePaidAmount: '6.000',
    paymentAmount: '1.000',
  })
  // The return of 5.000 was paid back with 1.000 in money, 0.500 to the store
  // credit of the customer and 2.000 to the deposit of the appointment: what
  // the return took down of the receivable is 5.000 - 3.500 = 1.500.
  await seedReturn(company, {
    depositId: seeded.depositId, saleId: seeded.saleId, applyId: seeded.applyId,
    returnTotal: '5.000', unapplyAmount: '2.000', occurredAt: '2026-06-02 10:00:00',
    refunds: [{ method: 'cash', amount: '1.000' }, { method: 'credit', amount: '0.500' }],
  })

  const single = await readSingle(session, company.tenantId, seeded.saleId)
  const saleRow = await saleRowOf(seeded.saleId)
  const batch = await readBatch(session, company.tenantId, [saleRow])
  const row = batch.get(seeded.saleId) as SalePaymentAllocations

  const expected: SalePaymentAllocations = {
    returnReceivableReduced: '1.500',
    directPaid: '1.000',
    peAllocated: '0.000',
    jeAllocated: '0.000',
    // 6.000 of the header - 4.000 of the advance = 2.000, minus the 1.000 of
    // the payment row = 1.000 of legacy money. The 4.000 of the advance is
    // never read as money of the legacy header.
    legacyHeaderPaid: '1.000',
    paymentRowCount: 1,
    appointmentAdvance: '4.000',
  }
  expect(single).toEqual(expected)
  expect(row).toEqual(expected)
  // Paid: 1.000 cash + 4.000 deposit + 1.000 legacy = 6.000; the return took
  // 1.500 off the receivable: the customer owes 10.000 - 7.500 = 2.500.
  expect(saleOutstanding('10.000', single, KWD)).toEqual({ totalPaid: '6.000', outstanding: '2.500' })
  expect(saleOutstanding('10.000', row, KWD)).toEqual({ totalPaid: '6.000', outstanding: '2.500' })
}, 180000)

it('reads the money of the sale on the day it is asked about, before and after each return (finding 1)', async () => {
  const { company, appointmentId, session } = await seedCompany('2099-05-03')
  const seeded = await seedCarbonSale(company, appointmentId)
  await seedReturn(company, {
    depositId: seeded.depositId, saleId: seeded.saleId, applyId: seeded.applyId,
    returnTotal: '5.000', unapplyAmount: '2.000', occurredAt: '2026-06-02 10:00:00',
  })
  await seedReturn(company, {
    depositId: seeded.depositId, saleId: seeded.saleId, applyId: seeded.applyId,
    returnTotal: '5.000', unapplyAmount: '2.000', occurredAt: '2026-06-03 10:00:00',
  })
  const saleRow = await saleRowOf(seeded.saleId)

  const expectations: Array<{ day: string; reduced: string; outstanding: string }> = [
    // The day of the invoice: no return was posted yet, the customer owes 6.000.
    { day: '2026-06-01', reduced: '0.000', outstanding: '6.000' },
    // After the first return: 5.000 returned, 2.000 given back to the deposit,
    // 3.000 taken down of the receivable; the customer still owes 3.000.
    { day: '2026-06-02', reduced: '3.000', outstanding: '3.000' },
    // After the second return: the whole invoice is settled.
    { day: '2026-06-03', reduced: '6.000', outstanding: '0' },
  ]
  for (const expected of expectations) {
    const options = { asOfDate: expected.day }
    const single = await readSingle(session, company.tenantId, seeded.saleId, options)
    const batch = await readBatch(session, company.tenantId, [saleRow], options)
    const row = batch.get(seeded.saleId) as SalePaymentAllocations
    const fields = {
      returnReceivableReduced: expected.reduced,
      directPaid: '0.000',
      legacyHeaderPaid: '0.000',
      appointmentAdvance: '4.000',
    }
    expect({ day: expected.day, single }).toMatchObject({ day: expected.day, single: fields })
    expect({ day: expected.day, row }).toMatchObject({ day: expected.day, row: fields })
    expect({ day: expected.day, single: saleOutstanding('10.000', single, KWD) })
      .toEqual({ day: expected.day, single: { totalPaid: '4.000', outstanding: expected.outstanding } })
    expect({ day: expected.day, row: saleOutstanding('10.000', row, KWD) })
      .toEqual({ day: expected.day, row: { totalPaid: '4.000', outstanding: expected.outstanding } })
  }
}, 180000)
