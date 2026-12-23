/** @jest-environment node */
import { f,pg,bill,drawer } from '@/lib/db/test-support/kitchen-settlement'
import { GET } from '@/app/api/kitchen-orders/[id]/route'
import { authWithCompany } from '@/lib/auth'
import { NextRequest } from 'next/server'

test('authorized settlement documents retain acknowledged withdrawals without mutations',async()=>{
  const body=await bill()
  expect((await drawer(body)).status).toBe(200)
  const {rows:[batch]}=await pg.query<{id:string}>('select id from kitchen_orders where restaurant_order_id=$1',[body.restaurantOrderId])
  const load=()=>GET(new NextRequest('http://localhost/api/kitchen-orders/'+batch.id),{params:Promise.resolve(batch)})
  await pg.query("update branches set kitchen_output='cashier', timezone='Asia/Tokyo' where id=$1",[f.a1.branchId])
  await pg.query(`insert into restaurant_order_item_voids
    (tenant_id,branch_id,restaurant_order_id,restaurant_order_item_id,kitchen_order_item_id,quantity,reason,unit_price,value,voided_by,correction_id,acknowledged_by,acknowledged_at,voided_at)
    select tenant_id,$2,$3,restaurant_order_item_id,id,1,'Wrong dish',1.25,1.25,$4,gen_random_uuid(),$4,now(),now()
    from kitchen_order_items where kitchen_order_id=$1`,[batch.id,f.a1.branchId,body.restaurantOrderId,f.cashier])
  const snapshot=()=>Promise.all(['restaurant_orders','kitchen_orders','kitchen_order_items','restaurant_order_item_voids'].map(async table=>
    (await pg.query('select * from '+table+' order by id')).rows))
  const before=await snapshot()
  expect(await (await load()).json()).toMatchObject({branchTimeZone:'Asia/Tokyo',branchId:f.a1.branchId,outputMode:{kitchen:'cashier'},
    printItems:[{itemName:'Hummus',remainingQuantity:0,voidedQuantity:1}],withdrawals:[{quantity:1,reason:'Wrong dish'}]})
  expect(await snapshot()).toEqual(before)
  for(const [tenantId,id] of [[f.a.tenantId,f.otherBranch],[f.b.tenantId,f.foreign]]){
    ;(authWithCompany as jest.Mock).mockResolvedValue({user:{tenantId,id,role:'manager'}})
    expect((await load()).status).toBe(404)
  }
})

import {POST as create} from '@/app/api/restaurant-orders/route'
import {POST as send} from '@/app/api/restaurant-orders/[id]/send/route'
import {GET as orderDetail} from '@/app/api/restaurant-orders/[id]/route'
import {request} from '@/lib/db/test-support/kitchen-settlement'

test('rejected, replayed and empty sends cannot create another printable identity',async()=>{
  const response=await create(request('restaurant-orders','POST',{orderType:'takeaway',items:[
    {itemId:f.a1.line.itemId,itemName:'Hummus',quantity:1,unitPrice:'1.250'}]}))
  const {id,updatedAt}=await response.json()
  const params={params:Promise.resolve({id})}
  const key=crypto.randomUUID()
  const submit=(expectedUpdatedAt:string,token:string)=>{
    const req=request('restaurant-orders/'+id+'/send','POST',{expectedUpdatedAt})
    req.headers.set('Idempotency-Key',token)
    return send(req,params)
  }
  const first=await (await submit(updatedAt,key)).json()
  expect(first.batch.id).toBeTruthy()
  expect((await (await submit(updatedAt,key)).json()).batch.id).toBe(first.batch.id)
  expect((await submit(updatedAt,crypto.randomUUID())).status).toBe(409)
  expect((await (await submit(first.order.updatedAt,crypto.randomUUID())).json()).batch).toBeNull()
  const detail=await orderDetail(new NextRequest('http://localhost/api/restaurant-orders/'+id),params)
  expect((await detail.json()).kitchenOrders).toMatchObject([{id:first.batch.id,withdrawals:[]}])
})

