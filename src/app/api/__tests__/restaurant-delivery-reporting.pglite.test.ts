/** @jest-environment node */
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { getDailySales, getSalesSummary } from '@/lib/reports/sales'
import { COMPANY_SCOPE } from '@/lib/branches/scope'

it.each(['0.000', '0.751'])('reports only the issued delivery share of %s in its branch', async fee => {
  const { f, db, rows, confirm, sale, detail } = await freshSplitScenario(false, fee)
  const { body, saved } = await confirm(undefined, 3)
  const invoice = await (await sale(body)).json()
  const share = saved.split.parts[0].deliveryFee
  expect(await (await detail(invoice.id)).json()).toMatchObject({ restaurantDeliveryFee: share })
  const date = fee === '0.000' ? '2031-04-01' : '2031-04-02'
  await rows('update sales set created_at=$2 where id=$1', [invoice.id, date + ' 12:00'])
  const day = { fromDate: date, toDate: date }
  const branch = { mode: 'scoped' as const, branchIds: [f.a1.branchId] }
  const other = { mode: 'scoped' as const, branchIds: [f.a2.branchId] }
  const report = async () => (await getSalesSummary(db, f.a.tenantId, day, 'KWD', branch)).summary
  expect(await report()).toMatchObject({ deliveryFees: share })
  expect(await getDailySales(db, f.a.tenantId, day, 'KWD', branch))
    .toMatchObject([{ deliveryFees: share }])
  expect(await getDailySales(db, f.a.tenantId, day, 'KWD', other)).toEqual([])
  expect(await getDailySales(db, f.b.tenantId, day, 'KWD', COMPANY_SCOPE)).toEqual([])
}, 120000)

it('nets a final split refund on its own day', async () => {
  const { f, db, rows, confirm, sale, detail } = await freshSplitScenario(false, '0.751')
  const { body } = await confirm()
  const invoice = await (await sale(body)).json()
  const lines = await rows('select * from sale_items where sale_id=$1 order by item_name', [invoice.id])
  for (const [i, line] of lines.entries()) {
    const amount = i === 0 ? '3.000' : '0.715'
    const response = await sale({ warehouseId: body.warehouseId, posOpeningEntryId: body.posOpeningEntryId,
      isReturn: true, returnAgainst: invoice.id, refundMethod: 'cash', refundAmount: amount,
      subtotal: '-' + line.total, total: '-' + amount, cartItems: [{ itemId: line.item_id,
        name: line.item_name, originalSaleItemId: line.id, unitPrice: line.unit_price, quantity: -1 }] })
    expect(response.status).toBe(200)
    const { id } = await response.json()
    await rows("update sales set created_at='2031-05-01 12:00' where id=$1", [id])
    expect((await (await detail(id)).json()).restaurantDeliveryFee).toBe(i ? '-0.465' : undefined)
  }
  const day = { fromDate: '2031-05-01', toDate: '2031-05-01' }
  expect(await getDailySales(db, f.a.tenantId, day, 'KWD', COMPANY_SCOPE))
    .toMatchObject([{ orderCount: 0, totalSales: 0, deliveryFees: '-0.465' }])
  expect((await getSalesSummary(db, f.a.tenantId, day, 'KWD', COMPANY_SCOPE)).summary)
    .toMatchObject({ deliveryFees: '-0.465' })
}, 120000)
