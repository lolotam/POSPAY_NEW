/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

/**
 * Station 4.11 (Carbon round 5): the money of a deposit of an appointment.
 *
 *   #1  A sale that a deposit funded IN PART and that the customer paid on
 *       account: the returns take the receivable down, and the share of the
 *       deposit is money of the customer, not the receivable of the sale.
 *       The customer is owed exactly what they paid, and the salon never
 *       invents a store credit out of thin air.
 *   #2  A payout that is funded by MORE THAN ONE receipt: the ledger of the
 *       deposit names the receipt of every fil, so the Customer Advances
 *       account carries the money of the receipts that were booked and of no
 *       other.
 *   #7  The invoice of an appointment carries no tip: the money of the
 *       deposit is the money of the service.
 */

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))

jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listSales, POST as createSale } from '@/app/api/sales/route'
import { GET as accountsReceivable } from '@/app/api/accounting/reports/accounts-receivable/route'
import { customerUnpaidBalance } from '@/lib/customers/credit-limit'
import { readSalePaymentAllocations, readSalePaymentAllocationsBatch, saleOutstanding } from '@/lib/sales/outstanding'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { reserveFixture, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { appendDepositEvent } from '@/lib/appointments/deposits/posting'
import { mutateDepositRefund } from '@/lib/appointments/deposits/refunds'
import { COMPANY_SCOPE } from '@/lib/branches/scope'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const CURRENCY = 'KWD'

function saleRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify(body),
  })
}

beforeAll(async () => {
  pglite = await createMigratedPglite()
  testPool = {
    ...pgliteAsPool(pglite),
    async query(queryOrText, values) {
      const client = await pgliteAsPool(pglite).connect()
      try {
        return await client.query(queryOrText as never, values as never)
      } finally {
        client.release()
      }
    },
  }
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
}, 240000)

afterAll(async () => {
  await pglite?.close()
})

function query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
  return pglite.query(text, values as never[]) as unknown as Promise<{ rows: Record<string, unknown>[] }>
}

/** The balance of an account of the ledger. */
async function balanceOf(accountId: string) {
  const row = (await query(
    'SELECT COALESCE(SUM(debit),0) AS debit, COALESCE(SUM(credit),0) AS credit FROM gl_entries WHERE account_id=$1',
    [accountId],
  )).rows[0] as { debit: string; credit: string }
  return Number(row.credit) - Number(row.debit)
}

/**
 * A company that posts its salon invoices, with the accounts the vouchers of
 * the sales and of the deposits need.
 */
