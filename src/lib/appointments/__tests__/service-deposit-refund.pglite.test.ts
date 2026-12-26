/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { pg, login, request } from '../booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '../booking/test-support/fixtures'
import { seedDepositTenants } from '../test-support/service-deposit'
import { POST as cancel } from '@/app/api/service-appointments/[id]/status/route'
import { PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { GET as queue } from '@/app/api/service-appointments/deposit-refunds/route'
import { POST as select } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirm } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'
import { POST as reconcile } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/reconcile/route'
import { withTenant } from '@/lib/db'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'

const onlineProviders = { online_myfatoorah: 'myfatoorah', online_tap: 'tap', online_upayments: 'upayments' } as const
const receiptSources = ['cash', 'knet', 'card', 'wamd', 'bank_transfer',
  'online_myfatoorah', 'online_tap', 'online_upayments'] as const
const payoutMethods = ['cash', 'wamd', 'bank_transfer'] as const

async function refundFixture(source: typeof receiptSources[number] = 'cash') {
  const { eligible: a } = await seedDepositTenants(pg.query.bind(pg))
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query('UPDATE items SET selling_price = 8 WHERE id = $1', [a.item])
  await pg.query("UPDATE tenants SET salon_wamd_mobile = '+96512345678' WHERE id=$1", [a.tenantId])
  await pg.query("UPDATE customers SET mobile_phone='+96550000001' WHERE id=$1", [a.customer])
  await pg.query(`INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id)
    VALUES ($1,'Card','bank','card',$2),($1,'KNET','bank','knet',$2)`, [a.tenantId, a.bank])
  login(a)
  const params = Promise.resolve({ id })
  expect((await agree(request('PUT', { amount: '2', expectedAppointmentVersion: 1 }, randomUUID()), { params })).status).toBe(201)
  if (source === 'online_myfatoorah' || source === 'online_tap' || source === 'online_upayments') {
    await pg.transaction(async tx => {
      const gateway = randomUUID()
      const [deposit] = (await tx.query<{ id: string }>('SELECT id FROM service_deposits WHERE appointment_id=$1', [id])).rows
      await tx.query(`INSERT INTO gateway_transactions (id, tenant_id, owner_scope, provider, connection_id, order_ref,
        amount, currency, status, period_months, deposit_id, deposit_branch_id, deposit_expires_at,
        provider_transaction_id, succeeded_at)
        VALUES ($1::uuid,$2,'tenant',$5,'fixture',$1::uuid::text,2,'KWD','success',NULL,$3,$4,
          now()+interval '15 minutes',$1::uuid::text,now())`,
      [gateway, a.tenantId, deposit.id, a.east, onlineProviders[source]])
      await tx.query(`INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id, kind, amount,
        currency, branch_id, actor_kind, method, gateway_transaction_id, advance_account_id, tender_account_id,
        posting_state, occurred_at)
        VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,'gateway','online',$4,$5,$6,'posted',now())`,
      [a.tenantId, deposit.id, a.east, gateway, a.advance, a.bank])
      await tx.query("UPDATE service_deposits SET state='held', collected=2, collecting_branch_id=$2, version=2 WHERE id=$1",
        [deposit.id, a.east])
    })
  } else expect((await collect(request('POST', {
    method: source, amount: '2', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
    ...(source === 'wamd' || source === 'bank_transfer'
      ? { reference: 'incoming-payment', confirmed: true, ...(source === 'wamd' && { salonMobile: '+96512345678' }) }
      : { openingId: a.register.openingId, profileId: a.register.profileId }),
  }, randomUUID()), { params })).status).toBe(200)
  const key = randomUUID()
  const cancelRequest = () => cancel(request('POST', {
    action: 'cancel', expectedVersion: 1, reason: 'Customer request',
  }, key), { params })
  expect((await cancelRequest()).status).toBe(200)
  expect((await cancelRequest()).status).toBe(200)
  const list = (await (await queue(request('GET', undefined, undefined, { branchId: a.east }))).json()).rows
  expect(list).toHaveLength(1)
  expect(list[0]).toMatchObject({ amount: '2.000', state: 'due' })
  return { a, id, refundId: list[0].id as string }
}

