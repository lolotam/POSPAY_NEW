/** @jest-environment node */
import { NextRequest } from 'next/server'
import { addMoney, subMoney, sumMoney } from '@/lib/money'
import { bill, drawer, f, pay, pg, PUT as updateOrder, request, unchanged } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { capturePrintContext, createPrintFormatting } from '@/lib/print/print-context'
import { receiptDocument } from '@/lib/print/saved-receipt'
import { GET as getShift } from '../pos-opening-entries/[id]/route'
import { GET as getDailySummary } from '../pos-daily-summary/route'
import { POST as postSale } from '../sales/route'
import { GET as getSale, PUT as voidSale } from '../sales/[id]/route'

let accounts: Awaited<ReturnType<typeof ledger>>['accounts']
const deliveryRevenue = crypto.randomUUID()
const otherIncome = crypto.randomUUID()

beforeAll(async () => {
  const seeded = await ledger({ pg, a: f.a }, true)
  accounts = seeded.accounts
  await pg.query(`insert into chart_of_accounts
    (id, tenant_id, account_number, name, root_type, account_type)
    values ($1, $3, '4130', 'Delivery Revenue', 'income', 'income_account'),
           ($2, $3, '4300', 'Other Income', 'income', 'income_account')`,
  [deliveryRevenue, otherIncome, f.a.tenantId])
})

async function deliveryBill() {
  const body = await bill()
  const { rows: [order] } = await pg.query<{ updated_at: Date }>(`
    update restaurant_orders set order_type='delivery', delivery_status='pending',
      delivery_fee=0.750, subtotal=2.500, total=2.500
    where id=$1 returning updated_at AT TIME ZONE 'UTC' AS updated_at`, [body.restaurantOrderId])
  const [line] = body.cartItems
  await pg.query('update restaurant_order_items set quantity=2 where id=$1', [line.restaurantOrderItemId])
  return {
    ...body,
    orderType: 'delivery',
    expectedUpdatedAt: order.updated_at.toISOString(),
    cartItems: [{ ...line, quantity: 2, total: '2.500' }],
    subtotal: '2.500',
    total: '3.250',
    payments: [{ method: 'cash', amount: '5.000' }],
  }
}

async function payDeliveryBill(body: Awaited<ReturnType<typeof deliveryBill>>, feeIncluded: boolean) {
  if (feeIncluded) return pay(body)

  // Reproduce a pre-deploy invoice with no recorded fee and a positive fee on the order.
  const { rows: [order] } = await pg.query<{ updated_at: Date }>(`
    update restaurant_orders set delivery_fee=0 where id=$1 returning updated_at AT TIME ZONE 'UTC' AS updated_at`,
  [body.restaurantOrderId])
  const response = await pay({ ...body, total: body.subtotal, expectedUpdatedAt: order.updated_at.toISOString() })
  await pg.query('update sales set delivery_fee_charged=null where restaurant_order_id=$1', [body.restaurantOrderId])
  await pg.query('update restaurant_orders set delivery_fee=0.750 where id=$1', [body.restaurantOrderId])
  return response
}

async function expectedCash() {
  const id = f.openings[0].id
  const response = await getShift(new NextRequest(`http://localhost/api/pos-opening-entries/${id}`),
    { params: Promise.resolve({ id }) })
  expect(response.status).toBe(200)
  return (await response.json()).paymentMethodBreakdown.expectedAmounts.cash
}

async function returnDeliveryUnit(body: Awaited<ReturnType<typeof deliveryBill>>, id: string, customerId?: string) {
  const { rows: [line] } = await pg.query<{ id: string }>('select id from sale_items where sale_id=$1', [id])
  const returned = await pay({
    warehouseId: body.warehouseId,
    posOpeningEntryId: body.posOpeningEntryId,
    isReturn: true,
    returnAgainst: id,
    customerId,
    refundMethod: 'cash',
    refundAmount: body.total,
    subtotal: '1.250',
    discount: '0.000',
    tax: '0.000',
    total: '1.250',
    cartItems: [{ itemId: body.cartItems[0].itemId, originalSaleItemId: line.id,
      name: 'Hummus', quantity: -1, unitPrice: '1.250' }],
  })
  expect(returned.status).toBe(200)
  const { id: returnId } = await returned.json() as { id: string }
  return returnId
}