async function seedPostingCompany() {
  const company = await seedDepositCompany(query as never, { country: 'KW', currency: CURRENCY, autoPost: true })
  const income = randomUUID()
  const receivable = randomUUID()
  await query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'4000','Sales','income','income_account',$4),($3,$2,'1100','Receivable','asset','receivable',$4)`,
  [income, company.tenantId, receivable, CURRENCY])
  await query(`UPDATE accounting_settings SET default_income_account_id=$2, default_receivable_account_id=$3
    WHERE tenant_id=$1`, [company.tenantId, income, receivable])
  await query(`INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
    VALUES ($1, 1, now(), 'salon-4-5/1', 'UTC')`, [company.tenantId])
  await query(`INSERT INTO commission_service_overrides (id,tenant_id,user_id,service_id,rule_kind,effective_from,created_by)
    VALUES ($1,$2,$3,$4,'ZERO','2026-01-01'::date,$5)`,
  [randomUUID(), company.tenantId, company.staff, company.item, company.actor])
  const postingYear = String(new Date().getUTCFullYear())
  const fiscalYear = randomUUID()
  await query(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
    VALUES ($1,$2,$3,$4::date,$5::date,false)`,
  [fiscalYear, company.tenantId, postingYear, `${postingYear}-01-01`, `${postingYear}-12-31`])
  await query('UPDATE accounting_settings SET current_fiscal_year_id=$2 WHERE tenant_id=$1',
    [company.tenantId, fiscalYear])
  await seedBookingShift(query as never, company, { staffUserId: company.actor, day: '2099-06-01' })
  const session = { user: { id: company.actor, tenantId: company.tenantId } }
  mockAuthWithCompany.mockResolvedValue({
    user: { id: company.actor, tenantId: company.tenantId, tenantSlug: company.tenantId, role: 'manager' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  mockResolveUserIdRequired.mockResolvedValue(company.actor)
  return { ...company, session, receivable, income }
}

/** The appointment of the deposit, with one line for every line of the sale. */
async function seedAppointment(company: Awaited<ReturnType<typeof seedPostingCompany>>, lines: number) {
  const appointmentId = await reserveFixture(query as never, company, { day: '2099-05-01' })
  for (let index = 0; index < lines; index += 1) {
    await query(`INSERT INTO service_appointment_lines
      (tenant_id,appointment_id,item_id,position,service_name,duration_minutes,buffer_minutes)
      VALUES ($1,$2,$3,$4,'Fixture service',30,10)`,
    [company.tenantId, appointmentId, company.item, index + 1])
  }
  await query(`INSERT INTO service_appointment_events
    (tenant_id,appointment_id,version,actor_id,branch_id,staff_user_id,status,starts_at,blocked_until,kind)
    SELECT tenant_id, id, version, created_by, branch_id, staff_user_id, status, starts_at, blocked_until, 'created'
    FROM service_appointments WHERE tenant_id = $1 AND id = $2`, [company.tenantId, appointmentId])
  await query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [appointmentId])
  return appointmentId
}

/**
 * The deposit of the appointment, with the receipts that were booked and the
 * receipts that were never booked.
 */
async function seedDeposit(
  company: Awaited<ReturnType<typeof seedPostingCompany>>,
  appointmentId: string,
  receipts: { amount: string; posted: boolean }[],
  agreed: string,
) {
  const depositId = randomUUID()
  const total = receipts.reduce((sum, receipt) => sum + Number(receipt.amount), 0).toFixed(3)
  await query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
    agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',$5,$6,$7,'awaiting',$8)`,
  [depositId, company.tenantId, appointmentId, company.customer, total, agreed, CURRENCY, company.actor])
  let collected = 0
  let sequence = 0
  for (const [index, receipt] of receipts.entries()) {
    collected += Number(receipt.amount)
    const kind = index === 0 ? 'collect' : 'adjust_in'
    let approveId: string | null = null
    if (index > 0) {
      approveId = randomUUID()
      sequence += 1
      await withTenant(company.session, async tx => {
        await tx.execute(sql`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,
          kind,amount,currency,branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,
          occurred_at) VALUES (${approveId},${company.tenantId},${depositId},${sequence},gen_random_uuid(),
          'approve','0.000',${CURRENCY},${company.east},${company.actor},'staff',${company.actor},
          'Approved increase','{}','not_applicable',now())`)
      })
    }
    sequence += 1
    if (receipt.posted) {
      await withTenant(company.session, async tx => {
        await appendDepositEvent(tx, {
          id: randomUUID(), tenantId: company.tenantId, depositId, sequence,
          operationId: randomUUID(), kind, amount: receipt.amount,
          currency: CURRENCY, branchId: company.east, actorId: company.actor, actorKind: 'staff',
          method: 'bank_transfer', tenderAccountId: company.bank, transferReference: 'receipt-' + index,
          postingState: 'posted', advanceAccountId: company.advance, occurredAt: new Date(),
          ...(approveId ? { sourceEventId: approveId, approverId: company.actor, reason: 'Approved increase' } : {}),
        }, {
          appointmentId, customerId: company.customer, collectingBranchId: company.east,
          currentBookingBranchId: company.east, initiatorId: company.actor, purpose: 'collection',
          status: 'collected', beforeLiability: '0.000', afterLiability: receipt.amount,
        }, { date: '2026-12-20', tenderAccountId: company.bank, originalAdvanceAccountId: company.advance })
        await tx.execute(sql`UPDATE service_deposits SET collected=${collected.toFixed(3)},
          state='held', collecting_branch_id=${company.east} WHERE id=${depositId}`)
      })
    } else {
      await withTenant(company.session, async tx => {
        await tx.execute(sql`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,
          kind,amount,currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,
          posting_state,occurred_at,source_event_id,approver_id,reason)
          VALUES (${randomUUID()},${company.tenantId},${depositId},${sequence},gen_random_uuid(),
          ${kind},${receipt.amount},${CURRENCY},${company.east},
          ${company.actor},'staff','bank_transfer',${company.bank},${'receipt-' + index},'disabled',now(),
          ${approveId},${company.actor},'Approved increase')`)
        await tx.execute(sql`UPDATE service_deposits SET collected=${collected.toFixed(3)},
          state='held', collecting_branch_id=${company.east} WHERE id=${depositId}`)
      })
    }
  }
  return depositId
}

/** The warehouse of the branch of the company. */
async function warehouseOf(company: Awaited<ReturnType<typeof seedPostingCompany>>) {
  return (await query('SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2',
    [company.tenantId, company.east])).rows[0].id as string
}

/**
 * The money of the sale as the single reader, the batch reader and the three
 * consumers of the batch reader read it (Carbon round 5, finding 1): the aging
 * report, the list of the sales and the credit limit of the customer.
 *
 * The sale is the 10.000 invoice of the appointment that the 4.000 deposit
 * funded in part. The reader has to show the 4.000 as the advance of the
 * appointment, never as money of the legacy header of the sale, and the share
 * of the deposit that every return gave back has to be subtracted from what
 * that return took down of the receivable of the sale.
 */
