/** @jest-environment node */
import { NextRequest } from 'next/server'
import { accepted, decide, delivery, destination, read, submit, type Delivery } from '@/lib/db/test-support/accepted-delivery'
import { f, pay, pg, PUT, request } from '@/lib/db/test-support/kitchen-settlement'
import { POST as protect } from '../pos/payment-attempts/route'
import { PUT as correct } from '../restaurant-orders/[id]/items/[itemId]/route'
import { POST as split } from '../restaurant-orders/[id]/split/route'
import { POST as settleSale } from '../sales/route'

function edit(body: Delivery, changes: object) {
  const id = body.restaurantOrderId
  return PUT(request('restaurant-orders/' + id, 'PUT', { expectedUpdatedAt: body.expectedUpdatedAt, ...changes }),
    { params: Promise.resolve({ id }) })
}

function quantity(body: Delivery, value: number) {
  const id = body.restaurantOrderId
  const itemId = body.cartItems[0].restaurantOrderItemId
  return correct(request('restaurant-orders/' + id + '/items/' + itemId, 'PUT',
    { expectedUpdatedAt: body.expectedUpdatedAt, quantity: value }), { params: Promise.resolve({ id, itemId }) })
}

it.each([true, false])('submits one portion with explicit send %s and settlement', async explicit => {
  const body = await accepted()
  if (explicit) {
    const first = await read(await submit(body))
    expect(first.sentQuantity).toBe(1)
    body.expectedUpdatedAt = first.order.updatedAt
    expect(await read(await submit(body))).toMatchObject({ batch: null, sentQuantity: 0 })
  }
  await read(await pay(body))
  expect((await pg.query(`select count(distinct k.id)::int n,sum(i.submitted_quantity)::int qty
    from kitchen_orders k join kitchen_order_items i on i.kitchen_order_id=k.id
    where k.restaurant_order_id=$1`, [body.restaurantOrderId])).rows).toEqual([{ n: 1, qty: 1 }])
})

it('rolls back a changed split quote including acceptance and audit', async () => {
  const body = await delivery()
  const id = body.restaurantOrderId
  const post = (data: object) => split(request('restaurant-orders/' + id + '/split', 'POST', {
    expectedUpdatedAt: body.expectedUpdatedAt, mode: 'equal', partCount: 2, ...data,
  }), { params: Promise.resolve({ id }) })
  const preview = await read(await post({ action: 'preview' }))
  expect(preview.combinedTotal).toBe('6.750')
  await pg.query('update restaurant_delivery_areas set fee=1.250 where id=$1', [destination.areaId])
  expect((await post({ action: 'confirm', previewDigest: preview.previewDigest })).status).toBe(409)
  expect((await pg.query('select delivery_policy_state from restaurant_orders where id=$1', [id])).rows)
    .toEqual([{ delivery_policy_state: 'draft' }])
  expect((await pg.query('select id from restaurant_bill_parts where order_id=$1', [id])).rows).toEqual([])
  expect((await pg.query("select id from activity_logs where entity_id=$1 and entity_type='restaurant_order'", [id])).rows).toEqual([])
})

it('checks additional portions even when the price stays zero', async () => {
  const body = await accepted()
  await pg.query('update restaurant_order_items set unit_price=0 where order_id=$1', [body.restaurantOrderId])
  jest.setSystemTime(Date.parse('2026-12-20T19:30Z'))
  expect((await quantity(body, 2)).status).toBe(409)
  expect((await pg.query('select quantity from restaurant_order_items where order_id=$1',
    [body.restaurantOrderId])).rows).toEqual([{ quantity: 1 }])
})

it('keeps a free charge on reduction after closing', async () => {
  await pg.query('update restaurant_delivery_areas set free_delivery_from=8 where id=$1', [destination.areaId])
  const body = await delivery()
  await pg.query('update restaurant_order_items set quantity=2 where order_id=$1', [body.restaurantOrderId])
  body.expectedUpdatedAt = (await read(await decide(body))).updatedAt
  jest.setSystemTime(Date.parse('2026-12-20T20:10Z'))
  expect(await read(await quantity(body, 1))).toMatchObject({ deliveryFee: '0.000', total: '6.000' })
})

