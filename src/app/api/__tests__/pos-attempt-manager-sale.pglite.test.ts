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
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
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

// ─────────────────────────────────────────────────────────────────────
// Fix round 3 (P3): a manager who may resolve an attempt (manageSales) but
// may NOT create a sale (createSales).
// ─────────────────────────────────────────────────────────────────────

it('refuses a verified approval with a 403 when the manager may not create a sale', async () => {
  const { f, signIn, protection, evidence, checkout, approval, state, sales } = scenario()
  const before = new Set(await sales())
  expect((await command({ ...protection, sale: checkout })).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)

  // The company took `createSales` away from the manager role: he may still
  // resolve an attempt, and the sale of the snapshot would be refused by
  // POST /api/sales with a 403.
  registerPermissionOverrides({
    getPermissionOverride: (_tenantId, role, permission) =>
      role === 'manager' && permission === 'createSales' ? false : undefined,
    getCustomRolePermission: () => undefined,
    getCustomRoleBaseRole: () => undefined,
  })
  try {
    signIn(f.colleague, 'manager')
    const response = await command(approval())
    expect({ status: response.status, body: await response.json() }).toMatchObject({
      status: 403, body: { error: 'Insufficient permissions' },
    })
  } finally {
    resetPermissionOverrides()
  }

  // The decision never reached the attempt, so it never waits for a sale
  // that can never be created: the answer is the 403 itself, not a 502 that
  // hides it, and no sale was written.
  expect((await state()).sale_id).toBeNull()
  expect((await sales()).filter(id => !before.has(id))).toEqual([])
})

// ─────────────────────────────────────────────────────────────────────
// Fix round 3 (P1-2): the answer of an attempt that is already settled.
// ─────────────────────────────────────────────────────────────────────

/** The body the cashier sends again with the key of the attempt. */
const retryRequest = (attemptKey: string, body: object) => new NextRequest('http://localhost/api/sales', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attemptKey },
  body: JSON.stringify({ ...body, attemptKey }),
})

it('refuses a retry of a settled attempt that carries another request', async () => {
  const { f, attemptKey, signIn, protection, evidence, checkout, approval, state, sales } = scenario()
  const before = new Set(await sales())
  expect((await command({ ...protection, sale: checkout })).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)
  signIn(f.colleague, 'manager')
  expect((await command(approval())).status).toBe(200)
  const created = (await sales()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)

  // The cashier sends the key of the settled attempt with another cart: the
  // key belongs to the request that settled the attempt, so this is another
  // request and it is refused (422) instead of being answered with the sale.
  signIn(f.cashier, 'owner')
  const response = await createSale(retryRequest(attemptKey, {
    ...checkout, subtotal: '500.000', total: '500.000', amountPaid: '500.000',
  }))
  expect(response.status).toBe(422)
  expect((await sales()).filter(id => !before.has(id))).toHaveLength(1)
  expect(await state()).toEqual({ state: 'settled', sale_id: created[0] })
})

it('refuses a retry of a settled attempt when the membership of the cashier was revoked', async () => {
  const { f, rows, attemptKey, signIn, protection, evidence, checkout, approval, state, sales } = scenario()
  const before = new Set(await sales())

  // The cashier signs in with an account of this company.
  const [account] = await rows(
    `insert into accounts(email,password_hash,full_name) values ($1,'fixture','Cashier account') returning id`,
    [`cashier-${crypto.randomUUID()}@example.test`],
  )
  await rows('update users set account_id=$1 where id=$2', [account.id, f.cashier])
  await rows(
    `insert into account_tenants(account_id,tenant_id,role,is_active) values ($1,$2,'owner',true)`,
    [account.id, f.a.tenantId],
  )

  expect((await command({ ...protection, sale: checkout })).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)
  signIn(f.colleague, 'manager')
  expect((await command(approval())).status).toBe(200)
  const created = (await sales()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)

  // The owner switches the membership of the cashier off after the sale was
  // settled: the retry of that key is refused (403), it is never answered
  // with the sale of a person who is no longer a member of the company.
  await rows('update account_tenants set is_active=false where account_id=$1 and tenant_id=$2',
    [account.id, f.a.tenantId])

  signIn(f.cashier, 'owner')
  const response = await createSale(retryRequest(attemptKey, checkout))
  expect(response.status).toBe(403)
  expect((await sales()).filter(id => !before.has(id))).toHaveLength(1)
  expect(await state()).toEqual({ state: 'settled', sale_id: created[0] })

  // The account of this test is not the account of the next one.
  await rows('update users set account_id=null where id=$1', [f.cashier])
  await rows('delete from account_tenants where account_id=$1', [account.id])
  await rows('delete from accounts where id=$1', [account.id])
})

it('refuses the settled attempt of another branch to a person of another branch', async () => {
  const { f, attemptKey, signIn, protection, evidence, checkout, approval, state, sales } = scenario()
  const before = new Set(await sales())
  expect((await command({ ...protection, sale: checkout })).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)
  signIn(f.colleague, 'manager')
  expect((await command(approval())).status).toBe(200)
  const created = (await sales()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)

  // The check of the application is proved without the RLS policies of the
  // branch (the connection is not switched to the app role): the row of the
  // attempt is visible to the connection, and the route itself has to refuse
  // it. A person scoped to another branch never reads the sale of this one.
  const role = process.env.DATABASE_APP_ROLE
  delete process.env.DATABASE_APP_ROLE
  try {
    signIn(f.otherBranch, 'manager')
    const response = await createSale(retryRequest(attemptKey, checkout))
    expect(response.status).toBe(403)
  } finally {
    if (role === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = role
  }
  expect((await sales()).filter(id => !before.has(id))).toHaveLength(1)
  expect(await state()).toEqual({ state: 'settled', sale_id: created[0] })
})

it('answers a retry of a settled attempt with the gift cards its sale issued', async () => {
  const { f, rows, attemptKey, signIn, protection, evidence, checkout, approval, state, sales } = scenario()
  const before = new Set(await sales())
  expect((await command({ ...protection, sale: checkout })).status).toBe(200)
  expect((await command(evidence)).status).toBe(200)
  signIn(f.colleague, 'manager')
  expect((await command(approval())).status).toBe(200)
  const created = (await sales()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)

  // The sale issued a gift card, and the row of the key of the first answer
  // is gone (the answer of the first request was lost with its key).
  await rows(
    `insert into gift_cards(tenant_id,card_number,initial_balance,current_balance,status,purchase_sale_id)
     values ($1,'GC-0001','5.000','5.000','active',$2)`,
    [f.a.tenantId, created[0]],
  )
  await rows('delete from idempotency_keys where key=$1', [attemptKey])

  // The retry is answered from the attempt itself, and the answer carries the
  // numbers of the gift cards the sale issued: the cashier never loses them.
  signIn(f.cashier, 'owner')
  const response = await createSale(retryRequest(attemptKey, checkout))
  expect(response.status).toBe(200)
  const body = await response.json()
  expect(body.id).toBe(created[0])
  expect(body.generatedGiftCards).toEqual([{ cardNumber: 'GC-0001', balance: 5 }])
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