describe.each(['0.000', '0.001', '0.500', '0.750', '1.001'])('delivery KWD %s', fee => {
  it.each(['cash', 'mixed', 'change', 'refund'])('reconciles %s once', async kind => {
    const body = await deliveryBill()
    await pg.query(`update restaurant_orders set delivery_policy_state='manual',delivery_accepted_at=now(),
      delivery_decision_revision=1,delivery_fee=$2 where id=$1`, [body.restaurantOrderId, fee])
    const total = addMoney(body.subtotal, fee, 'KWD')
    const payments = kind === 'mixed'
      ? [{ method: 'cash', amount: subMoney(total, '1', 'KWD') },
        { method: 'card', amount: '1.000', reference: 'CARD-1' }]
      : [{ method: 'cash', amount: kind === 'change' ? addMoney(total, '1', 'KWD') : total }]
    const key = crypto.randomUUID()
    const issue = () => postSale(new NextRequest('http://localhost/api/sales', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ ...body, total, payments }),
    }))
    const first = await issue()
    expect(first.status).toBe(200)
    const { id } = await first.json()
    expect(await (await issue()).json()).toMatchObject({ id })
    expect((await pg.query(`select total,delivery_fee_charged,coalesce(change_amount,0.000) change
      from sales where restaurant_order_id=$1`, [body.restaurantOrderId])).rows)
      .toEqual([{ total, delivery_fee_charged: fee, change: kind === 'change' ? '1.000' : '0.000' }])
    expect((await pg.query('select sum(coalesce(applied_amount,amount)) paid from payments where sale_id=$1', [id])).rows)
      .toEqual([{ paid: total }])
    expect((await pg.query("select credit from gl_entries where voucher_id=$1 and remarks='Delivery fee revenue'",
      [id])).rows).toEqual(fee === '0.000' ? [] : [{ credit: fee }])
    const detail = await getSale(new NextRequest('http://localhost/api/sales/' + id), { params: Promise.resolve({ id }) })
    expect(await detail.json()).toMatchObject({ restaurantDeliveryFee: fee })
    if (kind === 'refund') {
      const firstReturn = await returnDeliveryUnit({ ...body, total }, id)
      const lastReturn = await returnDeliveryUnit({ ...body, total }, id)
      expect((await pg.query('select delivery_fee_charged from sales where id=$1', [firstReturn])).rows)
        .toEqual([{ delivery_fee_charged: null }])
      expect((await pg.query('select amount from refunds where sale_id=$1', [lastReturn])).rows)
        .toEqual([{ amount: addMoney('1.250', fee, 'KWD') }])
    }
  })
})

it.each(['pos', 'drawer'] as const)('balances the %s delivery voucher and keeps the fee in shift cash', async (writer) => {
  const body = await deliveryBill()
  const settle = writer === 'pos' ? pay : drawer
  const cashBefore = await expectedCash()

  const short = await settle({ ...body, payments: [{ method: 'cash', amount: '2.500' }] })
  expect(short.status).toBe(400)
  expect(await short.json()).toMatchObject({ code: 'TENDERS_DO_NOT_COVER' })

  const response = await settle(body)
  expect(response.status).toBe(200)
  const { rows: [sale] } = await pg.query<{ id: string }>(`
    select id, total, change_amount, delivery_fee_charged from sales where restaurant_order_id=$1`, [body.restaurantOrderId])
  expect(sale).toMatchObject({ total: '3.250', change_amount: '1.750', delivery_fee_charged: '0.750' })
  expect((await pg.query('select total from sale_items where sale_id=$1', [sale.id])).rows)
    .toEqual([{ total: '2.500' }])
  expect((await pg.query('select amount, applied_amount from payments where sale_id=$1', [sale.id])).rows)
    .toEqual([{ amount: '5.000', applied_amount: '3.250' }])
  expect((await pg.query(`select sum(debit)=sum(credit) as balanced from gl_entries where voucher_id=$1`,
    [sale.id])).rows).toEqual([{ balanced: true }])
  expect((await pg.query(`select debit, credit from gl_entries where voucher_id=$1 and account_id=$2`,
    [sale.id, deliveryRevenue])).rows).toEqual([{ debit: '0.000', credit: '0.750' }])
  expect((await pg.query(`select sum(debit) as debit, sum(credit) as credit from gl_entries
    where voucher_id=$1 and account_id=$2`, [sale.id, accounts.receivable])).rows)
    .toEqual([{ debit: '3.250', credit: '3.250' }])
  expect(await expectedCash()).toBe(cashBefore + 3.250)
})

