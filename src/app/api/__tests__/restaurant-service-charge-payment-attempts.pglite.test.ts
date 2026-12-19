/** @jest-environment node */
import { NextRequest } from 'next/server'
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { GET, POST } from '@/app/api/pos/payment-attempts/route'

const endpoint = 'http://localhost/api/pos/payment-attempts'
const identity = { terminalId: 'POS-1', businessDate: '2026-12-18' }
const post = (body: object) => POST(new NextRequest(endpoint, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}))

async function scenario(service = { base: '5.250', amount: '0.656', rateBps: 1250, revision: 2 }) {
  const s = await freshSplitScenario()
  const { f, t7, rows } = s
  await rows(`update restaurant_orders set service_policy_revision=$1, service_rate_bps=$2,
      service_base=$3, service_amount=$4, service_currency='KWD', total=subtotal+$4::numeric where id=$5`,
  [service.revision, service.rateBps, service.base, service.amount, t7.order.id])
  const version = t7.order.updatedAt.toISOString()
  const attemptKey = crypto.randomUUID()
  const shift = f.openings[0]
  const protection = {
    action: 'protect_payment', operation: 'pos_sale', attemptKey,
    posOpeningEntryId: shift.id, currency: 'KWD', total: '5.906',
    payments: [{ method: 'card', amount: '5.906', ...identity }],
    restaurantOrderId: t7.order.id, restaurantOrderVersion: version,
    serviceAmount: service.amount, serviceBase: service.base, serviceRateBps: service.rateBps,
    servicePolicyRevision: String(service.revision),
  }
  return { ...s, orderId: t7.order.id, version, attemptKey, protection, shift }
}

