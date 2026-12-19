/** @jest-environment node */
import { NextRequest } from 'next/server'
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'
import { GET, POST } from '@/app/api/pos/payment-attempts/route'
import { POST as closeShift } from '@/app/api/pos-opening-entries/[id]/close/route'

const endpoint = 'http://localhost/api/pos/payment-attempts'
const identity = { terminalId: 'POS-1', businessDate: '2026-12-18' }
const request = (body: object) => new NextRequest(endpoint, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const command = (body: object) => POST(request(body))

function scenario(method: 'card' | 'knet' = 'card') {
  const { f, sale, rows } = splitScenario()
  const attemptKey = crypto.randomUUID()
  const shift = f.openings[0]
  function signIn(id: string, role: string) {
    jest.mocked(authWithCompany).mockResolvedValue({
      user: { id, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a', role,
        mode: 'company', isOwner: role === 'owner', businessType: 'retail' },
    } as Awaited<ReturnType<typeof authWithCompany>>)
  }
  signIn(f.cashier, 'owner')
  const reference = crypto.randomUUID()
  const protection = { action: 'protect_payment', operation: 'pos_sale', attemptKey,
    posOpeningEntryId: shift.id, currency: 'KWD', total: '1.250',
    payments: [{ method, amount: '1.250', ...identity }] }
  const evidence = { action: 'record_terminal_evidence', attemptKey, expectedAttemptRevision: 1,
    ...identity, legIndex: 0, currency: 'KWD', actualAmount: '1.250', reference, outcome: 'approved',
    capturedAt: '2026-12-18T12:00:00+03:00' }
  const checkout = {
    attemptKey, posOpeningEntryId: shift.id, warehouseId: f.a1.warehouseId,
    subtotal: '1.250', total: '1.250', amountPaid: '1.250', paymentMethod: method,
    cartItems: [{ itemId: f.a1.line.itemId, name: f.a1.line.itemName, quantity: 1, unitPrice: '1.250', total: '1.250' }],
  }
  return { f, rows, sale, checkout, protection, evidence, shift, signIn, attemptKey, reference }
}

beforeEach(async () => {
  const { f, rows } = splitScenario()
  await rows(`insert into warehouse_stock (tenant_id,warehouse_id,item_id,current_stock)
    values ($1,$2,$3,10) on conflict do nothing`, [f.a.tenantId, f.a1.warehouseId, f.a1.line.itemId])
})

it('protects, approves and settles one sale and stores the server evidence on its payment', async () => {
  const { rows, sale, checkout, protection, evidence, attemptKey, reference } = scenario()
  expect(await (await command(protection)).json()).toMatchObject({ state: 'pending', created: true, attemptRevision: 1 })
  expect(await (await command(protection)).json()).toMatchObject({ state: 'pending', created: false })
  expect((await sale(checkout, attemptKey)).status).toBe(409)
  expect(await (await command(evidence)).json()).toMatchObject({ state: 'approved', attemptRevision: 2 })
  expect(await (await command(evidence)).json()).toMatchObject({ attemptRevision: 2 })
  const response = await sale(checkout, attemptKey)
  const body = await response.json()
  expect({ status: response.status, body }).toMatchObject({ status: 200, body: { id: expect.any(String) } })
  const id = body.id
  expect(await rows('select state,sale_id from pos_payment_attempts where attempt_key=$1', [attemptKey]))
    .toEqual([{ state: 'settled', sale_id: id }])
  expect(await rows('select reference,terminal_id from payments where sale_id=$1', [id]))
    .toEqual([{ reference, terminal_id: identity.terminalId }])
  expect(await (await sale(checkout, attemptKey)).json()).toMatchObject({ id })
  // A sale of a protected attempt carries the key of the attempt as its own
  // key: another key would settle the attempt twice, so it is refused.
  const second = await sale(checkout)
  expect({ status: second.status, body: await second.json() })
    .toMatchObject({ status: 400, body: { code: 'POS_ATTEMPT_TERMS' } })

  const duplicate = crypto.randomUUID()
  expect((await command({ ...protection, attemptKey: duplicate })).status).toBe(200)
  expect((await command({ ...evidence, attemptKey: duplicate })).status).toBe(200)
  expect((await sale({ ...checkout, attemptKey: duplicate }, duplicate)).status).toBe(409)
  expect(await rows('select state,sale_id from pos_payment_attempts where attempt_key=$1', [duplicate]))
    .toEqual([{ state: 'approved', sale_id: null }])
  expect(await rows('select sale_id from payments where reference=$1', [reference])).toEqual([{ sale_id: id }])
})

it('keeps approval on sale refusal, lists it on shift close and allows a manager to resolve it', async () => {
  const { f, sale, checkout, protection, evidence, shift, signIn, attemptKey, reference } = scenario('knet')
  expect((await command(protection)).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)
  const refusal = await sale({ ...checkout, amountPaid: '1.000' }, attemptKey)
  expect(refusal.status).toBe(409)
  expect(await (await GET(new NextRequest(endpoint + '?attemptKey=' + attemptKey))).json()).toMatchObject({
    state: 'approved', saleId: null, results: { 0: { reference, outcome: 'approved' } },
  })
  const close = await closeShift(request({ actualAmounts: [{ paymentMethod: 'cash', amount: '10.000' }] }),
    { params: Promise.resolve({ id: shift.id }) })
  expect({ status: close.status, body: await close.json() }).toMatchObject({ status: 409, body: {
    code: 'POS_PAYMENT_ATTEMPTS_PENDING', paymentAttempts: expect.arrayContaining([{ attemptKey, state: 'approved', amount: '1.250', currency: 'KWD' }]),
  } })
  const decision = {
    action: 'resolve_terminal_payment', attemptKey, expectedAttemptRevision: 2,
    decisionId: crypto.randomUUID(), decision: 'verified_compensated',
    cashReceived: '0', cashReturned: '0', reason: 'Charge reversed', evidenceReference: 'Terminal report',
    terminalResults: [{ ...identity, legIndex: 0, method: 'knet', amount: '1.250', currency: 'KWD',
      reference, result: 'approved', compensation: { kind: 'reversal', currency: 'KWD', amount: '1.250',
        reference: 'reversal-1', originalReference: reference, status: 'confirmed', completedAt: evidence.capturedAt } }],
  }
  signIn(f.cashier, 'cashier')
  expect((await command(decision)).status).toBe(403)
  signIn(f.colleague, 'manager')
  expect(await (await command(decision)).json()).toMatchObject({ state: 'compensated', attemptRevision: 3 })
  expect(await (await command(decision)).json()).toMatchObject({ state: 'compensated', attemptRevision: 3 })
})

it('prices the loyalty redemption before the terminal is charged', async () => {
  const { f, rows, protection } = scenario()
  const belowMinimum = { ...protection, attemptKey: crypto.randomUUID(),
    customerId: f.member.id, loyaltyPointsRedeemed: 99, total: '0.260',
    payments: [{ method: 'card', amount: '0.260', ...identity }] }
  const refused = await command(belowMinimum)
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({ code: 'LOYALTY_BELOW_MINIMUM' })
  // No attempt row: the terminal is never charged for a sale the server refuses.
  expect(await rows('select attempt_key from pos_payment_attempts where attempt_key=$1', [belowMinimum.attemptKey]))
    .toEqual([])

  // The points are worth 1.000 and the cart is worth 1.250: the sale
  // collects 0.250 and the sale route accepts it (its cap is the pre-tip
  // payable of the cart, not the amount that is collected).
  const accepted = { ...protection, attemptKey: crypto.randomUUID(),
    customerId: f.member.id, loyaltyPointsRedeemed: 100, total: '0.250',
    payments: [{ method: 'card', amount: '0.250', ...identity }] }
  expect((await command(accepted)).status).toBe(200)
  expect(await rows('select state from pos_payment_attempts where attempt_key=$1', [accepted.attemptKey]))
    .toEqual([{ state: 'pending' }])

  // More points than the customer owns: the sale route refuses it too.
  const tooMany = { ...protection, attemptKey: crypto.randomUUID(),
    customerId: f.member.id, loyaltyPointsRedeemed: 5000, total: '0.250',
    payments: [{ method: 'card', amount: '0.250', ...identity }] }
  const short = await command(tooMany)
  expect(short.status).toBe(400)
  expect(await short.json()).toMatchObject({ error: 'Insufficient loyalty points' })
  expect(await rows('select attempt_key from pos_payment_attempts where attempt_key=$1', [tooMany.attemptKey]))
    .toEqual([])
})

it('refuses a redemption without a customer before the terminal is charged', async () => {
  const { rows, protection } = scenario()
  const attemptKey = crypto.randomUUID()
  // The terms redeem points without naming the customer: the sale route
  // refuses a redemption without a customer, so the attempt is refused here,
  // before the terminal is charged.
  const refused = await command({ ...protection, attemptKey, loyaltyPointsRedeemed: 100 })
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({ code: 'LOYALTY_CUSTOMER_REQUIRED' })
  // No attempt row: the terminal is never charged for a sale the server refuses.
  expect(await rows('select attempt_key from pos_payment_attempts where attempt_key=$1', [attemptKey]))
    .toEqual([])
})

it('protects the amount due after a deposit in a split tender and records the deposit applied', async () => {
  const { rows, protection } = scenario()
  const attemptKey = crypto.randomUUID()
  const due = { ...protection, attemptKey, total: '0.500', depositApplied: '0.750',
    payments: [{ method: 'cash', amount: '0.200' }, { method: 'card', amount: '0.300', ...identity }] }
  const response = await command(due)
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    state: 'pending', created: true,
    terms: { total: '0.500', depositApplied: '0.750' },
  })
  expect(await rows("select amount, terms->>'depositApplied' as deposit from pos_payment_attempts where attempt_key=$1", [attemptKey]))
    .toEqual([{ amount: '0.500', deposit: '0.750' }])
  // The deposit is money at the decimals of the currency, like the total.
  const invalid = { ...due, attemptKey: crypto.randomUUID(), depositApplied: '0.7500' }
  expect((await command(invalid)).status).toBe(400)
})

