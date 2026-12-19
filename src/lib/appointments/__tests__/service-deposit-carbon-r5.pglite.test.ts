/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { login, pg, request } from '../booking/test-support/service-booking'
import { seedDepositCompany } from '../test-support/service-deposit'
import { reserveFixture } from '../booking/test-support/fixtures'
import { depositExcessChoices } from '../deposits/excess-choices'
import { depositLeftovers } from '../deposits/liability'
import { POST as status } from '@/app/api/service-appointments/[id]/status/route'
import { POST as disposition } from '@/app/api/service-appointments/[id]/deposit/disposition/route'
import { createExactGLEntries } from '@/lib/accounting/gl'

/**
 * Station 4.11 (Carbon round 5): the guards of the database and the money of
 * the receipts of a deposit.
 *
 *   #4  The receipts that still hold money after the bill of the sale stay
 *       in the list: a bill of 0.000 and the receipt of a payment link open
 *       the bank transfer and the WAMD transfer.
 *   #5  A refused payout is replaced by ONE request, and the request names
 *       the request it replaces: a writer that refuses two payouts with a
 *       single replacement is refused by the database.
 *   #6  The credit of a no-show is ONE voucher of the ledger: every account
 *       of the ledger is locked once, in the order of its identifier.
 */

// The ledger of the company is watched: the credit of a missed visit must be
// ONE voucher, so the accounts of the ledger are locked ONCE, in the order of
// their identifiers (docs/pospay/LOCK_ORDER.md).
jest.mock('@/lib/accounting/gl', () => {
  const actual = jest.requireActual('@/lib/accounting/gl') as typeof import('@/lib/accounting/gl')
  return {
    ...actual,
    createExactGLEntries: jest.fn((...args: Parameters<typeof actual.createExactGLEntries>) =>
      actual.createExactGLEntries(...args)),
  }
})


/** The message of the error and of the errors it wraps. */
function errorText(error: unknown): string {
  const seen = new Set<unknown>()
  const parts: string[] = []
  let current: unknown = error
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current)
    const message = (current as { message?: unknown }).message
    if (typeof message === "string") parts.push(message)
    current = (current as { cause?: unknown }).cause
  }
  return parts.join(" | ")
}

/** The write of the database is refused with the code the rules name. */
async function expectRefusal(write: Promise<unknown>, pattern: RegExp) {
  let text = ""
  try {
    await write
  } catch (error) {
    text = errorText(error)
  }
  expect(text).toMatch(pattern)
}

/**
 * A deposit of 2.000 that was collected, with TWO requests of the money of
 * the customer that wait for the decision of the staff and ONE instruction
 * that names the way the money would leave the salon.
 */