describe('protected payment attempts bound to the accepted service terms', () => {
  it('associates the protected attempt with the order and returns the reference', async () => {
    const { rows, orderId, attemptKey, protection } = await scenario()
    const response = await post(protection)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ state: 'pending', created: true, restaurantOrderId: orderId })
    expect(await rows('select restaurant_order_id, state from pos_payment_attempts where attempt_key=$1', [attemptKey]))
      .toEqual([{ restaurant_order_id: orderId, state: 'pending' }])
    const retry = await post(protection)
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ created: false, restaurantOrderId: orderId })
    const read = await GET(new NextRequest(endpoint + '?attemptKey=' + attemptKey))
    expect(await read.json()).toMatchObject({ restaurantOrderId: orderId, state: 'pending' })
  })

  it('blocks competing keys until the active attempt closes', async () => {
    const { rows, protection, attemptKey, orderId } = await scenario()
    expect((await post(protection)).status).toBe(200)
    const other = { ...protection, attemptKey: crypto.randomUUID() }
    for (const state of ['pending', 'review', 'approved']) {
      await rows('update pos_payment_attempts set state=$1 where attempt_key=$2', [state, attemptKey])
      const conflict = await post(other)
      expect(conflict.status).toBe(409)
      expect(await conflict.json()).toMatchObject({ code: 'PAYMENT_VERIFICATION_PENDING' })
      expect(await (await post(protection)).json()).toMatchObject({ created: false, state, attemptKey })
    }
    expect(await rows('select attempt_key from pos_payment_attempts where restaurant_order_id=$1', [orderId]))
      .toEqual([{ attempt_key: attemptKey }])
    await rows("update pos_payment_attempts set state='compensated' where attempt_key=$1", [attemptKey])
    expect(await (await post(other)).json()).toMatchObject({ created: true })
  })

  it('rejects a wrong protected or snapshot total before collection', async () => {
    const { rows, orderId, protection } = await scenario()
    for (const total of ['5.250', '5.907']) {
      const payments = [{ method: 'knet', amount: total, ...identity }]
      expect((await post({ ...protection, total, payments })).status).toBe(409)
      expect((await post({ ...protection, sale: { restaurantOrderId: orderId, total } })).status).toBe(409)
    }
    expect(await rows('select attempt_key from pos_payment_attempts where restaurant_order_id=$1', [orderId])).toEqual([])
  })

  it('protects only the service-inclusive total after replacing a tip', async () => {
    const { order, rows, orderId, protection, version } = await scenario()
    const first = await order({ expectedUpdatedAt: version, tipAmount: '0.250' })
    expect(first.status).toBe(200)
    const edited = await order({ expectedUpdatedAt: (await first.json()).updatedAt, tipAmount: '0.500' })
    expect(edited.status).toBe(200)
    const bill = await edited.json()
    expect(bill).toMatchObject({ serviceAmount: '0.656', tipAmount: '0.500', total: '6.406' })
    expect(await rows('select total, service_amount from restaurant_orders where id=$1', [orderId]))
      .toEqual([{ total: '6.406', service_amount: '0.656' }])
    const protect = (total: string) => post({
      ...protection, restaurantOrderVersion: bill.updatedAt, tipAmount: bill.tipAmount, total,
      payments: [{ method: 'card', amount: total, ...identity }],
    })
    expect((await protect('5.750')).status).toBe(409)
    expect((await protect('6.406')).status).toBe(200)
  })

  it('deducts the server-priced redemption once before protection', async () => {
    const { f, rows, orderId, protection } = await scenario()
    await rows('update restaurant_orders set customer_id=$1 where id=$2', [f.member.id, orderId])
    const protect = (total: string) => post({
      ...protection, customerId: f.member.id, loyaltyPointsRedeemed: 500, total,
      payments: [{ method: 'card', amount: total, ...identity }],
    })
    expect((await protect('0.905')).status).toBe(409)
    expect((await protect('0.906')).status).toBe(200)
  })

  it('refuses a different order version and changed service terms', async () => {
    const { rows, orderId, protection } = await scenario()
    expect((await post({ ...protection, attemptKey: crypto.randomUUID(),
      restaurantOrderVersion: '2020-01-01T00:00:00.000Z' })).status).toBe(409)
    for (const changed of [
      { serviceAmount: '0.500' },
      { serviceBase: '9.999' },
      { serviceRateBps: 1000 },
      { servicePolicyRevision: '3' },
      { serviceRemovalId: crypto.randomUUID() },
    ]) {
      const response = await post({ ...protection, attemptKey: crypto.randomUUID(), ...changed })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'POS_ATTEMPT_TERMS' })
    }
    expect(await rows('select attempt_key from pos_payment_attempts where restaurant_order_id=$1', [orderId])).toEqual([])
    const legacy = await post({ ...protection, attemptKey: crypto.randomUUID(), serviceAmount: undefined })
    expect(legacy.status).toBe(400)
    expect(await legacy.json()).toMatchObject({ code: 'POS_ATTEMPT_TERMS' })
  })

  it('refuses a positive service amount for an order without a snapshot or a non dine-in order', async () => {
    const { f, protection, shift } = await scenario()
    const id = f.a1.order.id
    const response = await post({
      ...protection, attemptKey: crypto.randomUUID(), restaurantOrderId: id,
      restaurantOrderVersion: undefined, serviceAmount: '0.156',
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })
    expect((await post({
      ...protection, attemptKey: crypto.randomUUID(), restaurantOrderId: id,
      restaurantOrderVersion: undefined, serviceAmount: undefined, posOpeningEntryId: shift.id,
      total: '1.250', payments: [{ method: 'card', amount: '1.250', ...identity }],
    })).status).toBe(200)
  })

  it('refuses an order of another company or branch and a closed bill', async () => {
    const { rows, f, protection } = await scenario()
    const foreign = await post({ ...protection, attemptKey: crypto.randomUUID(),
      restaurantOrderId: f.b1.order.id, restaurantOrderVersion: undefined })
    expect(foreign.status).toBe(400)
    const closed = await rows('select id from restaurant_orders where tenant_id=$1 and branch_id=$2 limit 1',
      [f.a.tenantId, f.a1.branchId])
    expect(closed.length).toBeGreaterThan(0)
    await rows('update restaurant_orders set status=$1 where id=$2', ['cancelled', protection.restaurantOrderId])
    const refused = await post({ ...protection, attemptKey: crypto.randomUUID(), restaurantOrderVersion: undefined })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'POS_ATTEMPT_TERMS' })
  })
})