it('writes the reference of the terminal, not the one the cashier typed', async () => {
  const { rows, sale, checkout, protection, evidence, reference } = scenario()
  expect((await command(protection)).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)
  const response = await sale({ ...checkout, amountPaid: undefined, paymentMethod: undefined,
    payments: [{ method: 'card', amount: '1.250', reference: 'TYPED-1' }] }, protection.attemptKey)
  expect(response.status).toBe(200)
  const id = (await response.json()).id
  expect(await rows('select reference,terminal_id from payments where sale_id=$1', [id]))
    .toEqual([{ reference, terminal_id: identity.terminalId }])
})

it('accepts a sale paid on two terminals and keeps the terminal of every leg', async () => {
  const { rows, sale, checkout, protection } = scenario()
  const second = { terminalId: 'POS-2', businessDate: '2026-12-19' }
  expect((await command({ ...protection, payments: [
    { method: 'card', amount: '0.500', ...identity },
    { method: 'knet', amount: '0.750', ...second },
  ] })).status).toBe(200)
  const evidence = (legIndex: number, terminal: typeof identity, amount: string, reference: string) => ({
    action: 'record_terminal_evidence', attemptKey: protection.attemptKey,
    expectedAttemptRevision: legIndex + 1, legIndex, ...terminal, currency: 'KWD',
    actualAmount: amount, reference, outcome: 'approved', capturedAt: '2026-12-18T12:00:00+03:00',
  })
  expect((await command(evidence(0, identity, '0.500', 'REF-1'))).status).toBe(200)
  expect((await command(evidence(1, second, '0.750', 'REF-2'))).status).toBe(200)
  const response = await sale({ ...checkout, amountPaid: undefined, paymentMethod: undefined, payments: [
    { method: 'card', amount: '0.500' }, { method: 'knet', amount: '0.750' },
  ] }, protection.attemptKey)
  expect(response.status).toBe(200)
  const id = (await response.json()).id
  expect(await rows('select method,reference,terminal_id from payments where sale_id=$1 order by sort_order', [id]))
    .toEqual([{ method: 'card', reference: 'REF-1', terminal_id: 'POS-1' },
      { method: 'knet', reference: 'REF-2', terminal_id: 'POS-2' }])
})