async function seedDepositWithRequests(company: {
  tenantId: string
  appointmentId: string
  customer: string
  actor: string
  east: string
  bank: string
}) {
  const depositId = randomUUID()
  const collect = randomUUID()
  const first = randomUUID()
  const second = randomUUID()
  const instruction = randomUUID()
  await pg.transaction(async tx => {
    await tx.query("INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,"
      + "agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,"
      + "'[]',8,2,'KWD','awaiting',$5)",
    [depositId, company.tenantId, company.appointmentId, company.customer, company.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)"
      + "VALUES ($1,$2,$3,1,gen_random_uuid(),"
      + "'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',"
      + "'disabled',now())",
    [collect, company.tenantId, depositId, company.east, company.actor, company.bank])
    // The money of the customer was collected: the deposit waits for the staff.
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east])
    await tx.query("INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,"
      + "branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),"
      + "'adjustment','1.000','KWD',$4,$5,"
      + "$5,'Partial refund','due')", [first, company.tenantId, depositId, company.east, company.actor])
    await tx.query("INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,"
      + "branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),"
      + "'adjustment','1.000','KWD',$4,$5,"
      + "$5,'Partial refund','due')", [second, company.tenantId, depositId, company.east, company.actor])
    await tx.query("INSERT INTO service_deposit_refund_instructions (id,tenant_id,deposit_id,refund_id,branch_id,selected_by,method)"
      + "VALUES ($1,$2,$3,$4,$5,$6,"
      + "'cash')",
    [instruction, company.tenantId, depositId, first, company.east, company.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  return { depositId, collect, first, second, instruction }
}

/**
 * A deposit of 2.000 that was collected, with ONE open request of 1.000 that
 * one instruction names.
 */
async function seedOneRequestDeposit(company: {
  tenantId: string
  appointmentId: string
  customer: string
  actor: string
  east: string
  bank: string
}) {
  const depositId = randomUUID()
  const collect = randomUUID()
  const request = randomUUID()
  const instruction = randomUUID()
  await pg.transaction(async tx => {
    await tx.query("INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,"
      + "agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)",
    [depositId, company.tenantId, company.appointmentId, company.customer, company.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)"
      + "VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',"
      + "'disabled',now())",
    [collect, company.tenantId, depositId, company.east, company.actor, company.bank])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east])
    await tx.query("INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,"
      + "branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),"
      + "'adjustment','1.000','KWD',$4,$5,$5,'Partial refund','due')",
    [request, company.tenantId, depositId, company.east, company.actor])
    await tx.query("INSERT INTO service_deposit_refund_instructions (id,tenant_id,deposit_id,refund_id,branch_id,selected_by,method)"
      + "VALUES ($1,$2,$3,$4,$5,$6,'cash')",
    [instruction, company.tenantId, depositId, request, company.east, company.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  return { depositId, collect, request, instruction }
}

/**
 * The write of the application, as the role of the application: the tenant of
 * the company and the row level security of the database.
 */
async function asApplication(tenantId: string, write: (tx: { query: (text: string, params?: unknown[]) => Promise<unknown> }) => Promise<void>) {
  await pg.transaction(async tx => {
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
    await tx.query("SELECT set_config('app.branch_ids', '*', true)")
    await tx.query("SET LOCAL ROLE app_user")
    await write(tx)
  })
}

beforeEach(() => {
  jest.mocked(createExactGLEntries).mockClear()
})

// ---------------------------------------------------------------------------
// Finding 4: the receipts that still hold money stay in the list.
// ---------------------------------------------------------------------------

it('keeps every receipt that still holds money, so a bill of 0.000 opens the bank transfer (finding 4)', () => {
  // A bill of 0.000: the receipt of the payment link is not touched at all,
  // and its payment link is what opens the bank transfer and the WAMD.
  expect(depositExcessChoices({
    sources: [{ method: 'online', spendable: '2.000' }],
    applied: '0.000',
    currency: 'KWD',
    payoutAllowed: true,
    allowed: ['cash', 'credit', 'bank_transfer', 'wamd'],
  })).toEqual(['cash', 'credit', 'bank_transfer', 'wamd'])

  // The bill took the whole of the first receipt: the second one is the money
  // of the excess, and the same two ways open.
  expect(depositExcessChoices({
    sources: [{ method: 'cash', spendable: '1.000' }, { method: 'online', spendable: '1.000' }],
    applied: '1.000',
    currency: 'KWD',
    payoutAllowed: true,
    allowed: ['cash', 'credit', 'bank_transfer', 'wamd'],
  })).toEqual(['cash', 'credit', 'bank_transfer', 'wamd'])

  // The leftovers themselves: every receipt that still holds money is kept.
  expect(depositLeftovers([{ spendable: BigInt(2000), event: { method: 'online' } }], BigInt(0))
    .map(part => part.amount)).toEqual([BigInt(2000)])
  expect(depositLeftovers([{ spendable: BigInt(1000), event: { method: 'cash' } },
    { spendable: BigInt(1000), event: { method: 'online' } }], BigInt(1000))
    .map(part => part.amount)).toEqual([BigInt(1000)])
})

// ---------------------------------------------------------------------------
// Finding 5: a refused payout is replaced by ONE request, and the request
// names the request it replaces.
// ---------------------------------------------------------------------------

it('refuses a writer that refuses two payouts with ONE replacement (finding 5)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-02' })
  const { depositId, first, second, instruction } = await seedDepositWithRequests({ ...a, appointmentId: id })
  const replacement = randomUUID()
  const secondInstruction = randomUUID()
  await expectRefusal(asApplication(a.tenantId, async tx => {
    // ONE replacement, and it names the FIRST request only.
    await tx.query("INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount, currency,"
      + " branch_id, requested_by, approved_by, reason, state, replaces_refund_id)"
      + " VALUES ($1,$2,$3,gen_random_uuid(),'adjustment','1.000','KWD',$4,$5,$5,'Paid back','due',$6)",
    [replacement, a.tenantId, depositId, a.east, a.actor, first])
    // The first refusal is accepted: the replacement names the request it replaces.
    await tx.query("UPDATE service_deposit_refund_instructions SET state='rejected', evidence='no', version=3"
      + " WHERE tenant_id=$1 AND id=$2", [a.tenantId, instruction])
    // The second refusal has no replacement of its own: it is refused.
    await tx.query("INSERT INTO service_deposit_refund_instructions (id, tenant_id, deposit_id, refund_id, branch_id, selected_by, method)"
      + " VALUES ($1,$2,$3,$4,$5,$6,'cash')", [secondInstruction, a.tenantId, depositId, second, a.east, a.actor])
    await tx.query("UPDATE service_deposit_refund_instructions SET state='rejected', evidence='no', version=3"
      + " WHERE tenant_id=$1 AND id=$2", [a.tenantId, secondInstruction])
    await tx.query("UPDATE service_deposits SET version=version+1 WHERE tenant_id=$1 AND id=$2", [a.tenantId, depositId])
  }), /SERVICE_DEPOSIT_REFUND_INSTRUCTION_TRANSITION_INVALID/)
  // Nothing was written: the money of the customer is never promised twice.
  expect((await pg.query("SELECT state FROM service_deposit_refund_instructions WHERE deposit_id=$1", [depositId])).rows)
    .toEqual([{ state: 'selected' }])
  expect((await pg.query("SELECT count(*)::int AS count FROM service_deposit_refunds WHERE deposit_id=$1", [depositId])).rows)
    .toEqual([{ count: 2 }])
}, 60000)

it('accepts the refusal of a payout and its replacement inside a SAVEPOINT (finding 5)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-03' })
  const { depositId, first, instruction } = await seedDepositWithRequests({ ...a, appointmentId: id })
  const replacement = randomUUID()
  // The write of the application runs inside a SAVEPOINT (the offline command
  // of the point of sale): the replacement and the refusal of the payout are
  // written by the SAME transaction, and the database sees it.
  await asApplication(a.tenantId, async tx => {
    await tx.query("SAVEPOINT refused_payout")
    await tx.query("INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount, currency,"
      + " branch_id, requested_by, approved_by, reason, state, replaces_refund_id)"
      + " VALUES ($1,$2,$3,gen_random_uuid(),'adjustment','1.000','KWD',$4,$5,$5,'Paid back','due',$6)",
    [replacement, a.tenantId, depositId, a.east, a.actor, first])
    await tx.query("UPDATE service_deposit_refund_instructions SET state='rejected', evidence='no', version=3"
      + " WHERE tenant_id=$1 AND id=$2", [a.tenantId, instruction])
    await tx.query("RELEASE SAVEPOINT refused_payout")
    await tx.query("UPDATE service_deposits SET version=version+1 WHERE tenant_id=$1 AND id=$2", [a.tenantId, depositId])
  })
  // The refusal and the request that replaces it are written, and the request
  // names the request it replaces.
  const rows = (await pg.query("SELECT r.id, r.state, r.replaces_refund_id, i.state AS instruction"
    + " FROM service_deposit_refunds r"
    + " LEFT JOIN service_deposit_refund_instructions i ON i.tenant_id=r.tenant_id AND i.refund_id=r.id"
    + " WHERE r.deposit_id=$1", [depositId])).rows as {
      id: string; state: string; replaces_refund_id: string | null; instruction: string | null
    }[]
  const byId = new Map(rows.map(row => [row.id, row]))
  expect(byId.get(first)).toEqual({ id: first, state: 'due', replaces_refund_id: null, instruction: 'rejected' })
  expect(byId.get(replacement)).toEqual({
    id: replacement, state: 'due', replaces_refund_id: first, instruction: null,
  })
  // The money of the customer is still promised: the reservation of the
  // deposit is the money of the request that replaces the refused one.
  expect((await pg.query("SELECT state, refund_reserved FROM service_deposits WHERE id=$1", [depositId])).rows)
    .toEqual([{ state: 'refund_due', refund_reserved: '2.000' }])
}, 60000)

