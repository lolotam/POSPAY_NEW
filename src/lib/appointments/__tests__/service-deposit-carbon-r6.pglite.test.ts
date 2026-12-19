/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { login, pg, request } from '../booking/test-support/service-booking'
import { reserveFixture } from '../booking/test-support/fixtures'
import { seedDepositCompany } from '../test-support/service-deposit'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirmRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'
import { withTenant } from '@/lib/db'
import { appendDepositEvent } from '../deposits/posting'

/**
 * Station 4.11 (Carbon round 6, finding 1): a payout that is funded by more
 * than one receipt writes ONE event per receipt with the same transfer
 * reference, so the outbound transfer key names the receipt it came from and
 * the instruction of the request keeps ONE reference per payout.
 */

const CURRENCY = 'KWD'
const DESTINATIONS = {
  bank_transfer: 'GB82WEST12345698765432',
  wamd: '+96550000001',
} as const

type Company = Awaited<ReturnType<typeof seedDepositCompany>>

async function seedCompany() {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: CURRENCY, autoPost: true })
  await pg.query("UPDATE tenants SET salon_wamd_mobile='+96512345678' WHERE id=$1", [company.tenantId])
  await pg.query('UPDATE customers SET mobile_phone=$2 WHERE id=$1', [company.customer, DESTINATIONS.wamd])
  return company
}

async function seedDepositWithReceipts(company: Company, appointmentId: string, amounts: string[],
  options: { branch?: string; actor?: string } = {}) {
  const branch = options.branch ?? company.east
  const actor = options.actor ?? company.actor
  const depositId = randomUUID()
  const total = amounts.reduce((sum, amount) => sum + Number(amount), 0).toFixed(3)
  await pg.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
    agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',$5,$5,$6,'awaiting',$7)`,
  [depositId, company.tenantId, appointmentId, company.customer, total, CURRENCY, actor])
  const session = { user: { tenantId: company.tenantId, id: actor } }
  const receiptIds: string[] = []
  let collected = 0
  let sequence = 0
  for (const [index, amount] of amounts.entries()) {
    const kind = index === 0 ? 'collect' : 'adjust_in'
    let approveId: string | null = null
    if (index > 0) {
      approveId = randomUUID()
      sequence += 1
      await withTenant(session, async tx => {
        await tx.execute(sql`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,
          kind,amount,currency,branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,
          occurred_at) VALUES (${approveId},${company.tenantId},${depositId},${sequence},gen_random_uuid(),
          'approve','0.000',${CURRENCY},${branch},${actor},'staff',${actor},
          'Approved increase','{}','not_applicable',now())`)
      })
    }
    sequence += 1
    collected += Number(amount)
    const eventId = randomUUID()
    receiptIds.push(eventId)
    await withTenant(session, async tx => {
      await appendDepositEvent(tx, {
        id: eventId, tenantId: company.tenantId, depositId, sequence,
        operationId: randomUUID(), kind, amount, currency: CURRENCY, branchId: branch,
        actorId: actor, actorKind: 'staff', method: 'bank_transfer', tenderAccountId: company.bank,
        transferReference: 'receipt-' + depositId + '-' + index, postingState: 'posted', advanceAccountId: company.advance,
        occurredAt: new Date(),
        ...(approveId ? { sourceEventId: approveId, approverId: actor, reason: 'Approved increase' } : {}),
      }, {
        appointmentId, customerId: company.customer, collectingBranchId: branch,
        currentBookingBranchId: branch, initiatorId: actor, purpose: 'collection',
        status: 'collected', beforeLiability: '0.000', afterLiability: amount,
      }, { date: '2026-12-20', tenderAccountId: company.bank, originalAdvanceAccountId: company.advance })
      await tx.execute(sql`UPDATE service_deposits SET collected=${collected.toFixed(3)},
        state='held', collecting_branch_id=${branch} WHERE id=${depositId}`)
    })
  }
  return { depositId, receiptIds }
}

