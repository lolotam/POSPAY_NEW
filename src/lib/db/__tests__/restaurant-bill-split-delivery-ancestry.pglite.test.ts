/** @jest-environment node */
import { createMigratedPglite } from '../test-support/replay-migrations'
import { seedRestaurantFixture } from '../test-support/restaurant-fixture'

let pg: Awaited<ReturnType<typeof createMigratedPglite>>
let fixture: Awaited<ReturnType<typeof seedRestaurantFixture>>

beforeAll(async () => {
  pg = await createMigratedPglite()
  fixture = await seedRestaurantFixture(pg)
}, 240_000)

afterAll(async () => {
  await pg?.close()
})

async function seedDeliverySplit() {
  const tenantId = fixture.a.tenantId
  const branchId = fixture.a1.branchId
  const orderId = crypto.randomUUID()
  const partId = crypto.randomUUID()
  const saleId = crypto.randomUUID()

  const insertPart = (id: string, partNo: number) => pg.query(`
    insert into restaurant_bill_parts
      (id, tenant_id, branch_id, order_id, part_no, mode, subtotal, discount_amount,
       tax_amount, tax_breakdown, tip_amount, delivery_fee, total, created_by)
    values ($1, $2, $3, $4, $5, 'equal', 2.625, 0, 0, '[]', 0, 0.375, 3.000, $6)
  `, [id, tenantId, branchId, orderId, partNo, fixture.cashier])

  await pg.query('BEGIN')
  try {
    await pg.query(`
      insert into restaurant_orders
        (id, tenant_id, branch_id, order_no, order_type, subtotal, total, delivery_fee,
         split_mode, split_currency, split_allocation_digest)
      values ($1, $2, $3, $4, 'delivery', 5.250, 5.250, 0.750, 'equal', 'KWD', repeat('a', 64))
    `, [orderId, tenantId, branchId, 'DEL-' + orderId])
    // Keep an existing sibling so the missing-part case isolates the sale's foreign key.
    await insertPart(crypto.randomUUID(), 2)
    await pg.query('COMMIT')
  } catch (error) {
    await pg.query('ROLLBACK')
    throw error
  }

  return {
    partId,
    insertLatePart: () => insertPart(partId, 1),
    insertSale: (fee: string) => pg.query(`
      insert into sales
        (id, tenant_id, branch_id, invoice_no, status, restaurant_order_id, restaurant_order_type,
         restaurant_bill_part_id, restaurant_part_no, restaurant_part_count, restaurant_part_mode,
         restaurant_allocated_total, restaurant_allocated_tip, restaurant_added_tip,
         restaurant_loyalty_reduction, restaurant_receipt_evidence, delivery_fee_charged, total)
      values ($1, $2, $3, $4, 'pending', $5, 'delivery', $6, 1, 2, 'equal', 3.000, 0, 0, 0, '{}', $7, 3.000)
    `, [saleId, tenantId, branchId, 'DEL-' + saleId, orderId, partId, fee]),
    readSale: async () => (await pg.query(`
      select restaurant_bill_part_id, delivery_fee_charged from sales where id = $1
    `, [saleId])).rows,
  }
}

it('rejects a late-inserted delivery part with a mismatched fee at commit', async () => {
  const split = await seedDeliverySplit()
  await pg.query('BEGIN')
  try {
    await split.insertSale('0.374')
    await split.insertLatePart()
    await expect(pg.query('COMMIT')).rejects.toMatchObject({
      code: '23514', message: 'SPLIT_DELIVERY_SNAPSHOT_MISMATCH',
    })
  } finally {
    await pg.query('ROLLBACK')
  }
  expect(await split.readSale()).toEqual([])
  expect((await pg.query('select id from restaurant_bill_parts where id = $1', [split.partId])).rows).toEqual([])
})

it('rejects a split sale with a missing part at commit', async () => {
  const split = await seedDeliverySplit()
  await pg.query('BEGIN')
  try {
    await split.insertSale('0.375')
    await expect(pg.query('COMMIT')).rejects.toMatchObject({ code: '23503', constraint: 'split_sale_part' })
  } finally {
    await pg.query('ROLLBACK')
  }
  expect(await split.readSale()).toEqual([])
})

it('commits a valid split sale inserted before its delivery part', async () => {
  const split = await seedDeliverySplit()
  await pg.query('BEGIN')
  try {
    await split.insertSale('0.375')
    await split.insertLatePart()
    await pg.query('COMMIT')
  } catch (error) {
    await pg.query('ROLLBACK')
    throw error
  }
  expect(await split.readSale()).toEqual([
    { restaurant_bill_part_id: split.partId, delivery_fee_charged: '0.375' },
  ])
})