test('first manual print is durable, scoped to the tenant and branch and independent of the device',async()=>{
  const {POST}=await import('@/app/api/kitchen-orders/[id]/print/route')
  const body=await bill()
  expect((await drawer(body)).status).toBe(200)
  const {rows:[{id}]}=await pg.query<{id:string}>('select id from kitchen_orders where restaurant_order_id=$1',[body.restaurantOrderId])
  const branchId=f.a1.branchId
  await pg.query("update branches set kitchen_output='cashier' where id=$1",[branchId])
  const print=(input:object={branchId,screen:'cashier'})=>POST(request('kitchen-orders/'+id+'/print','POST',input),{params:Promise.resolve({id})})
  const actor=(tenantId:string,userId:string,role:string)=>{
    ;(authWithCompany as jest.Mock).mockResolvedValue({user:{tenantId,id:userId,role,mode:'company',isOwner:role==='owner'}})
  }
  expect((await print({branchId,screen:'cashier',automatic:true,expectedUpdatedAt:'2020-01-01T00:00:00Z'})).status).toBe(409)
  expect((await print({})).status).toBe(400)
  expect((await print({branchId,screen:'kds'})).status).toBe(409)
  expect((await print({branchId:f.a2.branchId,screen:'cashier'})).status).toBe(404)
  actor(f.b.tenantId,f.foreign,'owner')
  expect((await print()).status).toBe(404)
  actor(f.a.tenantId,f.otherBranch,'manager')
  expect((await print()).status).toBe(404)
  const stamp=async()=> (await pg.query('select printed_at,printed_by from kitchen_orders where id=$1',[id])).rows[0]
  expect(await stamp()).toEqual({printed_at:null,printed_by:null})
  actor(f.a.tenantId,f.cashier,'owner')
  expect(await (await print()).json()).toEqual({copy:false})
  const detail=await GET(new NextRequest('http://localhost/api/kitchen-orders/'+id),{params:Promise.resolve({id})})
  expect(detail.status).toBe(200)
  expect(await detail.json()).not.toHaveProperty('printedBy')
  const first=await stamp()
  expect(first).toEqual({printed_at:expect.anything(),printed_by:f.cashier})
  actor(f.a.tenantId,f.colleague,'owner')
  expect(await (await print()).json()).toEqual({copy:true})
  expect(await stamp()).toEqual(first)
})

test('a live automatic claim wins once across users, later manual request is COPY',async()=>{
  const {POST}=await import('@/app/api/kitchen-orders/[id]/print/route')
  const createResult=await create(request('restaurant-orders','POST',{posOpeningEntryId:f.openings[0].id,orderType:'takeaway',items:[
    {itemId:f.a1.line.itemId,itemName:'Hummus',quantity:1,unitPrice:'1.250'}]}))
  const {id:orderId,updatedAt,branchId}=await createResult.json()
  expect([f.a1.branchId,f.a2.branchId]).toContain(branchId)
  const req=request('restaurant-orders/'+orderId+'/send','POST',{expectedUpdatedAt:updatedAt})
  const {batch}=await (await send(req,{params:Promise.resolve({id:orderId})})).json()
  await pg.query("update branches set kitchen_output='cashier' where id=$1",[branchId])
  const ctx={params:Promise.resolve({id:batch.id})}
  const detail=await (await GET(new NextRequest('http://localhost/api/kitchen-orders/'+batch.id),ctx)).json()
  const claim=(extra:object)=>POST(request('kitchen-orders/'+batch.id+'/print','POST',{branchId,screen:'cashier',...extra}),ctx)
  const auto={automatic:true,expectedUpdatedAt:detail.updatedAt}
  expect(await (await claim(auto)).json()).toEqual({copy:false})
  ;(authWithCompany as jest.Mock).mockResolvedValue({user:{tenantId:f.a.tenantId,id:f.colleague,role:'owner',mode:'company',isOwner:true}})
  expect(await (await claim(auto)).json()).toEqual({copy:true})
  expect(await (await claim({})).json()).toEqual({copy:true})
  await pg.query('update kitchen_orders set left_screen_at=now() where id=$1',[batch.id])
  expect((await claim(auto)).status).toBe(409)
})

import {POST as removeServiceCharge} from '@/app/api/restaurant-orders/[id]/service-charge/remove/route'
import {kitchenDocument} from '../documents'
import {capturePrintContext} from '../print-context'

const HIDDEN_ORDER_KEYS = [
  'servicePolicyRevision', 'serviceRateBps', 'serviceBase', 'serviceAmount', 'serviceCurrency',
  'serviceRemovedAt', 'serviceRemovedAmount', 'serviceRemovalId',
  'discountType', 'discountValue', 'discountAmount', 'discountReason',
  'subtotal', 'taxAmount', 'taxBreakdown', 'tipAmount', 'total',
  'saleId', 'customerId', 'serverId', 'createdBy', 'cancellationReason', 'cancelledAt',
  'deliveryAddress', 'deliveryPhone', 'deliveryNotes', 'driverName', 'driverPhone', 'deliveryFee',
] as const