it.each([
  ['pre-deploy', false, '2.500', '1.250'],
  ['new', true, '3.250', '2.000'],
  ['loyalty', true, '2.750', '1.500'],
] as const)('shows and refunds only a charged fee for a %s delivery sale', async (shape, feeIncluded, total, finalRefund) => {
  let body = await deliveryBill()
  let customerId: string | undefined
  if (shape === 'loyalty') {
    const { tenantId } = f.a
    customerId = crypto.randomUUID()
    await pg.query(`insert into customers (id, tenant_id, name, loyalty_points)
      values ($1, $2, 'Delivery loyalty customer', 100)`, [customerId, tenantId])
    await pg.query(`insert into loyalty_programs (tenant_id, name, conversion_factor, status, min_redemption_points)
      values ($1, 'Delivery loyalty', 0.0100, 'active', 0)`, [tenantId])
    const { rows: [order] } = await pg.query<{ updated_at: Date }>(`
      update restaurant_orders set customer_id=$1 where id=$2 returning updated_at AT TIME ZONE 'UTC' AS updated_at`,
    [customerId, body.restaurantOrderId])
    body = { ...body, total, expectedUpdatedAt: order.updated_at.toISOString() }
  }
  const response = shape === 'loyalty'
    ? await pay({ ...body, customerId, loyaltyPointsRedeemed: 50 })
    : await payDeliveryBill(body, feeIncluded)
  expect(response.status).toBe(200)
  const { id } = await response.json()
  expect((await pg.query('select total, delivery_fee_charged from sales where id=$1', [id])).rows)
    .toEqual([{ total, delivery_fee_charged: feeIncluded ? '0.750' : null }])
  if (feeIncluded) {
    await pg.query('update restaurant_orders set delivery_fee=0 where id=$1', [body.restaurantOrderId])
  }
  const detail = await getSale(new NextRequest(`http://localhost/api/sales/${id}`),
    { params: Promise.resolve({ id }) })
  expect(detail.status).toBe(200)
  const savedSale = await detail.json()
  expect(savedSale.restaurantDeliveryFee).toBe(feeIncluded ? '0.750' : undefined)
  const { html } = receiptDocument(savedSale, {
    locale: 'en', copy: true, fallbackCurrency: 'KWD', t: key => key,
    formatting: createPrintFormatting(capturePrintContext()),
  }, new Map())
  expect(html.includes('service.deliveryFee')).toBe(feeIncluded)

  const refundRows = async (saleId: string) =>
    (await pg.query('select amount, method from refunds where sale_id=$1', [saleId])).rows
  const feeRows = async (saleId: string) =>
    (await pg.query('select debit, credit from gl_entries where voucher_id=$1 and account_id=$2',
      [saleId, deliveryRevenue])).rows
  expect(await feeRows(id)).toEqual(feeIncluded ? [{ debit: '0.000', credit: '0.750' }] : [])

  const partial = await returnDeliveryUnit(body, id, customerId)
  expect(await refundRows(partial)).toEqual([{ amount: '1.250', method: 'cash' }])
  expect(await feeRows(partial)).toEqual([])

  const final = await returnDeliveryUnit(body, id, customerId)
  expect(await refundRows(final)).toEqual([{ amount: finalRefund, method: 'cash' }])
  expect(await feeRows(final)).toEqual(feeIncluded ? [{ debit: '0.750', credit: '0.000' }] : [])
})

it.each(['4300', 'default income', 'missing'] as const)('resolves the delivery fee account with 4130 absent: %s', async (fallback) => {
  const tenantId = f.a.tenantId
  await pg.query("update chart_of_accounts set account_number='41300' where id=$1", [deliveryRevenue])
  try {
    if (fallback !== '4300') {
      await pg.query("update chart_of_accounts set account_number='43000' where id=$1", [otherIncome])
    }
    if (fallback === 'missing') {
      await pg.query('update accounting_settings set default_income_account_id=null where tenant_id=$1', [tenantId])
    }
    const body = await deliveryBill()
    const saleRequest = request('sales', 'POST', body)
    saleRequest.headers.set('X-PosPay-Error-Contract', '1')
    const journalCount = async () =>
      (await pg.query('select count(*) from gl_entries where tenant_id=$1', [tenantId])).rows
    const journalBefore = fallback === 'missing' ? await journalCount() : undefined
    const response = await postSale(saleRequest)
    if (fallback === 'missing') {
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({
        code: 'GL_ACCOUNTS_MISSING',
        error: expect.stringContaining('missing Sales Revenue account'),
      })
      await unchanged(body.restaurantOrderId)
      expect(await journalCount()).toEqual(journalBefore)
    } else {
      expect(response.status).toBe(200)
      const { id } = await response.json()
      expect((await pg.query(`select account_id, credit from gl_entries
        where voucher_id=$1 and remarks='Delivery fee revenue'`, [id])).rows).toEqual([{
        account_id: fallback === '4300' ? otherIncome : accounts.income,
        credit: '0.750',
      }])
    }
  } finally {
    await pg.query("update chart_of_accounts set account_number='4130' where id=$1", [deliveryRevenue])
    await pg.query("update chart_of_accounts set account_number='4300' where id=$1", [otherIncome])
    await pg.query('update accounting_settings set default_income_account_id=$1 where tenant_id=$2',
      [accounts.income, tenantId])
  }
})