it('requires review before replacing a changed tariff and destination', async () => {
  const body = await accepted()
  await pg.query('update restaurant_delivery_areas set fee=1.250 where id=$1', [destination.areaId])
  expect((await edit(body, { deliveryAddress: 'Block 4' })).status).toBe(409)
  expect(await read(await decide(body, { ...destination, address: 'Block 4' }))).toMatchObject({
    deliveryDecisionRevision: 2, deliveryFee: '1.250', deliveryAddress: 'Block 4',
  })
})

function attempt(id: string) {
  return protect(request('pos/payment-attempts', 'POST', {
    action: 'protect_payment', operation: 'pos_sale', attemptKey: crypto.randomUUID(),
    posOpeningEntryId: f.openings[0].id, currency: 'KWD', total: '6.750',
    payments: [{ method: 'knet', amount: '6.750', terminalId: 'POS-1', businessDate: '2026-12-20' }],
    sale: { restaurantOrderId: id },
  }))
}

it('protects the pending terminal amount from edits and a second collection', async () => {
  const body = await accepted()
  await read(await attempt(body.restaurantOrderId))
  expect((await attempt(body.restaurantOrderId)).status).toBe(409)
  expect((await quantity(body, 2)).status).toBe(409)
  expect((await edit(body, { deliveryAddress: 'Block 3' })).status).toBe(409)
  expect((await pay(body)).status).toBe(409)
})

it('refuses terminal initiation for missing, foreign and unconfirmed orders', async () => {
  for (const id of [crypto.randomUUID(), f.b1.order.id, f.a2.order.id,
    (await delivery()).restaurantOrderId, (await delivery('unclassified')).restaurantOrderId]) {
    expect((await attempt(id)).ok).toBe(false)
  }
})

function topLevelAttempt(id: string, attemptKey: string) {
  return protect(request('pos/payment-attempts', 'POST', {
    action: 'protect_payment',
    operation: 'pos_sale',
    attemptKey,
    posOpeningEntryId: f.openings[0].id,
    currency: 'KWD',
    total: '6.750',
    payments: [{ method: 'knet', amount: '6.750', terminalId: 'POS-1', businessDate: '2026-12-20' }],
    restaurantOrderId: id,
    sale: { total: '6.750' },
  }))
}

it('enforces delivery guards and settles once for a payment attempt with top-level restaurantOrderId only', async () => {
  const draftOrder = await delivery()
  const draftRes = await topLevelAttempt(draftOrder.restaurantOrderId, crypto.randomUUID())
  expect(draftRes.status).toBe(409)
  expect(await draftRes.json()).toMatchObject({ code: 'DELIVERY_NOT_CONFIRMED' })

  const order = await accepted()
  const attemptKey = crypto.randomUUID()
  const created = await read(await topLevelAttempt(order.restaurantOrderId, attemptKey)) as {
    state: string
    attemptRevision: number
    restaurantOrderId?: string
    terms: { sale?: Record<string, unknown> }
  }
  expect(created).toMatchObject({
    state: 'pending',
    attemptRevision: 1,
    restaurantOrderId: order.restaurantOrderId,
  })
  expect(created.terms.sale).not.toHaveProperty('restaurantOrderId')

  const blockedEdit = await edit(order, { deliveryAddress: 'Block 3' })
  expect(blockedEdit.status).toBe(409)
  expect(await blockedEdit.json()).toMatchObject({ code: 'PAYMENT_VERIFICATION_PENDING' })

  const approved = await read(await protect(request('pos/payment-attempts', 'POST', {
    action: 'record_terminal_evidence',
    attemptKey,
    expectedAttemptRevision: created.attemptRevision,
    terminalId: 'POS-1',
    businessDate: '2026-12-20',
    legIndex: 0,
    currency: 'KWD',
    actualAmount: '6.750',
    reference: crypto.randomUUID(),
    outcome: 'approved',
    capturedAt: '2026-12-20T19:29:00.000Z',
  }))) as { state: string; attemptRevision: number }
  expect(approved).toMatchObject({ state: 'approved', attemptRevision: 2 })

  const settlementPayload = {
    ...order,
    attemptKey,
    payments: [{ method: 'knet', amount: '6.750' }],
  }
  const saleRequest = () => new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': attemptKey },
    body: JSON.stringify(settlementPayload),
  })

  const first = await settleSale(saleRequest())
  const firstBody = await first.json() as { id?: string; code?: string }
  expect([200, 201]).toContain(first.status)
  expect(firstBody.code).not.toBe('POS_ATTEMPT_TERMS')
  expect(typeof firstBody.id).toBe('string')

  const second = await settleSale(saleRequest())
  const secondBody = await second.json() as { id?: string }
  expect(second.status === 409 || ([200, 201].includes(second.status) && secondBody.id === firstBody.id)).toBe(true)

  expect((await pg.query<{ id: string }>(
    'select id from sales where tenant_id=$1 and restaurant_order_id=$2',
    [f.a.tenantId, order.restaurantOrderId],
  )).rows).toHaveLength(1)
  expect((await pg.query<{ state: string; sale_id: string | null }>(
    'select state, sale_id from pos_payment_attempts where attempt_key=$1',
    [attemptKey],
  )).rows).toEqual([{ state: 'settled', sale_id: firstBody.id }])
}, 30_000)