const HIDDEN_KEY_SET = new Set<string>(HIDDEN_ORDER_KEYS)
const PRIVATE_MONEY_VALUES = [
  '10.000', '1.200', '11.200', '0.000', '12.00', '1200', 1200, 1.2, 11.2, 'KWD',
] as const
const SERVICE_KEY_TOKENS = [
  'service_charge_removed', 'service_charge', 'serviceAmount', 'serviceRemovedAmount', 'serviceRemovalId',
] as const

function collectObjectEntries(
  value: unknown,
  path = '$',
): { keys: Array<{ path: string; key: string }>; leaves: Array<{ path: string; value: unknown }> } {
  const keys: Array<{ path: string; key: string }> = []
  const leaves: Array<{ path: string; value: unknown }> = []
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      const nested = collectObjectEntries(entry, `${path}[${index}]`)
      keys.push(...nested.keys)
      leaves.push(...nested.leaves)
    })
  } else if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      const childPath = `${path}.${key}`
      keys.push({ path: childPath, key })
      const nested = collectObjectEntries(entry, childPath)
      keys.push(...nested.keys)
      leaves.push(...nested.leaves)
    }
  } else {
    leaves.push({ path, value })
  }
  return { keys, leaves }
}

function assertNoPrivateKitchenPayloadData(
  payload: unknown,
  forbiddenExactValues: readonly (string | number)[],
  forbiddenTextSubstrings: readonly string[],
) {
  const { keys, leaves } = collectObjectEntries(payload)
  const keyViolations = keys.filter(({ key }) => HIDDEN_KEY_SET.has(key) || /service/i.test(key))
  expect(keyViolations).toEqual([])

  const exactSet = new Set<string | number>(forbiddenExactValues)
  const valueViolations = leaves.filter(({ value }) =>
    ((typeof value === 'string' || typeof value === 'number') && exactSet.has(value)) ||
    (typeof value === 'string' && forbiddenTextSubstrings.some(token => value.includes(token))),
  )
  expect(valueViolations).toEqual([])
}