it.each(receiptSources.flatMap(source => payoutMethods.map(method => [source, method] as const)))('pays the full %s liability once by %s', async (source, method) => {
  const { a, id, refundId } = await refundFixture(source)
  const params = Promise.resolve({ id, refundId })
  await pg.query("UPDATE users SET role = 'cashier' WHERE id = $1", [a.actor])
  const destination = method === 'wamd' ? { destination: '+96550000001' }
    : method === 'bank_transfer' ? { destination: 'GB82WEST12345698765432' } : {}
  const claim = await select(request('POST', { method, amount: '2', version: 1, ...destination }, randomUUID()), { params })
  expect(claim.status).toBe(200)
  const response = JSON.stringify(await claim.json())
  expect(response).not.toContain('12345678')
  expect(response).not.toContain('50000001')
  if (destination.destination) expect(response).not.toContain(destination.destination)
  const key = randomUUID()
  const payout = { version: 2, reference: 'payout-voucher', confirmed: true,
    ...(method === 'cash' ? { openingId: a.register.openingId, profileId: a.register.profileId } : {}) }
  expect((await confirm(request('POST', payout, key), { params })).status).toBe(200)
  expect((await confirm(request('POST', payout, key), { params })).status).toBe(200)
  expect((await confirm(request('POST', payout, randomUUID()), { params })).status).toBe(409)
  expect((await pg.query("SELECT amount,method FROM service_deposit_events WHERE tenant_id=$1 AND kind='refund'",
    [a.tenantId])).rows).toEqual([{ amount: '2.000', method }])
  expect((await pg.query(`SELECT sum(debit) AS debit, sum(credit) AS credit, count(*)::int AS legs FROM gl_entries
    WHERE tenant_id=$1 AND voucher_id IN (SELECT id FROM service_deposit_events WHERE refund_id=$2 AND kind='refund')`,
  [a.tenantId, refundId])).rows).toEqual([{ debit: '2.000', credit: '2.000', legs: 2 }])
  expect((await pg.query('SELECT state FROM service_deposits WHERE appointment_id=$1', [id])).rows).toEqual([{ state: 'settled' }])
  await withTenant({ user: { tenantId: a.tenantId, id: a.actor } }, async tx => {
    const entry = await loadShiftDrawerEntry(tx, a.tenantId, a.register.openingId)
    const drawer = await computeShiftDrawerSummary({ db: tx, tenantId: a.tenantId, entry: entry!, currency: 'KWD' })
    expect(drawer.expectedCash).toBe(`${20 + (source === 'cash' ? 2 : 0) - (method === 'cash' ? 2 : 0)}.000`)
  })
})

it('rejects provider payout methods without creating an instruction', async () => {
  const { id, refundId } = await refundFixture('online_tap')
  const params = Promise.resolve({ id, refundId })
  for (const method of ['provider', 'online', 'myfatoorah', 'tap', 'upayments']) {
    const response = await select(request('POST', { method, amount: '2', version: 1 }, randomUUID()), { params })
    const { code } = await response.json()
    expect({ method, status: response.status, code }).toEqual({ method, status: 400, code: 'INVALID_INPUT' })
  }
  expect((await pg.query('SELECT id FROM service_deposit_refund_instructions WHERE refund_id=$1', [refundId])).rows)
    .toEqual([])
})