it('refuses a refusal whose replacement names another request (finding 5)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-05' })
  const { depositId, second, instruction } = await seedDepositWithRequests({ ...a, appointmentId: id })
  const replacement = randomUUID()
  // The replacement names the SECOND request, not the request of the refused
  // instruction: the refusal is not covered.
  await expectRefusal(asApplication(a.tenantId, async tx => {
    await tx.query("INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount, currency,"
      + " branch_id, requested_by, approved_by, reason, state, replaces_refund_id)"
      + " VALUES ($1,$2,$3,gen_random_uuid(),'adjustment','1.000','KWD',$4,$5,$5,'Paid back','due',$6)",
    [replacement, a.tenantId, depositId, a.east, a.actor, second])
    await tx.query("UPDATE service_deposit_refund_instructions SET state='rejected', evidence='no', version=3"
      + " WHERE tenant_id=$1 AND id=$2", [a.tenantId, instruction])
    await tx.query("UPDATE service_deposits SET version=version+1 WHERE tenant_id=$1 AND id=$2", [a.tenantId, depositId])
  }), /SERVICE_DEPOSIT_REFUND_INSTRUCTION_TRANSITION_INVALID/)
  expect((await pg.query("SELECT state FROM service_deposit_refund_instructions WHERE id=$1", [instruction])).rows)
    .toEqual([{ state: 'selected' }])
  expect((await pg.query("SELECT count(*)::int AS count FROM service_deposit_refunds WHERE deposit_id=$1", [depositId])).rows)
    .toEqual([{ count: 2 }])
}, 60000)