async function pinSaleMoneyReaders(
  company: Awaited<ReturnType<typeof seedPostingCompany>>,
  saleId: string,
  expected: { reduced: string; outstanding: string },
) {
  const saleRow = (await query(`SELECT id, paid_amount, status,
    to_char(voided_at,'YYYY-MM-DD HH24:MI:SS.US') AS voided_at,
    to_char(created_at,'YYYY-MM-DD HH24:MI:SS.US') AS created_at FROM sales WHERE id=$1`, [saleId]))
    .rows[0] as { id: string; paid_amount: string; status: string; voided_at: string | null; created_at: string }
  const row = {
    id: saleRow.id, paidAmount: saleRow.paid_amount, status: saleRow.status,
    voidedAt: saleRow.voided_at, createdAt: saleRow.created_at,
  }
  const single = await withTenant(company.session, tx => readSalePaymentAllocations(
    { elevated: true }, COMPANY_SCOPE, tx, company.tenantId, saleId, CURRENCY))
  const batch = await withTenant(company.session, tx => readSalePaymentAllocationsBatch(
    COMPANY_SCOPE, tx, company.tenantId, [row], CURRENCY))
  const allocation = batch.get(saleId)
  expect(allocation).toBeDefined()
  const expectedAllocation = {
    returnReceivableReduced: expected.reduced,
    directPaid: '0.000',
    peAllocated: '0.000',
    jeAllocated: '0.000',
    legacyHeaderPaid: '0.000',
    paymentRowCount: 0,
    appointmentAdvance: '4.000',
  }
  expect(single).toEqual(expectedAllocation)
  expect(allocation).toEqual(expectedAllocation)
  expect(saleOutstanding('10.000', single, CURRENCY)).toEqual({ totalPaid: '4.000', outstanding: expected.outstanding })
  expect(saleOutstanding('10.000', allocation!, CURRENCY)).toEqual({ totalPaid: '4.000', outstanding: expected.outstanding })
  const money = expected.outstanding === '0' ? '0.000' : expected.outstanding

  // The aging report reads the money of the sale through the batch reader:
  // an invoice that owes 3.000 is in the report with 3.000 due, and an invoice
  // that the returns settled is not in the report at all.
  const today = (await query("SELECT to_char(now(), 'YYYY-MM-DD') AS day")).rows[0].day as string
  const agingResponse = await accountsReceivable(new NextRequest(
    `http://localhost/api/accounting/reports/accounts-receivable?asOfDate=${today}`))
  expect(agingResponse.status).toBe(200)
  const aging = await agingResponse.json() as {
    data: Array<{ invoices: Array<{ id: string; outstanding: number }> }>
    totals: { total: number }
  }
  const agingInvoices = aging.data.flatMap(customer => customer.invoices).filter(invoice => invoice.id === saleId)
  expect(agingInvoices).toEqual(expected.outstanding === '0'
    ? []
    : [expect.objectContaining({ id: saleId, outstanding: Number(expected.outstanding) })])
  expect(aging.totals.total).toBe(Number(expected.outstanding))

  // The list of the invoices answers the balance due of the sale from the
  // batch reader (with the returns of the page handed over by the list).
  const listResponse = await listSales(new NextRequest(
    `http://localhost/api/sales?customerId=${company.customer}&page=1&pageSize=50`))
  expect(listResponse.status).toBe(200)
  const list = await listResponse.json() as { data: Array<{ id: string; balanceDue?: string; returnStatus?: string }> }
  expect(list.data.find(entry => entry.id === saleId)).toMatchObject({
    balanceDue: money,
    returnStatus: expected.outstanding === '0' ? 'full' : 'partial',
  })

  // The credit limit reads the debt of the customer through the batch reader.
  const unpaid = await withTenant(company.session, tx => customerUnpaidBalance(
    tx, company.tenantId, company.customer, CURRENCY))
  expect(unpaid).toBe(money)
}

/**
 * Station 4.11 (Carbon round 5, finding 1): the exact scenario of the
 * review.
 *
 *   An appointment of two services of 5.000 each, a deposit of 4.000 that
 *   was collected and booked, and a sale of 10.000: the deposit pays 4.000
 *   and the customer pays 6.000 on account. The invoice is returned in two
 *   steps of 5.000.
 *
 *   The customer paid 4.000 and gave the whole invoice back: they are owed
 *   the 4.000 of the deposit and NOTHING else. The salon never invents a
 *   store credit, and the receivable of the invoice ends at zero.
 */
