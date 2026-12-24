/** @jest-environment node */
import { errorContractHeaders } from '@/lib/errors/contract'
import type { PGlite } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import {drizzle} from 'drizzle-orm/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedSplitFixture, storedOrderVersion } from '@/lib/db/test-support/restaurant-bill-split-fixture'
import { authWithCompany } from '@/lib/auth'

let pg: PGlite
jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => {
  // resolve-user imports the DB barrel, which imports this auth mock again.
  // Defer that import until the mock has been registered.
  const loadResolvers = () =>
    jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user')

  return {
    authWithCompany: jest.fn(),
    get resolveUserId() {
      return loadResolvers().resolveUserId
    },
    get resolveUserIdRequired() {
      return loadResolvers().resolveUserIdRequired
    },
  }
})
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedSplitFixture>>
beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedSplitFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

beforeEach(() => {
  jest.clearAllMocks()
  const user = { id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
    role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant' }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user })
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

import {POST as allocate} from '@/app/api/restaurant-orders/[id]/split/route'
import {PUT as change} from '@/app/api/restaurant-orders/[id]/route'
import {POST as checkout} from '@/app/api/sales/route'
import {GET as read} from '@/app/api/sales/[id]/route'
import {POST as payment} from '@/app/api/sales/[id]/payments/route'

export async function freshSplitScenario(closed=false, deliveryFee?:string){
  const {a,a1,t7}=f
  const tableId = deliveryFee === undefined ? crypto.randomUUID() : null
  const orderType = tableId ? 'dine_in' : 'delivery'
  const id=crypto.randomUUID()
  if (tableId) await pg.query("insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)",[tableId,a.tenantId,id])
  await pg.query(`insert into restaurant_orders(id,tenant_id,branch_id,table_id,order_no,status,order_type,subtotal,total,updated_at,delivery_fee)
    values($1,$2,$3,$4,$5,$6,$7,5.250,5.250,now(),$8)`,[id,a.tenantId,a1.branchId,tableId,id,closed?'closed':'open',orderType,deliveryFee??'0'])
  if (deliveryFee !== undefined) await pg.query(`update restaurant_orders set delivery_policy_state='manual',
    delivery_decision_revision=1,delivery_accepted_at=now() where id=$1`, [id])
  const updatedAt=await storedOrderVersion(pg,id)
  if (tableId) await pg.query("update restaurant_tables set status='occupied',current_order_id=$1 where id=$2",[id,tableId])
  const sources=t7.sources.map(source=>({...source,id:crypto.randomUUID(),orderId:id}))
  for(const line of sources)await pg.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
    values($1,$2,$3,$4,$5,$6,$7)`,[line.id,a.tenantId,id,line.itemId,line.itemName,line.quantity,line.unitPrice])
  const parts=t7.parts.map(p=>({...p,lines:p.lines.map(l=>({...l,
    restaurantOrderItemId:sources[t7.sources.findIndex(s=>s.id===l.restaurantOrderItemId)].id}))}))
  return splitScenario({sources,parts,order:{...t7.order,id,tableId,orderType,updatedAt}})
}

export function splitScenario(t7=f.t7){
  const {a1,openings}=f
  async function singleProduct(item:typeof f.shared){
    const line=t7.sources[0]
    await rows('delete from restaurant_order_items where order_id=$1 and id<>$2',[t7.order.id,line.id])
    await rows('update restaurant_order_items set item_id=$1,item_name=$2,unit_price=$3,quantity=1 where id=$4',
      [item.id,item.name,item.sellingPrice,line.id])
    await rows('update restaurant_orders set subtotal=$1,total=$1 where id=$2',[item.sellingPrice,t7.order.id])
    t7.sources.splice(1)
    Object.assign(line,{itemId:item.id,itemName:item.name,unitPrice:item.sellingPrice,quantity:1})
  }
  const params=Promise.resolve({id:t7.order.id})
  const rows=async(sql:string,args:unknown[]=[])=> (await pg.query<Record<string,unknown>>(sql,args)).rows
  const request=(body:object,key=crypto.randomUUID(),method='POST')=>new NextRequest('http://localhost/api/sales',{
    method,headers:{...errorContractHeaders(),'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)})
  const split=(data:object,key=crypto.randomUUID())=>allocate(request(data,key),{params})
  const sale=(data:object,key=crypto.randomUUID())=>checkout(request(data,key))
  const order=(data:object)=>change(request(data,crypto.randomUUID(),'PUT'),{params})
  const detail=(id:string)=>read(new NextRequest('http://localhost/api/sales/'+id),{params:Promise.resolve({id})})
  const collect=(id:string,amount:string,key=crypto.randomUUID(),expectedOutstanding='3.250',extra:object={})=>payment(request({method:'cash',amount,expectedOutstanding,...extra},key),{params:Promise.resolve({id})})
  async function confirm(customerId?:string,count?:number,index=0){
    if(customerId)await rows('update restaurant_orders set customer_id=$1 where id=$2',[customerId,t7.order.id])
    const draft={expectedUpdatedAt:t7.order.updatedAt.toISOString(),...(count?{mode:'equal',partCount:count}:{mode:'item',parts:t7.parts})}
    const preview=await split({...draft,action:'preview'})
    expect(preview.status).toBe(200)
    const confirmed=await split({...draft,action:'confirm',previewDigest:(await preview.json()).previewDigest})
    expect(confirmed.status).toBe(200)
    const saved=await confirmed.json()
    return {saved,body:partBody(saved.split.parts[index],saved.updatedAt,saved.split.allocationDigest,customerId)}
  }
  function partBody(part:{id:string;subtotal:string;total:string;lines:Array<{id:string;restaurantOrderItemId:string;
    grossAmount:string;quantityNumerator:string;quantityDenominator:string}>},expectedUpdatedAt:string,allocationDigest:string,customerId?:string){
    const cartItems=part.lines.map((line:{id:string;restaurantOrderItemId:string;grossAmount:string;quantityNumerator:string;quantityDenominator:string})=>{
      const source=t7.sources.find(l=>l.id===line.restaurantOrderItemId)!
      return {restaurantOrderItemId:source.id,itemId:source.itemId,name:source.itemName,unitPrice:source.unitPrice,
        restaurantBillPartLineId:line.id,total:line.grossAmount,quantityShare:{numerator:line.quantityNumerator,denominator:line.quantityDenominator}}
    })
    const body={customerId,cartItems,restaurantOrderId:t7.order.id,restaurantBillPartId:part.id,
      expectedUpdatedAt,allocationDigest,orderType:t7.order.orderType,
      warehouseId:a1.warehouseId,posOpeningEntryId:openings[0].id,paymentMethod:'cash',
      subtotal:part.subtotal,total:part.total,amountPaid:part.total}
    return body
  }
  return {db:drizzle(pg,{schema}),f,t7,rows,singleProduct,split,sale,order,detail,collect,confirm,partBody}
}
