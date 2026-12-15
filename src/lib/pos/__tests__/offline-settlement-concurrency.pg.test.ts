/** @jest-environment node */
import {migratedTemplate,expectLocked,mockPool,fixture,postgresRace,describeIf} from '@/lib/db/test-support/offline-postgres'
import {randomUUID} from 'node:crypto'
import {NextRequest} from 'next/server'
import {POST as resolve} from '@/app/api/pos/offline/reviews/[reviewId]/resolve/route'
import {submit,commandsFor} from '@/lib/db/test-support/offline-commands'
import {call,login,origin} from '@/lib/db/test-support/offline-fixture'
import {cashBill,attempt,paymentRequest} from '@/lib/db/test-support/offline-cash'
import {POST as closeShift} from '@/app/api/pos-opening-entries/[id]/close/route'
import {closeRequest} from '@/lib/db/test-support/shift-checkout'
import {POST} from '@/app/api/sales/route'
import {DELETE,PUT} from '@/app/api/restaurant-orders/[id]/route'
const opening=/from "pos_opening_entries"[\s\S]*for (no key update|update|share)/i
const parent=/from "restaurant_orders"[\s\S]*for update/i
describeIf('PostgreSQL cash races',()=>{
 migratedTemplate()
 describeIf('prepared settlement contention',()=>{
  const {setup,teardown,race,togetherAtReservation}=postgresRace()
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
      waiting:/pg_advisory_xact_lock\(hashtextextended\(/i,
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

  it('I1 leaves catalog rows available to a stock writer at the branch gate',async()=>{
    const f=fixture
    const create=f.make(7)
    const replies=await race(/pg_advisory_xact_lock.*pos_open_table_bills/i,()=>submit(create),()=>submit(create),{
      verify:async()=>{
        const probe=await mockPool.query('select id from items where tenant_id=$1 and id=$2 for no key update nowait',[f.a.tenantId,f.line.itemId])
        expect(probe.rowCount).toBe(1)
      },
      waiting:/pg_advisory_xact_lock\(hashtextextended\(/i
    })
    expect(replies.map(reply=>reply.status)).toEqual([200,200])
  },60000)

  it.each([false,true])('I2 creates two bills on one opening after both installations reserve, immediate FK %s',async immediate=>{
    const f=fixture
    const other=await commandsFor({...f,pg:mockPool},'1.250',f.server)
    const left=f.make(immediate?9:8),right=other.make(1)
    expect(right.scope.openingId).toBe(left.scope.openingId)
    expect(right.deviceId).not.toBe(left.deviceId)
    expect(await togetherAtReservation(immediate,()=>submit(left),()=>submit(right))).toEqual([200,200])
    const saved=await mockPool.query("select distinct restaurant_order_id from pos_offline_actions where tenant_id=$1 and id=any($2::uuid[]) and state='confirmed' and restaurant_order_id is not null",[f.a.tenantId,[left.actionId,right.actionId]])
    expect(saved.rowCount).toBe(2)
  },60000)

  it('F2 settles before a concurrent DELETE of the same order',async()=>{
    const f=fixture
    const {tenantId}=f.scope
    const {order,pay}=await cashBill(f,10)
    const remove=()=>DELETE(new NextRequest(origin+'/api/restaurant-orders/'+order.id,{method:'DELETE'}),{params:Promise.resolve({id:order.id})})
    const [sale,deleted]=await race(parent,()=>attempt(pay),remove,{
      verify:()=>expectLocked('restaurant_orders',tenantId,order.id)
    })
    expect([sale.status,deleted.status]).toEqual([200,400])
    expect((await mockPool.query('select sale_id from restaurant_orders where tenant_id=$1 and id=$2',[tenantId,order.id])).rows).toEqual([{sale_id:(await sale.json()).id}])
    expect((await mockPool.query('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,pay.actionId])).rows).toEqual([])
  },60000)

  it('F4 locks the opening exclusively before entering the branch for a new bill',async()=>{
    const f=fixture
    const other=await commandsFor({...f,pg:mockPool},'1.250',f.server)
    const {tenantId,openingId}=f.scope
    const results=await race(/pg_advisory_xact_lock.*pos_open_table_bills/i,()=>submit(f.make(12)),()=>submit(other.make(1)),{
      verify:async()=>{
        await expect(mockPool.query('select id from pos_opening_entries where tenant_id=$1 and id=$2 for share nowait',[tenantId,openingId])).rejects.toMatchObject({code:'55P03'})
      },
      waiting:/pos_opening_entries/i
    })
    expect(results.map(r=>r.status)).toEqual([200,200])
  },60000)

  it('F3 locks the transfer target before competing with an online header PUT',async()=>{
    const f=fixture
    const {tenantId,openingId,posProfileId}=f.scope
    const targetOpeningId=f.openings[1].id
    const create=f.make(14)
    const order=await (await submit(create)).json()
    const add=f.make(15,{clientOrderId:create.clientOrderId,operation:'line.add',body:f.line,dependsOn:[create.actionId]})
    await mockPool.query("update pos_opening_entries set status='closed' where tenant_id=$1 and id=$2",[tenantId,openingId])
    expect((await submit(add)).status).toBe(409)
    await mockPool.query('update pos_opening_entries set pos_profile_id=$3 where tenant_id=$1 and id=$2',[tenantId,targetOpeningId,posProfileId])
    await mockPool.query('insert into pos_profile_users (tenant_id,pos_profile_id,user_id) values ($1,$2,$3)',[tenantId,posProfileId,f.colleague])
    const [review]=(await mockPool.query('select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,add.actionId])).rows
    login(f.colleague,tenantId,'manager')
    const transfer=()=>call(resolve,{decision:'transfer',targetOpeningId,decisionId:randomUUID(),chainDigest:review.chain_digest,expectedReviewVersion:'1',reason:'Carry unpaid bill'},{reviewId:review.id})
    const update=()=>PUT(paymentRequest('/api/restaurant-orders/'+order.id,{expectedUpdatedAt:order.updatedAt,orderType:'takeaway'},randomUUID(),'PUT'),{params:Promise.resolve({id:order.id})})
    const results=await race(parent,transfer,update,{
      verify:()=>expectLocked('pos_opening_entries',tenantId,targetOpeningId),
      waiting:/pos_opening_entries/i
    })
    expect(results.map(r=>r.status)).toEqual([200,409])
    expect((await mockPool.query('select resolution from pos_offline_reviews where tenant_id=$1 and id=$2',[tenantId,review.id])).rows).toEqual([{resolution:'transfer'}])
  },60000)
 })
 describeIf('bound completion across registers',()=>{
  const {setup,teardown,race}=postgresRace()
  beforeAll(setup,120_000)
  afterAll(teardown,120_000)
  it('N1 completes A while B adds a line on another open shift in the same branch',async()=>{
    const f=fixture
    const {tenantId,openingId}=f.scope
    const {pay,complete}=await cashBill(f)
    const sale=await (await attempt(pay)).json()
    const finish=complete(sale.id,sale.restaurantOrderUpdatedAt)

    login(f.colleague,tenantId)
    const other=await commandsFor({...f,cashier:f.colleague,openings:[f.openings[1]],pg:mockPool},'1.250',f.server)
    expect(other.scope.branchId).toBe(f.scope.branchId)
    expect(other.scope.openingId).not.toBe(openingId)
    const bill=other.make()
    expect((await submit(bill)).status).toBe(200)
    const add=other.make(2,{operation:'line.add',clientOrderId:bill.clientOrderId,dependsOn:[bill.actionId],body:other.line})
    login(f.cashier,tenantId)
    const branch=/pg_advisory_xact_lock.*pos_open_table_bills/i
    const replies=await race(branch,()=>attempt(finish),()=>{
      login(f.colleague,tenantId)
      return submit(add)
    },{verify:()=>expectLocked('pos_opening_entries',tenantId,openingId),waiting:branch})
    expect(replies.map(r=>r.status)).toEqual([200,200])
    expect((await replies[0].json()).status).toBe('completed')
    expect((await replies[1].json()).items).toHaveLength(2)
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