async function createRefundRequest(company: Company, depositId: string, amount: string,
  options: { branch?: string; actor?: string } = {}) {
  const branch = options.branch ?? company.east
  const actor = options.actor ?? company.actor
  const refundId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,
      amount,currency,branch_id,requested_by,approved_by,reason,state)
      VALUES ($1,$2,$3,gen_random_uuid(),'adjustment',$4,$5,$6,$7,$7,'Approved decrease','due')`,
    [refundId, company.tenantId, depositId, amount, CURRENCY, branch, actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  return refundId
}

async function selectAndConfirm(company: Company, appointmentId: string, refundId: string,
  amount: string, method: 'bank_transfer' | 'wamd', reference: string) {
  login(company)
  const params = Promise.resolve({ id: appointmentId, refundId })
  const selected = await selectRefund(request('POST', {
    version: 1, method, amount, destination: DESTINATIONS[method],
  }, randomUUID()), { params })
  expect(selected.status).toBe(200)
  const confirmed = await confirmRefund(request('POST', {
    version: 2, reference, confirmed: true,
  }, randomUUID()), { params })
  return confirmed
}

async function selectAndConfirmCash(company: Company, appointmentId: string, refundId: string,
  amount: string, reference: string,
  options: { actor?: string; register?: { openingId: string; profileId: string } } = {}) {
  login(company, options.actor ?? company.actor)
  const register = options.register ?? company.register
  const params = Promise.resolve({ id: appointmentId, refundId })
  const selected = await selectRefund(request('POST', {
    version: 1, method: 'cash', amount,
  }, randomUUID()), { params })
  expect(selected.status).toBe(200)
  return confirmRefund(request('POST', {
    version: 2, reference, confirmed: true, openingId: register.openingId, profileId: register.profileId,
  }, randomUUID()), { params })
}
async function balanceOf(accountId: string) {
  const row = (await pg.query<{ debit: string; credit: string }>(
    'SELECT COALESCE(SUM(debit),0) AS debit, COALESCE(SUM(credit),0) AS credit FROM gl_entries WHERE account_id=$1',
    [accountId])).rows[0]
  return Number(row.credit) - Number(row.debit)
}

it.each([
  ['bank_transfer', 'TRF-2026-001'],
  ['wamd', 'WAMD-2026-001'],
] as const)('confirms a multi-receipt %s refund with a balanced ledger (finding 1)', async (method, reference) => {
  const company = await seedCompany()
  const appointmentId = await reserveFixture(pg.query.bind(pg), company, { day: '2099-01-02' })
  const { depositId, receiptIds } = await seedDepositWithReceipts(company, appointmentId, ['1.000', '2.000'])
  const refundId = await createRefundRequest(company, depositId, '3.000')

  const confirmed = await selectAndConfirm(company, appointmentId, refundId, '3.000', method, reference)
  expect(confirmed.status).toBe(200)

  // ONE event per funding receipt, every one carrying the same reference of
  // the single payout of the request.
  const refunds = (await pg.query<{
    id: string; source_event_id: string; amount: string; method: string;
    transfer_reference: string; tender_account_id: string
  }>(`SELECT id, source_event_id, amount, method, transfer_reference, tender_account_id
    FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund' ORDER BY sequence`, [depositId])).rows
  expect(refunds.map(event => [event.source_event_id, event.amount, event.method,
    event.transfer_reference, event.tender_account_id])).toEqual([
    [receiptIds[0], '1.000', method, reference, company.bank],
    [receiptIds[1], '2.000', method, reference, company.bank],
  ])

  // The instruction of the request stores the one reference of the payout.
  expect((await pg.query(
    'SELECT state, evidence, method, bank_account_id FROM service_deposit_refund_instructions WHERE refund_id=$1',
    [refundId])).rows).toEqual([
    { state: 'confirmed', evidence: reference, method, bank_account_id: company.bank },
  ])

  // Every journal voucher of the payout balances on its own and reverses the
  // Customer Advances of the receipt it came from against the bank account.
  const gl = (await pg.query<{ voucher_id: string; account_id: string; debit: string; credit: string }>(
    'SELECT voucher_id, account_id, debit, credit FROM gl_entries WHERE tenant_id=$1 AND voucher_id = ANY($2::uuid[])',
    [company.tenantId, refunds.map(event => event.id)])).rows
  expect(gl).toHaveLength(4)
  for (const event of refunds) {
    const legs = gl.filter(entry => entry.voucher_id === event.id)
    expect(legs).toHaveLength(2)
    expect(legs.reduce((sum, leg) => sum + Number(leg.debit), 0)).toBe(Number(event.amount))
    expect(legs.reduce((sum, leg) => sum + Number(leg.credit), 0)).toBe(Number(event.amount))
    expect(legs.find(leg => leg.account_id === company.advance)).toMatchObject({
      debit: event.amount, credit: '0.000',
    })
    expect(legs.find(leg => leg.account_id === company.bank)).toMatchObject({
      debit: '0.000', credit: event.amount,
    })
  }
  expect(await balanceOf(company.advance)).toBe(0)
  expect(await balanceOf(company.bank)).toBe(0)
  expect((await pg.query('SELECT applied, refunded, credited, state FROM service_deposits WHERE id=$1',
    [depositId])).rows).toEqual([
    { applied: '0.000', refunded: '3.000', credited: '0.000', state: 'settled' },
  ])
}, 120000)