it('never invents a store credit when a deposit funded a sale the customer paid on account (#1)', async () => {
  const company = await seedPostingCompany()
  const appointmentId = await seedAppointment(company, 2)
  const depositId = await seedDeposit(company, appointmentId, [{ amount: '4.000', posted: true }], '4.000')
  await query("UPDATE items SET selling_price='5.000' WHERE id=$1", [company.item])
  const warehouse = await warehouseOf(company)

  // The sale: 10.000, of which the deposit pays 4.000 and the customer pays
  // 6.000 on account.
  const saleResponse = await createSale(saleRequest({
    appointment: { id: appointmentId, version: 1, depositVersion: 1 },
    customerId: company.customer,
    warehouseId: warehouse,
    posOpeningEntryId: company.register.openingId,
    cartItems: [
      { itemId: company.item, name: 'Service', quantity: 1, unitPrice: 5,
        performers: [{ userId: company.staff, shareBps: 10000 }] },
      { itemId: company.item, name: 'Service', quantity: 1, unitPrice: 5,
        performers: [{ userId: company.staff, shareBps: 10000 }] },
    ],
    subtotal: 10, discount: 0, tax: 0, total: 10,
    paymentMethod: 'credit',
  }))
  const saleBody = await saleResponse.json() as { id?: string; error?: string; code?: string }
  expect([saleResponse.status, saleBody.error ?? saleBody.code ?? '']).toEqual([200, ''])
  const saleId = saleBody.id as string
  const lines = (await query('SELECT id FROM sale_items WHERE sale_id=$1 ORDER BY id',
    [saleId])).rows as { id: string }[]
  expect(lines).toHaveLength(2)

  // The two returns: the first line and the second line.
  for (const [index, line] of lines.entries()) {
    const response = await createSale(saleRequest({
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      isReturn: true,
      returnAgainst: saleId,
      refundMethod: 'cash',
      refundAmount: 5,
      subtotal: -5, discount: 0, tax: 0, total: -5,
      cartItems: [{ itemId: company.item, name: 'Service', unitPrice: 5, originalSaleItemId: line.id, quantity: '-1' }],
    }))
    const body = await response.json() as { id?: string; error?: string; code?: string }
    expect([index, response.status, body.error ?? body.code ?? '']).toEqual([index, 200, ''])
    if (index === 0) {
      // After the first return the customer still owes 3.000: the return of
      // 5.000 gave 2.000 back to the deposit, so it took 3.000 down of the
      // receivable. A reader that counts the 2.000 of the deposit twice would
      // read 1.000 owed here and invent 2.000 of store credit on the second
      // return.
      expect(await balanceOf(company.receivable)).toBe(-3)
      expect((await query('SELECT applied, state, refund_reserved FROM service_deposits WHERE id=$1',
        [depositId])).rows[0]).toEqual({ applied: '2.000', state: 'refund_due', refund_reserved: '2.000' })
      await pinSaleMoneyReaders(company, saleId, { reduced: '3.000', outstanding: '3.000' })
    }
  }

  // No store credit was issued on the way: the money of the customer waits
  // in the deposit and the staff decides how it is paid out.
  expect((await query('SELECT count(*)::int AS count FROM customer_credit_transactions WHERE customer_id=$1',
    [company.customer])).rows[0].count).toBe(0)
  expect((await query("SELECT count(*)::int AS count FROM service_deposit_events WHERE deposit_id=$1 AND kind='credit'",
    [depositId])).rows[0].count).toBe(0)
  // The store credit of the customer is still zero.
  expect(Number((await query('SELECT balance FROM customers WHERE id=$1',
    [company.customer])).rows[0].balance)).toBe(0)

  // The receivable of the invoice is settled: the customer owes nothing.
  expect(await balanceOf(company.receivable)).toBe(0)
  // The liability of the customer is the money of the deposit that is back
  // in the deposit: the customer is owed the 4.000 they paid.
  expect(await balanceOf(company.advance)).toBe(4)

  // The customer is owed exactly what they paid: the share of the deposit
  // that the two returns gave back, and nothing else.
  const claim = (await query(
    "SELECT COALESCE(SUM(amount),0) AS amount FROM service_deposit_refunds WHERE deposit_id=$1 AND state='due'",
    [depositId],
  )).rows[0].amount as string
  expect(Number(claim)).toBe(4)
  // The deposit applied 4.000 and the returns gave every fil of it back.
  const deposit = (await query(
    'SELECT applied, refunded, credited, state, refund_reserved FROM service_deposits WHERE id=$1',
    [depositId])).rows[0] as {
      applied: string; refunded: string; credited: string; state: string; refund_reserved: string
    }
  expect(Number(deposit.applied)).toBe(0)
  expect(Number(deposit.refunded)).toBe(0)
  expect(Number(deposit.credited)).toBe(0)
  // The money of the customer is owed again: the deposit waits for the staff
  // to decide how it is paid out, and the whole claim of 4.000 is reserved.
  expect(deposit.state).toBe('refund_due')
  expect(Number(deposit.refund_reserved)).toBe(4)

  // The readers agree with the ledger and with the claim of the customer: the
  // whole invoice is settled, the advance of the appointment is 4.000 and the
  // returns took 6.000 down of the receivable (3.000 each). The aging report,
  // the list of the invoices and the credit limit read the very same figure.
  await pinSaleMoneyReaders(company, saleId, { reduced: '6.000', outstanding: '0' })
}, 180000)

/**
 * Station 4.11 (Carbon round 5, finding 2): the exact scenario of the
 * review.
 *
 *   A deposit of three receipts of 1.000: the first two were never booked
 *   and the third one was. An open request of the staff claims 1.000, so
 *   the oldest receipt is reserved. A sale of 0.500 leaves 1.500 of excess,
 *   and the excess is paid in cash.
 *
 *   The ledger of the deposit names the receipt of every fil, so the payout
 *   of the request of the staff is paid out of the receipt that was never
 *   booked, and the Customer Advances account carries the money of the
 *   receipt that was booked and of no other: it ends at zero.
 */
