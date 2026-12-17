/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'
import { items, itemSerialNumbers, warehouseStock } from '@/lib/db/schema'
import { GET as listOrders } from '@/app/api/restaurant-orders/route'
import { NextRequest } from 'next/server'

// The PGlite fixture uses one connection for all sales.
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

it('counts only unissued delivery split parts after an invoice is voided', async () => {
  const { t7, rows, confirm, sale } = await freshSplitScenario(false, '1.000')
  const { body } = await confirm(undefined, 2)
  const response = await sale(body)
  expect(response.status).toBe(200)
  const { id } = await response.json()
  await rows("update sales set status='void', voided_at=now() where id=$1", [id])

  const query = new URLSearchParams({ running: 'true', orderType: 'delivery', search: t7.order.id })
  const list = await listOrders(new NextRequest(`http://localhost/api/restaurant-orders?${query}`))
  expect(list.status).toBe(200)
  expect((await list.json()).data).toEqual([expect.objectContaining({
    id: t7.order.id, splitSummary: { partCount: 2, unsettledPartCount: 1, protected: false },
  })])
}, 120000)

it('refuses an equal split of a 10 KWD gift card, refuses fractional item moves and issues it once in item mode', async () => {
  const { db, f, t7, rows, split, sale, partBody } = await freshSplitScenario()
  const [card] = await db.insert(items).values({
    tenantId: f.a.tenantId, name: '10 KWD gift card', sellingPrice: '10.000', trackStock: false, isGiftCard: true,
  }).returning()
  const source = t7.sources[0]
  await rows('update restaurant_order_items set item_id=$1,item_name=$2,unit_price=$3 where id=$4',
    [card.id, card.name, card.sellingPrice, source.id])
  await rows('update restaurant_orders set subtotal=12.250,total=12.250 where id=$1', [t7.order.id])
  Object.assign(source, { itemId: card.id, itemName: card.name, unitPrice: card.sellingPrice })

  const expectedUpdatedAt = t7.order.updatedAt.toISOString()
  const cardLine = { restaurantOrderItemId: source.id, quantity: '0.500' }
  const fractional = t7.parts.map(part => ({ ...part, lines: [cardLine] }))
  for (const command of [{ action: 'preview' }, { action: 'confirm', previewDigest: '0'.repeat(64) }]) {
    const equal = await split({ mode: 'equal', partCount: 2, ...command, expectedUpdatedAt })
    expect(equal.status).toBe(422)
    expect(await equal.json()).toMatchObject({ code: 'SPLIT_GIFT_CARD' })
    // Item moves are whole units only: a fractional quantity is refused by input validation.
    expect((await split({ mode: 'item', parts: fractional, ...command, expectedUpdatedAt })).status).toBe(400)
  }

  const draft = { expectedUpdatedAt, mode: 'item', parts: t7.parts }
  const preview = await split({ ...draft, action: 'preview' })
  expect(preview.status).toBe(200)
  const confirmed = await split({ ...draft, action: 'confirm', previewDigest: (await preview.json()).previewDigest })
  expect(confirmed.status).toBe(200)
  const saved = await confirmed.json()
  const first = await sale(partBody(saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest))
  expect(first.status).toBe(200)
  const receipt = await first.json()
  const second = await sale(partBody(saved.split.parts[1], receipt.updatedAt, saved.split.allocationDigest))
  expect(second.status).toBe(200)
  expect(await second.json()).toMatchObject({ unsettledPartCount: 0 })
  expect(await rows(`select g.initial_balance from gift_cards g join sales s on s.id=g.purchase_sale_id
    where s.restaurant_order_id=$1`, [t7.order.id])).toEqual([{ initial_balance: '10.000' }])
}, 120000)