it('refuses the same transfer reference on another refund request (finding 1)', async () => {
  const company = await seedCompany()
  const appointmentId = await reserveFixture(pg.query.bind(pg), company, { day: '2099-01-02' })
  const { depositId, receiptIds } = await seedDepositWithReceipts(company, appointmentId, ['1.000', '2.000'])
  const reference = 'TRF-2026-001'

  const firstRefund = await createRefundRequest(company, depositId, '1.000')
  const first = await selectAndConfirm(company, appointmentId, firstRefund, '1.000', 'bank_transfer', reference)
  expect(first.status).toBe(200)
  expect((await pg.query(
    "SELECT source_event_id FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund'", [depositId])).rows)
    .toEqual([{ source_event_id: receiptIds[0] }])

  // The second request is funded by the other receipt, so the outbound key of
  // the event does not collide: the instruction of the request itself refuses
  // the reference it already paid out, even in a different case.
  const secondRefund = await createRefundRequest(company, depositId, '1.000')
  const second = await selectAndConfirm(company, appointmentId, secondRefund, '1.000', 'bank_transfer', reference.toLowerCase())
  expect(second.status).toBe(409)
  expect(await second.json()).toEqual({ code: 'DEPOSIT_REFUND_ALREADY_RECORDED' })

  // Nothing of the refused payout was written.
  expect((await pg.query('SELECT state FROM service_deposit_refund_instructions WHERE refund_id=$1',
    [secondRefund])).rows).toEqual([{ state: 'selected' }])
  expect((await pg.query(
    "SELECT count(*)::int AS count FROM service_deposit_events WHERE refund_id=$1 AND kind='refund'",
    [secondRefund])).rows).toEqual([{ count: 0 }])
  expect((await pg.query(
    "SELECT source_event_id FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund' ORDER BY sequence",
    [depositId])).rows).toEqual([{ source_event_id: receiptIds[0] }])
}, 120000)