it('accepts an uppercase top-level restaurantOrderId through protection, edit blocking, approval, and settlement', async () => {
  const order = await accepted()
  const upperOrderId = order.restaurantOrderId.toUpperCase()
  const attemptKey = crypto.randomUUID()

  const created = await read(await topLevelAttempt(upperOrderId, attemptKey)) as {
    state: string
    attemptRevision: number
    restaurantOrderId?: string
    terms: { sale?: Record<string, unknown> }
  }
  expect(created).toMatchObject({
    state: 'pending',
    attemptRevision: 1,
    restaurantOrderId: order.restaurantOrderId,
  })
  expect(created.terms.sale).not.toHaveProperty('restaurantOrderId')

  const blockedEdit = await edit(order, { deliveryAddress: 'Block 3' })
  expect(blockedEdit.status).toBe(409)
  expect(await blockedEdit.json()).toMatchObject({ code: 'PAYMENT_VERIFICATION_PENDING' })

  const approved = await read(await protect(request('pos/payment-attempts', 'POST', {
    action: 'record_terminal_evidence',
    attemptKey,
    expectedAttemptRevision: created.attemptRevision,
    terminalId: 'POS-1',
    businessDate: '2026-12-20',
    legIndex: 0,
    currency: 'KWD',
    actualAmount: '6.750',
    reference: crypto.randomUUID(),
    outcome: 'approved',
    capturedAt: '2026-12-20T19:29:00.000Z',
  }))) as { state: string; attemptRevision: number }
  expect(approved).toMatchObject({ state: 'approved', attemptRevision: 2 })

  const settlementPayload = {
    ...order,
    restaurantOrderId: upperOrderId,
    attemptKey,
    payments: [{ method: 'knet', amount: '6.750' }],
  }
  const saleRequest = () => new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': attemptKey },
    body: JSON.stringify(settlementPayload),
  })

  const first = await settleSale(saleRequest())
  const firstBody = await first.json() as { id?: string; code?: string }
  expect(firstBody.code).not.toBe('POS_ATTEMPT_TERMS')
  expect(first.status).toBe(200)
  expect(typeof firstBody.id).toBe('string')

  const second = await settleSale(saleRequest())
  const secondBody = await second.json() as { id?: string }
  expect(second.status === 409 || (second.status === 200 && secondBody.id === firstBody.id)).toBe(true)

  expect((await pg.query<{ id: string }>(
    'select id from sales where tenant_id=$1 and restaurant_order_id=$2',
    [f.a.tenantId, order.restaurantOrderId],
  )).rows).toHaveLength(1)
  expect((await pg.query<{ state: string; sale_id: string | null }>(
    'select state, sale_id from pos_payment_attempts where attempt_key=$1',
    [attemptKey],
  )).rows).toEqual([{ state: 'settled', sale_id: firstBody.id }])
}, 30_000)

