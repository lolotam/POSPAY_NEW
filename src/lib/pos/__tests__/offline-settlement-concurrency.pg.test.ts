/** @jest-environment node */
import {isolatedPostgresRaces,expectLocked,mockPool,fixture,describeIf} from '@/lib/db/test-support/offline-postgres'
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
import { POST as recoverTerminal } from '@/app/api/pos/offline/reviews/[reviewId]/resolve-preparation/route'
const {race,reportDuringRecovery,togetherAtReservation}=isolatedPostgresRaces()

// Orders collects from a closed bill. Use the real transition and sign
// the resulting version so either contender can legitimately win.
async function competingBill(f:typeof fixture,index:number,writer:string){
  const bill=await cashBill(f,index)
  if(writer==='drawer'){
    const {order}=bill
    const response=await PUT(paymentRequest('/api/restaurant-orders/'+order.id,
      {status:'closed',expectedUpdatedAt:order.updatedAt},randomUUID(),'PUT'),{params:Promise.resolve({id:order.id})})
    expect(response.status).toBe(200)
    const closed=await response.json()
    expect(closed).toMatchObject({status:'closed',id:order.id,updatedAt:expect.any(String)})
    bill.order=closed
    bill.common.baseVersion=closed.updatedAt
    bill.request.expectedUpdatedAt=closed.updatedAt
  }
  return bill
}