it('shows the combined open refund total of the deposit on every request of the queue', async () => {
  const { eligible: a } = await seedDepositTenants(pg.query.bind(pg))
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  login(a)
  const depositId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',2,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,$4,'staff','bank_transfer',$5,'receipt-1','disabled',now())`,
    [a.tenantId, depositId, a.east, a.actor, a.bank])
    await tx.query("UPDATE service_deposits SET state='held',collected=2,collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
    // Two requests of the same deposit wait for their payout.
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,$4,'adjustment','1.500','KWD',$5,$6,$6,
      'Approved partial refund','due')`, [randomUUID(), a.tenantId, depositId, randomUUID(), a.east, a.actor])
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,$4,'adjustment','0.500','KWD',$5,$6,$6,
      'Approved partial refund','due')`, [randomUUID(), a.tenantId, depositId, randomUUID(), a.east, a.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  const list = (await (await queue(request('GET', undefined, undefined, { branchId: a.east }))).json())
    .rows as { amount: string; openTotal: string }[]
  expect(list).toHaveLength(2)
  // Every request of the queue carries the whole money the salon still owes
  // on the deposit, not only the money of its own request.
  expect(list.map(row => row.amount).sort()).toEqual(['0.500', '1.500'])
  expect(list.map(row => row.openTotal).sort()).toEqual(['2.000', '2.000'])
})

it('preserves uncertainty and replaces a claim only with nonpayment proof', async () => {
  const { a, id, refundId } = await refundFixture()
  const params = Promise.resolve({ id, refundId })
  expect((await select(request('POST', { method: 'wamd', amount: '2.001', version: 1,
    destination: '+96550000001' }, randomUUID()), { params })).status).toBe(422)
  expect((await select(request('POST', { method: 'wamd', amount: '2', version: 1,
    destination: '+96550000001' }, randomUUID()), { params })).status).toBe(200)
  expect((await reconcile(request('POST', { version: 2, outcome: 'unknown', reference: 'bank investigating' },
    randomUUID()), { params })).status).toBe(200)
  expect((await reconcile(request('POST', { version: 3, outcome: 'unpaid', reference: 'bank confirmed no payout' },
    randomUUID()), { params })).status).toBe(200)
  const queueBody = await (await queue(request('GET', undefined, undefined, { branchId: a.east }))).json()
  expect(queueBody.rows).toHaveLength(1)
  expect(queueBody.rows[0]).toMatchObject({ amount: '2.000', state: 'due' })
  expect(queueBody.rows[0].id).not.toBe(refundId)
  // Station 4.11 (Carbon round 5, finding 5): the request that replaces the
  // refused one NAMES it, so a writer that refuses two payouts with a single
  // replacement is refused by the database.
  const requestRow = (await pg.query('SELECT inserted_xact FROM service_deposit_refunds WHERE id=$1', [refundId]))
    .rows[0] as { inserted_xact: string }
  const replacementRow = (await pg.query('SELECT state, replaces_refund_id, inserted_xact FROM service_deposit_refunds WHERE id=$1',
    [queueBody.rows[0].id])).rows[0] as { state: string; replaces_refund_id: string | null; inserted_xact: string }
  expect(replacementRow).toMatchObject({ state: 'due', replaces_refund_id: refundId })
  expect(replacementRow.inserted_xact).not.toBe(requestRow.inserted_xact)
})