it('does not read, record or resolve the attempt of another company', async () => {
  const { f, rows, protection, evidence, attemptKey } = scenario()
  expect((await command(protection)).status).toBe(200)
  jest.mocked(authWithCompany).mockResolvedValue({ user: {
    id: f.foreign, tenantId: f.b.tenantId, tenantSlug: 'kitchen-b', role: 'owner',
    mode: 'company', isOwner: true, businessType: 'retail',
  } } as Awaited<ReturnType<typeof authWithCompany>>)
  const read = await GET(new NextRequest(endpoint + '?attemptKey=' + attemptKey))
  expect(read.status).toBe(404)
  expect(await read.json()).toMatchObject({ code: 'POS_ATTEMPT_NOT_FOUND' })
  const recorded = await command(evidence)
  expect(recorded.status).toBe(404)
  expect(await recorded.json()).toMatchObject({ code: 'POS_ATTEMPT_NOT_FOUND' })
  const resolved = await command({ action: 'resolve_terminal_payment', attemptKey,
    expectedAttemptRevision: 1, decisionId: crypto.randomUUID(), decision: 'verified_approved',
    evidenceReference: 'Terminal report', reason: 'Checked the terminal', terminalResults: [] })
  expect(resolved.status).toBe(404)
  expect(await resolved.json()).toMatchObject({ code: 'POS_ATTEMPT_NOT_FOUND' })
  expect(await rows('select state from pos_payment_attempts where attempt_key=$1', [attemptKey]))
    .toEqual([{ state: 'pending' }])
})

