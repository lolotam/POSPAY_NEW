/** @jest-environment node */

/**
 * Station 3.4 (ordinary terminal attempts): the decision of a manager.
 *
 * - a verified approval creates the sale of the snapshot the attempt protected
 *   and settles the attempt, so the shift can be closed;
 * - an attempt whose terms carry no snapshot cannot be verified as approved;
 * - a snapshot that can no longer be sold sends the attempt back to review,
 *   where only review_required and verified_compensated remain.
 */

import { NextRequest } from 'next/server'
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'
import { POST } from '@/app/api/pos/payment-attempts/route'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as closeShift } from '@/app/api/pos-opening-entries/[id]/close/route'

const endpoint = 'http://localhost/api/pos/payment-attempts'
const identity = { terminalId: 'POS-1', businessDate: '2026-12-18' }
const command = (body: object) => POST(new NextRequest(endpoint, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}))

beforeEach(async () => {
  const { f, rows } = splitScenario()
  await rows(`insert into warehouse_stock (tenant_id,warehouse_id,item_id,current_stock)
    values ($1,$2,$3,10) on conflict do nothing`, [f.a.tenantId, f.a1.warehouseId, f.a1.line.itemId])
})

function scenario() {
  const { f, rows } = splitScenario()
  const attemptKey = crypto.randomUUID()
  const shift = f.openings[0]
  const reference = crypto.randomUUID()

  function signIn(id: string, role: string) {
    jest.mocked(authWithCompany).mockResolvedValue({
      user: { id, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a', role,
        mode: 'company', isOwner: role === 'owner', businessType: 'retail' },
    } as Awaited<ReturnType<typeof authWithCompany>>)
  }
  signIn(f.cashier, 'owner')

  const protection = { action: 'protect_payment', operation: 'pos_sale', attemptKey,
    posOpeningEntryId: shift.id, currency: 'KWD', total: '1.250',
    payments: [{ method: 'card', amount: '1.250', ...identity }] }
  const evidence = { action: 'record_terminal_evidence', attemptKey, expectedAttemptRevision: 1,
    ...identity, legIndex: 0, currency: 'KWD', actualAmount: '1.250', reference, outcome: 'approved',
    capturedAt: '2026-12-18T12:00:00+03:00' }
  const checkout = {
    attemptKey, posOpeningEntryId: shift.id, warehouseId: f.a1.warehouseId,
    subtotal: '1.250', total: '1.250', amountPaid: '1.250', paymentMethod: 'card',
    cartItems: [{ itemId: f.a1.line.itemId, name: f.a1.line.itemName, quantity: 1, unitPrice: '1.250', total: '1.250' }],
  }
  const approval = (revision = 2) => ({
    action: 'resolve_terminal_payment', attemptKey, expectedAttemptRevision: revision,
    decisionId: crypto.randomUUID(), decision: 'verified_approved',
    evidenceReference: 'Terminal report', reason: 'Checked the terminal',
    terminalResults: [{ ...identity, legIndex: 0, method: 'card', amount: '1.250', currency: 'KWD',
      reference, result: 'approved' }],
  })
  const compensation = (revision = 3) => ({
    action: 'resolve_terminal_payment', attemptKey, expectedAttemptRevision: revision,
    decisionId: crypto.randomUUID(), decision: 'verified_compensated',
    cashReceived: '0', cashReturned: '0', reason: 'Charge reversed', evidenceReference: 'Terminal report',
    terminalResults: [{ ...identity, legIndex: 0, method: 'card', amount: '1.250', currency: 'KWD',
      reference, result: 'approved', compensation: { kind: 'reversal', currency: 'KWD', amount: '1.250',
        reference: 'reversal-1', originalReference: reference, status: 'confirmed',
        completedAt: evidence.capturedAt } }],
  })
  const state = async () =>
    (await rows('select state,sale_id from pos_payment_attempts where attempt_key=$1', [attemptKey]))[0]
  const sales = async () =>
    (await rows('select id from sales where tenant_id=$1 and is_return=false', [f.a.tenantId]))
      .map(row => row.id as string)
  const close = () => closeShift(new NextRequest('http://localhost/api/pos-opening-entries/x/close', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actualAmounts: [{ paymentMethod: 'cash', amount: '10.000' }] }),
  }), { params: Promise.resolve({ id: shift.id }) })

  return { f, rows, shift, attemptKey, reference, signIn, protection, evidence, checkout,
    approval, compensation, state, sales, close }
}