it('books a payout that is funded by several receipts on the receipts that funded it (#2)', async () => {
  const company = await seedPostingCompany()
  const appointmentId = await seedAppointment(company, 1)
  const depositId = await seedDeposit(company, appointmentId, [
    { amount: '1.000', posted: false },
    { amount: '1.000', posted: false },
    { amount: '1.000', posted: true },
  ], '3.000')
  await query("UPDATE items SET selling_price='0.500' WHERE id=$1", [company.item])
  const warehouse = await warehouseOf(company)

  // The open request of the staff: it claims 1.000 and reserves the oldest
  // receipt of the deposit.
  const refundId = randomUUID()
  // The request and the row of the deposit are written in the SAME
  // transaction: the guard of the database checks the row of the deposit
  // against the requests it carries at the COMMIT of the transaction.
  await withTenant(company.session, async tx => {
    await tx.execute(sql`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,
      amount,currency,branch_id,requested_by,approved_by,reason,state)
      VALUES (${refundId},${company.tenantId},${depositId},gen_random_uuid(),'adjustment','1.000',${CURRENCY},
      ${company.east},${company.actor},${company.actor},'Approved decrease','due')`)
    await tx.execute(sql`UPDATE service_deposits SET state='refund_due' WHERE id=${depositId}`)
  })

  // The sale: 0.500, paid by the deposit, with 1.500 of excess paid in cash.
  const saleResponse = await createSale(saleRequest({
    appointment: { id: appointmentId, version: 1, depositVersion: 1, excess: { method: 'cash', amount: '1.500' } },
    customerId: company.customer,
    warehouseId: warehouse,
    posOpeningEntryId: company.register.openingId,
    cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 0.5,
      performers: [{ userId: company.staff, shareBps: 10000 }] }],
    subtotal: 0.5, discount: 0, tax: 0, total: 0.5,
    paymentMethod: 'cash', amountPaid: 0,
  }))
  const saleBody = await saleResponse.json() as { id?: string; error?: string; code?: string }
  expect([saleResponse.status, saleBody.error ?? saleBody.code ?? '']).toEqual([200, ''])

  // The three receipts of the deposit: the first two were never booked and
  // the third one was.
  const receipts = (await query(
    "SELECT id, posting_state FROM service_deposit_events WHERE deposit_id=$1 AND kind IN ('collect','adjust_in') ORDER BY sequence",
    [depositId],
  )).rows as { id: string; posting_state: string }[]
  expect(receipts.map(receipt => receipt.posting_state)).toEqual(['disabled', 'disabled', 'posted'])
  const [r0, r1, r2] = receipts.map(receipt => receipt.id)

  // The excess is written as one event per receipt that funded it, and every
  // event names the receipt its money came from: the 0.500 is left of R1 and
  // the 1.000 of the receipt that was booked, R2.
  const events = (await query(
    "SELECT id, source_event_id, amount FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund' ORDER BY sequence",
    [depositId],
  )).rows as { id: string; source_event_id: string; amount: string }[]
  expect(events).toHaveLength(2)
  expect(events.map(event => [event.source_event_id, Number(event.amount)])).toEqual([
    [r1, 0.5],
    [r2, 1],
  ])

  // The staff pays the request of 1.000 in cash.
  const selected = await withTenant(company.session, tx => mutateDepositRefund(tx, company.session, COMPANY_SCOPE,
    appointmentId, refundId, randomUUID(),
    { action: 'selectRefund', input: { version: 1, amount: '1.000', method: 'cash' } }))
  expect(selected.response.status).toBe(200)
  const confirmed = await withTenant(company.session, tx => mutateDepositRefund(tx, company.session, COMPANY_SCOPE,
    appointmentId, refundId, randomUUID(),
    { action: 'confirmRefund', input: { version: 2, reference: 'cash-proof', confirmed: true,
      openingId: company.register.openingId, profileId: company.register.profileId } }))
  expect(confirmed.response.status).toBe(200)

  // The payout of the request of the staff is funded by the receipt the open
  // request reserved (R0, never booked), and NOT by the receipt that was
  // booked: the ledger of the deposit names the receipt of every fil.
  const refunds = (await query(
    "SELECT id, source_event_id, amount FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund' ORDER BY sequence",
    [depositId],
  )).rows as { id: string; source_event_id: string; amount: string }[]
  expect(refunds.map(event => [event.source_event_id, Number(event.amount)])).toEqual([
    [r1, 0.5],
    [r2, 1],
    [r0, 1],
  ])

  // The ledger of the deposit, per receipt: every voucher balances on its
  // own, the receipt that was booked is booked once and reversed once on
  // Customer Advances, and the receipts that were never booked never touch
  // the liability.
  const gl = (await query(
    'SELECT voucher_id, account_id, debit, credit FROM gl_entries WHERE tenant_id=$1 AND voucher_type=$2',
    [company.tenantId, 'service_deposit'],
  )).rows as { voucher_id: string; account_id: string; debit: string; credit: string }[]
  const vouchers = new Map<string, { debit: number; credit: number }>()
  for (const entry of gl) {
    const totals = vouchers.get(entry.voucher_id) ?? { debit: 0, credit: 0 }
    totals.debit += Number(entry.debit)
    totals.credit += Number(entry.credit)
    vouchers.set(entry.voucher_id, totals)
  }
  for (const totals of vouchers.values()) expect(totals.debit).toBe(totals.credit)
  const postedRefund = refunds.find(event => event.source_event_id === r2) as { id: string }
  const advanceEntries = gl.filter(entry => entry.account_id === company.advance)
    .map(entry => [entry.voucher_id, Number(entry.debit), Number(entry.credit)] as [string, number, number])
    .sort((left, right) => left[0].localeCompare(right[0]))
  const expectedAdvance: [string, number, number][] = [[r2, 0, 1], [postedRefund.id, 1, 0]]
  expect(advanceEntries).toEqual(expectedAdvance.sort((left, right) => left[0].localeCompare(right[0])))
  const postedRefundLegs = gl.filter(entry => entry.voucher_id === postedRefund.id)
  expect(postedRefundLegs).toHaveLength(2)
  expect(postedRefundLegs.find(entry => entry.account_id === company.cash)).toMatchObject({
    debit: '0.000', credit: '1.000',
  })
  for (const event of refunds.filter(refund => refund.source_event_id !== r2)) {
    expect(gl.filter(entry => entry.voucher_id === event.id)).toEqual([])
  }

  // The money of the customer is settled: the Customer Advances account
  // carries the money of the receipts that were booked and of no other.
  expect(await balanceOf(company.advance)).toBe(0)
  // The deposit owes nothing any more.
  const deposit = (await query('SELECT applied, refunded, credited, state FROM service_deposits WHERE id=$1',
    [depositId])).rows[0] as { applied: string; refunded: string; credited: string; state: string }
  expect(Number(deposit.applied)).toBe(0.5)
  expect(Number(deposit.refunded)).toBe(2.5)
  expect(Number(deposit.credited)).toBe(0)
  expect(deposit.state).toBe('settled')
}, 180000)