const opening=/from "pos_opening_entries"[\s\S]*for (no key update|update|share)/i
const parent=/from "restaurant_orders"[\s\S]*for update/i
// The real drawer writer (PUT /api/restaurant-orders/[id]) locks the parent
// FOR NO KEY UPDATE: the observer of that race accepts both lock strengths
// and stays anchored to the restaurant_orders table.
const parentNoKeyUpdate=/from "restaurant_orders"[\s\S]*for (?:no key )?update/i
describeIf('PostgreSQL cash races',()=>{
 describeIf('prepared settlement contention',()=>{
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
  it.each(['pos','drawer'])('blocks a competing %s writer under the parent lock',async writer=>{
    const f=fixture
    const {order,request,body,common}=await competingBill(f,writer==='pos'?1:4,writer)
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

import { POST as reportTerminal } from '@/app/api/pos/offline/terminal-reports/route'

describeIf('Standalone terminal coverage and collection guards',()=>{
  const body={method:'knet',terminalId:'K01',businessDate:'2026-12-12',currency:'KWD',amount:'2.500'}
  it.each(['pos','drawer'])('holds the original parent against %s until registration commits',async writer=>{
    const f=fixture
    const index=writer==='pos'?1:4
    const {order,request,common}=await competingBill(f,index,writer)
    const cmd=f.make(index+1,{...common,operation:'payment.verify',body})
    const competing=()=>writer==='pos'?POST(paymentRequest('/api/sales',request,randomUUID())):
      PUT(paymentRequest('/api/restaurant-orders/'+order.id,{status:'completed',expectedUpdatedAt:order.updatedAt,payments:request.payments},randomUUID(),'PUT'),{params:Promise.resolve({id:order.id})})
    const result=await race(parent,()=>submit(cmd),competing,{
      verify:()=>expectLocked('restaurant_orders',f.a.tenantId,order.id),
    })
    expect(result.map(r=>r.status)).toEqual([409,409])
    expect((await result[1].json()).error).toBe('PAYMENT_VERIFICATION_PENDING')
  },60000)
  it.each([false,true])('rechecks newly discovered bills before terminal recovery, unsafe locking join %s',async unsafeJoin=>{
    const f=fixture
    const {common}=await cashBill(f)
    const cmd=f.make(2,{...common,operation:'payment.verify',body})
    const now=Date.now()
    const report={decisionId:randomUUID(),branchId:f.a1.branchId,terminalId:body.terminalId,businessDate:body.businessDate,
      reportReference:'RACE',coverageFrom:new Date(now-60000).toISOString(),coverageTo:new Date(now+60000).toISOString(),
      completeCoverageConfirmed:true,entries:[],reviews:[],reason:'Complete terminal report'}
    const raceResult=reportDuringRecovery(()=>call(reportTerminal,report),async()=>{
      expect((await submit(cmd)).status).toBe(409)
      const [review]=(await mockPool.query('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',
        [f.a.tenantId,cmd.actionId])).rows
      return ()=>call(recoverTerminal,{decision:'terminal_operated',decisionId:randomUUID(),expectedReviewVersion:'1',
        reason:'Operator confirmed',actionId:cmd.actionId,evidence:'terminal_log',knownTerminalFacts:{reference:'000077'}},{reviewId:review.id})
    },unsafeJoin)
    if(unsafeJoin){
      // Either backend can be chosen as the deadlock victim.
      const code=await raceResult.then(()=>null,error=>error.cause?.code??error.code)
      expect(code).toBe('40P01')
      return
    }
    const [stale,updated]=await raceResult
    expect([stale.status,await stale.json()]).toEqual([409,{error:'STALE_TERMINAL_REPORT'}])
    expect(updated.status).toBe(200)
    expect((await mockPool.query('select id from pos_offline_action_events where tenant_id=$1 and decision_id=$2',
      [f.a.tenantId,report.decisionId])).rowCount).toBe(0)
  },60000)

  it('makes a delayed registration wait for report finalization and flag the missing entry',async()=>{
    const f=fixture
    const {common}=await cashBill(f,7)
    const cmd=f.make(8,{...common,operation:'payment.verify',body})
    const report={decisionId:randomUUID(),branchId:f.a1.branchId,terminalId:body.terminalId,businessDate:body.businessDate,
      reportReference:'CLOSE',coverageFrom:'2026-12-12T00:00:00Z',coverageTo:'2026-12-13T00:00:00Z',
      completeCoverageConfirmed:true,entries:[],reviews:[],reason:'Checked terminal'}
    const lock=/pg_advisory_xact_lock\(hashtextextended/i
    const replies=await race(lock,()=>call(reportTerminal,report),()=>submit(cmd),{
      waiting:lock,
      verify:async()=>{
        const probe=await mockPool.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) acquired',[f.a.tenantId+':offline-terminal:K01'])
        expect(probe.rows[0].acquired).toBe(false)
      },
    })
    expect(replies.map(r=>r.status)).toEqual([200,409])
    const rows=await mockPool.query('select flagged_at from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,cmd.actionId])
    expect(rows.rows).toEqual([{flagged_at:expect.anything()}])
  },60000)
})

import { POST as verifyTerminalPayment } from '@/app/api/pos/offline/reviews/[reviewId]/verify-payment/route'
import { canonical } from '@/lib/pos/offline/queue'

describeIf('Manager confirmation of original electronic payments',()=>{
  it.each(['card','knet'] as const)('serializes two reviewers of one %s assignment',async method=>{
    const f=fixture
    const index=method==='card'?1:4
    const {order,request,common}=await cashBill(f,index)
    const facts={terminalId:'TERM-'+method.toUpperCase(),method,currency:'KWD' as const,businessDate:'2026-12-15',amount:'2.500'}
    const cmd=f.make(index+1,{...common,origin:'online',operation:'payment.verify',body:{...facts,request:{...request,payments:[]}}})
    const capture={...facts,reference:'000777',approvalShown:false,capturedAt:new Date().toISOString()}
    cmd.capture={...capture,signature:f.proof(f.hash(canonical({commandDigest:cmd.commandDigest,...capture})))}
    expect((await submit(cmd)).status).toBe(409)
    const reviewId=(await mockPool.query('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,cmd.actionId])).rows[0].id
    const entry={method,currency:facts.currency,amount:facts.amount,reference:capture.reference,outcome:'approved'}
    const decisionId=randomUUID()
    const now=Date.now()
    expect((await call(reportTerminal,{decisionId,branchId:f.a1.branchId,terminalId:facts.terminalId,businessDate:facts.businessDate,
      coverageFrom:new Date(now-60000).toISOString(),coverageTo:new Date(now+60000).toISOString(),reportReference:'FINAL',
      completeCoverageConfirmed:true,entries:[entry],reviews:[{reviewId,expectedReviewVersion:'1'}],reason:'Verified closing'})).status).toBe(200)
    const reportEventId=(await mockPool.query('select id from pos_offline_action_events where tenant_id=$1 and decision_id=$2',[f.a.tenantId,decisionId])).rows[0].id
    const approve=()=>call(verifyTerminalPayment,{...entry,decisionId:randomUUID(),expectedReviewVersion:'2',reportEventId,reason:'Approved original'},{reviewId})
    const mismatch=await call(verifyTerminalPayment,{...entry,reference:'000778',decisionId:randomUUID(),
      expectedReviewVersion:'2',reportEventId,reason:'Different reference'},{reviewId})
    expect(mismatch.status).toBe(409)
    expect((await mockPool.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2',[f.a.tenantId,order.id])).rowCount).toBe(0)
    const replies=await race(parent,approve,approve,{
      waiting:/pg_advisory_xact_lock/i,
      verify:async()=>{
        await expectLocked('restaurant_orders',f.a.tenantId,order.id)
        await expectLocked('pos_offline_reviews',f.a.tenantId,reviewId)
        await expectLocked('pos_opening_entries',f.a.tenantId,f.scope.openingId)
      },
    })
    expect(replies.map(r=>r.status)).toEqual([200,409])
    const result=await mockPool.query(`select p.reference from payments p join sales s on s.tenant_id=p.tenant_id and s.id=p.sale_id
      where s.tenant_id=$1 and s.restaurant_order_id=$2`,[f.a.tenantId,order.id])
    expect(result.rows).toEqual([{reference:'000777'}])
  },60000)
})

describeIf('Preceding collections and competing terminal originals',()=>{
  const facts={method:'card' as const,terminalId:'K02',businessDate:'2026-12-12',currency:'KWD' as const,amount:'2.500'}
  it.each(['pos','drawer'])('retains terminal evidence when %s commits first',async writer=>{
    const f=fixture
    const index=writer==='pos'?1:4
    const {order,request,common}=await competingBill(f,index,writer)
    const cmd=f.make(index+1,{...common,operation:'payment.verify',body:facts})
    const online=()=>writer==='pos'?POST(paymentRequest('/api/sales',request,randomUUID())):
      PUT(paymentRequest('/api/restaurant-orders/'+order.id,{status:'completed',expectedUpdatedAt:order.updatedAt,payments:request.payments},randomUUID(),'PUT'),{params:Promise.resolve({id:order.id})})
    const replies=await race(parentNoKeyUpdate,online,()=>submit(cmd),{
      verify:()=>expectLocked('restaurant_orders',f.a.tenantId,order.id),
    })
    expect(replies[0].ok).toBe(true)
    expect(replies[1].status).toBe(409)
    expect((await mockPool.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2',[f.a.tenantId,order.id])).rowCount).toBe(1)
    expect((await mockPool.query('select unresolved_amount from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,cmd.actionId])).rows)
      .toEqual([{unresolved_amount:'2.500'}])
  },60000)

  it.each([true,false])('assigns one retained approval across two orders, first device wins %s',async first=>{
    const f=fixture
    const other=await commandsFor({...f,pg:mockPool},'1.250',f.server)
    const index=first?7:10
    const terminalId=first?'K03':'K04'
    const body={...facts,terminalId}
    const entry={method:body.method,amount:body.amount,currency:body.currency,reference:'000011',outcome:'approved'}
    const now=Date.now()
    expect((await call(reportTerminal,{decisionId:randomUUID(),branchId:f.a1.branchId,terminalId,businessDate:body.businessDate,
      coverageFrom:new Date(now-60000).toISOString(),coverageTo:new Date(now+60000).toISOString(),reportReference:'FINAL',
      completeCoverageConfirmed:true,entries:[entry],reviews:[],reason:'Confirmed all transactions'})).status).toBe(200)
    const original=async (device:typeof f|typeof other,n:number)=>{
      const {common}=await cashBill(device,n)
      const cmd=device.make(n+1,{...common,operation:'payment.verify',body})
      const capture={...body,reference:entry.reference,approvalShown:false,capturedAt:new Date().toISOString()}
      cmd.capture={...capture,signature:device.proof(device.hash(canonical({commandDigest:cmd.commandDigest,...capture})))}
      return cmd
    }
    const a=await original(f,index),b=await original(other,1)
    const [winner,loser]=first?[a,b]:[b,a]
    const replies=await race(/from "pos_offline_action_events"[\s\S]*report_terminal_id/i,()=>submit(winner),()=>submit(loser),{
      waiting:/pg_advisory_xact_lock/i,
      verify:async()=>{
        const probe=await mockPool.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) acquired',[f.a.tenantId+':offline-terminal:'+terminalId])
        expect(probe.rows[0].acquired).toBe(false)
      },
    })
    expect(replies.map(r=>r.status)).toEqual([409,409])
    const result=await mockPool.query('select id,terminal_match_state,sale_id from pos_offline_actions where tenant_id=$1 and terminal_id=$2',[f.a.tenantId,terminalId])
    expect(result.rows).toEqual(expect.arrayContaining([
      {id:winner.actionId,terminal_match_state:'matched_approved',sale_id:null},
      {id:loser.actionId,terminal_match_state:'inconsistent',sale_id:null},
    ]))
  },60000)
})