it('sends the attempt back to review when the snapshot can no longer be sold', async () => {
  const { rows, attemptKey, protection, evidence, checkout, approval, compensation, state, sales, close } = scenario()
  const before = new Set(await sales())
  // The snapshot cannot be sold: it collects less than the total the terminal charged.
  expect((await command({ ...protection, sale: { ...checkout, amountPaid: '1.000' } })).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)

  const refused = await command(approval())
  expect({ status: refused.status, body: await refused.json() }).toMatchObject({
    status: 409, body: { code: 'POS_ATTEMPT_SALE_REFUSED' },
  })
  expect(await state()).toEqual({ state: 'review', sale_id: null })
  expect((await sales()).filter(id => !before.has(id))).toEqual([])

  // The snapshot is never sold a second time.
  const again = await command(approval())
  expect({ status: again.status, body: await again.json() }).toMatchObject({
    status: 409, body: { code: 'POS_ATTEMPT_SALE_REFUSED' },
  })
  expect((await sales()).filter(id => !before.has(id))).toEqual([])

  // The shift stays blocked while the attempt is open...
  const blocked = await close()
  expect({ status: blocked.status, body: await blocked.json() }).toMatchObject({
    status: 409, body: { code: 'POS_PAYMENT_ATTEMPTS_PENDING' },
  })
  // ...and the compensation is the way out.
  const resolved = await command(compensation())
  expect({ status: resolved.status, body: await resolved.json() })
    .toMatchObject({ status: 200, body: { state: 'compensated' } })
  expect(await state()).toEqual({ state: 'compensated', sale_id: null })
  expect(await rows('select attempt_key from pos_payment_attempts where attempt_key=$1', [attemptKey])).toHaveLength(1)

  // The shift closes: the attempt of this shift is no longer open.
  const closed = await close()
  const closedBody = await closed.json()
  expect((closedBody.paymentAttempts ?? []).map((row: { attemptKey: string }) => row.attemptKey))
    .not.toContain(attemptKey)
  expect(closedBody.code).not.toBe('POS_PAYMENT_ATTEMPTS_PENDING')
})

it('creates the sale of the protected snapshot and settles the attempt', async () => {
  const { f, rows, reference, signIn, protection, evidence, checkout,
    approval, state, sales } = scenario()
  const before = new Set(await sales())
  expect((await command({ ...protection, sale: checkout })).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)

  // The manager of the company settles the attempt of the cashier.
  signIn(f.colleague, 'manager')
  const decision = approval()
  const response = await command(decision)
  const body = await response.json()
  expect({ status: response.status, body }).toMatchObject({ status: 200, body: { state: 'settled' } })

  const created = (await sales()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)
  expect(body.saleId).toBe(created[0])
  expect(await state()).toEqual({ state: 'settled', sale_id: created[0] })
  // The payment carries the reference of the terminal, the proof of the charge.
  expect(await rows('select reference,terminal_id from payments where sale_id=$1', [created[0]]))
    .toEqual([{ reference, terminal_id: identity.terminalId }])

  // The invoice and its payment belong to the cashier who owns the shift and
  // the attempt, not to the manager who settled it: the report of the sales by
  // staff must not credit the manager for the sale of the cashier.
  expect(await rows('select created_by from sales where id=$1', [created[0]]))
    .toEqual([{ created_by: f.cashier }])
  expect(await rows('select received_by from payments where sale_id=$1', [created[0]]))
    .toEqual([{ received_by: f.cashier }])

  // The very same decision again is a replay: the sale is settled once.
  expect((await command(decision)).status).toBe(200)
  expect((await sales()).filter(id => !before.has(id))).toHaveLength(1)
})

it('answers the cashier with the settled sale when he sends the attempt again', async () => {
  const { f, attemptKey, signIn, protection, evidence, checkout, approval, state, sales } = scenario()
  const before = new Set(await sales())
  expect((await command({ ...protection, sale: checkout })).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)

  // A manager settles the attempt of the cashier from his own session: the key
  // of the attempt is written by the manager, and the attempt is settled.
  signIn(f.colleague, 'manager')
  expect((await command(approval())).status).toBe(200)
  const created = (await sales()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)
  expect(await state()).toEqual({ state: 'settled', sale_id: created[0] })

  // The cashier sends the very same checkout again from his own device, with
  // the key of the attempt. He is answered with the sale that was settled: the
  // screen of the cashier is not locked on the attempt for ever, and the sale
  // is not created a second time.
  signIn(f.cashier, 'owner')
  const response = await createSale(new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attemptKey },
    body: JSON.stringify({ ...checkout, attemptKey }),
  }))
  expect(response.status).toBe(200)
  expect((await response.json()).id).toBe(created[0])
  expect((await sales()).filter(id => !before.has(id))).toHaveLength(1)
  expect(await state()).toEqual({ state: 'settled', sale_id: created[0] })
})

it('refuses a verified approval when the terms carry no snapshot', async () => {
  const { protection, evidence, approval, state, sales } = scenario()
  const before = new Set(await sales())
  expect((await command(protection)).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)

  const response = await command(approval())
  expect({ status: response.status, body: await response.json() }).toMatchObject({
    status: 409, body: { code: 'POS_ATTEMPT_SALE_SNAPSHOT_MISSING' },
  })
  expect(await state()).toEqual({ state: 'approved', sale_id: null })
  expect((await sales()).filter(id => !before.has(id))).toEqual([])
})