it('refuses a refusal whose replacement was written by an earlier transaction (finding 5)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-06' })
  const { depositId, request, instruction } = await seedOneRequestDeposit({ ...a, appointmentId: id })
  const replacement = randomUUID()
  // The replacement is opened and committed in one transaction; the refusal of
  // the instruction runs in ANOTHER transaction, so the replacement is stale.
  await asApplication(a.tenantId, async tx => {
    await tx.query("INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount, currency,"
      + " branch_id, requested_by, approved_by, reason, state, replaces_refund_id)"
      + " VALUES ($1,$2,$3,gen_random_uuid(),'adjustment','1.000','KWD',$4,$5,$5,'Paid back','due',$6)",
    [replacement, a.tenantId, depositId, a.east, a.actor, request])
    await tx.query("UPDATE service_deposits SET version=version+1 WHERE tenant_id=$1 AND id=$2", [a.tenantId, depositId])
  })
  await expectRefusal(asApplication(a.tenantId, async tx => {
    await tx.query("UPDATE service_deposit_refund_instructions SET state='rejected', evidence='no', version=3"
      + " WHERE tenant_id=$1 AND id=$2", [a.tenantId, instruction])
  }), /SERVICE_DEPOSIT_REFUND_INSTRUCTION_TRANSITION_INVALID/)
  expect((await pg.query("SELECT state FROM service_deposit_refund_instructions WHERE id=$1", [instruction])).rows)
    .toEqual([{ state: 'selected' }])
}, 60000)

it('keeps one replacement per refused request in a tenant (finding 5)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-07' })
  const { depositId, request } = await seedOneRequestDeposit({ ...a, appointmentId: id })
  const insert = "INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount, currency,"
    + " branch_id, requested_by, approved_by, reason, state, replaces_refund_id)"
    + " VALUES ($1,$2,$3,gen_random_uuid(),'adjustment','1.000','KWD',$4,$5,$5,'Paid back','due',$6)"
  await expect(asApplication(a.tenantId, async tx => {
    await tx.query(insert, [randomUUID(), a.tenantId, depositId, a.east, a.actor, request])
    await tx.query(insert, [randomUUID(), a.tenantId, depositId, a.east, a.actor, request])
  })).rejects.toMatchObject({ code: '23505', constraint: 'service_deposit_refund_replacement_key' })
  expect((await pg.query("SELECT id FROM service_deposit_refunds WHERE deposit_id=$1 AND replaces_refund_id=$2",
    [depositId, request])).rows).toEqual([])
}, 60000)

it('stamps the transaction of a request and never rewrites the replacement marker (finding 5)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-08' })
  const { depositId, request } = await seedOneRequestDeposit({ ...a, appointmentId: id })
  // The stamp is written by the database, whatever the writer names.
  const stamped: boolean[] = []
  await expect(pg.transaction(async tx => {
    const probe = randomUUID()
    await tx.query("INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount, currency,"
      + " branch_id, requested_by, approved_by, reason, state, inserted_xact)"
      + " VALUES ($1,$2,$3,gen_random_uuid(),'adjustment','1.000','KWD',$4,$5,$5,'Paid back','due','forged')",
    [probe, a.tenantId, depositId, a.east, a.actor])
    const row = (await tx.query<{ stamped: boolean }>("SELECT inserted_xact = pg_current_xact_id()::text AS stamped"
      + " FROM service_deposit_refunds WHERE id=$1", [probe])).rows[0]
    stamped.push(row?.stamped === true)
    throw new Error('rollback stamp probe')
  })).rejects.toThrow('rollback stamp probe')
  expect(stamped).toEqual([true])
  // The request that replaces another one, and the transaction that wrote it,
  // never change.
  await expect(pg.query("UPDATE service_deposit_refunds SET replaces_refund_id = $2 WHERE id = $1",
    [request, randomUUID()])).rejects.toMatchObject({ code: 'P4018', message: 'SERVICE_DEPOSIT_REFUND_IMMUTABLE' })
  await expect(pg.query("UPDATE service_deposit_refunds SET inserted_xact = 'forged' WHERE id = $1", [request]))
    .rejects.toMatchObject({ code: 'P4018', message: 'SERVICE_DEPOSIT_REFUND_IMMUTABLE' })
}, 60000)