it('settles a legacy delivery attempt whose terms carry an uppercase order id', async () => {
  const order = await accepted()
  const upperOrderId = order.restaurantOrderId.toUpperCase()
  const attemptKey = crypto.randomUUID()
  const legacyTerms = {
    action: 'protect_payment',
    operation: 'pos_sale',
    attemptKey,
    posOpeningEntryId: f.openings[0].id,
    currency: 'KWD',
    total: '6.750',
    depositApplied: '0',
    creditAmount: '0',
    tipAmount: '0',
    loyaltyPointsRedeemed: 0,
    payments: [{ method: 'knet', amount: '6.750', terminalId: 'POS-1', businessDate: '2026-12-20' }],
    sale: { restaurantOrderId: upperOrderId },
  }
  await pg.query(
    `insert into pos_payment_attempts
       (tenant_id, branch_id, attempt_key, actor, terms, amount, currency, state, restaurant_order_id)
     values ($1, $2, $3, $4, $5::jsonb, '6.750', 'KWD', 'pending', null)`,
    [f.a.tenantId, f.a1.branchId, attemptKey, f.cashier, JSON.stringify(legacyTerms)],
  )
  expect((await pg.query<{ restaurant_order_id: string | null; legacy_order_id: string | null }>(
    `select restaurant_order_id, terms #>> '{sale,restaurantOrderId}' as legacy_order_id
     from pos_payment_attempts
     where tenant_id = $1 and attempt_key = $2`,
    [f.a.tenantId, attemptKey],
  )).rows).toEqual([{ restaurant_order_id: null, legacy_order_id: upperOrderId }])

  const blockedEdit = await edit(order, { deliveryAddress: 'Block 3' })
  expect(blockedEdit.status).toBe(409)
  expect(await blockedEdit.json()).toMatchObject({ code: 'PAYMENT_VERIFICATION_PENDING' })

  const approved = await read(await protect(request('pos/payment-attempts', 'POST', {
    action: 'record_terminal_evidence',
    attemptKey,
    expectedAttemptRevision: 1,
    terminalId: 'POS-1',
    businessDate: '2026-12-20',
    legIndex: 0,
    currency: 'KWD',
    actualAmount: '6.750',
    reference: crypto.randomUUID(),
    outcome: 'approved',
    capturedAt: '2026-12-20T19:29:00.000Z',
  }))) as { state: string; attemptRevision: number }
  expect(approved).toMatchObject({ state: 'approved', attemptRevision: 2 })

  const settlementPayload = {
    ...order,
    restaurantOrderId: upperOrderId,
    attemptKey,
    payments: [{ method: 'knet', amount: '6.750' }],
  }
  const saleRequest = () => new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': attemptKey },
    body: JSON.stringify(settlementPayload),
  })

  const first = await settleSale(saleRequest())
  const firstBody = await first.json() as { id?: string; code?: string }
  expect(firstBody.code).not.toBe('POS_ATTEMPT_TERMS')
  expect(first.status).toBe(200)
  expect(typeof firstBody.id).toBe('string')

  const second = await settleSale(saleRequest())
  const secondBody = await second.json() as { id?: string }
  expect(second.status === 409 || (second.status === 200 && secondBody.id === firstBody.id)).toBe(true)

  expect((await pg.query<{ id: string }>(
    'select id from sales where tenant_id=$1 and restaurant_order_id=$2',
    [f.a.tenantId, order.restaurantOrderId],
  )).rows).toHaveLength(1)
  expect((await pg.query<{ state: string; sale_id: string | null }>(
    'select state, sale_id from pos_payment_attempts where attempt_key=$1',
    [attemptKey],
  )).rows).toEqual([{ state: 'settled', sale_id: firstBody.id }])
}, 30_000)