it('records one cash voucher per branch for a multi-receipt refund and refuses it on another refund (finding 2)', async () => {
  const company = await seedCompany()
  const appointmentId = await reserveFixture(pg.query.bind(pg), company, { day: '2099-01-02' })
  const { depositId, receiptIds } = await seedDepositWithReceipts(company, appointmentId, ['1.000', '2.000', '1.000'])
  const voucher = 'CV-2026-001'
  const firstRefund = await createRefundRequest(company, depositId, '3.000')
  const first = await selectAndConfirmCash(company, appointmentId, firstRefund, '3.000', voucher)
  expect(first.status).toBe(200)

  // ONE cash voucher pays a refund funded by more than one receipt: the
  // instruction of the request is one row, and the events name each receipt.
  const firstEvents = (await pg.query<{ source_event_id: string; reference: string; method: string; branch_id: string }>(
    `SELECT source_event_id, reference, method, branch_id FROM service_deposit_events
     WHERE refund_id=$1 AND kind='refund' ORDER BY sequence`, [firstRefund])).rows
  expect(firstEvents).toEqual([
    { source_event_id: receiptIds[0], reference: voucher, method: 'cash', branch_id: company.east },
    { source_event_id: receiptIds[1], reference: voucher, method: 'cash', branch_id: company.east },
  ])
  expect((await pg.query('SELECT state, evidence, branch_id FROM service_deposit_refund_instructions WHERE refund_id=$1',
    [firstRefund])).rows).toEqual([{ state: 'confirmed', evidence: voucher, branch_id: company.east }])

  // Another refund of the SAME branch may not reuse the voucher, even when it
  // is funded by the receipt the first payout did not touch.
  const secondRefund = await createRefundRequest(company, depositId, '1.000')
  const second = await selectAndConfirmCash(company, appointmentId, secondRefund, '1.000', voucher)
  expect(second.status).toBe(409)
  expect(await second.json()).toEqual({ code: 'DEPOSIT_REFUND_ALREADY_RECORDED' })
  expect((await pg.query('SELECT state, evidence FROM service_deposit_refund_instructions WHERE refund_id=$1',
    [secondRefund])).rows).toEqual([{ state: 'selected', evidence: null }])
  expect((await pg.query("SELECT count(*)::int AS count FROM service_deposit_events WHERE refund_id=$1 AND kind='refund'",
    [secondRefund])).rows).toEqual([{ count: 0 }])
}, 120000)

it('allows one cash voucher in another branch but refuses a second refund in the same branch (finding 2)', async () => {
  const company = await seedCompany()
  const voucher = 'CV-2026-002'

  // The first branch records the voucher once.
  const eastAppointment = await reserveFixture(pg.query.bind(pg), company, { day: '2099-01-02' })
  const eastDeposit = await seedDepositWithReceipts(company, eastAppointment, ['1.000'])
  const eastRefund = await createRefundRequest(company, eastDeposit.depositId, '1.000')
  const east = await selectAndConfirmCash(company, eastAppointment, eastRefund, '1.000', voucher)
  expect(east.status).toBe(200)

  // The same voucher number in another branch has its own scope.
  const westAppointment = await reserveFixture(pg.query.bind(pg), company, {
    day: '2099-01-02', branch: company.west, staff: company.otherStaff,
  })
  const westDeposit = await seedDepositWithReceipts(company, westAppointment, ['1.000', '1.000'], {
    branch: company.west, actor: company.otherStaff,
  })
  const westFirstRefund = await createRefundRequest(company, westDeposit.depositId, '1.000', {
    branch: company.west, actor: company.otherStaff,
  })
  const westFirst = await selectAndConfirmCash(company, westAppointment, westFirstRefund, '1.000', voucher, {
    actor: company.otherStaff, register: company.otherRegister,
  })
  expect(westFirst.status).toBe(200)

  // A second refund of the same (west) branch may not reuse it.
  const westSecondRefund = await createRefundRequest(company, westDeposit.depositId, '1.000', {
    branch: company.west, actor: company.otherStaff,
  })
  const westSecond = await selectAndConfirmCash(company, westAppointment, westSecondRefund, '1.000', voucher, {
    actor: company.otherStaff, register: company.otherRegister,
  })
  expect(westSecond.status).toBe(409)
  expect(await westSecond.json()).toEqual({ code: 'DEPOSIT_REFUND_ALREADY_RECORDED' })
  const instructions = (await pg.query<{ refund_id: string; state: string; evidence: string | null; branch_id: string }>(
    `SELECT refund_id, state, evidence, branch_id FROM service_deposit_refund_instructions
     WHERE refund_id = ANY($1::uuid[])`, [[eastRefund, westFirstRefund, westSecondRefund]])).rows
  expect(instructions).toHaveLength(3)
  expect(instructions).toEqual(expect.arrayContaining([
    { refund_id: eastRefund, state: 'confirmed', evidence: voucher, branch_id: company.east },
    { refund_id: westFirstRefund, state: 'confirmed', evidence: voucher, branch_id: company.west },
    { refund_id: westSecondRefund, state: 'selected', evidence: null, branch_id: company.west },
  ]))
})