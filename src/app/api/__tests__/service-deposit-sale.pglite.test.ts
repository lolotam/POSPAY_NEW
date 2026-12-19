/** @jest-environment node */
import { planDepositCheckout } from '@/lib/appointments/deposits/checkout-plan'
import { randomUUID } from 'node:crypto'
import { pg } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { finishDepositCheckout, prepareDepositCheckout } from '@/lib/appointments/deposits/checkout'
import { readDepositLiability } from '@/lib/appointments/deposits/liability'
import { convertDepositCredit } from '@/lib/appointments/deposits/credit'
import { withTenant } from '@/lib/db'
import { sales } from '@/lib/db/schema'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'

it.each([
  ['8.000', undefined, '2.000', '0.000', 'settled'],
  ['2.000', undefined, '2.000', '0.000', 'settled'],
  ['1.500', { amount: '0.500', method: 'credit' as const }, '1.500', '0.500', 'settled'],
  ['1.500', { amount: '0.500', method: 'cash' as const }, '1.500', '0.000', 'settled'],
  ['1.500', { amount: '0.500', method: 'wamd' as const }, '1.500', '0.000', 'refund_due'],
  ['1.500', { amount: '0.500', method: 'bank_transfer' as const }, '1.500', '0.000', 'refund_due'],
] as const)('projects the application for a %s invoice with choice %j', async (bill, excess, applied, credited, state) => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const depositId = randomUUID()
  const online = excess?.method === 'wamd' || excess?.method === 'bank_transfer'
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    const gateway = online ? randomUUID() : null
    if (gateway) await tx.query(`INSERT INTO gateway_transactions (id,tenant_id,owner_scope,provider,connection_id,order_ref,
      amount,currency,period_months,deposit_id,deposit_branch_id,deposit_expires_at,status,provider_transaction_id,succeeded_at)
      VALUES ($1::uuid,$2,'tenant','tap','fixture',$1::uuid::text,2,'KWD',NULL,$3,$4,
        now()+interval '1 hour','success',$1::uuid::text,now())`, [gateway, a.tenantId, depositId, a.east])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,gateway_transaction_id)
      VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,$4,'staff',$6,$5,$7,'disabled',now(),$8)`,
    [a.tenantId, depositId, a.east, a.actor, a.bank, online ? 'online' : 'bank_transfer', online ? null : 'receipt', gateway])
    await tx.query("UPDATE service_deposits SET collected=2,state='held',collecting_branch_id=$2 WHERE id=$1", [depositId,a.east])
  })
  const saleId = randomUUID()
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const checkout = { appointment: { id, version: 1, depositVersion: 1, excess }, saleId,
    actorId: a.actor, branchId: a.east, customerId: a.customer, currency: 'KWD', bill,
    lines: [{ itemId: a.item, quantity: 1, performers: [{ userId: a.staff, shareBps: 10000 }] }] }
  if (excess) {
    await expect(withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, {
      ...checkout, appointment: { ...checkout.appointment, excess: undefined },
    }))).rejects.toThrow('DEPOSIT_EXCESS_REQUIRED')
    await expect(withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, {
      ...checkout, bill: '1.600',
    }))).rejects.toThrow('DEPOSIT_EXCESS_CHANGED')
    await pg.query('UPDATE service_appointments SET branch_id=$2 WHERE id=$1', [id, a.west])
    await a.revokeActor()
    await expect(withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, {
      ...checkout, branchId: a.west,
    }))).rejects.toThrow('DEPOSIT_EXCESS_METHOD')
    await pg.query("UPDATE users SET role='manager' WHERE id=$1", [a.actor])
    await pg.query('UPDATE service_appointments SET branch_id=$2 WHERE id=$1', [id, a.east])
  }
  await withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, checkout))
  expect((await pg.query('SELECT sale_id, state FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ sale_id: null, state: 'held' }])
  await withTenant(session, async tx => {
    const plan = await prepareDepositCheckout(tx, session, COMPANY_SCOPE, checkout)
    await tx.insert(sales).values({ id: saleId, tenantId: a.tenantId, customerId: a.customer, branchId: a.east,
      invoiceNo: randomUUID(), subtotal: bill, total: bill, paidAmount: applied, status: 'partial' })
    await finishDepositCheckout(tx, plan, session, COMPANY_SCOPE, { actorId: a.actor, saleId, openingId: a.register.openingId,
      method: excess?.method, usedStoreCredit: false })
    const allocation = await readSalePaymentAllocations({ elevated: true }, { mode: 'company' }, tx, a.tenantId, saleId, 'KWD')
    expect(allocation).toMatchObject({ legacyHeaderPaid: '0.000', appointmentAdvance: applied })
    expect(saleOutstanding(bill, allocation, 'KWD').totalPaid).toBe(applied)
  })
  expect((await pg.query('SELECT applied, credited, sale_id, state FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ applied, credited, sale_id: saleId, state }])
  if (excess && excess.method !== 'credit') {
    expect((await pg.query('SELECT checkout_method, amount, branch_id FROM service_deposit_refunds WHERE deposit_id=$1',
      [depositId])).rows).toEqual([{ checkout_method: excess.method, amount: '0.500', branch_id: a.east }])
    expect((await pg.query("SELECT method FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund'",
      [depositId])).rows).toEqual(excess.method === 'cash' ? [{ method: 'cash' }] : [])
  }
  await expect(withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, { ...checkout, saleId: randomUUID() })))
    .rejects.toThrow('DEPOSIT_CHECKOUT_CHANGED')
})

it('applies only the money a partial refund left of the deposit', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const depositId = randomUUID()
  const refundId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,$4,'staff','bank_transfer',$5,'receipt-1','disabled',now())`,
    [a.tenantId, depositId, a.east, a.actor, a.bank])
    await tx.query("UPDATE service_deposits SET collected=2, state='held', collecting_branch_id=$2 WHERE id=$1",
    [depositId, a.east])
    // The manager refunds a part of the deposit: the request stays due and the
    // payout event is what tells the deposit that the money has gone.
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,$6,'adjustment','0.500','KWD',$4,$5,$5,
      'Partial refund','due')`, [refundId, a.tenantId, depositId, a.east, a.actor, randomUUID()])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,refund_id,
      source_event_id)
      SELECT $1,$2,2,gen_random_uuid(),'refund','0.500','KWD',$3,$4,'staff','bank_transfer',$6,'partial-refund-1',
        'disabled',now(),$5,
        (SELECT id FROM service_deposit_events WHERE deposit_id=$2 AND kind='collect' LIMIT 1)`,
    [a.tenantId, depositId, a.east, a.actor, refundId, a.bank])
    await tx.query("UPDATE service_deposits SET refunded='0.500' WHERE id=$1", [depositId])
  })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const saleId = randomUUID()
  const checkout = { appointment: { id, version: 1, depositVersion: 1 }, saleId,
    actorId: a.actor, branchId: a.east, customerId: a.customer, currency: 'KWD', bill: '8.000',
    lines: [{ itemId: a.item, quantity: 1, performers: [{ userId: a.staff, shareBps: 10000 }] }] }
  const plan = await withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, checkout))
  // The refund of 0.500 is gone: the deposit pays 1.500 of the invoice, not 2.000.
  expect(plan.plan.applied).toBe(BigInt(1500))
  expect(plan.plan.due).toBe(BigInt(6500))
  expect(plan.plan.excess).toBe(BigInt(0))
  expect(plan.amount).toBe('1.500')
  expect(plan.allocations).toEqual([{ event: expect.objectContaining({ kind: 'collect' }), amount: '1.500' }])
  await withTenant(session, async tx => {
    await tx.insert(sales).values({ id: saleId, tenantId: a.tenantId, customerId: a.customer, branchId: a.east,
      invoiceNo: randomUUID(), subtotal: '8.000', total: '8.000', paidAmount: '1.500', status: 'partial' })
    await finishDepositCheckout(tx, plan, session, COMPANY_SCOPE, { actorId: a.actor, saleId, openingId: null,
      method: undefined, usedStoreCredit: false })
  })
  expect((await pg.query('SELECT collected, applied, refunded, credited, state FROM service_deposits WHERE id=$1',
    [depositId])).rows).toEqual([{ collected: '2.000', applied: '1.500', refunded: '0.500', credited: '0.000',
    state: 'settled' }])
})