test('keeps service charge, removal reason and financial fields out of live kitchen ticket and document (AC-038/R09)', async () => {
  const { rows: [previousPolicy] } = await pg.query<{
    service_charge_enabled: boolean
    service_charge_rate_bps: number | null
    service_charge_revision: string | number
    service_charge_updated_at: Date | null
  }>(
    `select service_charge_enabled, service_charge_rate_bps, service_charge_revision,
       service_charge_updated_at
     from tenants where id=$1`,
    [f.a.tenantId],
  )
  await pg.query(
    `update tenants set service_charge_enabled=true, service_charge_rate_bps=1200,
       service_charge_revision=7, service_charge_updated_at=now() where id=$1`,
    [f.a.tenantId],
  )

  try {
    const tableId = crypto.randomUUID()
    await pg.query(
      'insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
      [tableId, f.a.tenantId, 'Table R09'],
    )
    const createdRes = await create(request('restaurant-orders', 'POST', {
      tableId,
      orderType: 'dine_in',
      posOpeningEntryId: f.openings[0].id,
      items: [{
        itemId: f.a1.line.itemId,
        itemName: 'Hummus',
        quantity: 8,
        unitPrice: '1.250',
        notes: 'No garlic, extra lemon',
        modifiers: [],
      }],
    }))
    expect(createdRes.status).toBe(200)
    const created = await createdRes.json() as {
      id: string
      orderNo: string
      updatedAt: string
      subtotal: string
      serviceBase: string
      serviceAmount: string
      serviceRateBps: number
      servicePolicyRevision: number
      serviceCurrency: string
      total: string
    }
    expect(created).toMatchObject({
      subtotal: '10.000',
      serviceBase: '10.000',
      serviceAmount: '1.200',
      serviceRateBps: 1200,
      servicePolicyRevision: 7,
      serviceCurrency: 'KWD',
      total: '11.200',
    })

    const sentRes = await send(
      request('restaurant-orders/' + created.id + '/send', 'POST', { expectedUpdatedAt: created.updatedAt }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(sentRes.status).toBe(200)
    const sent = await sentRes.json() as {
      batch: { id: string; batchNo: number }
      order: { updatedAt: string }
    }
    expect(sent.batch.id).toBeTruthy()
    expect(sent.batch.batchNo).toBeGreaterThan(0)

    const ticketCtx = { params: Promise.resolve({ id: sent.batch.id }) }
    const loadTicket = () => GET(new NextRequest('http://localhost/api/kitchen-orders/' + sent.batch.id), ticketCtx)

    // Verify charged state before removal never exposes service amounts or policy metadata.
    const chargedRes = await loadTicket()
    expect(chargedRes.status).toBe(200)
    const chargedTicket = await chargedRes.json() as Record<string, unknown>
    assertNoPrivateKitchenPayloadData(chargedTicket, PRIVATE_MONEY_VALUES, SERVICE_KEY_TOKENS)

    // Remove the service charge with a unique internal reason.
    const removalReason = 'R09-service-removal-secret-' + crypto.randomUUID()
    const removedRes = await removeServiceCharge(
      request('restaurant-orders/' + created.id + '/service-charge/remove', 'POST', {
        expectedUpdatedAt: sent.order.updatedAt,
        reason: '  ' + removalReason + '  ',
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(removedRes.status).toBe(200)
    const removed = await removedRes.json() as {
      id: string
      serviceCharge: { percentage: string; base: string; amount: string; removed: boolean; removalId: string }
      total: string
    }
    expect(removed).toMatchObject({
      id: created.id,
      serviceCharge: { percentage: '12.00', base: '10.000', amount: '0.000', removed: true },
      total: '10.000',
    })
    const removalId = removed.serviceCharge.removalId
    expect(typeof removalId).toBe('string')

    // Positive audit evidence: the trimmed removal reason IS persisted in activity_logs.
    const { rows: activities } = await pg.query<{
      user_id: string | null
      action: string
      entity_type: string
      entity_id: string | null
      entity_name: string | null
      metadata: Record<string, unknown>
    }>(
      `select user_id, action, entity_type, entity_id, entity_name, metadata
       from activity_logs
       where tenant_id=$1 and entity_id=$2 and metadata->>'event'='service_charge_removed'`,
      [f.a.tenantId, created.id],
    )
    expect(activities).toHaveLength(1)
    expect(activities[0]).toMatchObject({
      user_id: f.cashier,
      action: 'update',
      entity_type: 'restaurant_order',
      entity_id: created.id,
      entity_name: created.orderNo,
      metadata: {
        event: 'service_charge_removed',
        removalId,
        branchId: f.a1.branchId,
        currency: 'KWD',
        removedAmount: '1.200',
        reason: removalReason,
        beforeTotal: '11.200',
        afterTotal: '10.000',
        policyRevision: '7',
      },
    })

    // Server kitchen ticket projection after removal carries no service, removal or financial data.
    const ticketRes = await loadTicket()
    expect(ticketRes.status).toBe(200)
    const ticketPayload = await ticketRes.json() as Parameters<typeof kitchenDocument>[0] & {
      branchTimeZone?: string
    }
    expect(ticketPayload.withdrawals).toEqual([])
    expect(ticketPayload.printItems).toHaveLength(1)
    expect(ticketPayload.printItems[0]).toMatchObject({
      itemName: 'Hummus',
      notes: 'No garlic, extra lemon',
      remainingQuantity: 8,
      voidedQuantity: 0,
    })

    const privateTextTokens = [removalReason, removalId, ...SERVICE_KEY_TOKENS]
    assertNoPrivateKitchenPayloadData(ticketPayload, PRIVATE_MONEY_VALUES, privateTextTokens)

    // Render the real server response through kitchenDocument.
    const html = kitchenDocument(
      ticketPayload,
      capturePrintContext({ branchTimeZone: ticketPayload.branchTimeZone }),
      key => key,
    )
    for (const token of [...privateTextTokens, '10.000', '1.200', '11.200', '0.000', '12.00', 'KWD']) {
      expect(html).not.toContain(token)
    }
    expect(html).not.toMatch(/(?:^|[^0-9])1200(?:$|[^0-9])/)
    expect(html).not.toMatch(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)

    expect(html).toContain('<bdi dir="ltr">' + created.orderNo + '</bdi>')
    expect(html).toContain('<div style="white-space:nowrap">batch <bdi dir="ltr">' + sent.batch.batchNo + '</bdi></div>')
    expect(html).toContain('Table R09')
    expect(html).toContain('Hummus')
    expect(html).toContain('No garlic, extra lemon')
    expect(html).toContain('<div>submitted <bdi dir="ltr">8</bdi></div>')
    expect(html).toContain('<div>withdrawn <bdi dir="ltr">0</bdi></div>')
    expect(html).toContain('<div>remaining <bdi dir="ltr">8</bdi></div>')
  } finally {
    await pg.query(
      `update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2,
         service_charge_revision=$3, service_charge_updated_at=$4 where id=$5`,
      [
        previousPolicy.service_charge_enabled,
        previousPolicy.service_charge_rate_bps,
        previousPolicy.service_charge_revision,
        previousPolicy.service_charge_updated_at,
        f.a.tenantId,
      ],
    )
  }
})
