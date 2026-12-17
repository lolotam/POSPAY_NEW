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
  expect((await sale(checkout)).status).toBe(409)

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
  const refusal = await sale({ ...checkout, amountPaid: '1.000' })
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