it('never sells the snapshot of a refused attempt a second time', async () => {
  const { f, rows, checkout, protection, evidence, attemptKey, reference } = scenario()
  const stock = 'update warehouse_stock set current_stock=$1 where item_id=$2 and warehouse_id=$3'
  // The snapshot cannot be sold yet: the stock of the item is empty.
  await rows(stock, ['0', f.a1.line.itemId, f.a1.warehouseId])
  try {
    expect((await command({ ...protection, sale: checkout })).status).toBe(200)
    expect((await command(evidence)).status).toBe(200)

    const approval = (revision: number) => ({
      action: 'resolve_terminal_payment', attemptKey, expectedAttemptRevision: revision,
      decisionId: crypto.randomUUID(), decision: 'verified_approved',
      evidenceReference: 'Terminal report', reason: 'Checked the terminal',
      terminalResults: [{ ...identity, legIndex: 0, method: 'card', amount: '1.250', currency: 'KWD',
        reference, result: 'approved' }],
    })
    const sales = async () =>
      (await rows('select id from sales where tenant_id=$1 and is_return=false', [f.a.tenantId]))
        .map(row => row.id as string)

    const refused = await command(approval(2))
    expect({ status: refused.status, body: await refused.json() }).toMatchObject({
      status: 409, body: { code: 'POS_ATTEMPT_SALE_REFUSED', sale: { code: 'INSUFFICIENT_STOCK' } },
    })
    expect(await rows('select state,sale_id from pos_payment_attempts where attempt_key=$1', [attemptKey]))
      .toEqual([{ state: 'review', sale_id: null }])
    const before = new Set(await sales())

    // The stock is back: the snapshot could be sold now.
    await rows(stock, ['10', f.a1.line.itemId, f.a1.warehouseId])

    // The manager asks for a review: the attempt stays in review.
    const review = await command({
      action: 'resolve_terminal_payment', attemptKey, expectedAttemptRevision: 3,
      decisionId: crypto.randomUUID(), decision: 'review_required',
      evidenceReference: 'Terminal report', reason: 'Checked the terminal', terminalResults: [],
    })
    expect(review.status).toBe(200)

    // The snapshot was already refused: it is never sold a second time.
    const again = await command(approval(4))
    expect({ status: again.status, body: await again.json() }).toMatchObject({
      status: 409, body: { code: 'POS_ATTEMPT_SALE_REFUSED' },
    })
    expect(await rows('select state,sale_id from pos_payment_attempts where attempt_key=$1', [attemptKey]))
      .toEqual([{ state: 'review', sale_id: null }])
    expect((await sales()).filter(id => !before.has(id))).toEqual([])
  } finally {
    await rows(stock, ['10', f.a1.line.itemId, f.a1.warehouseId])
  }
})