/**
 * Station 4.11 (Carbon round 5, finding 7): the money of a deposit is the
 * money of the service, never the money of a tip.
 */
it('refuses the tip of an invoice that a deposit of an appointment paid (#7)', async () => {
  const company = await seedPostingCompany()
  const appointmentId = await seedAppointment(company, 1)
  await seedDeposit(company, appointmentId, [{ amount: '4.000', posted: true }], '4.000')
  await query("UPDATE items SET selling_price='8.000' WHERE id=$1", [company.item])
  const warehouse = await warehouseOf(company)

  const response = await createSale(saleRequest({
    appointment: { id: appointmentId, version: 1, depositVersion: 1 },
    customerId: company.customer,
    warehouseId: warehouse,
    posOpeningEntryId: company.register.openingId,
    cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 8,
      performers: [{ userId: company.staff, shareBps: 10000 }] }],
    subtotal: 8, discount: 0, tax: 0, total: 8,
    tipAmount: '2.000',
    paymentMethod: 'cash', amountPaid: 4,
  }))
  const body = await response.json() as { code?: string; error?: string }
  expect(response.status).toBe(422)
  expect(body.code).toBe('DEPOSIT_TIP_NOT_ALLOWED')
  // Nothing was written: the server refused before the first row.
  expect((await query('SELECT count(*)::int AS count FROM sales WHERE tenant_id=$1',
    [company.tenantId])).rows[0].count).toBe(0)
  expect((await query('SELECT count(*)::int AS count FROM sale_items WHERE tenant_id=$1',
    [company.tenantId])).rows[0].count).toBe(0)
  expect((await query('SELECT count(*)::int AS count FROM payments WHERE tenant_id=$1',
    [company.tenantId])).rows[0].count).toBe(0)
  expect((await query('SELECT applied, sale_id, state FROM service_deposits WHERE appointment_id=$1',
    [appointmentId])).rows).toEqual([{ applied: '0.000', sale_id: null, state: 'held' }])
}, 120000)

/**
 * Station 4.11 (Carbon round 5, finding 7): an invoice of an appointment
 * with no tip is paid as usual: the refusal only stops a tip the deposit
 * would have funded.
 */
it('accepts an appointment invoice with a zero tip (#7)', async () => {
  const company = await seedPostingCompany()
  const appointmentId = await seedAppointment(company, 1)
  const depositId = await seedDeposit(company, appointmentId, [{ amount: '4.000', posted: true }], '4.000')
  await query("UPDATE items SET selling_price='8.000' WHERE id=$1", [company.item])
  const warehouse = await warehouseOf(company)

  const response = await createSale(saleRequest({
    appointment: { id: appointmentId, version: 1, depositVersion: 1 },
    customerId: company.customer,
    warehouseId: warehouse,
    posOpeningEntryId: company.register.openingId,
    cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 8,
      performers: [{ userId: company.staff, shareBps: 10000 }] }],
    subtotal: 8, discount: 0, tax: 0, total: 8,
    tipAmount: '0.000',
    paymentMethod: 'credit',
  }))
  const body = await response.json() as { id?: string; code?: string; error?: string }
  expect([response.status, body.error ?? body.code ?? '']).toEqual([200, ''])
  const sale = (await query('SELECT tip_amount FROM sales WHERE id=$1', [body.id])).rows[0]
  expect(Number(sale.tip_amount)).toBe(0)
  const deposit = (await query('SELECT applied, sale_id FROM service_deposits WHERE id=$1',
    [depositId])).rows[0]
  expect(Number(deposit.applied)).toBe(4)
  expect(deposit.sale_id).toBe(body.id)
}, 120000)