it.each([
  ['pre-deploy', false],
  ['new', true],
] as const)('reverses only the posted delivery fee when voiding a %s sale', async (_shape, feeIncluded) => {
  const paid = await payDeliveryBill(await deliveryBill(), feeIncluded)
  expect(paid.status).toBe(200)
  const { id } = await paid.json()
  const response = await voidSale(request('sales/' + id, 'PUT', { voidReason: 'Test void' }), {
    params: Promise.resolve({ id }),
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ status: 'void' })
  expect((await pg.query(`select account_id, debit, credit from gl_entries
    where voucher_id=$1 and remarks='Reversal: Delivery fee revenue'`, [id])).rows)
    .toEqual(feeIncluded ? [{ account_id: deliveryRevenue, debit: '0.750', credit: '0.000' }] : [])
})

it('records the refunded delivery fee only on the final return', async () => {
  const body = await deliveryBill()
  const paid = await pay(body)
  expect(paid.status).toBe(200)
  const { id } = await paid.json()
  const partial = await returnDeliveryUnit(body, id)
  const final = await returnDeliveryUnit(body, id)

  const savedFee = async (returnId: string) =>
    (await pg.query('select delivery_fee_charged from sales where id=$1 and is_return', [returnId])).rows
  expect(await savedFee(partial)).toEqual([{ delivery_fee_charged: null }])
  expect(await savedFee(final)).toEqual([{ delivery_fee_charged: '0.750' }])
})

it('prints a negative delivery fee on the final return receipt', async () => {
  const body = await deliveryBill()
  const paid = await pay(body)
  expect(paid.status).toBe(200)
  const { id } = await paid.json()
  const partial = await returnDeliveryUnit(body, id)
  const final = await returnDeliveryUnit(body, id)

  const readReturn = async (returnId: string) => {
    const detail = await getSale(new NextRequest(`http://localhost/api/sales/${returnId}`),
      { params: Promise.resolve({ id: returnId }) })
    expect(detail.status).toBe(200)
    return detail.json()
  }
  expect((await readReturn(partial)).restaurantDeliveryFee).toBeUndefined()
  const sale = await readReturn(final)
  expect(sale).toMatchObject({ isReturn: true, restaurantDeliveryFee: '-0.750' })
  expect(sale.deliveryFeeCharged).toBeUndefined()
  const { html } = receiptDocument(sale, {
    locale: 'en', copy: true, fallbackCurrency: 'KWD', t: key => key,
    formatting: createPrintFormatting(capturePrintContext({ locale: 'en', currency: 'KWD' })),
  }, new Map())
  expect(html).toContain('<span>service.deliveryFee</span><span>-0.750</span>')
})

it('ignores a linked return when reusing an order invoice', async () => {
  const body = await deliveryBill()
  const paid = await pay(body)
  expect(paid.status).toBe(200)
  const { id } = await paid.json()
  await returnDeliveryUnit(body, id)
  const final = await returnDeliveryUnit(body, id)

  const order = await deliveryBill()
  // Make the return the only linked row so selection cannot depend on row order.
  await pg.query('update sales set restaurant_order_id=$1 where id=$2', [order.restaurantOrderId, final])
  await pg.query('update restaurant_orders set sale_id=$1 where id=$2', [final, order.restaurantOrderId])
  const explicitReuse = await updateOrder(request('restaurant-orders/' + order.restaurantOrderId, 'PUT', {
    status: 'completed', skipSaleCreation: true, saleId: final, expectedUpdatedAt: order.expectedUpdatedAt,
  }), { params: Promise.resolve({ id: order.restaurantOrderId }) })
  expect(explicitReuse.status).toBe(400)

  const settled = await drawer(order)
  expect(settled.status).toBe(200)
  const result = await settled.json()
  expect(result).toMatchObject({ status: 'completed', total: '2.500' })
  expect(result.saleId).not.toBe(final)
  expect((await pg.query('select is_return, delivery_fee_charged from sales where id=$1', [result.saleId])).rows)
    .toEqual([{ is_return: false, delivery_fee_charged: '0.750' }])
})