// ---------------------------------------------------------------------------
// Finding 6: the credit of a no-show is ONE voucher of the ledger.
// ---------------------------------------------------------------------------

it('credits a missed visit with ONE voucher, so the accounts of the ledger are locked once (finding 6)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-04' })
  const params = Promise.resolve({ id })
  const deposit = randomUUID()
  const [first, approval, second] = [randomUUID(), randomUUID(), randomUUID()]
  // TWO receipts of the deposit: the money of both of them becomes the store
  // credit of the customer, and neither of them was ever booked.
  await pg.transaction(async tx => {
    await tx.query("INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,"
      + "agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)",
    [deposit, a.tenantId, id, a.customer, a.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)"
      + " VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','1.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',"
      + "'disabled',now())", [first, a.tenantId, deposit, a.east, a.actor, a.bank])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,occurred_at)"
      + " VALUES ($1,$2,$3,2,gen_random_uuid(),'approve','0','KWD',$4,$5,'staff',$5,'Approved increase','{}'::jsonb,"
      + "'not_applicable',now())", [approval, a.tenantId, deposit, a.east, a.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,approver_id,reason,posting_state,"
      + "occurred_at,source_event_id)"
      + " VALUES ($1,$2,$3,3,gen_random_uuid(),'adjust_in','1.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-2',$5,"
      + "'Approved increase','disabled',now(),$7)",
    [second, a.tenantId, deposit, a.east, a.actor, a.bank, approval])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [deposit, a.east])
  })
  // The company books its sales: the money of the receipts is booked now.
  await pg.query("UPDATE accounting_settings SET auto_post_sales=true WHERE tenant_id=$1", [a.tenantId])
  expect((await status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params })).status).toBe(200)
  const [current] = (await pg.query<{ version: number }>('SELECT version FROM service_deposits WHERE id=$1',
    [deposit])).rows
  expect((await disposition(request('POST', { method: 'credit', expectedAppointmentVersion: 2,
    expectedDepositVersion: current.version, amount: '2.000' }, randomUUID()), { params })).status).toBe(200)
  // ONE voucher of the ledger: every account of the ledger is locked once, in
  // the order of its identifier (docs/pospay/LOCK_ORDER.md).
  expect(jest.mocked(createExactGLEntries)).toHaveBeenCalledTimes(1)
  const [, voucher] = jest.mocked(createExactGLEntries).mock.calls[0]
  expect(voucher.entries.map(entry => entry.accountId)).toEqual([a.bank, a.bank, a.advance])
  // The ledger carries ONE voucher of three legs, and ONE credit of the customer.
  expect((await pg.query('SELECT account_id, debit, credit FROM gl_entries WHERE tenant_id=$1'
    + ' ORDER BY debit DESC, account_id', [a.tenantId])).rows).toEqual([
    { account_id: a.bank, debit: '1.000', credit: '0.000' },
    { account_id: a.bank, debit: '1.000', credit: '0.000' },
    { account_id: a.advance, debit: '0.000', credit: '2.000' },
  ])
  expect((await pg.query('SELECT count(*)::int AS count FROM customer_credit_transactions WHERE customer_id=$1',
    [a.customer])).rows).toEqual([{ count: 1 }])
  expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
    .toEqual([{ balance: '2.000' }])
  // The ledger of the deposit names the receipt that paid for every leg.
  expect((await pg.query("SELECT source_event_id, amount FROM service_deposit_events"
    + " WHERE deposit_id=$1 AND kind='credit' ORDER BY sequence", [deposit])).rows).toEqual([
    { source_event_id: first, amount: '1.000' },
    { source_event_id: second, amount: '1.000' },
  ])
  expect((await pg.query('SELECT collected, applied, refunded, credited, state FROM service_deposits WHERE id=$1',
    [deposit])).rows).toEqual([{ collected: '2.000', applied: '0.000', refunded: '0.000', credited: '2.000',
    state: 'settled' }])
}, 60000)
