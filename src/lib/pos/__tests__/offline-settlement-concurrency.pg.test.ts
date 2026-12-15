/** @jest-environment node */
import {migratedTemplate,expectLocked,mockPool,fixture,postgresRace,describeIf} from '@/lib/db/test-support/offline-postgres'
import {commandsFor} from '@/lib/db/test-support/offline-commands'
import {cashBill,attempt,paymentRequest} from '@/lib/db/test-support/offline-cash'
import {POST as closeShift} from '@/app/api/pos-opening-entries/[id]/close/route'
import {closeRequest} from '@/lib/db/test-support/shift-checkout'
import {POST} from '@/app/api/sales/route'
import {PUT} from '@/app/api/restaurant-orders/[id]/route'
const opening=/from "pos_opening_entries"[\s\S]*for (update|share)/i
const parent=/from "restaurant_orders"[\s\S]*for update/i
describeIf('PostgreSQL cash races',()=>{
 migratedTemplate()
 describeIf('prepared settlement contention',()=>{
  const {setup,teardown,race}=postgresRace()
  beforeAll(setup,120_000)
  afterAll(teardown,120_000)
  it.each([true,false])('recovers one paid bill across installations, original first %s',async first=>{
    const f=fixture
    const other=await commandsFor({...f,pg:mockPool},'1.250',f.server)
    const {order,pay,body,common}=await cashBill(f,first?1:4)
    const {rows}=await mockPool.query('select receipt_prefix from pos_offline_devices where tenant_id=$1 and id=$2',[f.a.tenantId,other.deviceId])
    const second=other.make(1,{...common,dependsOn:[],origin:'online',operation:'sale.create',body:{...body,offlineReceiptNo:'OFF-'+rows[0].receipt_prefix+'-00000001'}})
    const winner=first?pay:second,loser=first?second:pay
    const responses=await race(parent,()=>attempt(winner),()=>attempt(loser),{
      waiting:/pg_advisory_xact_lock/i,
      verify:async()=>{
        await expectLocked('restaurant_orders',f.a.tenantId,order.id)
        const {rows}=await mockPool.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) acquired',[f.a.tenantId+':offline-cash:'+pay.clientOrderId])
        expect(rows[0].acquired).toBe(false)
      }
    })
    expect(responses.map(r=>r.status)).toEqual([200,409])
    const recovered=await (await attempt(winner)).json()
    expect((await mockPool.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2',[f.a.tenantId,order.id])).rows).toEqual([{id:recovered.id}])
    expect((await mockPool.query('select unresolved_amount from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,loser.actionId])).rows).toEqual([{unresolved_amount:'2.500'}])
  },60000)
 })
 for(const first of [true,false])describeIf('close race, sale first '+first,()=>{
  const {setup,teardown,race}=postgresRace()
  beforeAll(setup,120_000)
  afterAll(teardown,120_000)
  it('orders settlement before the closing snapshot or retains a late review',async()=>{
    const f=fixture,id=f.scope.openingId
    const {pay}=await cashBill(f)
    const close=()=>closeShift(closeRequest(id,first?'102.500':'100.000'),{params:Promise.resolve({id})})
    const sale=()=>attempt(pay)
    const [a,b]=await race(opening,first?sale:close,first?close:sale,{
      verify:()=>expectLocked('pos_opening_entries',f.a.tenantId,id)
    })
    expect(a.ok).toBe(true)
    if(first)expect(b.ok).toBe(true)
    else expect([b.status,await b.json()]).toEqual([409,expect.objectContaining({reason:'SHIFT_CLOSED'})])
  },60000)
 })
 describeIf('interrupted collection',()=>{
  const {setup,teardown,race}=postgresRace()
  beforeAll(setup,120_000)
  afterAll(teardown,120_000)
  it.each(['pos','drawer'])('blocks a competing %s writer under the parent lock',async writer=>{
    const f=fixture
    const {order,request,body,common}=await cashBill(f,writer==='pos'?1:4)
    const cmd=f.make(writer==='pos'?2:5,{...common,operation:'sale.create',body:{...body,status:'prepared_uncertain'}})
    const competing=()=>writer==='pos'?POST(paymentRequest('/api/sales',request,crypto.randomUUID())):
      PUT(paymentRequest('/api/restaurant-orders/'+order.id,{status:'completed',expectedUpdatedAt:order.updatedAt,payments:request.payments},crypto.randomUUID(),'PUT'),{params:Promise.resolve({id:order.id})})
    const result=await race(parent,()=>attempt(cmd),competing,{
      verify:()=>expectLocked('restaurant_orders',f.a.tenantId,order.id)
    })
    expect(result.map(r=>r.status)).toEqual([409,409])
    expect((await result[1].json()).error).toBe('PAYMENT_VERIFICATION_PENDING')
  },60000)
 })
})
