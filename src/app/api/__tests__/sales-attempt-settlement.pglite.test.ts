/** @jest-environment node */

/**
 * Station 3.4 (attempt-backed sales): the sale of a protected terminal attempt.
 *
 * - the Idempotency-Key of an attempt-backed sale has to BE the attemptKey: a
 *   different key would settle the same attempt twice;
 * - an attempt that is already settled answers with the sale it settled, the
 *   way a recovered settlement of a split part does, instead of a refusal.
 */

import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'

const identity = { terminalId: 'POS-1', businessDate: '2026-12-18' }

beforeEach(async () => {
  const { f, rows } = splitScenario()
  await rows(`insert into warehouse_stock (tenant_id,warehouse_id,item_id,current_stock)
    values ($1,$2,$3,10) on conflict do nothing`, [f.a.tenantId, f.a1.warehouseId, f.a1.line.itemId])
})

function scenario() {
  const { f, sale, rows } = splitScenario()
  const attemptKey = crypto.randomUUID()
  const shift = f.openings[0]
  const reference = crypto.randomUUID()

  jest.mocked(authWithCompany).mockResolvedValue({
    user: { id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a', role: 'owner',
      mode: 'company', isOwner: true, businessType: 'retail' },
  } as Awaited<ReturnType<typeof authWithCompany>>)

  const terms = {
    action: 'protect_payment', operation: 'pos_sale', attemptKey,
    posOpeningEntryId: shift.id, currency: 'KWD', total: '1.250',
    creditAmount: '0', loyaltyPointsRedeemed: 0,
    payments: [{ method: 'card', amount: '1.250', ...identity }],
  }
  const results = { evidence: { 0: { outcome: 'approved', reference, actualAmount: '1.250', currency: 'KWD' } } }

  const checkout = {
    attemptKey, posOpeningEntryId: shift.id, warehouseId: f.a1.warehouseId,
    subtotal: '1.250', total: '1.250', amountPaid: '1.250', paymentMethod: 'card',
    cartItems: [{ itemId: f.a1.line.itemId, name: f.a1.line.itemName, quantity: 1, unitPrice: '1.250', total: '1.250' }],
  }

  async function approve() {
    await rows(
      `insert into pos_payment_attempts (tenant_id,branch_id,attempt_key,actor,terms,amount,currency,state,results)
       values ($1,$2,$3,$4,$5::jsonb,$6,$7,'approved',$8::jsonb)`,
      [f.a.tenantId, f.a1.branchId, attemptKey, f.cashier, JSON.stringify(terms), '1.250', 'KWD', JSON.stringify(results)],
    )
  }

  const saleCount = async () =>
    (await rows('select id from sales where tenant_id=$1 and is_return=false', [f.a.tenantId])).length

  return { f, sale, rows, attemptKey, shift, checkout, approve, saleCount }
}

it('refuses an attempt-backed sale whose Idempotency-Key is not the attempt key', async () => {
  const { sale, checkout, attemptKey, approve, saleCount, rows } = scenario()
  await approve()

  const response = await sale(checkout, crypto.randomUUID())
  expect({ status: response.status, body: await response.json() }).toMatchObject({
    status: 400, body: { code: 'POS_ATTEMPT_TERMS' },
  })
  // Nothing was written and the attempt is still waiting for its sale.
  expect(await saleCount()).toBe(0)
  expect(await rows('select state,sale_id from pos_payment_attempts where attempt_key=$1', [attemptKey]))
    .toEqual([{ state: 'approved', sale_id: null }])
})

it('answers with the sale the attempt already settled instead of refusing', async () => {
  const { sale, rows, checkout, attemptKey, approve, saleCount } = scenario()
  await approve()

  const first = await sale(checkout, attemptKey)
  const firstBody = await first.json()
  expect({ status: first.status, body: firstBody }).toMatchObject({ status: 200 })
  const id = firstBody.id as string
  expect(await rows('select state,sale_id from pos_payment_attempts where attempt_key=$1', [attemptKey]))
    .toEqual([{ state: 'settled', sale_id: id }])

  // The record of the key is gone (a retry after the record was cleaned up):
  // the attempt is settled, so the sale it settled is the answer.
  await rows('delete from idempotency_keys where key=$1', [attemptKey])
  const again = await sale(checkout, attemptKey)
  expect({ status: again.status, body: await again.json() }).toMatchObject({ status: 200, body: { id } })
  expect(await saleCount()).toBe(1)
})
