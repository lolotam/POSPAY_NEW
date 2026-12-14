/** @jest-environment node */
import {commands,submit} from '@/lib/db/test-support/offline-commands'
import {login,call,origin} from '@/lib/db/test-support/offline-fixture'
import {GET} from '../pos/offline/reviews/route'
import {POST} from '../pos/offline/reviews/[reviewId]/reject/route'
import {POST as resolve} from '../pos/offline/reviews/[reviewId]/resolve/route'
it('scopes stale-order review, persists one manager decision and refuses a changed retry',async()=>{
 const f=await commands()
 async function refused(res:Response,status:number,error='REGISTER_UNAVAILABLE'){
   expect([res.status,(await res.json()).error]).toEqual([status,error])
 }
 try{
   const cmd=f.make(1,{operation:'line.remove',restaurantOrderId:f.a1.order.id,clientOrderId:f.a1.order.id,baseVersion:new Date(0).toISOString(),body:{id:f.a1.line.id}})
   expect((await submit(cmd)).status).toBe(409)
   const list=()=>GET(new Request(origin+'/api/pos/offline/reviews?branchId='+f.scope.branchId,{headers:{host:'kitchen-a.test'}}))
   const row=(await (await list()).json()).results[0]
   expect(row).toMatchObject({actionId:cmd.actionId,revision:1})
   const params={reviewId:row.id}
   const body={decisionId:crypto.randomUUID(),reason:'Wrong bill',expectedReviewVersion:'1'}
   login(f.foreign,f.b.tenantId)
   await refused(await call(POST,body,params),403)
   login(f.waiter,f.a.tenantId,'cashier')
   expect((await list()).status).toBe(403)
   login(f.cashier,f.a.tenantId)
   await refused(await call(POST,{...body,reason:''},params),400,"Validation failed")
   expect((await call(POST,{...body,expectedReviewVersion:'2'},params)).status).toBe(409)
   const first=await call(POST,body,params)
   expect(first.status).toBe(200)
   expect(await (await call(POST,body,params)).json()).toEqual(await first.json())
   expect((await call(POST,{...body,reason:'changed'},params)).status).toBe(422)
   await f.pg.query("update pos_opening_entries set status='closed' where tenant_id=$1 and id=$2",[f.scope.tenantId,f.scope.openingId])
   const late=f.make(2)
   expect((await submit(late)).status).toBe(409)
   const review=(await (await list()).json()).results.find((x:{actionId:string})=>x.actionId===late.actionId)
   expect((await call(resolve,{...body,decisionId:crypto.randomUUID(),chainDigest:review.chainDigest,decision:'keep'},{reviewId:review.id})).status).toBe(200)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.scope.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)