describe('appointment wallet cap', () => {
  const setup = async (total: number, funded: boolean) => {
    const company = await seedPostingCompany()
    const tenantId = company.tenantId
    const appointmentId = await seedAppointment(company, 1)
    const depositId = funded
      ? await seedDeposit(company, appointmentId, [{ amount: '2.000', posted: true }], '2.000')
      : null

    await query('UPDATE items SET selling_price=$1 WHERE tenant_id=$2 AND id=$3',
      [total.toFixed(3), tenantId, company.item])
    await query('UPDATE customers SET balance=$1 WHERE tenant_id=$2 AND id=$3',
      ['15.000', tenantId, company.customer])

    const countGlEntries = async (): Promise<number> => {
      const res = await query('SELECT COUNT(*)::int AS count FROM gl_entries WHERE tenant_id=$1', [tenantId])
      return Number(res.rows[0]?.count)
    }
    const glCountBefore = await countGlEntries()

    const submit = async (
      creditAmount: number,
      addOverpaymentToCredit: boolean,
      paymentMethod = 'cash',
    ) => createSale(
      saleRequest({
        appointment: {
          id: appointmentId,
          version: 1,
          depositVersion: funded ? 1 : null,
        },
        customerId: company.customer,
        warehouseId: await warehouseOf(company),
        posOpeningEntryId: company.register.openingId,
        cartItems: [{
          itemId: company.item,
          name: 'Service',
          quantity: 1,
          unitPrice: total,
          performers: [{ userId: company.staff, shareBps: 10000 }],
        }],
        subtotal: total,
        discount: 0,
        tax: 0,
        total,
        paymentMethod,
        amountPaid: 1,
        creditAmount,
        addOverpaymentToCredit,
      }),
    )

    return { company, tenantId, depositId, glCountBefore, countGlEntries, submit }
  }

  it.each([
    { total: 10, funded: false, addOverpaymentToCredit: false },
    { total: 10, funded: false, addOverpaymentToCredit: true },
    { total: 12, funded: true, addOverpaymentToCredit: false },
    { total: 12, funded: true, addOverpaymentToCredit: true },
  ])(
    'caps wallet use at 9.000 for total $total funded=$funded addOverpaymentToCredit=$addOverpaymentToCredit',
    async ({ total, funded, addOverpaymentToCredit }) => {
      const expectedTotal = total.toFixed(3)
      const { company, tenantId, depositId, submit } = await setup(total, funded)

      const response = await submit(10, addOverpaymentToCredit)
      const json = (await response.json()) as { id?: string; code?: string; error?: string }
      expect(response.status).toBe(200)
      expect(json.id).toEqual(expect.any(String))
      const saleId = json.id as string

      const saleRows = await query(
        'SELECT id, change_amount::numeric(14,3)::text AS change_amount FROM sales WHERE tenant_id=$1',
        [tenantId],
      )
      expect(saleRows.rows).toEqual([{ id: saleId, change_amount: '0.000' }])

      const paymentRows = await query(
        `SELECT sale_id, method,
           amount::numeric(14,3)::text AS amount,
           applied_amount::numeric(14,3)::text AS applied_amount
         FROM payments
         WHERE tenant_id=$1
         ORDER BY method`,
        [tenantId],
      )
      expect(paymentRows.rows).toEqual([
        { sale_id: saleId, method: 'cash', amount: '1.000', applied_amount: '1.000' },
        { sale_id: saleId, method: 'credit', amount: '9.000', applied_amount: '9.000' },
      ])

      const walletRows = await query(
        `SELECT customer_id, type,
           amount::numeric(14,3)::text AS amount,
           balance_after::numeric(14,3)::text AS balance_after
         FROM customer_credit_transactions
         WHERE tenant_id=$1`,
        [tenantId],
      )
      expect(walletRows.rows).toEqual([
        { customer_id: company.customer, type: 'use', amount: '9.000', balance_after: '6.000' },
      ])

      const customerRows = await query(
        'SELECT balance::numeric(14,3)::text AS balance FROM customers WHERE tenant_id=$1 AND id=$2',
        [tenantId, company.customer],
      )
      expect(customerRows.rows).toEqual([{ balance: '6.000' }])

      // The individual GL legs of the sale voucher, not only their sums:
      // unfunded total 10 posts AR debit 10.000, AR credits 1.000 and 9.000,
      // cash debit 1.000, advance debit 9.000 and no advance credit.
      // Funded total 12 also applies the 2.000 deposit: AR debit 12.000,
      // AR credits 1.000 and 11.000, advance debits 2.000 and 9.000.
      const glRows = (await query(
        `SELECT account_id,
           debit::numeric(14,3)::text AS debit,
           credit::numeric(14,3)::text AS credit
         FROM gl_entries
         WHERE tenant_id=$1 AND voucher_type='sale' AND voucher_id=$2`,
        [tenantId, saleId],
      )).rows as { account_id: string; debit: string; credit: string }[]
      const legsOf = (accountId: string, side: 'debit' | 'credit') => glRows
        .filter(row => row.account_id === accountId && Number(row[side]) > 0)
        .map(row => row[side])
        .sort()
      expect(legsOf(company.receivable, 'debit')).toEqual([expectedTotal])
      expect(legsOf(company.receivable, 'credit')).toEqual(funded ? ['1.000', '11.000'] : ['1.000', '9.000'])
      expect(legsOf(company.cash, 'debit')).toEqual(['1.000'])
      expect(legsOf(company.advance, 'debit')).toEqual(funded ? ['2.000', '9.000'] : ['9.000'])
      expect(legsOf(company.advance, 'credit')).toEqual([])

      const applyEvents = await query(
        "SELECT kind, amount::numeric(14,3)::text AS amount, sale_id FROM service_deposit_events WHERE tenant_id=$1 AND kind='apply'",
        [tenantId],
      )
      if (funded) {
        expect(applyEvents.rows).toEqual([{ kind: 'apply', amount: '2.000', sale_id: saleId }])
        const depositRows = await query(
          'SELECT id, applied, sale_id FROM service_deposits WHERE tenant_id=$1 AND id=$2',
          [tenantId, depositId],
        )
        expect(depositRows.rows).toEqual([{ id: depositId, applied: '2.000', sale_id: saleId }])
      } else {
        expect(applyEvents.rows).toHaveLength(0)
        const depositRows = await query(
          'SELECT id, applied, sale_id FROM service_deposits WHERE tenant_id=$1',
          [tenantId],
        )
        expect(depositRows.rows).toEqual([{ id: expect.any(String), applied: '0.000', sale_id: null }])
        const decisionRows = await query(
          `SELECT deposit_id, amount::numeric(14,3)::text AS amount
           FROM service_deposit_events
           WHERE tenant_id=$1 AND operation_id=$2 AND kind='decision' AND reference='checkout'`,
          [tenantId, saleId],
        )
        expect(decisionRows.rows).toEqual([
          { deposit_id: depositRows.rows[0]?.id, amount: '0.000' },
        ])
      }
    },
    120000,
  )

  it('returns 409 DEPOSIT_CHECKOUT_BALANCE with no side effects when funded credit request is 10.001', async () => {
    const { company, tenantId, depositId, glCountBefore, countGlEntries, submit } = await setup(12, true)

    const response = await submit(10.001, false)
    const json = (await response.json()) as { id?: string; code?: string }
    expect(response.status).toBe(409)
    expect(json.code).toBe('DEPOSIT_CHECKOUT_BALANCE')

    expect((await query(
      'SELECT balance::numeric(14,3)::text AS balance FROM customers WHERE tenant_id=$1 AND id=$2',
      [tenantId, company.customer],
    )).rows).toEqual([{ balance: '15.000' }])
    expect((await query('SELECT id FROM sales WHERE tenant_id=$1', [tenantId])).rows).toHaveLength(0)
    expect((await query('SELECT sale_id FROM payments WHERE tenant_id=$1', [tenantId])).rows).toHaveLength(0)
    expect((await query('SELECT customer_id FROM customer_credit_transactions WHERE tenant_id=$1',
      [tenantId])).rows).toHaveLength(0)
    expect((await query(
      "SELECT kind FROM service_deposit_events WHERE tenant_id=$1 AND kind='apply'",
      [tenantId],
    )).rows).toHaveLength(0)
    expect((await query(
      'SELECT id, applied, sale_id FROM service_deposits WHERE tenant_id=$1 AND id=$2',
      [tenantId, depositId],
    )).rows).toEqual([{ id: depositId, applied: '0.000', sale_id: null }])
    expect(await countGlEntries()).toBe(glCountBefore)
  }, 120000)

  it('does not cap store credit on a card booking settlement (FR-012)', async () => {
    const { company, tenantId, submit } = await setup(12, true)

    const response = await submit(10, false, 'card')
    const json = (await response.json()) as { id?: string; code?: string; error?: string }
    expect(response.status).toBe(200)
    const saleId = json.id as string

    expect((await query(
      `SELECT method, amount::numeric(14,3)::text AS amount
       FROM payments
       WHERE tenant_id=$1 AND sale_id=$2 AND method='credit'`,
      [tenantId, saleId],
    )).rows).toEqual([{ method: 'credit', amount: '10.000' }])
    expect((await query(
      `SELECT customer_id, type,
         amount::numeric(14,3)::text AS amount,
         balance_after::numeric(14,3)::text AS balance_after
       FROM customer_credit_transactions
       WHERE tenant_id=$1 AND customer_id=$2 AND type='use'`,
      [tenantId, company.customer],
    )).rows).toEqual([
      { customer_id: company.customer, type: 'use', amount: '10.000', balance_after: '5.000' },
    ])
    expect((await query(
      'SELECT balance::numeric(14,3)::text AS balance FROM customers WHERE tenant_id=$1 AND id=$2',
      [tenantId, company.customer],
    )).rows).toEqual([{ balance: '5.000' }])
  }, 120000)
})