it('settles a deposit that was paid back in full like a deposit that was never taken', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const depositId = randomUUID()
  const refund = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,$4,'staff','bank_transfer',$5,'receipt-1','disabled',now())`,
    [a.tenantId, depositId, a.east, a.actor, a.bank])
    await tx.query("UPDATE service_deposits SET collected=2, state='held', collecting_branch_id=$2 WHERE id=$1",
    [depositId, a.east])
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state) VALUES ($1,$2,$3,$4,'cancel','2.000','KWD',$5,$6,'Paid back','due')`,
    [refund, a.tenantId, depositId, randomUUID(), a.east, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,refund_id,
      source_event_id)
      SELECT $1,$2,2,gen_random_uuid(),'refund','2.000','KWD',$3,$4,'staff','bank_transfer',$5,'paid-back-1',
        'disabled',now(),$6,(SELECT id FROM service_deposit_events WHERE deposit_id=$2 AND kind='collect' LIMIT 1)`,
    [a.tenantId, depositId, a.east, a.actor, a.bank, refund])
    await tx.query("UPDATE service_deposits SET refunded='2.000', state='settled' WHERE id=$1", [depositId])
  })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const saleId = randomUUID()
  const checkout = { appointment: { id, version: 1, depositVersion: 1 }, saleId,
    actorId: a.actor, branchId: a.east, customerId: a.customer, currency: 'KWD', bill: '8.000',
    lines: [{ itemId: a.item, quantity: 1, performers: [{ userId: a.staff, shareBps: 10000 }] }] }
  const plan = await withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, checkout))
  // The deposit holds nothing: the invoice is paid by the customer, in full.
  expect(plan.plan.applied).toBe(BigInt(0))
  expect(plan.plan.due).toBe(BigInt(8000))
  expect(plan.plan.excess).toBe(BigInt(0))
  await withTenant(session, async tx => {
    await tx.insert(sales).values({ id: saleId, tenantId: a.tenantId, customerId: a.customer, branchId: a.east,
      invoiceNo: randomUUID(), subtotal: '8.000', total: '8.000', paidAmount: '0.000', status: 'partial' })
    await finishDepositCheckout(tx, plan, session, COMPANY_SCOPE, { actorId: a.actor, saleId, openingId: null,
      method: undefined, usedStoreCredit: false })
  })
  expect((await pg.query('SELECT collected, applied, refunded, credited, sale_id, state FROM service_deposits WHERE id=$1',
    [depositId])).rows).toEqual([{ collected: '2.000', applied: '0.000', refunded: '2.000', credited: '0.000',
    sale_id: null, state: 'settled' }])
})

it('pays the bill with the money the open refund has not claimed and asks for a choice for the rest', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const depositId = randomUUID()
  const refund = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,$4,'staff','bank_transfer',$5,'receipt-1','disabled',now())`,
    [a.tenantId, depositId, a.east, a.actor, a.bank])
    await tx.query("UPDATE service_deposits SET collected=2, state='held', collecting_branch_id=$2 WHERE id=$1",
    [depositId, a.east])
    // The manager approved a refund of 0.500 that waits for its payout.
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,$4,'adjustment','0.500','KWD',$5,$6,$6,
      'Approved partial refund','due')`, [refund, a.tenantId, depositId, randomUUID(), a.east, a.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const saleId = randomUUID()
  const checkout = { appointment: { id, version: 1, depositVersion: 1 }, saleId,
    actorId: a.actor, branchId: a.east, customerId: a.customer, currency: 'KWD', bill: '1.000',
    lines: [{ itemId: a.item, quantity: 1, performers: [{ userId: a.staff, shareBps: 10000 }] }] }
  // The excess of the sale is never paid out on its own: the cashier
  // chooses how it leaves the salon, every time.
  await expect(withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, checkout)))
    .rejects.toThrow('DEPOSIT_EXCESS_REQUIRED')
  const chosen = { ...checkout, appointment: { ...checkout.appointment,
    excess: { method: 'credit' as const, amount: '0.500' } } }
  const plan = await withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, chosen))
  // The 0.500 the refund has claimed is not spent on the invoice, and the
  // 0.500 that is left is paid out with the choice of the cashier.
  expect(plan.plan.applied).toBe(BigInt(1000))
  expect(plan.plan.due).toBe(BigInt(0))
  expect(plan.plan.excess).toBe(BigInt(500))
  await withTenant(session, async tx => {
    await tx.insert(sales).values({ id: saleId, tenantId: a.tenantId, customerId: a.customer, branchId: a.east,
      invoiceNo: randomUUID(), subtotal: '1.000', total: '1.000', paidAmount: '1.000', status: 'partial' })
    await finishDepositCheckout(tx, plan, session, COMPANY_SCOPE, { actorId: a.actor, saleId, openingId: null,
      method: 'credit', usedStoreCredit: false })
  })
  // The refund that was already open keeps its amount, and the excess of the
  // sale became the store credit of the customer: the customer is owed 0.500
  // in total.
  expect((await pg.query('SELECT purpose, amount, state FROM service_deposit_refunds WHERE deposit_id=$1',
    [depositId])).rows).toEqual([
    { purpose: 'adjustment', amount: '0.500', state: 'due' },
  ])
  expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
    .toEqual([{ balance: '0.500' }])
  // The liability counts EVERY open request of the deposit: the money that is
  // promised to the customer is reserved, and none of it may be spent on the
  // next invoice.
  const liability = await withTenant(session, tx => readDepositLiability(tx, plan.deposit!))
  expect({
    remaining: liability.remaining, reserved: liability.reserved, free: liability.free,
  }).toEqual({ remaining: BigInt(500), reserved: BigInt(500), free: BigInt(0) })
  expect((await pg.query('SELECT collected, applied, refunded, credited, refund_reserved, state FROM service_deposits WHERE id=$1',
    [depositId])).rows).toEqual([{ collected: '2.000', applied: '1.000', refunded: '0.000', credited: '0.500',
    refund_reserved: '0.500', state: 'refund_due' }])
})

it('moves converted credit from a historical advance account to the current account', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const current = randomUUID()
  const event = randomUUID()
  await pg.query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'2100','Current advances','liability','payable','KWD')`, [current, a.tenantId])
  await pg.query('UPDATE accounting_settings SET default_advance_received_account_id=$2 WHERE tenant_id=$1',
    [a.tenantId, current])
  await withTenant({ user: { id: a.actor, tenantId: a.tenantId } }, tx => convertDepositCredit(tx, {
    tenantId: a.tenantId, customerId: a.customer, sourceId: randomUUID(), actorId: a.actor, eventId: event,
    amount: '0.500', currency: 'KWD', allocations: [{ accountId: a.advance, amount: '0.500', posted: true }],
    date: new Date().toISOString().slice(0, 10),
  }))
  expect((await pg.query(`SELECT account_id, debit, credit FROM gl_entries WHERE voucher_id=$1 ORDER BY debit DESC`,
    [event])).rows).toEqual([
    { account_id: a.advance, debit: '0.500', credit: '0.000' },
    { account_id: current, debit: '0.000', credit: '0.500' },
  ])
})