it('keeps refusing to close an order whose linked sale is not reusable', async () => {
  const body = await deliveryBill()
  const paid = await pay(body)
  const { id } = await paid.json()
  await returnDeliveryUnit(body, id)
  const final = await returnDeliveryUnit(body, id)
  const order = await deliveryBill()
  await pg.query('update restaurant_orders set sale_id=$1 where id=$2', [final, order.restaurantOrderId])
  const closed = await updateOrder(request('restaurant-orders/' + order.restaurantOrderId, 'PUT', {
    status: 'cancelled', expectedUpdatedAt: order.expectedUpdatedAt,
  }), { params: Promise.resolve({ id: order.restaurantOrderId }) })
  expect(closed.status).toBe(409)
  expect(await closed.json()).toMatchObject({ error: 'Already paid' })
})

it('refuses to void the final return and leaves its fee refund posted once', async () => {
  const body = await deliveryBill()
  const paid = await pay(body)
  expect(paid.status).toBe(200)
  const { id } = await paid.json()
  await returnDeliveryUnit(body, id)
  const final = await returnDeliveryUnit(body, id)

  const feeEntries = async () => (await pg.query(`
    select debit, credit from gl_entries
    where voucher_type='refund' and voucher_id=$1 and account_id=$2`, [final, deliveryRevenue])).rows
  const posted = [{ debit: '0.750', credit: '0.000' }]
  expect(await feeEntries()).toEqual(posted)

  const response = await voidSale(request('sales/' + final, 'PUT', { voidReason: 'Test void' }), {
    params: Promise.resolve({ id: final }),
  })
  expect(response.status).toBe(400)
  expect(await feeEntries()).toEqual(posted)
  expect((await pg.query('select status from sales where id=$1', [final])).rows).toEqual([{ status: 'completed' }])
})

it('nets the delivery fee only on the final return and skips the cancelled closing', async () => {
  const legacy = await payDeliveryBill(await deliveryBill(), false)
  expect(legacy.status).toBe(200)
  const { id: legacyId } = await legacy.json()
  const body = await deliveryBill()
  const cashBeforeSale = await expectedCash()
  const paid = await pay(body)
  expect(paid.status).toBe(200)
  const { id } = await paid.json()
  expect(await expectedCash()).toBe(cashBeforeSale + 3.250)
  const partial = await returnDeliveryUnit(body, id)
  const final = await returnDeliveryUnit(body, id)
  expect(await expectedCash()).toBe(cashBeforeSale)
  const openingId = f.openings[0].id
  const date = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10)
  await pg.query('update sales set created_at=$1 where id=$2', [date + ' 11:00:00', legacyId])
  await pg.query(`insert into pos_closing_entries
    (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, branch_id, opening_time, closing_time, status)
    select opening.tenant_id, closing.entry_number, opening.id, opening.pos_profile_id, opening.user_id,
      opening.branch_id, $2::date + time '08:00:00', $2::date + closing.closing_time, closing.status
    from pos_opening_entries opening cross join (values
      ('CANCELLED-CLOSE', time '12:00:00', 'cancelled'::pos_closing_status),
      ('SECOND-CLOSE', time '12:05:00', 'submitted'::pos_closing_status)
    ) as closing(entry_number, closing_time, status) where opening.id=$1`,
  [openingId, date])
  const daily = () => getDailySummary(new NextRequest(`http://localhost/api/pos-daily-summary?date=${date}`))
  const legacySummary = await daily()
  expect(legacySummary.status).toBe(200)
  expect((await legacySummary.json()).summary.deliveryFees).toBeUndefined()

  await pg.query('update sales set created_at=$1 where id=$2', [date + ' 11:00:00', id])
  await pg.query('update restaurant_orders set delivery_fee=0 where sale_id=$1', [id])
  const mixedSummary = await daily()
  expect(mixedSummary.status).toBe(200)
  expect((await mixedSummary.json()).summary.deliveryFees).toBe('0.750')

  await pg.query('update sales set created_at=$1 where id=$2', [date + ' 11:15:00', partial])
  const partialSummary = await daily()
  expect(partialSummary.status).toBe(200)
  expect((await partialSummary.json()).summary.deliveryFees).toBe('0.750')

  // Both returns have the same timestamp. Only the final one refunds the fee.
  await pg.query('update sales set created_at=$1 where id=$2', [date + ' 11:15:00', final])
  const tiedSummary = await daily()
  expect(tiedSummary.status).toBe(200)
  expect((await tiedSummary.json()).summary.deliveryFees).toBe('0.000')

  // Simulate a clock step back: the final return appears before the partial
  // return, whose timestamp is now after the closing cutoff.
  await pg.query('update sales set created_at=$1 where id=$2', [date + ' 12:10:00', partial])
  const clockStepSummary = await daily()
  expect(clockStepSummary.status).toBe(200)
  expect((await clockStepSummary.json()).summary.deliveryFees).toBe('0.000')
})