it('carries the approver of an adjustment into the request that replaces a refused payout', async () => {
  const { eligible: a } = await seedDepositTenants(pg.query.bind(pg))
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-03' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query('UPDATE items SET selling_price = 8 WHERE id = $1', [a.item])
  login(a)
  const params = Promise.resolve({ id })
  expect((await agree(request('PUT', { amount: '2', expectedAppointmentVersion: 1 }, randomUUID()), { params })).status).toBe(201)
  expect((await collect(request('POST', {
    method: 'cash', amount: '2', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
    openingId: a.register.openingId, profileId: a.register.profileId,
  }, randomUUID()), { params })).status).toBe(200)
  const refundId = randomUUID()
  const approver = a.otherStaff
  await pg.transaction(async tx => {
    const [deposit] = (await tx.query<{ id: string }>('SELECT id FROM service_deposits WHERE appointment_id=$1', [id])).rows
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,$4,'adjustment','1.000','KWD',$5,$6,$7,
      'Approved partial refund','due')`,
    [refundId, a.tenantId, deposit.id, randomUUID(), a.east, a.actor, approver])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [deposit.id])
  })
  const refundParams = Promise.resolve({ id, refundId })
  expect((await select(request('POST', { version: 1, method: 'bank_transfer', amount: '1',
    destination: 'GB82WEST12345698765432' }, randomUUID()), { params: refundParams })).status).toBe(200)
  expect((await reconcile(request('POST', { version: 2, outcome: 'unknown', reference: 'bank investigating' },
    randomUUID()), { params: refundParams })).status).toBe(200)
  expect((await reconcile(request('POST', { version: 3, outcome: 'unpaid', reference: 'bank confirmed no payout' },
    randomUUID()), { params: refundParams })).status).toBe(200)
  // The request that replaces the refused payout keeps the approval of the
  // adjustment: the database refuses an adjustment that names no approver.
  const replacement = (await pg.query(
    'SELECT id, state, purpose, approved_by FROM service_deposit_refunds WHERE replaces_refund_id=$1',
    [refundId])).rows as { id: string; state: string; purpose: string; approved_by: string }[]
  expect(replacement).toHaveLength(1)
  expect(replacement[0]).toMatchObject({ state: 'due', purpose: 'adjustment', approved_by: approver })
  const replacementId = replacement[0].id
  const nextParams = Promise.resolve({ id, refundId: replacementId })
  expect((await select(request('POST', { version: 1, method: 'cash', amount: '1' },
    randomUUID()), { params: nextParams })).status).toBe(200)
  expect((await confirm(request('POST', { version: 2, reference: 'cash-proof', confirmed: true,
    openingId: a.register.openingId, profileId: a.register.profileId }, randomUUID()), { params: nextParams })).status).toBe(200)
  expect((await pg.query('SELECT state FROM service_deposit_refund_instructions WHERE refund_id=$1', [refundId])).rows)
    .toEqual([{ state: 'rejected' }])
  expect((await pg.query('SELECT state, method FROM service_deposit_refund_instructions WHERE refund_id=$1',
    [replacementId])).rows).toEqual([{ state: 'confirmed', method: 'cash' }])
  expect((await pg.query("SELECT amount, method FROM service_deposit_events WHERE refund_id=$1 AND kind='refund'",
    [replacementId])).rows).toEqual([{ amount: '1.000', method: 'cash' }])
}, 60000)

it('keeps a cash claim due when the collecting branch drawer is closed or short', async () => {
  const { a, id, refundId } = await refundFixture()
  const params = Promise.resolve({ id, refundId })
  expect((await select(request('POST', { method: 'cash', amount: '2', version: 1 }, randomUUID()), { params })).status).toBe(200)
  await pg.query("UPDATE pos_opening_entries SET status='closed' WHERE id=$1", [a.register.openingId])
  const pay = (openingId: string) => confirm(request('POST', {
    version: 2, reference: 'cash-proof', confirmed: true, openingId, profileId: a.register.profileId,
  }, randomUUID()), { params })
  expect((await pay(a.register.openingId)).status).toBe(409)
  const next = randomUUID()
  await pg.query(`INSERT INTO pos_opening_entries (id,tenant_id,branch_id,pos_profile_id,warehouse_id,user_id,entry_number)
      SELECT $2,tenant_id,branch_id,pos_profile_id,warehouse_id,user_id,'empty-drawer'
      FROM pos_opening_entries WHERE id=$1`, [a.register.openingId, next])
  const insufficient = await pay(next)
  expect(insufficient.status).toBe(422)
  expect(await insufficient.json()).toMatchObject({ code: 'DEPOSIT_DRAWER_SHORT' })
  expect((await pg.query("SELECT id FROM service_deposit_events WHERE refund_id=$1 AND kind='refund'", [refundId])).rows).toEqual([])
  expect((await pg.query('SELECT state FROM service_deposit_refund_instructions WHERE refund_id=$1', [refundId])).rows)
    .toEqual([{ state: 'selected' }])
})