it('settles 2.000 of an 8.000 invoice and leaves the full invoice as the commission base', () => {
  expect(planDepositCheckout(BigInt(8000), BigInt(2000), undefined, [])).toEqual({
    applied: BigInt(2000), due: BigInt(6000), excess: BigInt(0),
  })
})

it('requires a fresh, permitted choice for the exact excess', () => {
  const methods = ['credit', 'cash', 'wamd', 'bank_transfer'] as const
  expect(() => planDepositCheckout(BigInt(1500), BigInt(2000), undefined, methods)).toThrow('DEPOSIT_EXCESS_REQUIRED')
  expect(() => planDepositCheckout(BigInt(1500), BigInt(2000), { method: 'credit', amount: BigInt(499) }, methods))
    .toThrow('DEPOSIT_EXCESS_CHANGED')
  for (const method of methods) {
    expect(planDepositCheckout(BigInt(1500), BigInt(2000), { method, amount: BigInt(500) }, methods))
      .toEqual({ applied: BigInt(1500), due: BigInt(0), excess: BigInt(500) })
  }
  expect(() => planDepositCheckout(BigInt(1500), BigInt(2000), { method: 'cash', amount: BigInt(500) }, ['credit']))
    .toThrow('DEPOSIT_EXCESS_METHOD')
})