it('reports a cross-branch fee refund on the return shift day and isolates tenants', async () => {
  const day1 = '2026-01-10'
  const day2 = '2026-01-11'
  const body = await deliveryBill()
  const paid = await pay(body)
  expect(paid.status).toBe(200)
  const { id } = await paid.json()
  const partial = await returnDeliveryUnit(body, id)
  const returnOpening = f.openings[2]
  const foreignOpening = f.openings[3]
  const final = await returnDeliveryUnit({
    ...body, warehouseId: f.a2.warehouseId, posOpeningEntryId: returnOpening.id,
  }, id)
  await pg.query('update sales set created_at=$1 where id in ($2, $3)', [day1 + ' 11:00:00', id, partial])
  await pg.query('update sales set created_at=$1 where id=$2', [day2 + ' 11:00:00', final])
  await pg.query(`insert into pos_closing_entries
    (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, branch_id, opening_time, closing_time, status)
    select opening.tenant_id, closing.entry_number, opening.id, opening.pos_profile_id, opening.user_id,
      opening.branch_id, closing.day + time '08:00:00', closing.day + time '12:00:00', 'submitted'
    from pos_opening_entries opening join (values
      ($1::uuid, $4::date, 'FEE-SALE-CLOSE'),
      ($2::uuid, $5::date, 'FEE-RETURN-CLOSE'),
      ($3::uuid, $5::date, 'FOREIGN-FEE-CLOSE')
    ) as closing(opening_id, day, entry_number) on closing.opening_id=opening.id`,
  [body.posOpeningEntryId, returnOpening.id, foreignOpening.id, day1, day2])
  await pg.query(`insert into sales
    (tenant_id, branch_id, warehouse_id, pos_opening_entry_id, invoice_no, subtotal, total, delivery_fee_charged, created_at)
    values ($1, $2, $3, $4, 'INV-FOREIGN-FEE', 1.250, 5.500, 4.250, $5)`,
  [f.b.tenantId, f.b1.branchId, f.b1.warehouseId, foreignOpening.id, day2 + ' 11:00:00'])

  const daily = async (date: string) => {
    const response = await getDailySummary(new NextRequest(`http://localhost/api/pos-daily-summary?date=${date}`))
    expect(response.status).toBe(200)
    return response.json()
  }
  expect(await daily(day1)).toMatchObject({ totalShifts: 1, summary: { deliveryFees: '0.750' } })
  const day2Summary = { summary: { deliveryFees: '-0.750' }, shifts: [{ entryNumber: 'FEE-RETURN-CLOSE' }] }
  expect(await daily(day2)).toMatchObject(day2Summary)

  const auth = authWithCompany as jest.Mock
  const scopedSession = { user: { id: f.otherBranch, tenantId: f.a.tenantId,
    tenantSlug: 'kitchen-a', role: 'manager', mode: 'scoped', isOwner: false, businessType: 'restaurant' } }
  auth.mockResolvedValueOnce(scopedSession)
  const scopedDay1 = await daily(day1)
  expect(scopedDay1.totalShifts).toBe(0)
  expect(scopedDay1.summary.deliveryFees).toBeUndefined()
  // The return shift reports its saved refund even if the original fee is unavailable.
  await pg.query('update sales set delivery_fee_charged=null where id=$1', [id])
  auth.mockResolvedValueOnce(scopedSession)
  expect(await daily(day2)).toMatchObject(day2Summary)

  auth.mockResolvedValueOnce({ user: { id: f.foreign, tenantId: f.b.tenantId,
    tenantSlug: 'kitchen-b', role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant' } })
  expect(await daily(day2)).toMatchObject({
    summary: { deliveryFees: '4.250' }, shifts: [{ entryNumber: 'FOREIGN-FEE-CLOSE' }],
  })
})

describe('SAL-P06-GIFT: discounts never touch a delivery order that issues the gift card', () => {
  /** The gift-only delivery fixture of the fee settlement: one gift card line
   * of 10.999, a delivery fee of 0.750 and the discount the caller asks for. */
  let giftDeliveryOrders = 0
  async function giftDeliveryOrder(discountValue: string, total: string) {
    const tenantId = f.a.tenantId
    const giftItemId = crypto.randomUUID()
    await pg.query(`insert into items (id, tenant_id, name, sku, selling_price, cost_price, is_gift_card, track_stock)
      values ($1,$2,'Delivery gift card',$3,10.999,0,true,false)`, [giftItemId, tenantId, 'DG-DELIV-' + String(++giftDeliveryOrders).padStart(2, '0')])
    const customerId = crypto.randomUUID()
    await pg.query(`insert into customers (id, tenant_id, name, balance)
      values ($1,$2,'Delivery wallet customer','0.000')`, [customerId, tenantId])
    const orderId = crypto.randomUUID()
    const lineId = crypto.randomUUID()
    const { rows: [order] } = await pg.query<{ updated_at: Date }>(`insert into restaurant_orders
      (id,tenant_id,branch_id,order_no,order_type,status,delivery_status,delivery_policy_state,delivery_accepted_at,
       delivery_decision_revision,delivery_fee,customer_id,discount_value,discount_amount,subtotal,total,created_by)
      values ($1,$2,$3,$4,'delivery','closed','pending','manual',now(),1,0.750,$5,$6,$6,10.999,$7,$8)
      returning updated_at AT TIME ZONE 'UTC' AS updated_at`,
      [orderId, tenantId, f.a1.branchId, orderId, customerId, discountValue, total, f.cashier])
    await pg.query(`insert into restaurant_order_items (id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
      values ($1,$2,$3,$4,'Delivery gift card',1,10.999)`, [lineId, tenantId, orderId, giftItemId])
    return { orderId, lineId, giftItemId, customerId, tenantId, expectedUpdatedAt: order.updated_at.toISOString() }
  }

  it('rejects a discount on a delivery order that issues the gift card', async () => {
    const order = await giftDeliveryOrder('0.750', '10.999')
    const response = await pay({
      restaurantOrderId: order.orderId,
      orderType: 'delivery',
      expectedUpdatedAt: order.expectedUpdatedAt,
      customerId: order.customerId,
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      cartItems: [{ restaurantOrderItemId: order.lineId, itemId: order.giftItemId, name: 'Delivery gift card',
        quantity: 1, unitPrice: '10.999', total: '10.999', discount: '0.000', taxAmount: '0.000', modifiers: [] }],
      subtotal: '10.999', discount: '0.750', tax: '0', total: '10.999',
      paymentMethod: 'cash', amountPaid: '10.999',
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'DISCOUNT_EXCEEDS_REGULAR_NET' })
    const sales = await pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2',
      [order.tenantId, order.orderId])
    expect(sales.rows).toEqual([])
  })

  it('settles a retained gift-only delivery with no discount on the face', async () => {
    const order = await giftDeliveryOrder('0', '11.749')
    const response = await pay({
      restaurantOrderId: order.orderId,
      orderType: 'delivery',
      expectedUpdatedAt: order.expectedUpdatedAt,
      customerId: order.customerId,
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      cartItems: [{ restaurantOrderItemId: order.lineId, itemId: order.giftItemId, name: 'Delivery gift card',
        quantity: 1, unitPrice: '10.999', total: '10.999', discount: '0.000', taxAmount: '0.000', modifiers: [] }],
      subtotal: '10.999', discount: '0.000', tax: '0', total: '11.749',
      paymentMethod: 'cash', amountPaid: '11.985', addOverpaymentToCredit: true,
    })
    expect(response.status).toBe(200)
    const { id: saleId } = await response.json() as { id: string }

    const wallet = await pg.query<{ type: string; amount: string; balance_after: string }>(`select type, amount, balance_after from customer_credit_transactions
      where tenant_id=$1 and customer_id=$2 and reference_id=$3`, [order.tenantId, order.customerId, saleId])
    expect(wallet.rows).toEqual([{ type: 'overpayment', amount: '0.236', balance_after: '0.236' }])
    const payment = await pg.query<{ method: string; amount: string; applied_amount: string }>(`select method, amount, applied_amount from payments
      where tenant_id=$1 and sale_id=$2`, [order.tenantId, saleId])
    expect(payment.rows).toEqual([{ method: 'cash', amount: '11.985', applied_amount: '11.749' }])

    const rows = await pg.query<{ voucher_type: string; account_id: string; debit: string; credit: string }>(`select voucher_type, account_id, debit, credit from gl_entries
      where tenant_id=$1 and voucher_id=$2`, [order.tenantId, saleId])
    const sumOf = (list: { debit: string; credit: string }[], column: 'debit' | 'credit') =>
      sumMoney(list.map(row => String(row[column])), 'KWD')
    const saleRows = rows.rows.filter(row => row.voucher_type === 'sale')
    const giftRows = rows.rows.filter(row => row.voucher_type === 'gift_card_sale')
    expect(saleRows.length).toBeGreaterThan(0)
    expect(giftRows.length).toBeGreaterThan(0)
    for (const voucherRows of [saleRows, giftRows]) {
      expect(sumOf(voucherRows, 'debit')).toBe(sumOf(voucherRows, 'credit'))
    }
    // The delivery fee keeps its own revenue line; no discount exists to
    // offset it and the face stays whole inside the liability. The paid fee
    // is a real regular sale: the voucher carries its own A/R debit of 0.750
    // settled by its own A/R credit of 0.750.
    expect(sumOf(saleRows.filter(row => row.account_id === deliveryRevenue), 'credit')).toBe('0.750')
    expect(sumOf(saleRows.filter(row => row.account_id === accounts.receivable), 'debit')).toBe('0.750')
    expect(sumOf(saleRows.filter(row => row.account_id === accounts.receivable), 'credit')).toBe('0.750')
    expect(sumOf(giftRows.filter(row => row.account_id === accounts.giftCard), 'credit')).toBe('10.999')
    expect(sumOf(giftRows.filter(row => row.account_id === accounts.cash), 'debit')).toBe('10.999')
    // The retained excess is a single Customer Advances credit against the
    // tender it came from.
    expect(sumOf(saleRows.filter(row => row.account_id === accounts.advance), 'credit')).toBe('0.236')
    expect(sumOf(saleRows.filter(row => row.account_id === accounts.cash), 'debit')).toBe('0.986')
    expect(sumOf(rows.rows.filter(row => row.account_id === accounts.cash), 'debit')).toBe('11.985')
    // The A/R of the settlement nets to zero across the vouchers, and the
    // voucher of the gift cards carries none of it.
    expect(sumOf(giftRows.filter(row => row.account_id === accounts.receivable), 'debit')).toBe('0.000')
    expect(sumOf(giftRows.filter(row => row.account_id === accounts.receivable), 'credit')).toBe('0.000')
    const receivableRows = rows.rows.filter(row => row.account_id === accounts.receivable)
    expect(subMoney(sumOf(receivableRows, 'debit'), sumOf(receivableRows, 'credit'), 'KWD')).toBe('0.000')
  })

  it('keeps the fee and discount offset on an ordinary delivery bill', async () => {
    const body = await bill()
    const { rows: [order] } = await pg.query<{ updated_at: Date }>(`update restaurant_orders
      set order_type='delivery', delivery_status='pending', delivery_policy_state='manual', delivery_accepted_at=now(),
        delivery_decision_revision=1, delivery_fee=0.750, discount_value=0.250, discount_amount=0.250
      where id=$1 returning updated_at AT TIME ZONE 'UTC' AS updated_at`, [body.restaurantOrderId])
    const { payments: _dropped, ...withoutPayments } = body
    const response = await pay({
      ...withoutPayments,
      orderType: 'delivery',
      expectedUpdatedAt: order.updated_at.toISOString(),
      subtotal: '1.250', discount: '0.250', total: '1.750',
      paymentMethod: 'cash', amountPaid: '1.750',
    })
    expect(response.status).toBe(200)
    const { id: saleId } = await response.json() as { id: string }

    const rows = await pg.query<{ voucher_type: string; account_id: string; debit: string; credit: string }>(`select voucher_type, account_id, debit, credit from gl_entries
      where tenant_id=$1 and voucher_id=$2`, [f.a.tenantId, saleId])
    const sumOf = (list: { debit: string; credit: string }[], column: 'debit' | 'credit') =>
      sumMoney(list.map(row => String(row[column])), 'KWD')
    const netOf = (list: { account_id: string; debit: string; credit: string }[], accountId: string) =>
      subMoney(sumOf(list.filter(row => row.account_id === accountId), 'debit'),
        sumOf(list.filter(row => row.account_id === accountId), 'credit'), 'KWD')
    // The offset is legitimate on ordinary goods: the fee keeps its revenue
    // line and the discount reduces the ordinary revenue by exactly its share.
    expect(sumOf(rows.rows.filter(row => row.account_id === deliveryRevenue), 'credit')).toBe('0.750')
    expect(sumOf(rows.rows.filter(row => row.account_id === accounts.income), 'credit')).toBe('1.000')
    expect(sumOf(rows.rows.filter(row => row.account_id === accounts.cash), 'debit')).toBe('1.750')
    expect(netOf(rows.rows, accounts.receivable)).toBe('0.000')
    expect(sumOf(rows.rows, 'debit')).toBe(sumOf(rows.rows, 'credit'))
  })
})