it('settles both equal shares of a discounted serial unit at the register discount cap', async () => {
  const { db, f, t7, rows, singleProduct, confirm, sale, partBody } = await freshSplitScenario()
  const tenantId = f.a.tenantId
  const warehouseId = f.a1.warehouseId
  const [item] = await db.insert(items).values({
    tenantId, name: 'Discounted serial', sellingPrice: '10.000', trackStock: true, trackSerialNumbers: true,
  }).returning()
  await db.insert(warehouseStock).values({ tenantId, warehouseId, itemId: item.id, currentStock: '1.000' })
  await db.insert(itemSerialNumbers).values({ tenantId, warehouseId, itemId: item.id, serialNumber: 'SPLIT-DISCOUNT' })
  await singleProduct(item)
  await rows("update restaurant_orders set discount_type='percentage', discount_value=10, discount_amount=1, total=9 where id=$1",
    [t7.order.id])
  const profileId = f.openings[0].posProfileId
  const [{ max_discount_percent: previousCap }] = await rows('select max_discount_percent from pos_profiles where id=$1', [profileId])
  await rows('update pos_profiles set max_discount_percent=10 where id=$1', [profileId])
  try {
    const { saved, body } = await confirm(undefined, 2)
    const [first, second] = saved.split.parts
    expect(first.lines[0]).toMatchObject({ postingQuantity: '0.000', grossAmount: '5.000' })
    expect(first.discountAmount).toBe('0.500')
    expect(second.discountAmount).toBe('0.500')

    const response = await sale({ ...body, discount: first.discountAmount })
    expect(response.status).toBe(200)
    const next = partBody(second, (await response.json()).updatedAt, body.allocationDigest)
    const settled = await sale({ ...next, discount: second.discountAmount })
    expect(settled.status).toBe(200)
    expect(await settled.json()).toMatchObject({ unsettledPartCount: 0 })
  } finally {
    await rows('update pos_profiles set max_discount_percent=$1 where id=$2', [previousCap, profileId])
  }
}, 120000)

describe('equal split discount cap', () => {
  let scenario: Awaited<ReturnType<typeof freshSplitScenario>>
  let previousCap: unknown

  beforeEach(async () => {
    scenario = await freshSplitScenario()
    const { db, f, rows, singleProduct } = scenario
    const [item] = await db.insert(items).values({
      tenantId: f.a.tenantId, name: 'Discounted dish', sellingPrice: '10.000', trackStock: false,
    }).returning()
    await singleProduct(item)
    const profileId = f.openings[0].posProfileId
    const [profile] = await rows('select max_discount_percent from pos_profiles where id=$1', [profileId])
    previousCap = profile.max_discount_percent
    await rows('update pos_profiles set max_discount_percent=10 where id=$1', [profileId])
  })

  afterEach(async () => {
    const { f, rows } = scenario
    await rows('update pos_profiles set max_discount_percent=$1 where id=$2', [previousCap, f.openings[0].posProfileId])
  })

  async function confirmDiscount(percent: string, discount: string, total: string) {
    const { rows, t7, confirm } = scenario
    await rows(`update restaurant_orders set discount_type='percentage', discount_value=$1,
      discount_amount=$2, total=$3 where id=$4`, [percent, discount, total, t7.order.id])
    return confirm(undefined, 3)
  }

  it('settles all three shares of a 1.000 discount on 10.000 at the 10% cap', async () => {
    const { sale, partBody } = scenario
    const { saved } = await confirmDiscount('10', '1.000', '9.000')
    expect(saved.split.parts).toContainEqual(expect.objectContaining({
      subtotal: '3.334', discountAmount: '0.334',
      lines: [expect.objectContaining({ grossAmount: '3.334', discountAmount: '0.334' })],
    }))

    let version = saved.updatedAt
    for (const [index, part] of saved.split.parts.entries()) {
      const body = partBody(part, version, saved.split.allocationDigest)
      const response = await sale({ ...body, discount: part.discountAmount })
      expect(response.status).toBe(200)
      const receipt = await response.json()
      expect(receipt.unsettledPartCount).toBe(2 - index)
      version = receipt.updatedAt
    }
  }, 120000)

  it('refuses changes to the saved part discount', async () => {
    const { sale } = scenario
    const { saved, body } = await confirmDiscount('10', '1.000', '9.000')
    expect(saved.split.parts[0].discountAmount).toBe('0.334')

    const header = await sale({ ...body, discount: '0.335' })
    expect(header.status).toBe(409)
    expect(await header.json()).toMatchObject({ error: 'SPLIT_MISMATCH' })

    const line = await sale({
      ...body, discount: '0.334', cartItems: [{ ...body.cartItems[0], discount: '0.001' }],
    })
    expect(line.status).toBe(409)
    expect(await line.json()).toMatchObject({ error: 'SPLIT_LINE_CHANGED' })
  }, 120000)

  it('refuses a saved share when the whole bill exceeds the 10% cap', async () => {
    const { sale, partBody } = scenario
    const { saved } = await confirmDiscount('10.01', '1.001', '8.999')
    const part = saved.split.parts[2]
    expect(part).toMatchObject({ subtotal: '3.332', discountAmount: '0.333' })
    const body = partBody(part, saved.updatedAt, saved.split.allocationDigest)
    const response = await sale({ ...body, discount: part.discountAmount })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'DISCOUNT_OVER_LIMIT' })
  }, 120000)
})

it('restaurant bill split equal',async()=>{
  const {f,rows,confirm,sale,partBody}=splitScenario()
  const {saved}=await confirm(undefined,3)
  expect(saved.split.parts.map((p:{total:string})=>p.total)).toEqual(['1.750','1.750','1.750'])
  expect(await rows('select sum(posting_quantity) q from restaurant_bill_part_lines where order_id=$1', [f.t7.order.id])).toEqual([{q:'5.000'}])
  expect(await rows('select id from restaurant_bill_part_lines where order_id=$1 and quantity_denominator=3', [f.t7.order.id])).toHaveLength(6)
  const source=f.t7.sources[0]
  const allocations=()=>rows(`select l.posting_quantity,l.allocated_cost from restaurant_bill_part_lines l
    join restaurant_bill_parts p on p.id=l.part_id where l.restaurant_order_item_id=$1 order by p.part_no`,[source.id])
  const before=await allocations()
  expect(before.map(l=>l.posting_quantity)).toEqual(['0.333','0.333','0.334'])
  await rows('update items set cost_price=4 where id=$1',[source.itemId])
  let version=saved.updatedAt
  for(const index of [2,1,0]){
    const payload=partBody(saved.split.parts[index],version,saved.split.allocationDigest)
    const res=await sale(payload)
    expect(res.status).toBe(200)
    version=(await res.json()).restaurantOrderUpdatedAt
    expect(await allocations()).toEqual(before)
    expect((await sale(payload)).status).toBe(409)
  }
  expect(await rows('select sum(quantity) qty,sum(restaurant_allocated_cost) cost from sale_items where restaurant_order_item_id=$1',[source.id]))
    .toEqual([{qty:'1.000',cost:'0.025'}])
},120000)

it('reserves the serial on the first zero tick and issues it only on the physical share',async()=>{
  const {f,t7,rows,singleProduct,confirm,sale,partBody}=await freshSplitScenario()
  await singleProduct(f.serialized)
  const {saved,body}=await confirm(undefined,3)
  const stock=()=>rows('select current_stock,reserved_stock from warehouse_stock where warehouse_id=$1 and item_id=$2',
    [f.a1.warehouseId,f.serialized.id])
  expect(await rows(`select l.posting_quantity from restaurant_bill_part_lines l join restaurant_bill_parts p on p.id=l.part_id
    where l.order_id=$1 order by p.part_no`,[t7.order.id])).toEqual(['0.000','0.000','1.000'].map(posting_quantity=>({posting_quantity})))
  const first=await sale(body)
  expect(first.status).toBe(200)
  expect(await stock()).toEqual([{current_stock:'1.000',reserved_stock:'1.000'}])
  expect(await rows('select status from item_serial_numbers where id=$1',[f.serial.id])).toEqual([{status:'reserved'}])
  const physical=partBody(saved.split.parts[2],(await first.json()).updatedAt,body.allocationDigest)
  const issued=await sale(physical)
  expect(issued.status).toBe(200)
  expect(await stock()).toEqual([{current_stock:'0.000',reserved_stock:'0.000'}])
  const last=partBody(saved.split.parts[1],(await issued.json()).updatedAt,body.allocationDigest)
  expect((await sale(last)).status).toBe(200)
  expect(await rows('select serial_number_ids from sale_items where restaurant_order_id=$1 and quantity>0',[t7.order.id]))
    .toEqual([{serial_number_ids:[f.serial.id]}])
},120000)


it('issues the physical share first and leaves no phantom reservation after rollback',async()=>{
  const {f,rows,confirm,singleProduct,sale,partBody}=await freshSplitScenario()
  const serialId=crypto.randomUUID()
  await rows("insert into item_serial_numbers(id,tenant_id,item_id,warehouse_id,serial_number) values($1,$2,$3,$4,'PHYSICAL-FIRST')",
    [serialId,f.a.tenantId,f.serialized.id,f.a1.warehouseId])
  await rows('update warehouse_stock set current_stock=current_stock+1 where item_id=$1',[f.serialized.id])
  await singleProduct(f.serialized)
  const {saved}=await confirm(undefined,3)
  const body=partBody(saved.split.parts[2],saved.updatedAt,saved.split.allocationDigest)
  const payload=(id:string)=>({...body,cartItems:body.cartItems.map(l=>({...l,serialNumberIds:[id]}))})
  const state=()=>rows('select current_stock,reserved_stock from warehouse_stock where item_id=$1',[f.serialized.id])
  const initial=await state()
  const invalid=await sale(payload(crypto.randomUUID()))
  expect(invalid.status).toBe(409)
  expect(await invalid.json()).toMatchObject({error:'SPLIT_SERIAL_STOCK'})
  expect(await state()).toEqual(initial)
  expect((await sale(payload(serialId))).status).toBe(200)
  expect(await rows('select status from item_serial_numbers where id=$1',[serialId])).toEqual([{status:'sold'}])
  expect((await state())[0].reserved_stock).toBe('0.000')
},120000)
